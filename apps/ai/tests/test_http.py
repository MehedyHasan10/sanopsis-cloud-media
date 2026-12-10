from __future__ import annotations

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from cloudmedia_ai.http_app import create_app  # noqa: E402

from .test_service import make_service  # noqa: E402


def test_healthz_capabilities_and_metrics(settings_factory):
    service = make_service(settings_factory(features=frozenset({"quality", "tag"})))
    client = TestClient(create_app(service))

    health = client.get("/healthz")
    assert health.status_code == 200 and health.json()["status"] == "ok"

    caps = client.get("/capabilities").json()
    assert caps["device"] == "cpu" and caps["version"]
    by_name = {c["name"]: c for c in caps["capabilities"]}
    assert by_name["quality"]["enabled"] is True and by_name["caption"]["enabled"] is False
    assert {"name", "enabled", "model", "device", "loaded", "state"} <= set(by_name["tag"])

    metrics = client.get("/metrics")
    assert metrics.status_code == 200
    assert "text/plain" in metrics.headers["content-type"]
    assert "cloudmedia_ai_feature_enabled" in metrics.text
    assert 'cloudmedia_ai_feature_enabled{feature="quality"} 1.0' in metrics.text
    service.close()


def test_healthz_is_503_when_grpc_is_not_serving(settings_factory):
    service = make_service(settings_factory())
    client = TestClient(create_app(service, is_serving=lambda: False))
    response = client.get("/healthz")
    assert response.status_code == 503 and response.json()["grpc"] == "not_serving"
    service.close()
