from __future__ import annotations

import json
import os

import pytest

from cloudmedia_ai.errors import (
    AccessDenied,
    ImageTooLarge,
    InvalidRequest,
    ObjectNotFound,
    StorageUnavailable,
)
from cloudmedia_ai.storage import (
    LocalFileStorage,
    ObjectLocation,
    RoutingStorage,
    S3Storage,
    _map_s3_error,
)

from .conftest import make_settings


@pytest.fixture
def root(tmp_path):
    base = tmp_path / "storage"
    (base / "objects" / "p1").mkdir(parents=True)
    (base / "objects" / "p1" / "a.jpg").write_bytes(b"image-bytes")
    (tmp_path / "secret.txt").write_text("top secret")
    return base


def test_reads_files_inside_the_root(root):
    store = LocalFileStorage(str(root))
    path = str(root / "objects" / "p1" / "a.jpg")
    assert store.read(ObjectLocation(local_path=path), 1024) == b"image-bytes"


@pytest.mark.parametrize(
    "relative",
    [
        "../secret.txt",
        "objects/../../secret.txt",
        "objects/p1/../../../secret.txt",
    ],
)
def test_dot_dot_traversal_is_denied(root, relative):
    store = LocalFileStorage(str(root))
    with pytest.raises(AccessDenied):
        store.read(ObjectLocation(local_path=os.path.join(str(root), relative)), 1024)


def test_absolute_path_outside_root_is_denied(root, tmp_path):
    store = LocalFileStorage(str(root))
    with pytest.raises(AccessDenied):
        store.read(ObjectLocation(local_path=str(tmp_path / "secret.txt")), 1024)


def test_sibling_directory_with_common_prefix_is_denied(root, tmp_path):
    sibling = tmp_path / "storage-evil"
    sibling.mkdir()
    (sibling / "x.jpg").write_bytes(b"x")
    with pytest.raises(AccessDenied):
        LocalFileStorage(str(root)).read(ObjectLocation(local_path=str(sibling / "x.jpg")), 1024)


def test_root_itself_is_not_a_readable_object(root):
    with pytest.raises(AccessDenied):
        LocalFileStorage(str(root)).read(ObjectLocation(local_path=str(root)), 1024)


def test_symlink_escaping_the_root_is_denied(root, tmp_path):
    link = root / "objects" / "p1" / "escape.jpg"
    try:
        os.symlink(tmp_path / "secret.txt", link)
    except (OSError, NotImplementedError):
        pytest.skip("symlinks not permitted on this platform/user")
    with pytest.raises(AccessDenied):
        LocalFileStorage(str(root)).read(ObjectLocation(local_path=str(link)), 1024)


@pytest.mark.parametrize("bad", ["relative/path.jpg", "", "with\x00nul.jpg"])
def test_relative_empty_and_nul_paths_are_invalid(root, bad):
    with pytest.raises(InvalidRequest):
        LocalFileStorage(str(root)).resolve(bad, must_exist=True)


def test_local_paths_are_refused_when_no_root_is_configured(root):
    with pytest.raises(AccessDenied, match="AI_LOCAL_STORAGE_ROOT"):
        LocalFileStorage(None).read(ObjectLocation(local_path=str(root / "objects" / "p1" / "a.jpg")), 1024)


def test_missing_file_and_size_limit(root):
    store = LocalFileStorage(str(root))
    with pytest.raises(ObjectNotFound):
        store.read(ObjectLocation(local_path=str(root / "objects" / "nope.jpg")), 1024)
    with pytest.raises(ImageTooLarge):
        store.read(ObjectLocation(local_path=str(root / "objects" / "p1" / "a.jpg")), 4)


def test_directories_are_not_objects(root):
    with pytest.raises(InvalidRequest):
        LocalFileStorage(str(root)).read(ObjectLocation(local_path=str(root / "objects" / "p1")), 1024)


def test_write_is_atomic_creates_dirs_and_meta_sidecar(root):
    store = LocalFileStorage(str(root))
    target = root / "objects" / "p1" / "derived" / "cutout.png"
    out = store.write(ObjectLocation(key="p1/derived/cutout.png", local_path=str(target)), b"PNGDATA", "image/png")
    assert target.read_bytes() == b"PNGDATA"
    assert json.loads((root / "objects" / "p1" / "derived" / "cutout.png.meta").read_text()) == {
        "contentType": "image/png"
    }
    assert out.local_path == os.path.realpath(str(target))
    assert not [p for p in target.parent.iterdir() if p.name.endswith(".tmp")]


def test_write_outside_root_is_denied(root, tmp_path):
    store = LocalFileStorage(str(root))
    with pytest.raises(AccessDenied):
        store.write(ObjectLocation(local_path=str(root / ".." / "evil.png")), b"x", "image/png")
    assert not (tmp_path / "evil.png").exists()


def test_s3_bucket_allow_list_and_key_validation_happen_before_any_network_call():
    s3 = S3Storage(make_settings(s3_bucket="cloudmedia", s3_allowed_buckets=frozenset({"exports"})))
    with pytest.raises(AccessDenied, match="other"):
        s3.read(ObjectLocation(bucket="other", key="a.jpg"), 10)
    with pytest.raises(InvalidRequest):
        s3.read(ObjectLocation(bucket="exports", key="x" * 1025), 10)
    assert s3._client is None  # never connected
    assert s3._bucket(ObjectLocation(key="a")) == "cloudmedia"
    assert s3._bucket(ObjectLocation(bucket="exports", key="a")) == "exports"


class _ClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


@pytest.mark.parametrize(
    "code, expected",
    [
        ("NoSuchKey", ObjectNotFound),
        ("404", ObjectNotFound),
        ("NoSuchBucket", ObjectNotFound),
        ("AccessDenied", AccessDenied),
        ("SignatureDoesNotMatch", AccessDenied),
        ("SlowDown", StorageUnavailable),
    ],
)
def test_s3_error_mapping(code, expected):
    assert isinstance(_map_s3_error(_ClientError(code), "b", "k"), expected)
    assert isinstance(_map_s3_error(ConnectionError("refused"), "b", "k"), StorageUnavailable)


def test_router_prefers_local_path_then_key():
    calls = []

    class Recorder:
        def __init__(self, name):
            self.name = name

        def read(self, ref, max_bytes):
            calls.append(self.name)
            return b""

        def write(self, ref, data, content_type):
            calls.append(self.name)
            return ref

    router = RoutingStorage(Recorder("local"), Recorder("s3"))
    router.read(ObjectLocation(key="k", local_path="/x"), 1)
    router.read(ObjectLocation(key="k"), 1)
    assert calls == ["local", "s3"]
    with pytest.raises(InvalidRequest):
        router.read(ObjectLocation(), 1)
