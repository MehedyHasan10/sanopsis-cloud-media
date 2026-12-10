"""Lazy model registry.

* Models load on first use (or at start-up for features in ``AI_PRELOAD``) on a dedicated
  single-thread loader pool, so a multi-minute first download never occupies an inference slot
  and two large downloads never run at once.
* A failed load is remembered and retried after ``AI_MODEL_RETRY_SECONDS``; callers get
  ``ModelUnavailable`` immediately in between instead of re-triggering a download per request.
* The torch device is resolved once: ``AI_DEVICE=auto`` -> ``cuda`` when
  ``torch.cuda.is_available()`` else ``cpu``. ONNX models (OCR, background removal) always run on
  the CPU build of onnxruntime.
"""

from __future__ import annotations

import concurrent.futures as cf
import enum
import importlib
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from ..config import Settings
from ..errors import ModelUnavailable

log = logging.getLogger(__name__)

Loader = Callable[[Settings, str], Any]

# key -> "module:function" (imported lazily so the package imports without torch installed)
DEFAULT_LOADERS: dict[str, str] = {
    "clip": "cloudmedia_ai.models.clip:load",
    "caption": "cloudmedia_ai.models.caption:load",
    "ocr": "cloudmedia_ai.models.ocr:load",
    "detect": "cloudmedia_ai.models.detect:load",
    "moderate": "cloudmedia_ai.models.moderate:load",
    "rembg": "cloudmedia_ai.models.background:load",
}
# Models that run on onnxruntime CPU regardless of AI_DEVICE.
CPU_ONLY_MODELS = frozenset({"ocr", "rembg"})


class ModelState(enum.StrEnum):
    NOT_LOADED = "not_loaded"
    LOADING = "loading"
    READY = "ready"
    FAILED = "failed"


@dataclass
class _Entry:
    state: ModelState = ModelState.NOT_LOADED
    future: cf.Future | None = None
    model: Any = None
    error: str = ""
    failed_at: float = 0.0
    load_seconds: float = 0.0


class ModelRegistry:
    def __init__(
        self,
        settings: Settings,
        loaders: dict[str, Loader | str] | None = None,
        *,
        device_resolver: Callable[[str], str] | None = None,
        on_state_change: Callable[[str, ModelState, float], None] | None = None,
    ) -> None:
        self.settings = settings
        self._loaders: dict[str, Loader | str] = dict(DEFAULT_LOADERS if loaders is None else loaders)
        self._entries: dict[str, _Entry] = {key: _Entry() for key in self._loaders}
        self._lock = threading.Lock()
        self._pool = cf.ThreadPoolExecutor(max_workers=1, thread_name_prefix="model-loader")
        self._device: str | None = None
        self._device_resolver = device_resolver or resolve_torch_device
        self._on_state_change = on_state_change

    # ---- device ---------------------------------------------------------------------------
    def device(self) -> str:
        if self._device is None:
            self._device = self._device_resolver(self.settings.device)
        return self._device

    def model_device(self, key: str | None) -> str:
        """Torch device string handed to the loader (``cpu``, ``cuda`` or ``cuda:N``)."""
        if key is None or key in CPU_ONLY_MODELS:
            return "cpu"
        device = self.device()
        return device if device.startswith("cuda") else "cpu"

    def capability_device(self, key: str | None) -> str:
        """``cpu`` | ``cuda`` as reported by GetCapabilities."""
        return "cuda" if self.model_device(key).startswith("cuda") else "cpu"

    # ---- loading --------------------------------------------------------------------------
    def ensure_loading(self, key: str) -> cf.Future:
        """Start loading ``key`` if needed; returns a future resolved with the model or an error."""
        with self._lock:
            entry = self._entries[key]
            if entry.state in (ModelState.READY, ModelState.LOADING) and entry.future is not None:
                return entry.future
            if (
                entry.state == ModelState.FAILED
                and entry.future is not None
                and time.monotonic() - entry.failed_at < self.settings.model_retry_seconds
            ):
                return entry.future
            entry.state = ModelState.LOADING
            entry.error = ""
            entry.future = self._pool.submit(self._load, key)
            self._notify(key, ModelState.LOADING, 0.0)
            return entry.future

    def _load(self, key: str) -> Any:
        started = time.monotonic()
        try:
            loader = self._resolve_loader(self._loaders[key])
            device = self.model_device(key)
            log.info("loading model", extra={"model": key, "device": device})
            model = loader(self.settings, device)
        except Exception as exc:
            elapsed = time.monotonic() - started
            with self._lock:
                entry = self._entries[key]
                entry.state = ModelState.FAILED
                entry.error = f"{type(exc).__name__}: {exc}"
                entry.failed_at = time.monotonic()
            log.error("model failed to load", extra={"model": key, "error": str(exc), "seconds": round(elapsed, 2)})
            self._notify(key, ModelState.FAILED, elapsed)
            raise ModelUnavailable(f"failed to load model {key!r}: {type(exc).__name__}: {exc}") from exc
        elapsed = time.monotonic() - started
        with self._lock:
            entry = self._entries[key]
            entry.state = ModelState.READY
            entry.model = model
            entry.load_seconds = elapsed
        log.info("model ready", extra={"model": key, "seconds": round(elapsed, 2)})
        self._notify(key, ModelState.READY, elapsed)
        return model

    @staticmethod
    def _resolve_loader(spec: Loader | str) -> Loader:
        if callable(spec):
            return spec
        module_name, _, attr = spec.partition(":")
        return getattr(importlib.import_module(module_name), attr)

    def _notify(self, key: str, state: ModelState, seconds: float) -> None:
        if self._on_state_change is not None:
            try:
                self._on_state_change(key, state, seconds)
            except Exception:  # metrics must never break loading
                log.debug("state-change hook failed", exc_info=True)

    # ---- queries ----------------------------------------------------------------------------
    def get(self, key: str) -> Any:
        """Return a READY model or raise ModelUnavailable (never blocks)."""
        with self._lock:
            entry = self._entries[key]
            if entry.state == ModelState.READY:
                return entry.model
            state, error = entry.state, entry.error
        if state == ModelState.FAILED:
            raise ModelUnavailable(f"model {key!r} failed to load: {error}")
        raise ModelUnavailable(f"model {key!r} is still loading (first use downloads the weights); retry later")

    def state(self, key: str) -> ModelState:
        with self._lock:
            return self._entries[key].state

    def is_ready(self, key: str) -> bool:
        return self.state(key) == ModelState.READY

    def states(self) -> dict[str, ModelState]:
        with self._lock:
            return {key: entry.state for key, entry in self._entries.items()}

    def close(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)


def resolve_torch_device(preference: str) -> str:
    if preference == "cpu":
        return "cpu"
    try:
        import torch
    except ImportError:
        if preference != "auto":
            log.warning("AI_DEVICE=%s requested but torch is not installed; using cpu", preference)
        return "cpu"
    try:
        available = bool(torch.cuda.is_available())
    except Exception:
        available = False
    if preference == "auto":
        return "cuda" if available else "cpu"
    if available:
        return preference  # cuda or cuda:N
    log.warning("AI_DEVICE=%s requested but CUDA is not available; falling back to cpu", preference)
    return "cpu"
