"""Environment-driven configuration.

All settings are read once at start-up into an immutable :class:`Settings`. Invalid values fail
fast with a single :class:`ConfigError` that lists every problem (fail closed, never guess).
"""

from __future__ import annotations

import os
import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import TypeVar

from . import __version__

# Capabilities in the order GetCapabilities reports them (matches the proto comment).
FEATURES: tuple[str, ...] = (
    "tag",
    "caption",
    "ocr",
    "detect",
    "moderate",
    "embed",
    "quality",
    "remove_background",
    "smart_crop",
)
# Operations accepted by Analyze (remove_background has its own RPC).
ANALYZE_OPERATIONS: tuple[str, ...] = tuple(f for f in FEATURES if f != "remove_background")

# Which lazily-loaded model backs each feature (None = pure numpy/Pillow, nothing to load).
FEATURE_MODEL: dict[str, str | None] = {
    "tag": "clip",
    "embed": "clip",
    "caption": "caption",
    "ocr": "ocr",
    "detect": "detect",
    "moderate": "moderate",
    "remove_background": "rembg",
    "quality": None,
    "smart_crop": None,
}

# Background-removal models with permissive licenses. `bria-rmbg` (rembg's default since 2.0.7x)
# is CC BY-NC (non-commercial) and is deliberately NOT allowed.
REMBG_MODELS: frozenset[str] = frozenset(
    {"isnet-general-use", "u2net", "u2netp", "u2net_human_seg", "birefnet-general", "birefnet-general-lite"}
)
OCR_ENGINES: frozenset[str] = frozenset({"rapidocr", "tesseract", "auto"})

_DEVICE_RE = re.compile(r"^(auto|cpu|cuda(:\d{1,2})?)$")
_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off"}

T = TypeVar("T")


class ConfigError(ValueError):
    """Raised with every configuration problem found, one per line."""

    def __init__(self, problems: list[str]) -> None:
        super().__init__("Invalid AI service configuration:\n  - " + "\n  - ".join(problems))
        self.problems = problems


@dataclass(frozen=True)
class Settings:
    version: str = __version__
    # ---- network --------------------------------------------------------------------------
    grpc_host: str = "0.0.0.0"
    grpc_port: int = 50061
    http_host: str = "0.0.0.0"
    http_port: int = 8000
    grpc_grace_seconds: float = 10.0
    # ---- features & models ------------------------------------------------------------------
    features: frozenset[str] = frozenset(FEATURES)
    preload: frozenset[str] = frozenset()
    model_dir: str = "/models"
    device: str = "auto"
    offline: bool = False
    torch_threads: int = 0
    # ---- resource bounds --------------------------------------------------------------------
    max_concurrency: int = 2
    max_queue: int = 32
    request_timeout: float = 120.0
    max_input_pixels: int = 100_000_000
    max_input_bytes: int = 256 * 1024 * 1024
    max_side: int = 1024
    ocr_max_side: int = 1024
    remove_bg_max_pixels: int = 40_000_000
    model_retry_seconds: float = 60.0
    # ---- storage ------------------------------------------------------------------------------
    local_storage_root: str | None = None
    s3_endpoint: str | None = None
    s3_access_key: str | None = None
    s3_secret_key: str | None = None
    s3_region: str = "us-east-1"
    s3_bucket: str = "cloudmedia"
    s3_allowed_buckets: frozenset[str] = frozenset()
    s3_force_path_style: bool = True
    s3_timeout: float = 30.0
    # ---- per-model knobs ----------------------------------------------------------------------
    clip_model: str = "ViT-B-32"
    clip_pretrained: str = "laion2b_s34b_b79k"
    default_max_tags: int = 10
    tag_min_score: float = 0.0
    caption_model: str = "Salesforce/blip-image-captioning-base"
    caption_max_tokens: int = 30
    caption_beams: int = 3
    moderation_model: str = "Falconsai/nsfw_image_detection"
    moderation_threshold: float = 0.7
    detect_min_score: float = 0.5
    detect_max_objects: int = 50
    ocr_engine: str = "rapidocr"
    ocr_lang: str = "eng"
    ocr_min_score: float = 0.5
    ocr_max_chars: int = 20_000
    rembg_model: str = "isnet-general-use"
    # ---- logging --------------------------------------------------------------------------------
    log_level: str = "INFO"
    log_format: str = "json"

    # ------------------------------------------------------------------------------------------
    @property
    def allowed_buckets(self) -> frozenset[str]:
        return frozenset({self.s3_bucket}) | self.s3_allowed_buckets

    def is_enabled(self, feature: str) -> bool:
        return feature in self.features

    def model_description(self, feature: str) -> str:
        """Human-readable model identifier reported by GetCapabilities."""
        if feature in ("tag", "embed"):
            return f"open_clip {self.clip_model} ({self.clip_pretrained})"
        if feature == "caption":
            return self.caption_model
        if feature == "moderate":
            return self.moderation_model
        if feature == "detect":
            return "torchvision fasterrcnn_mobilenet_v3_large_fpn (COCO_V1)"
        if feature == "ocr":
            return {
                "rapidocr": "rapidocr PP-OCR (onnxruntime)",
                "tesseract": f"tesseract ({self.ocr_lang})",
                "auto": "rapidocr PP-OCR (onnxruntime), tesseract fallback",
            }[self.ocr_engine]
        if feature == "remove_background":
            return f"rembg {self.rembg_model} (onnxruntime)"
        if feature == "quality":
            return "builtin (numpy: laplacian variance, exposure, rms contrast, immerkaer noise)"
        if feature == "smart_crop":
            return "builtin (spectral-residual saliency, gradient-energy fallback)"
        raise KeyError(feature)

    # ------------------------------------------------------------------------------------------
    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> Settings:
        env = os.environ if env is None else env
        p = _Parser(env)

        features = p.feature_set("AI_FEATURES", default="all", allowed=FEATURES)
        preload = p.feature_set("AI_PRELOAD", default="none", allowed=FEATURES)
        if features is not None and preload is not None and not preload <= features:
            p.problems.append(
                "AI_PRELOAD lists features that are not enabled in AI_FEATURES: "
                + ", ".join(sorted(preload - features))
            )

        max_side = p.integer("AI_MAX_INFERENCE_SIDE", 1024, 64, 4096)
        local_root = p.string("AI_LOCAL_STORAGE_ROOT", "")
        if local_root and not os.path.isabs(local_root):
            p.problems.append(f"AI_LOCAL_STORAGE_ROOT must be an absolute path, got {local_root!r}")

        device = p.string("AI_DEVICE", "auto").lower()
        if not _DEVICE_RE.match(device):
            p.problems.append(f"AI_DEVICE must be auto, cpu, cuda or cuda:<n>, got {device!r}")

        rembg_model = p.string("AI_REMBG_MODEL", "isnet-general-use")
        if rembg_model not in REMBG_MODELS:
            p.problems.append(
                f"AI_REMBG_MODEL={rembg_model!r} is not allowed; permissively licensed choices: "
                + ", ".join(sorted(REMBG_MODELS))
            )
        ocr_engine = p.string("AI_OCR_ENGINE", "rapidocr").lower()
        if ocr_engine not in OCR_ENGINES:
            p.problems.append(f"AI_OCR_ENGINE must be one of {sorted(OCR_ENGINES)}, got {ocr_engine!r}")

        log_format = p.string("AI_LOG_FORMAT", "json").lower()
        if log_format not in ("json", "text"):
            p.problems.append(f"AI_LOG_FORMAT must be json or text, got {log_format!r}")
        log_level = (env.get("AI_LOG_LEVEL") or env.get("LOG_LEVEL") or "info").strip().upper()
        if log_level not in ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"):
            log_level = "INFO"

        s3_bucket = p.string("S3_BUCKET", "cloudmedia")
        settings = cls(
            version=p.string("AI_VERSION", __version__),
            grpc_host=p.string("AI_GRPC_HOST", "0.0.0.0"),
            grpc_port=p.integer("AI_GRPC_PORT", 50061, 1, 65535),
            http_host=p.string("AI_HTTP_HOST", "0.0.0.0"),
            http_port=p.integer("AI_HTTP_PORT", 8000, 1, 65535),
            grpc_grace_seconds=p.number("AI_SHUTDOWN_GRACE_SECONDS", 10.0, 0.0, 600.0),
            features=features or frozenset(),
            preload=preload or frozenset(),
            model_dir=p.string("AI_MODEL_DIR", "/models"),
            device=device,
            offline=p.boolean("AI_OFFLINE", False),
            torch_threads=p.integer("AI_TORCH_THREADS", 0, 0, 256),
            max_concurrency=p.integer("AI_MAX_CONCURRENCY", 2, 1, 64),
            max_queue=p.integer("AI_MAX_QUEUE", 32, 0, 10_000),
            request_timeout=p.number("AI_REQUEST_TIMEOUT_SECONDS", 120.0, 1.0, 3600.0),
            max_input_pixels=p.integer("AI_MAX_INPUT_PIXELS", 100_000_000, 1, 1_000_000_000),
            max_input_bytes=p.integer("AI_MAX_INPUT_BYTES", 256 * 1024 * 1024, 1024, 4 * 1024**3),
            max_side=max_side,
            ocr_max_side=p.integer("AI_OCR_MAX_SIDE", max_side, 64, 4096),
            remove_bg_max_pixels=p.integer("AI_REMOVE_BG_MAX_PIXELS", 40_000_000, 10_000, 200_000_000),
            model_retry_seconds=p.number("AI_MODEL_RETRY_SECONDS", 60.0, 0.0, 86_400.0),
            local_storage_root=os.path.normpath(local_root) if local_root else None,
            s3_endpoint=p.string("S3_ENDPOINT", "") or None,
            s3_access_key=p.string("S3_ACCESS_KEY", "") or None,
            s3_secret_key=p.string("S3_SECRET_KEY", "") or None,
            s3_region=p.string("S3_REGION", "us-east-1"),
            s3_bucket=s3_bucket,
            s3_allowed_buckets=frozenset(p.csv("AI_S3_ALLOWED_BUCKETS")),
            s3_force_path_style=p.boolean("S3_FORCE_PATH_STYLE", True),
            s3_timeout=p.number("AI_S3_TIMEOUT_SECONDS", 30.0, 1.0, 600.0),
            clip_model=p.string("AI_CLIP_MODEL", "ViT-B-32"),
            clip_pretrained=p.string("AI_CLIP_PRETRAINED", "laion2b_s34b_b79k"),
            default_max_tags=p.integer("AI_DEFAULT_MAX_TAGS", 10, 1, 100),
            tag_min_score=p.number("AI_TAG_MIN_SCORE", 0.0, 0.0, 1.0),
            caption_model=p.string("AI_CAPTION_MODEL", "Salesforce/blip-image-captioning-base"),
            caption_max_tokens=p.integer("AI_CAPTION_MAX_TOKENS", 30, 5, 100),
            caption_beams=p.integer("AI_CAPTION_BEAMS", 3, 1, 8),
            moderation_model=p.string("AI_MODERATION_MODEL", "Falconsai/nsfw_image_detection"),
            moderation_threshold=p.number("AI_MODERATION_THRESHOLD", 0.7, 0.0, 1.0),
            detect_min_score=p.number("AI_DETECT_MIN_SCORE", 0.5, 0.0, 1.0),
            detect_max_objects=p.integer("AI_DETECT_MAX_OBJECTS", 50, 1, 300),
            ocr_engine=ocr_engine,
            ocr_lang=p.string("AI_OCR_LANG", "eng"),
            ocr_min_score=p.number("AI_OCR_MIN_SCORE", 0.5, 0.0, 1.0),
            ocr_max_chars=p.integer("AI_OCR_MAX_CHARS", 20_000, 100, 1_000_000),
            rembg_model=rembg_model,
            log_level=log_level,
            log_format=log_format,
        )
        if p.problems:
            raise ConfigError(p.problems)
        return settings


class _Parser:
    def __init__(self, env: Mapping[str, str]) -> None:
        self.env = env
        self.problems: list[str] = []

    def _raw(self, name: str) -> str | None:
        value = self.env.get(name)
        if value is None:
            return None
        value = value.strip()
        return value or None

    def string(self, name: str, default: str) -> str:
        raw = self._raw(name)
        return default if raw is None else raw

    def _bounded(self, name: str, default: T, lo: T, hi: T, conv: Callable[[str], T], kind: str) -> T:
        raw = self._raw(name)
        if raw is None:
            return default
        try:
            value = conv(raw)
        except ValueError:
            self.problems.append(f"{name} must be {kind}, got {raw!r}")
            return default
        if not (lo <= value <= hi):  # type: ignore[operator]
            self.problems.append(f"{name} must be between {lo} and {hi}, got {raw!r}")
            return default
        return value

    def integer(self, name: str, default: int, lo: int, hi: int) -> int:
        return self._bounded(name, default, lo, hi, lambda s: int(s.replace("_", "")), "an integer")

    def number(self, name: str, default: float, lo: float, hi: float) -> float:
        def conv(s: str) -> float:
            v = float(s)
            if v != v or v in (float("inf"), float("-inf")):
                raise ValueError(s)
            return v

        return self._bounded(name, default, lo, hi, conv, "a number")

    def boolean(self, name: str, default: bool) -> bool:
        raw = self._raw(name)
        if raw is None:
            return default
        low = raw.lower()
        if low in _TRUE:
            return True
        if low in _FALSE:
            return False
        self.problems.append(f"{name} must be a boolean (true/false), got {raw!r}")
        return default

    def csv(self, name: str) -> list[str]:
        raw = self._raw(name)
        if raw is None:
            return []
        return [part.strip() for part in raw.split(",") if part.strip()]

    def feature_set(self, name: str, default: str, allowed: Iterable[str]) -> frozenset[str] | None:
        allowed = tuple(allowed)
        raw = self._raw(name) or default
        items = [part.strip().lower().replace("-", "_") for part in raw.split(",") if part.strip()]
        if items in (["all"], ["*"]):
            return frozenset(allowed)
        if items in (["none"], [""], []):
            return frozenset()
        unknown = [i for i in items if i not in allowed]
        if unknown:
            self.problems.append(
                f"{name} contains unknown feature(s) {', '.join(unknown)}; valid: {', '.join(allowed)}, all, none"
            )
            return None
        return frozenset(items)


def apply_runtime_env(settings: Settings, environ: dict[str, str] | None = None) -> None:
    """Point every model cache at AI_MODEL_DIR and bound native thread pools.

    Must run before torch / transformers / rembg are imported. Explicit environment values win
    (``setdefault``), so operators can still override any individual cache location.
    """
    env = os.environ if environ is None else environ
    root = settings.model_dir
    env.setdefault("HF_HOME", os.path.join(root, "huggingface"))
    env.setdefault("TORCH_HOME", os.path.join(root, "torch"))
    env.setdefault("REMBG_HOME", os.path.join(root, "rembg"))
    env.setdefault("U2NET_HOME", os.path.join(root, "rembg"))
    env.setdefault("NUMBA_CACHE_DIR", os.path.join(root, ".cache", "numba"))
    env.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    env.setdefault("TOKENIZERS_PARALLELISM", "false")
    if settings.offline:
        env.setdefault("HF_HUB_OFFLINE", "1")
        env.setdefault("TRANSFORMERS_OFFLINE", "1")
    threads = effective_torch_threads(settings)
    env.setdefault("OMP_NUM_THREADS", str(threads))


def effective_torch_threads(settings: Settings) -> int:
    """Intra-op threads per inference so `max_concurrency` jobs do not oversubscribe the CPU."""
    if settings.torch_threads > 0:
        return settings.torch_threads
    cpus = _available_cpus()
    return max(1, cpus // max(1, settings.max_concurrency))


def _available_cpus() -> int:
    try:
        return len(os.sched_getaffinity(0))  # type: ignore[attr-defined]  # honours cgroup cpusets
    except (AttributeError, OSError):
        return os.cpu_count() or 1
