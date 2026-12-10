"""Process entry point: gRPC (grpc.aio, :50061) and HTTP (uvicorn/FastAPI, :8000) in ONE asyncio loop.

Why a single event loop rather than a gRPC thread + uvicorn:
  * both servers are asyncio-native (grpc.aio, uvicorn), so they share one loop with no
    cross-thread hand-off; all inference runs on bounded worker threads, so the loop only does
    I/O and never blocks - /healthz stays responsive while models are busy or downloading;
  * one owner for lifecycle: start-up failures (port in use, bad config) abort before anything
    serves; SIGTERM stops accepting gRPC calls, lets in-flight calls finish for
    AI_SHUTDOWN_GRACE_SECONDS, then stops HTTP - and the process exits non-zero if either server
    dies unexpectedly, so Docker's restart policy kicks in.
  * uvicorn normally installs its own SIGINT/SIGTERM handlers and re-raises the signal after its
    shutdown, which would kill the process before gRPC drained; ``_EmbeddedUvicorn`` disables that
    and this module owns signal handling.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import signal
import socket
import sys
from collections.abc import Iterator

from .config import ConfigError, Settings, apply_runtime_env
from .logging_setup import configure_logging

log = logging.getLogger("cloudmedia_ai")


def _uvicorn_server_class():
    import uvicorn

    class _EmbeddedUvicorn(uvicorn.Server):
        @contextlib.contextmanager
        def capture_signals(self) -> Iterator[None]:  # uvicorn >= 0.29
            yield

        def install_signal_handlers(self) -> None:  # older uvicorn releases
            return None

    return _EmbeddedUvicorn


def _bind_socket(host: str, port: int) -> socket.socket:
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.set_inheritable(True)
    return sock


def _install_signal_handlers(loop: asyncio.AbstractEventLoop, stop: asyncio.Event) -> None:
    def request_stop(signum: int) -> None:
        if stop.is_set():
            log.warning("second signal received; exiting immediately", extra={"signal": signum})
            os._exit(1)
        log.info("shutdown requested", extra={"signal": signum})
        stop.set()

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, request_stop, sig)
        except (NotImplementedError, RuntimeError, ValueError):  # Windows dev machines
            signal.signal(sig, lambda signum, _frame: loop.call_soon_threadsafe(request_stop, signum))


async def serve(settings: Settings) -> int:
    import uvicorn

    from . import metrics
    from .grpc_server import create_server
    from .http_app import create_app
    from .imaging import configure_pillow
    from .service import AiService
    from .storage import build_storage

    configure_pillow(settings.max_input_pixels)
    service = AiService(settings, build_storage(settings))
    loop = asyncio.get_running_loop()
    # Importing torch to probe CUDA takes a second or two: keep it off the event loop.
    device = await loop.run_in_executor(None, service.registry.device)
    metrics.BUILD_INFO.labels(settings.version, device).set(1)

    http_socket = _bind_socket(settings.http_host, settings.http_port)  # fail before serving anything
    grpc_server, grpc_port = create_server(service, f"{settings.grpc_host}:{settings.grpc_port}")
    await grpc_server.start()
    state = {"serving": True}

    config = uvicorn.Config(
        create_app(service, is_serving=lambda: state["serving"]),
        log_config=None,
        access_log=False,
        lifespan="off",
        server_header=False,
        timeout_graceful_shutdown=5,
    )
    http = _uvicorn_server_class()(config)

    stop = asyncio.Event()
    _install_signal_handlers(loop, stop)
    http_task = asyncio.create_task(http.serve(sockets=[http_socket]), name="http")
    grpc_task = asyncio.create_task(grpc_server.wait_for_termination(), name="grpc")
    stop_task = asyncio.create_task(stop.wait(), name="stop")
    service.preload()
    warm_up = loop.run_in_executor(None, service.warm_up)
    warm_up.add_done_callback(
        lambda f: f.cancelled() or f.exception() is None or log.warning("warm-up failed", exc_info=f.exception())
    )
    log.info(
        "AI service started",
        extra={
            "grpc_port": grpc_port,
            "http_port": settings.http_port,
            "device": device,
            "features": ",".join(sorted(settings.features)) or "none",
            "preload": ",".join(sorted(settings.preload)) or "none",
            "max_concurrency": settings.max_concurrency,
            "model_dir": settings.model_dir,
            "version": settings.version,
        },
    )

    done, _ = await asyncio.wait({http_task, grpc_task, stop_task}, return_when=asyncio.FIRST_COMPLETED)
    exit_code = 0 if stop_task in done else 1
    if exit_code:
        crashed = next(iter(done))
        error = None if crashed.cancelled() else crashed.exception()
        log.error("server task stopped unexpectedly", extra={"task": crashed.get_name(), "error": repr(error)})

    state["serving"] = False
    log.info("draining gRPC", extra={"grace_seconds": settings.grpc_grace_seconds})
    await grpc_server.stop(settings.grpc_grace_seconds)
    http.should_exit = True
    with contextlib.suppress(asyncio.TimeoutError, asyncio.CancelledError, Exception):
        await asyncio.wait_for(http_task, timeout=10)
    for task in (grpc_task, stop_task):
        task.cancel()
    service.close()
    log.info("AI service stopped", extra={"exit_code": exit_code})
    return exit_code


def main(argv: list[str] | None = None) -> int:
    try:
        settings = Settings.from_env()
    except ConfigError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    apply_runtime_env(settings)  # before torch/transformers/rembg are imported anywhere
    configure_logging(settings.log_level, settings.log_format)
    try:
        return asyncio.run(serve(settings))
    except KeyboardInterrupt:
        return 130
    except (OSError, RuntimeError) as exc:  # e.g. HTTP/gRPC port already in use
        log.error("start-up failed", extra={"error": str(exc)})
        return 1
