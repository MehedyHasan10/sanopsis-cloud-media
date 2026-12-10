"""Core service behaviour with fake models (no torch needed)."""

from __future__ import annotations

import asyncio
import io
import re
import threading
import time

import numpy as np
import pytest
from PIL import Image

from cloudmedia_ai.config import ANALYZE_OPERATIONS, FEATURES
from cloudmedia_ai.errors import (
    DeadlineExceeded,
    FeatureDisabled,
    ImageTooLarge,
    InvalidRequest,
    ModelUnavailable,
    ObjectNotFound,
    Overloaded,
    UnsupportedImage,
)
from cloudmedia_ai.models.detect import Detection
from cloudmedia_ai.models.registry import ModelRegistry, ModelState
from cloudmedia_ai.results import Label, ModerationResult
from cloudmedia_ai.service import AiService, normalise_labels
from cloudmedia_ai.storage import ObjectLocation

from .conftest import FakeStorage, encode, textured_image

PHOTO = ObjectLocation(key="images/photo.png")


class FakeClip:
    def __init__(self):
        self.encodes = 0

    def encode_image(self, image):
        self.encodes += 1
        vec = np.ones(512, dtype=np.float32)
        return vec / np.linalg.norm(vec)

    def rank(self, features, labels, top_k, min_score=0.0):
        names = labels or ["dog", "cat", "beach"]
        return [Label(name=n, score=round(1.0 / (i + 2), 4)) for i, n in enumerate(names)][:top_k]


class FakeCaption:
    def __init__(self, delay: float = 0.0):
        self.delay = delay

    def caption(self, image):
        time.sleep(self.delay)
        return "A synthetic test pattern"


class FakeOcr:
    def read(self, image):
        return "HELLO\nWORLD"


class FakeDetect:
    def detect(self, image):
        w, h = image.size
        return [Detection("person", 0.9, 0.0, 0.0, w / 2, h / 2)]


class FakeModerate:
    def classify(self, image):
        return ModerationResult(flagged=False, labels=[Label("normal", 0.99), Label("nsfw", 0.01)])


class FakeRemover:
    def remove(self, image):
        out = image.convert("RGBA")
        out.putalpha(128)
        return out


def fake_loaders(**overrides):
    loaders = {
        "clip": lambda s, d: FakeClip(),
        "caption": lambda s, d: FakeCaption(),
        "ocr": lambda s, d: FakeOcr(),
        "detect": lambda s, d: FakeDetect(),
        "moderate": lambda s, d: FakeModerate(),
        "rembg": lambda s, d: FakeRemover(),
    }
    loaders.update(overrides)
    return loaders


def make_service(settings, storage=None, **loader_overrides) -> AiService:
    registry = ModelRegistry(settings, fake_loaders(**loader_overrides), device_resolver=lambda pref: "cpu")
    return AiService(settings, storage or FakeStorage({PHOTO.key: encode(textured_image())}), registry)


def run(coro):
    return asyncio.run(coro)


# ---- feature gating -----------------------------------------------------------------------------
def test_plan_gates_disabled_unknown_and_misplaced_operations(settings_factory):
    service = make_service(settings_factory(features=frozenset({"quality", "smart_crop"})))
    plan = service.plan(["Tag", "caption", "quality", "bogus", "remove_background", "perceptual_hash", "quality", " "])
    assert plan.operations == ["quality"]
    assert set(plan.errors) == {"tag", "caption", "bogus", "remove_background"}
    assert plan.errors["tag"].startswith("disabled: feature 'tag' is not enabled")
    assert "AI_FEATURES=quality, smart_crop" in plan.errors["caption"]
    assert plan.errors["bogus"].startswith("unsupported: unknown operation 'bogus'")
    assert plan.errors["remove_background"].startswith("unsupported: use the RemoveBackground RPC")


def test_operations_run_cheapest_first(settings_factory):
    service = make_service(settings_factory())
    plan = service.plan(["caption", "ocr", "tag", "quality", "embed", "smart_crop", "detect", "moderate"])
    assert plan.operations == ["quality", "smart_crop", "embed", "tag", "moderate", "detect", "ocr", "caption"]


def test_analyze_returns_enabled_results_and_errors_for_disabled(settings_factory):
    service = make_service(settings_factory(features=frozenset({"quality", "smart_crop"})))
    result = run(service.analyze(PHOTO, ["quality", "smart_crop", "tag", "caption", "embed"]))
    assert result.quality is not None and result.quality.score > 0
    assert result.smart_crop is not None and result.smart_crop.label == "focus"
    assert re.fullmatch(r"[0-9a-f]{16}", result.perceptual_hash)
    assert set(result.errors) == {"tag", "caption", "embed"}
    assert all(msg.startswith("disabled:") for msg in result.errors.values())
    assert result.tags == [] and result.caption == "" and result.embedding == []


def test_no_operations_still_computes_the_perceptual_hash(settings_factory):
    storage = FakeStorage({PHOTO.key: encode(textured_image())})
    service = make_service(settings_factory(), storage)
    result = run(service.analyze(PHOTO, []))
    assert len(result.perceptual_hash) == 16 and result.errors == {} and storage.reads == 1


def test_all_operations_with_models(settings_factory):
    service = make_service(settings_factory())
    result = run(service.analyze(PHOTO, list(ANALYZE_OPERATIONS), ["cat", "dog"], max_tags=1))
    assert result.errors == {}
    assert len(result.embedding) == 512 and abs(np.linalg.norm(result.embedding) - 1.0) < 1e-5
    assert result.tags == [Label("cat", 0.5)]
    assert result.caption == "A synthetic test pattern"
    assert result.ocr_text == "HELLO\nWORLD"
    assert result.moderation is not None and result.moderation.flagged is False
    assert [o.label for o in result.objects] == ["person"]
    assert service.registry.states()["clip"] == ModelState.READY


def test_clip_image_features_are_shared_by_tag_and_embed(settings_factory):
    clip = FakeClip()
    service = make_service(settings_factory(), clip=lambda s, d: clip)
    service.registry.ensure_loading("clip").result(timeout=5)
    run(service.analyze(PHOTO, ["tag", "embed"]))
    assert clip.encodes == 1


def test_detection_boxes_are_scaled_to_source_pixels(settings_factory):
    storage = FakeStorage({"big.png": encode(textured_image(2048, 1536))})
    service = make_service(settings_factory(), storage)
    result = run(service.analyze(ObjectLocation(key="big.png"), ["detect"]))
    box = result.objects[0]
    assert (box.x, box.y, box.width, box.height) == (0, 0, 1024, 768)


# ---- request validation ---------------------------------------------------------------------------
def test_request_level_failures(settings_factory):
    storage = FakeStorage({"junk.bin": b"definitely not an image", "big.png": encode(Image.new("L", (2000, 2000)))})
    service = make_service(settings_factory(max_input_pixels=1_000_000), storage)
    with pytest.raises(InvalidRequest):
        run(service.analyze(ObjectLocation(), ["quality"]))
    with pytest.raises(ObjectNotFound):
        run(service.analyze(ObjectLocation(key="missing.png"), ["quality"]))
    with pytest.raises(UnsupportedImage):
        run(service.analyze(ObjectLocation(key="junk.bin"), ["quality"]))
    with pytest.raises(ImageTooLarge):
        run(service.analyze(ObjectLocation(key="big.png"), ["quality"]))


def test_candidate_label_normalisation():
    assert normalise_labels(["  Golden   retriever ", "golden retriever", "", "Cat"]) == ["Golden retriever", "Cat"]
    with pytest.raises(InvalidRequest):
        normalise_labels(["x" * 101])
    with pytest.raises(InvalidRequest):
        normalise_labels([f"label {i}" for i in range(1001)])


# ---- model loading ----------------------------------------------------------------------------------
def test_model_still_loading_reports_model_unavailable_without_failing_other_ops(settings_factory):
    release = threading.Event()

    def slow_loader(settings, device):
        release.wait(10)
        return FakeCaption()

    service = make_service(settings_factory(), caption=slow_loader)
    try:
        started = time.monotonic()
        result = run(service.analyze(PHOTO, ["quality", "caption"], timeout=0.6))
        assert time.monotonic() - started < 3
        assert result.quality is not None
        assert result.errors["caption"].startswith("model_unavailable:")
        assert "still loading" in result.errors["caption"]
        assert service.registry.state("caption") == ModelState.LOADING
    finally:
        release.set()
    service.registry.ensure_loading("caption").result(timeout=5)
    assert run(service.analyze(PHOTO, ["caption"])).caption == "A synthetic test pattern"


def test_failed_model_load_is_reported_and_backed_off(settings_factory):
    attempts = []

    def broken_loader(settings, device):
        attempts.append(1)
        raise RuntimeError("weights download failed: 503")

    service = make_service(settings_factory(model_retry_seconds=3600), caption=broken_loader)
    first = run(service.analyze(PHOTO, ["caption", "quality"]))
    second = run(service.analyze(PHOTO, ["caption"]))
    for result in (first, second):
        assert result.errors["caption"].startswith("model_unavailable:")
        assert "503" in result.errors["caption"]
    assert first.quality is not None
    assert len(attempts) == 1  # no re-download storm within the retry window
    assert service.registry.state("caption") == ModelState.FAILED
    with pytest.raises(ModelUnavailable):
        service.registry.get("caption")


def test_operation_exception_is_isolated(settings_factory):
    class Exploding:
        def read(self, image):
            raise ValueError("bad tensor shape")

    service = make_service(settings_factory(), ocr=lambda s, d: Exploding())
    result = run(service.analyze(PHOTO, ["ocr", "quality"]))
    assert result.errors["ocr"] == "failed: ValueError: bad tensor shape"
    assert result.quality is not None


# ---- deadlines & admission --------------------------------------------------------------------------
def test_deadline_during_inference_returns_partial_results(settings_factory):
    service = make_service(settings_factory(), caption=lambda s, d: FakeCaption(delay=2.0))
    service.registry.ensure_loading("caption").result(timeout=5)
    started = time.monotonic()
    result = run(service.analyze(PHOTO, ["caption", "quality", "smart_crop"], timeout=0.8))
    assert time.monotonic() - started < 1.8
    assert result.quality is not None and result.smart_crop is not None and len(result.perceptual_hash) == 16
    assert result.errors["caption"].startswith("timeout:")
    assert result.caption == ""


def test_overload_is_rejected_immediately(settings_factory):
    service = make_service(
        settings_factory(max_concurrency=1, max_queue=0), caption=lambda s, d: FakeCaption(delay=1.0)
    )
    service.registry.ensure_loading("caption").result(timeout=5)

    async def scenario():
        first = asyncio.create_task(service.analyze(PHOTO, ["caption"]))
        await asyncio.sleep(0.2)
        with pytest.raises(Overloaded):
            await service.analyze(PHOTO, ["quality"])
        return await first

    assert run(scenario()).caption == "A synthetic test pattern"


def test_waiting_for_a_busy_slot_past_the_deadline_fails_the_rpc(settings_factory):
    service = make_service(
        settings_factory(max_concurrency=1, max_queue=4), caption=lambda s, d: FakeCaption(delay=1.5)
    )
    service.registry.ensure_loading("caption").result(timeout=5)

    async def scenario():
        first = asyncio.create_task(service.analyze(PHOTO, ["caption"]))
        await asyncio.sleep(0.2)
        with pytest.raises(DeadlineExceeded, match="inference slot"):
            await service.analyze(PHOTO, ["quality"], timeout=0.3)
        await first

    run(scenario())


# ---- remove background -------------------------------------------------------------------------------
def test_remove_background_disabled(settings_factory):
    service = make_service(settings_factory(features=frozenset({"quality"})))
    with pytest.raises(FeatureDisabled, match="remove_background"):
        run(service.remove_background(PHOTO, ObjectLocation(key="out.png")))


def test_remove_background_writes_png(settings_factory):
    storage = FakeStorage({PHOTO.key: encode(textured_image(320, 200))})
    service = make_service(settings_factory(), storage)
    result = run(service.remove_background(PHOTO, ObjectLocation(key="derived/cutout.png")))
    ref, data, content_type = storage.writes[-1]
    assert ref.key == "derived/cutout.png" and content_type == "image/png"
    png = Image.open(io.BytesIO(data))
    assert png.format == "PNG" and png.mode == "RGBA" and png.size == (320, 200)
    assert (result.width, result.height, result.size) == (320, 200, len(data))
    assert result.key == "derived/cutout.png" and result.bucket == "cloudmedia"


def test_remove_background_validates_references(settings_factory):
    service = make_service(settings_factory())
    with pytest.raises(InvalidRequest, match="output"):
        run(service.remove_background(PHOTO, ObjectLocation()))
    with pytest.raises(InvalidRequest, match="overwrite"):
        run(service.remove_background(PHOTO, ObjectLocation(bucket="cloudmedia", key=PHOTO.key)))
    with pytest.raises(InvalidRequest):
        run(service.remove_background(ObjectLocation(), ObjectLocation(key="x.png")))


def test_remove_background_model_still_loading(settings_factory):
    release = threading.Event()

    def slow(settings, device):
        release.wait(10)
        return FakeRemover()

    service = make_service(settings_factory(), rembg=slow)
    try:
        with pytest.raises(ModelUnavailable, match="still loading"):
            run(service.remove_background(PHOTO, ObjectLocation(key="o.png"), timeout=0.3))
    finally:
        release.set()


# ---- capabilities ----------------------------------------------------------------------------------
def test_capabilities_reflect_feature_flags(settings_factory):
    service = make_service(settings_factory(features=frozenset({"tag", "quality"})))
    caps = service.capabilities()
    assert [c.name for c in caps] == list(FEATURES)
    enabled = {c.name for c in caps if c.enabled}
    assert enabled == {"tag", "quality"}
    assert all(c.device == "cpu" and c.model for c in caps)
    assert {c.name: c.loaded for c in caps}["quality"] is True
    assert {c.name: c.loaded for c in caps}["tag"] is False


def test_torch_is_not_probed_when_only_cpu_features_are_enabled(settings_factory, monkeypatch):
    probed = []
    monkeypatch.setattr(
        "cloudmedia_ai.models.registry.resolve_torch_device", lambda pref: probed.append(pref) or "cuda"
    )
    cpu_only = AiService(
        settings_factory(features=frozenset({"quality", "smart_crop", "ocr"}), device="auto"), FakeStorage()
    )
    assert cpu_only.registry.device() == "cpu" and probed == []
    with_torch = AiService(settings_factory(features=frozenset({"tag"}), device="auto"), FakeStorage())
    assert with_torch.registry.device() == "cuda" and probed == ["auto"]
    assert with_torch.registry.capability_device("ocr") == "cpu"  # ONNX models stay on CPU
    cpu_only.close()
    with_torch.close()
