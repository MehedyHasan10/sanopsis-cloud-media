"""gRPC servicer tests: a direct call with a fake context, and real calls over an in-process
grpc.aio server (ephemeral port) with a fake storage reader. No torch required."""

from __future__ import annotations

import asyncio

import pytest

grpc = pytest.importorskip("grpc")
pytest.importorskip("cloudmedia_ai._proto.ai_pb2", reason="run scripts/gen_proto.py first")

from cloudmedia_ai._proto import ai_pb2, ai_pb2_grpc  # noqa: E402
from cloudmedia_ai.grpc_server import AiServicer, create_server  # noqa: E402
from cloudmedia_ai.storage import LocalFileStorage, RoutingStorage  # noqa: E402

from .conftest import FakeStorage, encode, textured_image  # noqa: E402
from .test_service import FakeCaption, make_service  # noqa: E402

KEY = "images/photo.png"


class Aborted(Exception):
    def __init__(self, code, details):
        super().__init__(f"{code}: {details}")
        self.code, self.details = code, details


class FakeContext:
    def __init__(self, remaining=None):
        self.remaining = remaining

    def time_remaining(self):
        return self.remaining

    async def abort(self, code, details=""):
        raise Aborted(code, details)


def _analyze_request(*operations, key=KEY, **kwargs):
    return ai_pb2.AnalyzeRequest(image=ai_pb2.ObjectRef(key=key), operations=list(operations), **kwargs)


def test_servicer_reports_disabled_features_in_errors_map(settings_factory):
    storage = FakeStorage({KEY: encode(textured_image())})
    service = make_service(settings_factory(features=frozenset({"quality", "smart_crop"})), storage)
    servicer = AiServicer(service)

    response = asyncio.run(servicer.Analyze(_analyze_request("tag", "caption", "ocr", "quality"), FakeContext()))

    assert dict(response.errors).keys() == {"tag", "caption", "ocr"}
    for message in response.errors.values():
        assert message.startswith("disabled: ")
    assert response.HasField("quality") and response.quality.score > 0
    assert not response.HasField("moderation") and not response.HasField("smart_crop")
    assert len(response.perceptual_hash) == 16
    assert storage.reads == 1


def test_servicer_maps_errors_to_status_codes(settings_factory):
    service = make_service(settings_factory(features=frozenset({"quality"})), FakeStorage({}))
    servicer = AiServicer(service)
    with pytest.raises(Aborted) as missing:
        asyncio.run(servicer.Analyze(_analyze_request("quality"), FakeContext()))
    assert missing.value.code == grpc.StatusCode.NOT_FOUND and missing.value.details.startswith("not_found: ")

    request = ai_pb2.RemoveBackgroundRequest(image=ai_pb2.ObjectRef(key=KEY), output=ai_pb2.ObjectRef(key="o.png"))
    with pytest.raises(Aborted) as disabled:
        asyncio.run(servicer.RemoveBackground(request, FakeContext()))
    assert disabled.value.code == grpc.StatusCode.FAILED_PRECONDITION
    assert disabled.value.details.startswith("disabled: feature 'remove_background'")


def test_client_deadline_is_respected_with_margin(settings_factory):
    service = make_service(settings_factory(request_timeout=60))
    assert AiServicer(service)._timeout(FakeContext(remaining=None)) == 60
    assert AiServicer(service)._timeout(FakeContext(remaining=5.0)) == pytest.approx(4.5)
    assert AiServicer(service)._timeout(FakeContext(remaining=0.1)) == 0.0


# ---- over the wire ----------------------------------------------------------------------------------
async def _with_server(service, body):
    server, port = create_server(service, "127.0.0.1:0")
    await server.start()
    try:
        async with grpc.aio.insecure_channel(f"127.0.0.1:{port}") as channel:
            return await body(ai_pb2_grpc.AiServiceStub(channel))
    finally:
        await server.stop(None)
        service.close()


def test_end_to_end_over_grpc(settings_factory, tmp_path):
    root = tmp_path / "storage"
    (root / "objects").mkdir(parents=True)
    local_file = root / "objects" / "local.png"
    local_file.write_bytes(encode(textured_image(300, 200)))
    (tmp_path / "outside.png").write_bytes(encode(textured_image(10, 10)))

    storage = RoutingStorage(LocalFileStorage(str(root)), FakeStorage({KEY: encode(textured_image())}))
    service = make_service(settings_factory(features=frozenset({"quality", "smart_crop", "tag", "embed"})), storage)

    async def body(stub):
        caps = await stub.GetCapabilities(ai_pb2.GetCapabilitiesRequest(), timeout=5)
        assert [c.name for c in caps.capabilities][:3] == ["tag", "caption", "ocr"]
        assert {c.name for c in caps.capabilities if c.enabled} == {"quality", "smart_crop", "tag", "embed"}
        assert all(c.device == "cpu" for c in caps.capabilities) and caps.version

        response = await stub.Analyze(
            _analyze_request(
                "quality", "smart_crop", "tag", "embed", "caption", candidate_labels=["cat", "dog"], max_tags=1
            ),
            timeout=10,
        )
        assert set(response.errors) == {"caption"}
        assert [t.name for t in response.tags] == ["cat"]
        assert len(response.embedding) == 512
        assert response.smart_crop.width > 0 and response.quality.issues is not None

        local = await stub.Analyze(
            ai_pb2.AnalyzeRequest(image=ai_pb2.ObjectRef(local_path=str(local_file)), operations=["quality"]),
            timeout=10,
        )
        assert local.quality.score > 0 and not local.errors

        failures = {}
        for name, call in {
            "traversal": stub.Analyze(
                ai_pb2.AnalyzeRequest(
                    image=ai_pb2.ObjectRef(local_path=str(root / ".." / "outside.png")), operations=["quality"]
                ),
                timeout=5,
            ),
            "empty_ref": stub.Analyze(ai_pb2.AnalyzeRequest(operations=["quality"]), timeout=5),
            "missing": stub.Analyze(_analyze_request("quality", key="nope.png"), timeout=5),
            "disabled_rpc": stub.RemoveBackground(
                ai_pb2.RemoveBackgroundRequest(image=ai_pb2.ObjectRef(key=KEY), output=ai_pb2.ObjectRef(key="o.png")),
                timeout=5,
            ),
        }.items():
            with pytest.raises(grpc.aio.AioRpcError) as err:
                await call
            failures[name] = (err.value.code(), err.value.details())
        return failures

    failures = asyncio.run(_with_server(service, body))
    assert failures["traversal"][0] == grpc.StatusCode.PERMISSION_DENIED
    assert failures["empty_ref"][0] == grpc.StatusCode.INVALID_ARGUMENT
    assert failures["missing"][0] == grpc.StatusCode.NOT_FOUND
    assert failures["disabled_rpc"][0] == grpc.StatusCode.FAILED_PRECONDITION
    assert failures["disabled_rpc"][1].startswith("disabled: ")


def test_partial_results_arrive_before_the_client_deadline(settings_factory):
    storage = FakeStorage({KEY: encode(textured_image())})
    service = make_service(settings_factory(request_timeout=60), storage, caption=lambda s, d: FakeCaption(delay=3.0))
    service.registry.ensure_loading("caption").result(timeout=5)

    async def body(stub):
        return await stub.Analyze(_analyze_request("caption", "quality"), timeout=1.5)

    response = asyncio.run(_with_server(service, body))
    assert response.HasField("quality")
    assert response.errors["caption"].startswith("timeout: ")


def test_remove_background_over_grpc(settings_factory):
    storage = FakeStorage({KEY: encode(textured_image(256, 128))})
    service = make_service(settings_factory(), storage)

    async def body(stub):
        return await stub.RemoveBackground(
            ai_pb2.RemoveBackgroundRequest(
                image=ai_pb2.ObjectRef(key=KEY), output=ai_pb2.ObjectRef(bucket="cloudmedia", key="derived/bg.png")
            ),
            timeout=10,
        )

    response = asyncio.run(_with_server(service, body))
    assert (response.output.bucket, response.output.key) == ("cloudmedia", "derived/bg.png")
    assert (response.width, response.height) == (256, 128)
    assert response.size == len(storage.objects["derived/bg.png"]) > 0
