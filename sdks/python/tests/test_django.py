"""Django integration tests.

Uses the real Django when installed. Otherwise a minimal stand-in for the few Django APIs the
integration touches (Storage base class, ContentFile, deconstructible, template.Library, mark_safe)
is registered in ``sys.modules`` so the storage/template-tag logic is still exercised.
"""

import io
import sys
import types
import unittest

from _support import FakeApi, asset

from cloudmedia import CloudMedia
from cloudmedia.django import helpers

try:  # pragma: no cover - depends on the environment
    import django  # noqa: F401

    REAL_DJANGO = True
except ImportError:  # pragma: no cover
    REAL_DJANGO = False


def install_django_stub() -> None:
    """Registers a tiny fake ``django`` package (test double) when Django is not installed."""
    if "django" in sys.modules:
        return

    def module(name):
        mod = types.ModuleType(name)
        sys.modules[name] = mod
        return mod

    dj = module("django")
    core = module("django.core")
    files = module("django.core.files")
    base = module("django.core.files.base")
    storage = module("django.core.files.storage")
    utils = module("django.utils")
    deconstruct = module("django.utils.deconstruct")
    safestring = module("django.utils.safestring")
    template = module("django.template")
    conf = module("django.conf")

    class ContentFile(io.BytesIO):
        def __init__(self, content, name=None):
            super().__init__(content.encode() if isinstance(content, str) else content)
            self.name = name
            self.file = self

    class Storage:
        def save(self, name, content, max_length=None):
            name = self.get_available_name(name, max_length=max_length)
            return self._save(name, content)

        def open(self, name, mode="rb"):
            return self._open(name, mode)

    def deconstructible(*args, **kwargs):
        if args and callable(args[0]) and not kwargs:
            return args[0]
        return lambda cls: cls

    class Library:
        def __init__(self):
            self.tags, self.filters = {}, {}

        def simple_tag(self, func):
            self.tags[func.__name__] = func
            return func

        def filter(self, name=None):
            def register(func):
                self.filters[name or func.__name__] = func
                return func

            return register

    base.ContentFile = ContentFile
    storage.Storage = Storage
    deconstruct.deconstructible = deconstructible
    safestring.mark_safe = lambda s: s
    template.Library = Library
    conf.settings = types.SimpleNamespace(CLOUDMEDIA={})
    dj.core, core.files, files.base, files.storage = core, files, base, storage
    dj.utils, utils.deconstruct, utils.safestring = utils, deconstruct, safestring
    dj.template, dj.conf = template, conf


if not REAL_DJANGO:
    install_django_stub()
else:  # pragma: no cover
    from django.conf import settings

    if not settings.configured:
        settings.configure(CLOUDMEDIA={}, INSTALLED_APPS=["cloudmedia.django"])
        django.setup()

from django.core.files.base import ContentFile  # noqa: E402

from cloudmedia.django.storage import CloudMediaStorage  # noqa: E402
from cloudmedia.django.templatetags import cloudmedia as tags  # noqa: E402


class HelperTests(unittest.TestCase):
    def test_split_name(self):
        self.assertEqual(helpers.split_name("products/shoe.JPG"), ("products/shoe", "jpg"))
        self.assertEqual(helpers.split_name("/a/b.v2"), ("a/b.v2", None))
        self.assertEqual(helpers.split_name("plain"), ("plain", None))

    def test_slugify(self):
        self.assertEqual(helpers.slugify_segment("Crème brûlée (1).JPG"), "Creme_brulee_1_.JPG")
        self.assertEqual(helpers.slugify_segment("..."), "file")

    def test_media_url_and_image_tag(self):
        cm = CloudMedia(media_url="https://media.example.com", cloud_name="demo")
        field = types.SimpleNamespace(name="uploads/shoe.jpg")
        self.assertEqual(helpers.media_url(field, client=cm, width=300, crop="fill"), "https://media.example.com/demo/w_300,c_fill/uploads/shoe.jpg")
        self.assertEqual(helpers.media_url({"publicId": "p/x", "extension": "png"}, client=cm), "https://media.example.com/demo/p/x.png")
        self.assertEqual(helpers.media_url(None, client=cm), "")
        html = helpers.image_tag(field, client=cm, alt='A "red" shoe', width=200, height=100, crop="fill", widths="160,320,640")
        self.assertIn('src="https://media.example.com/demo/w_200,c_fill/uploads/shoe.jpg"', html)
        self.assertIn("w_160,c_fill/uploads/shoe.jpg 160w", html)
        self.assertIn("w_400,c_fill/uploads/shoe.jpg 400w", html)
        self.assertNotIn("640w", html)
        self.assertIn('alt="A &quot;red&quot; shoe"', html)
        self.assertIn('sizes="(max-width: 200px) 100vw, 200px"', html)

    def test_get_client_from_env(self):
        import os

        saved = dict(os.environ)
        os.environ.update({"CLOUDMEDIA_MEDIA_URL": "https://m.example.com", "CLOUDMEDIA_CLOUD_NAME": "envcloud"})
        try:
            self.assertEqual(helpers.get_client().url("x"), "https://m.example.com/envcloud/x")
        finally:
            os.environ.clear()
            os.environ.update(saved)


class StorageTests(unittest.TestCase):
    def handler(self, req, _):
        if req.method == "POST" and req.path == "/api/v1/upload":
            return {"status": 201, "json": asset(id="a7", publicId="uploads/avatars/me_photo", extension="jpg", size=3)}
        if req.method == "GET" and req.path == "/api/v1/assets":
            return {"json": {"items": [asset(id="zz", publicId="other/me_photo"), asset(id="a7", publicId="uploads/avatars/me_photo", size=3, createdAt="2026-01-01T00:00:00Z", updatedAt="2026-01-02T00:00:00Z")], "total": 2, "page": 1, "pageSize": 100, "totalPages": 1}}
        if req.method == "DELETE":
            return {"status": 204}
        if req.path == "/demo/uploads/avatars/me_photo.jpg":
            return {"headers": {"Content-Type": "image/jpeg"}, "body": b"abc"}
        return {"status": 404, "json": {"statusCode": 404, "error": "Not Found", "message": "nope"}}

    def test_save_url_exists_open_delete(self):
        with FakeApi(self.handler) as api:
            cm = CloudMedia(api_url=api.url, media_url=api.url, cloud_name="demo", api_key="k", api_secret="s", sleep=lambda s: None)
            store = CloudMediaStorage(folder="uploads", tags=["django"], client=cm)
            name = store.save("avatars/me photo.jpg", ContentFile(b"abc", name="me photo.jpg"))
            self.assertEqual(name, "uploads/avatars/me_photo.jpg")
            parts = api.requests[0].multipart()
            fields = {p["name"]: p.get("value") for p in parts}
            self.assertEqual([p["name"] for p in parts], ["folder", "access", "tags", "useFilename", "uniqueFilename", "file"])
            self.assertEqual((fields["folder"], fields["access"], fields["tags"], fields["useFilename"], fields["uniqueFilename"]), ("uploads/avatars", "PUBLIC", "django", "true", "true"))
            self.assertEqual((parts[-1]["filename"], parts[-1]["content"]), ("me photo.jpg", b"abc"))

            self.assertEqual(store.url(name), f"{api.url}/demo/uploads/avatars/me_photo.jpg")
            self.assertTrue(store.exists(name))
            head = api.requests[-1]
            self.assertEqual(head.method, "HEAD")
            self.assertIn("sig", head.query)  # signed because credentials are configured
            self.assertFalse(store.exists("uploads/missing.jpg"))
            self.assertEqual(store.open(name).read(), b"abc")
            self.assertEqual(store.size(name), 3)
            self.assertEqual(store.get_modified_time(name).year, 2026)

            api.requests.clear()
            store.delete(name)
            self.assertEqual([(r.method, r.path) for r in api.requests], [("GET", "/api/v1/assets"), ("DELETE", "/api/v1/assets/a7")])
            self.assertEqual(api.requests[0].query["q"], "me_photo")

    def test_private_storage_signs_urls(self):
        cm = CloudMedia(media_url="https://media.example.com", cloud_name="demo", api_key="k", api_secret="s")
        store = CloudMediaStorage(access="PRIVATE", url_expires_in=120, client=cm)
        url = store.url("docs/report.pdf")
        self.assertTrue(url.startswith("https://media.example.com/demo/docs/report.pdf?exp="))
        self.assertIn("&key=k", url)

    def test_template_tags(self):
        cm = CloudMedia(media_url="https://media.example.com", cloud_name="demo")
        helpers._client_cache.clear()
        original = helpers.get_client
        helpers.get_client = lambda overrides=None: cm
        try:
            field = types.SimpleNamespace(name="products/shoe.jpg")
            self.assertEqual(tags.cloudmedia_url(field, width=400, aspect_ratio="4:3", crop="fill"), "https://media.example.com/demo/w_400,ar_1.3333,c_fill/products/shoe.jpg")
            self.assertEqual(tags.cloudmedia_filter(field, "w_300,c_thumb"), "https://media.example.com/demo/w_300,c_thumb/products/shoe.jpg")
            self.assertEqual(tags.cloudmedia_srcset(field, widths="100, 200"), "https://media.example.com/demo/w_100,c_limit/products/shoe.jpg 100w, https://media.example.com/demo/w_200,c_limit/products/shoe.jpg 200w")
            self.assertIn('alt="Shoe"', str(tags.cloudmedia_image(field, alt="Shoe", width="300")))
        finally:
            helpers.get_client = original


if __name__ == "__main__":
    unittest.main()
