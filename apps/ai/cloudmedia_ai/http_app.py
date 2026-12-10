"""FastAPI side-car on :8000 - health, capabilities and Prometheus metrics. Internal only;
inference is exposed exclusively over gRPC."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import asdict

from fastapi import FastAPI, Response
from fastapi.responses import JSONResponse

from . import metrics
from .service import AiService


def create_app(service: AiService, is_serving: Callable[[], bool] = lambda: True) -> FastAPI:
    app = FastAPI(
        title="CloudMedia AI", version=service.settings.version, docs_url=None, redoc_url=None, openapi_url=None
    )

    @app.get("/healthz")
    async def healthz() -> JSONResponse:
        serving = is_serving()
        body = {
            "status": "ok" if serving else "starting",
            "version": service.settings.version,
            "grpc": "serving" if serving else "not_serving",
            "uptime_seconds": round(time.time() - service.started_at, 1),
        }
        return JSONResponse(body, status_code=200 if serving else 503)

    @app.get("/capabilities")
    async def capabilities() -> dict:
        return {
            "version": service.settings.version,
            "device": service.registry.capability_device("clip"),
            "capabilities": [asdict(c) for c in service.capabilities()],
        }

    @app.get("/metrics")
    async def prometheus() -> Response:
        body, content_type = metrics.render()
        return Response(content=body, media_type=content_type)

    return app
