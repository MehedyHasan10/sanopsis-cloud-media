"""Protocol-agnostic core: feature gating, admission control, deadlines and operation dispatch.

Execution model for one ``Analyze`` call
---------------------------------------
1. *Plan*: normalise the requested operations. Unknown, disabled or misplaced operations go
   straight into ``errors`` (``"<reason>: <message>"``); they never fail the RPC.
2. *Admit*: at most ``AI_MAX_CONCURRENCY + AI_MAX_QUEUE`` requests are admitted at once, the
   rest get ``Overloaded`` (RESOURCE_EXHAUSTED) immediately instead of piling up in memory.
3. *Kick off model loads* for the requested ML operations on the loader thread (non-blocking).
4. *Job 1* on the bounded inference pool (``AI_MAX_CONCURRENCY`` threads): read the object, decode
   it (size guard, EXIF orientation, <= working size), compute the perceptual hash, then run the
   operations whose model is already loaded (cheapest first).
5. *Wait* - without holding an inference slot - for models that are still loading, up to the
   deadline. Operations whose model is not ready by then report ``model_unavailable``.
6. *Job 2* runs the operations whose model became ready.

Deadline = min(AI_REQUEST_TIMEOUT_SECONDS, client deadline - safety margin). If it expires before
the image was decoded the RPC fails with DEADLINE_EXCEEDED. If it expires while operations run,
the response carries everything finished so far plus ``timeout`` errors for the rest; the worker
thread stops after its current operation (Python threads cannot be pre-empted).
"""

from __future__ import annotations

import asyncio
import concurrent.futures as cf
import contextlib
import io
import logging
import threading
import time
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field, replace

from PIL import Image

from . import metrics
from .config import ANALYZE_OPERATIONS, FEATURE_MODEL, FEATURES, Settings
from .errors import (
    AiError,
    DeadlineExceeded,
    FeatureDisabled,
    InvalidRequest,
    ModelUnavailable,
    OperationFailed,
    Overloaded,
    UnsupportedOperation,
)
from .imaging import DecodedImage, bound_image, decode_image
from .models.registry import CPU_ONLY_MODELS, ModelRegistry, ModelState
from .ops.quality import assess_quality
from .ops.smart_crop import focal_box
from .phash import phash_hex
from .results import AnalysisResult, Box, CapabilityInfo, RemoveBackgroundResult
from .storage import ObjectLocation, Storage

log = logging.getLogger(__name__)

# Cheapest first, so a deadline cuts the expensive operations rather than the cheap ones.
OPERATION_COST_ORDER: tuple[str, ...] = (
    "quality",
    "smart_crop",
    "embed",
    "tag",
    "moderate",
    "detect",
    "ocr",
    "caption",
)
MAX_CANDIDATE_LABELS = 1000
MAX_LABEL_LENGTH = 100
MAX_TAGS_LIMIT = 100


@dataclass
class AnalyzePlan:
    operations: list[str]
    errors: dict[str, str]


@dataclass
class _Job:
    ref: ObjectLocation
    operations: list[str]
    labels: list[str]
    top_k: int
    result: AnalysisResult = field(default_factory=AnalysisResult)
    lock: threading.Lock = field(default_factory=threading.Lock)
    cancelled: threading.Event = field(default_factory=threading.Event)
    started: bool = False
    image: DecodedImage | None = None
    views: dict[int, Image.Image] = field(default_factory=dict)
    clip_features: object = None
    done: set[str] = field(default_factory=set)

    # ---- result mutation (thread-safe, ignored once the request has been answered) -------------
    def record(self, operation: str, **values) -> None:
        with self.lock:
            if self.cancelled.is_set():
                return
            for name, value in values.items():
                setattr(self.result, name, value)
            self.done.add(operation)

    def fail(self, operation: str, error: AiError) -> None:
        with self.lock:
            if operation not in self.done and operation not in self.result.errors:
                self.result.errors[operation] = error.detail()
        metrics.OPERATION_ERRORS.labels(operation, error.reason).inc()

    def fail_unfinished(self, operations: Iterable[str], error: AiError) -> None:
        for op in operations:
            if op not in self.done:
                self.fail(op, error)

    def snapshot(self) -> AnalysisResult:
        with self.lock:
            r = self.result
            return replace(
                r,
                tags=list(r.tags),
                objects=list(r.objects),
                embedding=list(r.embedding),
                errors=dict(r.errors),
            )

    def view(self, max_side: int) -> Image.Image:
        assert self.image is not None
        cached = self.views.get(max_side)
        if cached is None:
            cached = bound_image(self.image.image, max_side=max_side)
            self.views[max_side] = cached
        return cached


class AiService:
    def __init__(self, settings: Settings, storage: Storage, registry: ModelRegistry | None = None) -> None:
        self.settings = settings
        self.storage = storage
        if registry is None:
            # Without any torch-backed feature enabled there is no reason to import torch (~300 MB)
            # just to report a device: pin the registry to cpu.
            needs_torch = any(FEATURE_MODEL[f] not in (None, *CPU_ONLY_MODELS) for f in settings.features)
            registry = ModelRegistry(
                settings,
                on_state_change=metrics.on_model_state,
                device_resolver=None if needs_torch else (lambda _preference: "cpu"),
            )
        self.registry = registry
        self._pool = cf.ThreadPoolExecutor(max_workers=settings.max_concurrency, thread_name_prefix="inference")
        self._inflight = 0
        self.started_at = time.time()
        for feature in FEATURES:
            metrics.FEATURE_ENABLED.labels(feature).set(1 if settings.is_enabled(feature) else 0)

    # ---- capabilities ----------------------------------------------------------------------------
    def capabilities(self) -> list[CapabilityInfo]:
        states = self.registry.states()
        out = []
        for feature in FEATURES:
            key = FEATURE_MODEL[feature]
            state = states.get(key, ModelState.READY) if key else ModelState.READY
            out.append(
                CapabilityInfo(
                    name=feature,
                    enabled=self.settings.is_enabled(feature),
                    model=self.settings.model_description(feature),
                    device=self.registry.capability_device(key),
                    loaded=state == ModelState.READY,
                    state=state.value,
                )
            )
        return out

    def preload(self) -> None:
        for feature in sorted(self.settings.preload):
            key = FEATURE_MODEL.get(feature)
            if key and self.settings.is_enabled(feature):
                self.registry.ensure_loading(key)

    def warm_up(self) -> None:
        """Pay one-off import/initialisation costs (Pillow plugins, imagehash/scipy, numpy FFT)
        at start-up instead of on the first request. Runs on a background thread."""
        started = time.perf_counter()
        sample = Image.new("RGB", (64, 48), (120, 90, 60))
        sample.paste((200, 40, 40), (20, 10, 40, 30))
        buffer = io.BytesIO()
        sample.save(buffer, "JPEG")
        decoded = decode_image(buffer.getvalue(), max_pixels=self.settings.max_input_pixels, max_side=64)
        phash_hex(decoded.image)
        assess_quality(decoded.image, 64, 48)
        focal_box(decoded.image, 64, 48)
        log.info("warm-up complete", extra={"seconds": round(time.perf_counter() - started, 2)})

    def close(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)
        self.registry.close()

    # ---- planning ----------------------------------------------------------------------------------
    def plan(self, operations: Sequence[str]) -> AnalyzePlan:
        runnable: list[str] = []
        errors: dict[str, str] = {}
        seen: set[str] = set()
        for raw in operations:
            op = (raw or "").strip().lower()
            if not op or op in seen:
                continue
            seen.add(op)
            if op == "perceptual_hash":
                continue  # always computed
            if op == "remove_background":
                errors[op] = UnsupportedOperation("use the RemoveBackground RPC for background removal").detail()
            elif op not in ANALYZE_OPERATIONS:
                errors[op] = UnsupportedOperation(
                    f"unknown operation '{op}'; supported: {', '.join(ANALYZE_OPERATIONS)}"
                ).detail()
            elif not self.settings.is_enabled(op):
                errors[op] = FeatureDisabled(self._disabled_text(op)).detail()
            else:
                runnable.append(op)
        runnable.sort(key=OPERATION_COST_ORDER.index)
        for op, message in errors.items():
            metrics.OPERATION_ERRORS.labels(op if op in FEATURES else "unknown", message.split(":", 1)[0]).inc()
        return AnalyzePlan(operations=runnable, errors=errors)

    def _disabled_text(self, feature: str) -> str:
        enabled = ", ".join(f for f in FEATURES if self.settings.is_enabled(f)) or "none"
        return f"feature '{feature}' is not enabled on this AI service (AI_FEATURES={enabled})"

    # ---- admission ----------------------------------------------------------------------------------
    @contextlib.contextmanager
    def _admit(self) -> Iterator[None]:
        limit = self.settings.max_concurrency + self.settings.max_queue
        if self._inflight >= limit:
            raise Overloaded(
                f"{self._inflight} requests already admitted (AI_MAX_CONCURRENCY + AI_MAX_QUEUE = {limit}); retry later"
            )
        self._inflight += 1
        metrics.INFLIGHT.inc()
        try:
            yield
        finally:
            self._inflight -= 1
            metrics.INFLIGHT.dec()

    # ---- Analyze -------------------------------------------------------------------------------------
    async def analyze(
        self,
        ref: ObjectLocation,
        operations: Sequence[str],
        candidate_labels: Sequence[str] = (),
        max_tags: int = 0,
        *,
        timeout: float | None = None,
    ) -> AnalysisResult:
        loop = asyncio.get_running_loop()
        timeout = self.settings.request_timeout if timeout is None else min(timeout, self.settings.request_timeout)
        deadline = loop.time() + max(0.0, timeout)

        if ref.is_empty:
            raise InvalidRequest("image reference needs a key or a local_path")
        plan = self.plan(operations)
        labels = normalise_labels(candidate_labels)
        top_k = self.settings.default_max_tags if max_tags <= 0 else min(max_tags, MAX_TAGS_LIMIT)
        job = _Job(ref=ref, operations=plan.operations, labels=labels, top_k=top_k)
        job.result.errors.update(plan.errors)

        with self._admit():
            futures = {
                key: self.registry.ensure_loading(key)
                for key in {FEATURE_MODEL[op] for op in plan.operations}
                if key is not None
            }
            ready = [op for op in plan.operations if FEATURE_MODEL[op] is None or futures[FEATURE_MODEL[op]].done()]
            pending = [op for op in plan.operations if op not in ready]

            await self._run_job(job, ready, deadline, first=True)

            if pending and not job.cancelled.is_set():
                waiting = {_consume_later(asyncio.wrap_future(futures[FEATURE_MODEL[op]])) for op in pending}
                remaining = deadline - loop.time()
                if remaining > 0:
                    await asyncio.wait(waiting, timeout=remaining)
                now_ready = [op for op in pending if futures[FEATURE_MODEL[op]].done()]
                for op in pending:
                    if op not in now_ready:
                        job.fail(
                            op,
                            ModelUnavailable(
                                f"model for '{op}' is still loading (first use downloads the weights); retry later"
                            ),
                        )
                if now_ready:
                    await self._run_job(job, now_ready, deadline, first=False)
            return job.snapshot()

    async def _run_job(self, job: _Job, operations: list[str], deadline: float, *, first: bool) -> None:
        loop = asyncio.get_running_loop()
        remaining = deadline - loop.time()
        if remaining <= 0:
            if first:
                raise DeadlineExceeded("request deadline expired before processing started")
            job.fail_unfinished(operations, DeadlineExceeded("request deadline expired before the operation started"))
            return
        cfut = self._pool.submit(self._work, job, operations, first, deadline)
        afut = asyncio.wrap_future(cfut)
        done, _ = await asyncio.wait({afut}, timeout=remaining)
        if afut in done:
            exc = afut.exception()
            if exc is not None:
                raise exc
            return

        job.cancelled.set()
        _consume_later(afut)
        if cfut.cancel() or not job.started:
            if first:
                raise DeadlineExceeded(
                    "timed out waiting for a free inference slot (all AI_MAX_CONCURRENCY workers busy)"
                )
            job.fail_unfinished(operations, DeadlineExceeded("timed out waiting for a free inference slot"))
            return
        if first and job.image is None:
            raise DeadlineExceeded("timed out while reading or decoding the image")
        job.fail_unfinished(
            operations,
            DeadlineExceeded(f"operation did not finish before the request deadline ({self._timeout_hint()})"),
        )

    def _timeout_hint(self) -> str:
        return f"AI_REQUEST_TIMEOUT_SECONDS={self.settings.request_timeout:g} or the client deadline"

    def _work(self, job: _Job, operations: list[str], first: bool, deadline: float) -> None:
        """Runs on an inference thread."""
        job.started = True
        s = self.settings
        if first:
            data = self.storage.read(job.ref, s.max_input_bytes)
            side = max(s.max_side, s.ocr_max_side if "ocr" in job.operations else 0)
            job.image = decode_image(data, max_pixels=s.max_input_pixels, max_side=side)
            del data
            if not job.cancelled.is_set():
                digest = phash_hex(job.view(s.max_side))
                with job.lock:
                    job.result.perceptual_hash = digest

        for index, op in enumerate(operations):
            if job.cancelled.is_set():
                return
            if time.monotonic() >= deadline:
                job.fail_unfinished(operations[index:], DeadlineExceeded("request deadline expired"))
                return
            started = time.perf_counter()
            try:
                self._run_operation(job, op)
            except AiError as exc:
                job.fail(op, exc)
            except Exception as exc:  # a model bug must not fail the other operations
                log.exception("operation failed", extra={"operation": op})
                job.fail(op, OperationFailed(f"{type(exc).__name__}: {exc}"))
            else:
                metrics.OPERATION_DURATION.labels(op).observe(time.perf_counter() - started)

    def _run_operation(self, job: _Job, op: str) -> None:
        s = self.settings
        assert job.image is not None
        source_w, source_h = job.image.source_width, job.image.source_height
        image = job.view(s.max_side)

        if op == "quality":
            job.record(op, quality=assess_quality(image, source_w, source_h))
        elif op == "smart_crop":
            job.record(op, smart_crop=focal_box(image, source_w, source_h))
        elif op in ("embed", "tag"):
            clip = self.registry.get("clip")
            if job.clip_features is None:
                job.clip_features = clip.encode_image(image)
            if op == "embed":
                job.record(op, embedding=[float(v) for v in job.clip_features])
            else:
                job.record(op, tags=clip.rank(job.clip_features, job.labels or None, job.top_k, s.tag_min_score))
        elif op == "caption":
            job.record(op, caption=self.registry.get("caption").caption(image))
        elif op == "ocr":
            job.record(op, ocr_text=self.registry.get("ocr").read(job.view(s.ocr_max_side)))
        elif op == "moderate":
            job.record(op, moderation=self.registry.get("moderate").classify(image))
        elif op == "detect":
            detections = self.registry.get("detect").detect(image)
            sx, sy = source_w / image.width, source_h / image.height
            job.record(op, objects=[_scale_detection(d, sx, sy, source_w, source_h) for d in detections])
        else:  # pragma: no cover - plan() filters unknown operations
            raise UnsupportedOperation(f"unknown operation '{op}'")

    # ---- RemoveBackground -------------------------------------------------------------------------------
    async def remove_background(
        self, source: ObjectLocation, output: ObjectLocation, *, timeout: float | None = None
    ) -> RemoveBackgroundResult:
        if not self.settings.is_enabled("remove_background"):
            raise FeatureDisabled(self._disabled_text("remove_background"))
        if source.is_empty:
            raise InvalidRequest("image reference needs a key or a local_path")
        if output.is_empty:
            raise InvalidRequest("output reference needs a key or a local_path")
        if _same_object(source, output, self.settings.s3_bucket):
            raise InvalidRequest("output must not overwrite the source image")

        loop = asyncio.get_running_loop()
        timeout = self.settings.request_timeout if timeout is None else min(timeout, self.settings.request_timeout)
        deadline = loop.time() + max(0.0, timeout)
        with self._admit():
            future = self.registry.ensure_loading("rembg")
            if not future.done():
                waiter = _consume_later(asyncio.wrap_future(future))
                await asyncio.wait({waiter}, timeout=max(0.0, deadline - loop.time()))
            self.registry.get("rembg")  # raises ModelUnavailable while loading / after a failure

            cancelled = threading.Event()
            cfut = self._pool.submit(self._remove_background_work, source, output, cancelled)
            afut = asyncio.wrap_future(cfut)
            done, _ = await asyncio.wait({afut}, timeout=max(0.0, deadline - loop.time()))
            if afut not in done:
                cancelled.set()
                cfut.cancel()
                _consume_later(afut)
                raise DeadlineExceeded(f"background removal did not finish in time ({self._timeout_hint()})")
            return afut.result()

    def _remove_background_work(
        self, source: ObjectLocation, output: ObjectLocation, cancelled: threading.Event
    ) -> RemoveBackgroundResult:
        s = self.settings
        started = time.perf_counter()
        remover = self.registry.get("rembg")
        data = self.storage.read(source, s.max_input_bytes)
        decoded = decode_image(
            data, max_pixels=s.max_input_pixels, max_output_pixels=s.remove_bg_max_pixels, keep_alpha=True
        )
        del data
        cutout = remover.remove(decoded.image)
        buffer = io.BytesIO()
        save_args = {"format": "PNG", "compress_level": 6}
        if decoded.icc_profile:
            save_args["icc_profile"] = decoded.icc_profile
        cutout.save(buffer, **save_args)
        png = buffer.getvalue()
        if cancelled.is_set():
            raise DeadlineExceeded("request was abandoned before the output was written")
        written = self.storage.write(output, png, "image/png")
        metrics.OPERATION_DURATION.labels("remove_background").observe(time.perf_counter() - started)
        return RemoveBackgroundResult(
            bucket=written.bucket or (s.s3_bucket if written.key else ""),
            key=written.key,
            local_path=written.local_path,
            size=len(png),
            width=cutout.width,
            height=cutout.height,
        )


# ---- helpers -------------------------------------------------------------------------------------------
def normalise_labels(labels: Sequence[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in labels:
        label = " ".join((raw or "").split())
        if not label:
            continue
        if len(label) > MAX_LABEL_LENGTH:
            raise InvalidRequest(f"candidate label longer than {MAX_LABEL_LENGTH} characters")
        key = label.lower()
        if key not in seen:
            seen.add(key)
            out.append(label)
    if len(out) > MAX_CANDIDATE_LABELS:
        raise InvalidRequest(f"at most {MAX_CANDIDATE_LABELS} candidate_labels are allowed")
    return out


def _scale_detection(d, sx: float, sy: float, width: int, height: int) -> Box:
    x0 = min(max(0, round(d.x0 * sx)), width)
    y0 = min(max(0, round(d.y0 * sy)), height)
    x1 = min(max(0, round(d.x1 * sx)), width)
    y1 = min(max(0, round(d.y1 * sy)), height)
    return Box(label=d.label, score=round(float(d.score), 4), x=x0, y=y0, width=max(1, x1 - x0), height=max(1, y1 - y0))


def _same_object(a: ObjectLocation, b: ObjectLocation, default_bucket: str) -> bool:
    if a.local_path and b.local_path:
        return a.local_path == b.local_path
    if a.key and b.key and not a.local_path and not b.local_path:
        return (a.bucket or default_bucket) == (b.bucket or default_bucket) and a.key == b.key
    return False


def _consume_later(fut: asyncio.Future) -> asyncio.Future:
    """Retrieve a late exception so asyncio does not log 'exception was never retrieved'."""

    def _consume(f: asyncio.Future) -> None:
        if not f.cancelled():
            f.exception()

    fut.add_done_callback(_consume)
    return fut
