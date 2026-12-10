"""gRPC adapter: ``cloudmedia.ai.v1.AiService`` on grpc.aio, backed by :class:`AiService`."""

from __future__ import annotations

import logging
import time
from collections.abc import Awaitable, Callable
from typing import TypeVar

import grpc

from . import metrics
from .config import Settings
from .errors import AiError
from .results import AnalysisResult, Box, CapabilityInfo
from .service import AiService
from .storage import ObjectLocation

try:
    from ._proto import ai_pb2, ai_pb2_grpc
except ImportError as exc:  # pragma: no cover - only when stubs were not generated
    raise ImportError("gRPC stubs are missing: run `python scripts/gen_proto.py` in apps/ai") from exc

log = logging.getLogger(__name__)
T = TypeVar("T")

#: Seconds kept in reserve so the server answers (with partial results) before the client's
#: own deadline fires and discards them.
CLIENT_DEADLINE_MARGIN = 0.5
MAX_REQUEST_BYTES = 4 * 1024 * 1024
MAX_RESPONSE_BYTES = 16 * 1024 * 1024


def to_location(ref: ai_pb2.ObjectRef) -> ObjectLocation:
    return ObjectLocation(bucket=ref.bucket, key=ref.key, local_path=ref.local_path)


def to_box(box: Box) -> ai_pb2.BoundingBox:
    return ai_pb2.BoundingBox(label=box.label, score=box.score, x=box.x, y=box.y, width=box.width, height=box.height)


def to_analyze_response(result: AnalysisResult) -> ai_pb2.AnalyzeResponse:
    response = ai_pb2.AnalyzeResponse(
        tags=[ai_pb2.Label(name=t.name, score=t.score) for t in result.tags],
        caption=result.caption,
        ocr_text=result.ocr_text,
        objects=[to_box(b) for b in result.objects],
        embedding=result.embedding,
        perceptual_hash=result.perceptual_hash,
        errors=result.errors,
    )
    if result.moderation is not None:
        response.moderation.CopyFrom(
            ai_pb2.Moderation(
                flagged=result.moderation.flagged,
                labels=[ai_pb2.Label(name=m.name, score=m.score) for m in result.moderation.labels],
            )
        )
    if result.quality is not None:
        q = result.quality
        response.quality.CopyFrom(
            ai_pb2.Quality(
                score=q.score,
                sharpness=q.sharpness,
                brightness=q.brightness,
                contrast=q.contrast,
                noise=q.noise,
                issues=q.issues,
            )
        )
    if result.smart_crop is not None:
        response.smart_crop.CopyFrom(to_box(result.smart_crop))
    return response


def to_capabilities_response(caps: list[CapabilityInfo], version: str) -> ai_pb2.GetCapabilitiesResponse:
    return ai_pb2.GetCapabilitiesResponse(
        capabilities=[ai_pb2.Capability(name=c.name, enabled=c.enabled, model=c.model, device=c.device) for c in caps],
        version=version,
    )


class AiServicer(ai_pb2_grpc.AiServiceServicer):
    def __init__(self, service: AiService) -> None:
        self.service = service
        self.settings: Settings = service.settings

    def _timeout(self, context: grpc.aio.ServicerContext) -> float:
        timeout = self.settings.request_timeout
        remaining = context.time_remaining()
        if remaining is not None:
            timeout = min(timeout, max(0.0, remaining - CLIENT_DEADLINE_MARGIN))
        return timeout

    async def _call(self, method: str, context: grpc.aio.ServicerContext, handler: Callable[[], Awaitable[T]]) -> T:
        started = time.perf_counter()
        code = grpc.StatusCode.OK
        try:
            return await handler()
        except AiError as exc:
            code = grpc.StatusCode[exc.grpc_status]
            log.info("rpc failed", extra={"method": method, "code": code.name, "detail": exc.detail()})
            await context.abort(code, exc.detail())
            raise  # unreachable: abort() raises
        except grpc.aio.AbortError:
            raise
        except Exception:
            code = grpc.StatusCode.INTERNAL
            log.exception("rpc crashed", extra={"method": method})
            await context.abort(code, "failed: internal error (see AI service logs)")
            raise
        finally:
            metrics.RPC_REQUESTS.labels(method, code.name).inc()
            metrics.RPC_DURATION.labels(method).observe(time.perf_counter() - started)

    async def GetCapabilities(self, request, context):
        async def handler():
            return to_capabilities_response(self.service.capabilities(), self.settings.version)

        return await self._call("GetCapabilities", context, handler)

    async def Analyze(self, request, context):
        async def handler():
            result = await self.service.analyze(
                to_location(request.image),
                list(request.operations),
                list(request.candidate_labels),
                int(request.max_tags),
                timeout=self._timeout(context),
            )
            return to_analyze_response(result)

        return await self._call("Analyze", context, handler)

    async def RemoveBackground(self, request, context):
        async def handler():
            result = await self.service.remove_background(
                to_location(request.image), to_location(request.output), timeout=self._timeout(context)
            )
            return ai_pb2.RemoveBackgroundResponse(
                output=ai_pb2.ObjectRef(bucket=result.bucket, key=result.key, local_path=result.local_path),
                size=result.size,
                width=result.width,
                height=result.height,
            )

        return await self._call("RemoveBackground", context, handler)


def create_server(service: AiService, address: str) -> tuple[grpc.aio.Server, int]:
    """Build (not start) the grpc.aio server; returns it with the bound port."""
    server = grpc.aio.server(
        options=[
            ("grpc.max_receive_message_length", MAX_REQUEST_BYTES),
            ("grpc.max_send_message_length", MAX_RESPONSE_BYTES),
            ("grpc.so_reuseport", 0),
            ("grpc.keepalive_time_ms", 60_000),
            ("grpc.keepalive_timeout_ms", 20_000),
            ("grpc.http2.min_ping_interval_without_data_ms", 30_000),
            ("grpc.keepalive_permit_without_calls", 1),
        ],
    )
    ai_pb2_grpc.add_AiServiceServicer_to_server(AiServicer(service), server)
    port = server.add_insecure_port(address)
    if port == 0:
        raise RuntimeError(f"could not bind gRPC to {address}")
    return server, port
