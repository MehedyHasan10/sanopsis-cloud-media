from __future__ import annotations

import io
import os
import sys
import tempfile
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

APP_DIR = Path(__file__).resolve().parent.parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from cloudmedia_ai.config import Settings  # noqa: E402
from cloudmedia_ai.imaging import configure_pillow  # noqa: E402
from cloudmedia_ai.storage import ObjectLocation  # noqa: E402


def _ensure_stubs() -> None:
    """Generate the gRPC stubs once if grpcio-tools is available (CI / fresh checkouts)."""
    if (APP_DIR / "cloudmedia_ai" / "_proto" / "ai_pb2_grpc.py").is_file():
        return
    try:
        import grpc_tools  # noqa: F401
    except ImportError:
        return
    sys.path.insert(0, str(APP_DIR / "scripts"))
    import gen_proto

    gen_proto.main([])


_ensure_stubs()
configure_pillow(Settings().max_input_pixels)


def make_settings(tmp_path: Path | None = None, **overrides) -> Settings:
    base = Settings(
        device="cpu",
        model_dir=str(tmp_path or tempfile.gettempdir()),
        max_concurrency=1,
        max_queue=4,
        request_timeout=10.0,
        model_retry_seconds=60.0,
    )
    return replace(base, **overrides)


@pytest.fixture
def settings_factory(tmp_path):
    def factory(**overrides) -> Settings:
        return make_settings(tmp_path, **overrides)

    return factory


def encode(image: Image.Image, fmt: str = "PNG", **kwargs) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format=fmt, **kwargs)
    return buf.getvalue()


def textured_image(width: int = 640, height: int = 480, seed: int = 0) -> Image.Image:
    """Sharp, well-exposed synthetic photo substitute: random grey blocks with hard edges."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:height, 0:width]
    block = 16
    levels = rng.integers(40, 220, size=(height // block + 1, width // block + 1))
    g = levels[yy // block, xx // block].astype(np.uint8)
    return Image.fromarray(np.stack([g, np.roll(g, 3, axis=1), g], axis=-1))


class FakeStorage:
    """In-memory Storage: keys -> bytes. Records writes."""

    def __init__(self, objects: dict[str, bytes] | None = None) -> None:
        self.objects = dict(objects or {})
        self.writes: list[tuple[ObjectLocation, bytes, str]] = []
        self.reads = 0

    def read(self, ref: ObjectLocation, max_bytes: int) -> bytes:
        from cloudmedia_ai.errors import ImageTooLarge, ObjectNotFound

        self.reads += 1
        name = ref.local_path or ref.key
        if name not in self.objects:
            raise ObjectNotFound(f"object not found: {name}")
        data = self.objects[name]
        if len(data) > max_bytes:
            raise ImageTooLarge("too big")
        return data

    def write(self, ref: ObjectLocation, data: bytes, content_type: str) -> ObjectLocation:
        self.writes.append((ref, data, content_type))
        self.objects[ref.local_path or ref.key] = data
        return ObjectLocation(bucket=ref.bucket or "cloudmedia", key=ref.key, local_path=ref.local_path)


@pytest.fixture
def fake_storage() -> FakeStorage:
    return FakeStorage({"images/photo.png": encode(textured_image())})


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch):
    # Settings.from_env() must only see what each test sets.
    for key in list(os.environ):
        if key.startswith(("AI_", "S3_")):
            monkeypatch.delenv(key, raising=False)
