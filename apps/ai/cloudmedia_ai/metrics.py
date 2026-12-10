"""Prometheus metrics (default registry, exposed at GET /metrics)."""

from __future__ import annotations

from prometheus_client import CONTENT_TYPE_LATEST, REGISTRY, Counter, Gauge, Histogram, generate_latest

_LATENCY_BUCKETS = (0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 120, 300)

RPC_REQUESTS = Counter(
    "cloudmedia_ai_rpc_requests_total", "gRPC calls by method and final status code", ["method", "code"]
)
RPC_DURATION = Histogram(
    "cloudmedia_ai_rpc_duration_seconds", "gRPC call latency", ["method"], buckets=_LATENCY_BUCKETS
)
OPERATION_DURATION = Histogram(
    "cloudmedia_ai_operation_duration_seconds",
    "Time spent in one analysis operation (excludes model loading)",
    ["operation"],
    buckets=_LATENCY_BUCKETS,
)
OPERATION_ERRORS = Counter(
    "cloudmedia_ai_operation_errors_total", "Per-operation failures reported in the errors map", ["operation", "reason"]
)
INFLIGHT = Gauge("cloudmedia_ai_inflight_requests", "Admitted requests (running + queued)")
MODEL_READY = Gauge("cloudmedia_ai_model_ready", "1 when the model is loaded and serving", ["model"])
MODEL_LOAD_SECONDS = Gauge("cloudmedia_ai_model_load_seconds", "Duration of the last model load attempt", ["model"])
MODEL_LOAD_FAILURES = Counter("cloudmedia_ai_model_load_failures_total", "Failed model loads", ["model"])
FEATURE_ENABLED = Gauge("cloudmedia_ai_feature_enabled", "1 when the feature is enabled via AI_FEATURES", ["feature"])
BUILD_INFO = Gauge(
    "cloudmedia_ai_build_info", "Constant 1, labelled with version and torch device", ["version", "device"]
)


def on_model_state(model: str, state, seconds: float) -> None:
    value = getattr(state, "value", str(state))
    MODEL_READY.labels(model).set(1 if value == "ready" else 0)
    if value in ("ready", "failed"):
        MODEL_LOAD_SECONDS.labels(model).set(seconds)
    if value == "failed":
        MODEL_LOAD_FAILURES.labels(model).inc()


def render() -> tuple[bytes, str]:
    return generate_latest(REGISTRY), CONTENT_TYPE_LATEST
