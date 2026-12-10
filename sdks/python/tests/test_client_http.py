"""Request-shape tests against a local http.server test double."""

import base64
import hashlib
import io
import os
import tempfile
import unittest

from _support import FakeApi, asset

import cloudmedia
from cloudmedia import CloudMedia

BASIC = "Basic " + base64.b64encode(b"key_123:secret_456").decode()


def make(api, **kwargs):
    kwargs.setdefault("sleep", lambda s: None)
    return CloudMedia(api_url=api.url, api_key="key_123", api_secret="secret_456", **kwargs)


class UploadTests(unittest.TestCase):
    def test_multipart_shape(self):
        with FakeApi(lambda req, _: {"status": 201, "json": asset()}) as api:
            progress = []
            result = make(api).upload(
                b"abc",
                filename="shoe.jpg",
                folder="products/shoes",
                public_id="shoe-1",
                access="PRIVATE",
                tags=["red", "sale"],
                title="Red shoe",
                alt_text="Red shoe on white",
                overwrite=True,
                eager=[{"width": 300, "crop": "fill"}, "w_600"],
                on_progress=lambda loaded, total: progress.append((loaded, total)),
            )
            self.assertEqual(result["id"], "a1")
            req = api.requests[0]
            self.assertEqual((req.method, req.path), ("POST", "/api/v1/upload"))
            self.assertEqual(req.headers["authorization"], BASIC)
            self.assertTrue(req.headers["user-agent"].startswith("cloudmedia-python/"))
            parts = req.multipart()
            self.assertEqual([p["name"] for p in parts], ["folder", "publicId", "access", "tags", "title", "altText", "overwrite", "eager", "file"])
            values = {p["name"]: p.get("value") for p in parts}
            self.assertEqual(values["tags"], "red,sale")
            self.assertEqual(values["overwrite"], "true")
            self.assertEqual(values["eager"], "w_300,c_fill;w_600")
            self.assertEqual((parts[-1]["filename"], parts[-1]["type"], parts[-1]["content"]), ("shoe.jpg", "image/jpeg", b"abc"))
            self.assertEqual(progress[0], (0, 3))
            self.assertEqual(progress[-1], (3, 3))

    def test_path_upload_and_api_url_suffix(self):
        with FakeApi(lambda req, _: {"status": 201, "json": asset()}) as api, tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "pic.png")
            with open(path, "wb") as fh:
                fh.write(b"\x89PNG")
            cm = CloudMedia(api_url=api.url + "/api/v1/", api_key="key_123", api_secret="secret_456")
            cm.upload(path)
            req = api.requests[0]
            self.assertEqual(req.path, "/api/v1/upload")
            part = req.multipart()[0]
            self.assertEqual((part["name"], part["filename"], part["type"], part["content"]), ("file", "pic.png", "image/png", b"\x89PNG"))

    def test_upload_token_and_signed_params(self):
        with FakeApi(lambda req, _: {"status": 201, "json": asset()}) as api:
            CloudMedia(api_url=api.url, upload_token="tok_abc").upload(b"x", filename="a.txt")
            self.assertEqual(api.requests[0].headers["x-upload-token"], "tok_abc")
            self.assertNotIn("authorization", api.requests[0].headers)
            signed = CloudMedia(api_key="k", api_secret="s").sign_upload_params({"folder": "user-42"}, timestamp=1700000000)
            CloudMedia(api_url=api.url).upload(b"x", filename="a.png", signed_params=signed)
            req = api.requests[1]
            self.assertNotIn("authorization", req.headers)
            parts = req.multipart()
            self.assertEqual({p["name"]: p["value"] for p in parts if "value" in p}, signed)
            self.assertEqual(parts[-1]["name"], "file")

    def test_resumable_and_resume(self):
        data = bytes(range(25))
        state = {}

        def handler(req, _):
            if req.method == "POST" and req.path == "/api/v1/upload/sessions":
                body = req.json()
                state["session"] = {"id": "s1", "assetId": "a9", "filename": body["filename"], "size": body["size"], "partSize": 10, "totalParts": 3, "uploadedParts": [], "status": "ACTIVE", "expiresAt": "2030-01-01T00:00:00Z"}
                return {"status": 201, "json": state["session"]}
            if req.method == "GET" and req.path == "/api/v1/upload/sessions/s1":
                return {"json": dict(state["session"], uploadedParts=[1])}
            if req.method == "PUT" and req.path.startswith("/api/v1/upload/sessions/s1/parts/"):
                return {"json": {"partNumber": int(req.path.rsplit("/", 1)[1]), "etag": "e", "size": len(req.body)}}
            if req.method == "POST" and req.path == "/api/v1/upload/sessions/s1/complete":
                return {"json": asset(id="a9")}
            return {"status": 404, "json": {"statusCode": 404, "error": "Not Found", "message": req.path}}

        with FakeApi(handler) as api:
            cm = make(api, chunk_threshold=16)
            sessions, progress = [], []
            result = cm.upload(data, filename="big.mp4", folder="videos", tags="a, b", eager=["w_300"], part_concurrency=1,
                               on_session=lambda s: sessions.append(s["id"]), on_progress=lambda l, t: progress.append(l))
            self.assertEqual(result["id"], "a9")
            self.assertEqual(sessions, ["s1"])
            self.assertEqual(api.requests[0].json(), {"filename": "big.mp4", "size": 25, "folder": "videos", "tags": ["a", "b"], "eager": ["w_300"]})
            puts = [r for r in api.requests if r.method == "PUT"]
            self.assertEqual([r.path.rsplit("/", 1)[1] for r in puts], ["1", "2", "3"])
            self.assertEqual([len(r.body) for r in puts], [10, 10, 5])
            for r in puts:
                self.assertEqual(r.headers["content-type"], "application/octet-stream")
                self.assertEqual(r.headers["x-part-sha256"], hashlib.sha256(r.body).hexdigest())
                self.assertEqual(r.headers["authorization"], BASIC)
            self.assertEqual(b"".join(r.body for r in puts), data)
            self.assertEqual(progress[-1], 25)

            api.requests.clear()
            cm.resume_upload("s1", io.BytesIO(data), filename="big.mp4", part_concurrency=2)
            seen = sorted(f"{r.method} {r.path}" for r in api.requests)
            self.assertEqual(seen, sorted([
                "GET /api/v1/upload/sessions/s1",
                "PUT /api/v1/upload/sessions/s1/parts/2",
                "PUT /api/v1/upload/sessions/s1/parts/3",
                "POST /api/v1/upload/sessions/s1/complete",
            ]))
            self.assertEqual(f"{api.requests[-1].method} {api.requests[-1].path}", "POST /api/v1/upload/sessions/s1/complete")
            with self.assertRaisesRegex(cloudmedia.CloudMediaError, "expects 25 bytes"):
                cm.resume_upload("s1", b"abc")

    def test_upload_many_and_bulk(self):
        def handler(req, _):
            if req.path == "/api/v1/upload/bulk":
                return {"json": {"results": []}}
            if b"bad.txt" in req.body:
                return {"status": 415, "json": {"statusCode": 415, "error": "Unsupported Media Type", "message": "nope", "requestId": "r9"}}
            return {"status": 201, "json": asset()}

        with FakeApi(handler) as api:
            cm = make(api, max_retries=0)
            results = cm.upload_many([(b"1", {"filename": "good.txt"}), (b"2", {"filename": "bad.txt"})], concurrency=2)
            self.assertEqual(results[0]["filename"], "good.txt")
            self.assertIn("asset", results[0])
            self.assertEqual(results[1]["error"], {"statusCode": 415, "message": "nope", "requestId": "r9"})
            api.requests.clear()
            cm.upload_bulk([b"a", b"b"], folder="f")
            self.assertEqual([p["name"] for p in api.requests[0].multipart()], ["folder", "files", "files"])


class TransportTests(unittest.TestCase):
    def test_retry_429_then_503_then_success(self):
        def handler(req, reqs):
            if len(reqs) == 1:
                return {"status": 429, "headers": {"Retry-After": "0"}, "json": {"statusCode": 429, "error": "Too Many Requests", "message": "slow", "details": {"retryAfterSeconds": 0}}}
            if len(reqs) == 2:
                return {"status": 503, "json": {"statusCode": 503, "error": "Service Unavailable", "message": "busy", "details": {"retryAfterSeconds": 0}}}
            return {"json": asset()}

        sleeps = []
        with FakeApi(handler) as api:
            self.assertEqual(make(api, sleep=sleeps.append).assets.get("a1")["id"], "a1")
            self.assertEqual(len(api.requests), 3)
            self.assertEqual(sleeps, [0.0, 0.0])

    def test_no_retry_when_retry_after_too_long(self):
        reply = {"status": 429, "headers": {"Retry-After": "120"}, "json": {"statusCode": 429, "error": "Too Many Requests", "message": "API key rate limit exceeded", "requestId": "req-1", "details": {"retryAfterSeconds": 120}}}
        with FakeApi(lambda req, _: reply) as api:
            with self.assertRaises(cloudmedia.RateLimitError) as ctx:
                make(api, max_retries=3, max_retry_delay=1).assets.list()
            self.assertEqual(len(api.requests), 1)
            self.assertEqual((ctx.exception.status_code, ctx.exception.retry_after, ctx.exception.request_id), (429, 120.0, "req-1"))

    def test_error_mapping(self):
        def handler(req, _):
            if req.path.endswith("/missing"):
                return {"status": 404, "headers": {"X-Request-Id": "hdr-id"}, "json": {"statusCode": 404, "error": "Not Found", "message": "Asset not found"}}
            return {"status": 400, "json": {"statusCode": 400, "error": "Bad Request", "message": "Validation failed", "requestId": "body-id", "details": ["tags must be an array"]}}

        with FakeApi(handler) as api:
            cm = make(api, max_retries=0)
            with self.assertRaises(cloudmedia.NotFoundError) as nf:
                cm.assets.get("missing")
            self.assertIsInstance(nf.exception, cloudmedia.APIError)
            self.assertEqual((nf.exception.status_code, nf.exception.message, nf.exception.request_id, nf.exception.error), (404, "Asset not found", "hdr-id", "Not Found"))
            with self.assertRaises(cloudmedia.ValidationError) as ve:
                cm.assets.update("a1", tags="x")
            self.assertEqual((ve.exception.request_id, ve.exception.details), ("body-id", ["tags must be an array"]))

    def test_connection_error(self):
        cm = CloudMedia(api_url="http://127.0.0.1:1", api_key="k", api_secret="s", max_retries=0, timeout=5)
        with self.assertRaises(cloudmedia.APIConnectionError):
            cm.assets.list()


class ResourceTests(unittest.TestCase):
    def test_assets_endpoints(self):
        def handler(req, _):
            if req.path == "/api/v1/assets" and req.method == "GET":
                page = int(req.query.get("page", 1))
                return {"json": {"items": [asset(id=f"a{page}")], "total": 2, "page": page, "pageSize": 1, "totalPages": 2}}
            if req.method == "DELETE":
                return {"status": 204}
            if req.path.endswith("/download"):
                return {"headers": {"Content-Type": "image/jpeg"}, "body": b"\x09\x08\x07"}
            return {"json": asset()}

        with FakeApi(handler) as api:
            cm = make(api)
            cm.assets.list(q="shoe", tags=["a", "b"], favorite=True, category="IMAGE", page_size=50, from_="2026-01-01")
            self.assertEqual(api.requests[0].query, {"q": "shoe", "tags": "a,b", "favorite": "true", "category": "IMAGE", "pageSize": "50", "from": "2026-01-01"})
            api.requests.clear()
            self.assertEqual([a["id"] for a in cm.assets.iterate(folder="products")], ["a1", "a2"])
            self.assertEqual([r.query["page"] for r in api.requests], ["1", "2"])
            self.assertEqual(api.requests[0].query["pageSize"], "100")
            api.requests.clear()
            self.assertIsNone(cm.assets.delete("a1"))
            cm.assets.purge("a1")
            self.assertEqual([(r.method, r.path, r.query) for r in api.requests], [("DELETE", "/api/v1/assets/a1", {}), ("DELETE", "/api/v1/assets/a1", {"permanent": "true"})])
            api.requests.clear()
            cm.assets.update("a1", filename="n.jpg", folder_id=None, alt_text="alt", access="SIGNED")
            self.assertEqual((api.requests[0].method, api.requests[0].json()), ("PATCH", {"filename": "n.jpg", "folderId": None, "altText": "alt", "access": "SIGNED"}))
            cm.assets.transform("a1", {"width": 300, "crop": "fill", "format": "webp"})
            self.assertEqual(api.requests[1].json(), {"transformation": "w_300,c_fill,f_webp"})
            cm.assets.bulk("move", ["a1", "a2"], folder_id="f1")
            self.assertEqual(api.requests[2].json(), {"action": "move", "ids": ["a1", "a2"], "folderId": "f1"})
            cm.assets.share("a1", expires_in=600, allow_download=False)
            self.assertEqual(api.requests[3].json(), {"expiresIn": 600, "allowDownload": False})
            cm.assets.signed_url("a1", expires_in=60, transformation={"width": 100})
            self.assertEqual(api.requests[4].json(), {"expiresIn": 60, "transformation": "w_100"})
            cm.assets.replace_file("a1", b"new", filename="v2.jpg", comment="retouched")
            self.assertEqual((api.requests[5].method, [p["name"] for p in api.requests[5].multipart()]), ("PUT", ["comment", "file"]))
            self.assertEqual(cm.assets.download("a1"), b"\x09\x08\x07")
            sink = io.BytesIO()
            cm.assets.download("a1", sink)
            self.assertEqual(sink.getvalue(), b"\x09\x08\x07")
            with self.assertRaises(cloudmedia.CloudMediaError):
                cm.assets.list(folderr="x")

    def test_token_folders_jobs_usage(self):
        polls = {"n": 0}

        def handler(req, _):
            if req.path == "/api/v1/upload/presigned":
                return {"status": 201, "json": {"token": "tok", "expiresAt": "2030-01-01T00:00:00Z"}}
            if req.path == "/api/v1/jobs/j1":
                polls["n"] += 1
                return {"json": {"id": "j1", "status": "ACTIVE" if polls["n"] < 3 else "COMPLETED"}}
            if req.path == "/api/v1/usage":
                return {"json": {"storageBytes": 10}}
            if req.path == "/api/v1/folders" and req.method == "POST":
                return {"status": 201, "json": {"id": "f1"}}
            return {"json": []}

        with FakeApi(handler) as api:
            cm = make(api)
            token = cm.create_upload_token(folder="user-1", max_bytes=1000, allowed_formats=["jpg"], expires_in=600)
            self.assertEqual(api.requests[0].json(), {"folder": "user-1", "maxBytes": 1000, "allowedFormats": ["jpg"], "expiresIn": 600})
            self.assertEqual((token["header"], token["uploadUrl"]), ("X-Upload-Token", f"{api.url}/api/v1/upload"))
            cm.folders.create(path="a/b")
            self.assertEqual(api.requests[1].json(), {"path": "a/b"})
            cm.folders.list(parent_id="root")
            self.assertEqual(api.requests[2].query, {"parentId": "root"})
            seen = []
            job = cm.wait_for_job("j1", interval=0.01, on_progress=lambda j: seen.append(j["status"]))
            self.assertEqual((job["status"], seen), ("COMPLETED", ["ACTIVE", "ACTIVE", "COMPLETED"]))
            self.assertEqual(cm.get_usage(), {"storageBytes": 10})
            polls["n"] = -10_000
            with self.assertRaisesRegex(cloudmedia.CloudMediaError, "Timed out"):
                cm.jobs.wait("j1", interval=0.01, timeout=0.02)

    def test_from_env(self):
        env = {"CLOUDMEDIA_API_URL": "https://api.example.com", "CLOUDMEDIA_MEDIA_URL": "https://media.example.com", "CLOUDMEDIA_CLOUD_NAME": "acme", "CLOUDMEDIA_API_KEY": "k", "CLOUDMEDIA_API_SECRET": "s"}
        cm = CloudMedia.from_env(env)
        self.assertEqual(cm.url("x", format="jpg"), "https://media.example.com/acme/x.jpg")
        self.assertEqual(cm.http.url("/assets"), "https://api.example.com/api/v1/assets")


if __name__ == "__main__":
    unittest.main()
