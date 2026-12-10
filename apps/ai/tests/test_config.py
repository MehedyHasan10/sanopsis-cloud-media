from __future__ import annotations

import os
import tempfile

import pytest

from cloudmedia_ai.config import (
    FEATURES,
    ConfigError,
    Settings,
    apply_runtime_env,
    effective_torch_threads,
)


def test_defaults_enable_every_feature_and_match_the_contract():
    s = Settings.from_env({})
    assert s.features == frozenset(FEATURES)
    assert s.preload == frozenset()
    assert (s.grpc_port, s.http_port) == (50061, 8000)
    assert s.model_dir == "/models"
    assert s.device == "auto"
    assert s.max_side == 1024
    assert s.max_input_pixels == 100_000_000
    assert s.s3_region == "us-east-1"
    assert s.s3_force_path_style is True
    assert s.rembg_model == "isnet-general-use"
    assert 1 <= s.max_concurrency <= 2


def test_feature_list_parsing_normalises_case_spacing_and_dashes():
    s = Settings.from_env({"AI_FEATURES": " Tag, caption ,remove-background,quality "})
    assert s.features == {"tag", "caption", "remove_background", "quality"}
    assert s.is_enabled("tag") and not s.is_enabled("ocr")


@pytest.mark.parametrize("value, expected", [("all", set(FEATURES)), ("*", set(FEATURES)), ("none", set())])
def test_feature_keywords(value, expected):
    assert Settings.from_env({"AI_FEATURES": value}).features == expected


def test_unknown_feature_fails_fast_listing_valid_names():
    with pytest.raises(ConfigError) as err:
        Settings.from_env({"AI_FEATURES": "tag,telepathy"})
    assert "telepathy" in str(err.value) and "smart_crop" in str(err.value)


def test_preload_must_be_subset_of_enabled_features():
    with pytest.raises(ConfigError, match="AI_PRELOAD"):
        Settings.from_env({"AI_FEATURES": "tag", "AI_PRELOAD": "caption"})
    s = Settings.from_env({"AI_FEATURES": "tag,caption", "AI_PRELOAD": "caption"})
    assert s.preload == {"caption"}


def test_all_problems_are_reported_together():
    with pytest.raises(ConfigError) as err:
        Settings.from_env(
            {
                "AI_MAX_CONCURRENCY": "zero",
                "AI_GRPC_PORT": "70000",
                "AI_OFFLINE": "maybe",
                "AI_DEVICE": "tpu",
                "AI_LOCAL_STORAGE_ROOT": "relative/dir",
            }
        )
    problems = "\n".join(err.value.problems)
    for name in ("AI_MAX_CONCURRENCY", "AI_GRPC_PORT", "AI_OFFLINE", "AI_DEVICE", "AI_LOCAL_STORAGE_ROOT"):
        assert name in problems
    assert len(err.value.problems) == 5


@pytest.mark.parametrize("device", ["auto", "cpu", "cuda", "cuda:1", "CUDA"])
def test_valid_devices(device):
    assert Settings.from_env({"AI_DEVICE": device}).device == device.lower()


def test_non_commercial_rembg_model_is_rejected():
    with pytest.raises(ConfigError, match="bria-rmbg"):
        Settings.from_env({"AI_REMBG_MODEL": "bria-rmbg"})
    assert Settings.from_env({"AI_REMBG_MODEL": "u2net"}).rembg_model == "u2net"


def test_numbers_booleans_and_buckets():
    root = os.path.join(tempfile.gettempdir(), "storage") + os.sep
    s = Settings.from_env(
        {
            "AI_MAX_CONCURRENCY": "2",
            "AI_REQUEST_TIMEOUT_SECONDS": "45.5",
            "AI_MAX_INPUT_PIXELS": "50_000_000",
            "AI_OFFLINE": "YES",
            "S3_FORCE_PATH_STYLE": "false",
            "S3_BUCKET": "media",
            "AI_S3_ALLOWED_BUCKETS": "backups, exports",
            "AI_LOCAL_STORAGE_ROOT": root,
            "S3_ENDPOINT": "",
        }
    )
    assert s.max_concurrency == 2
    assert s.request_timeout == 45.5
    assert s.max_input_pixels == 50_000_000
    assert s.offline is True and s.s3_force_path_style is False
    assert s.allowed_buckets == {"media", "backups", "exports"}
    assert s.s3_endpoint is None  # empty string means "not set"
    assert s.local_storage_root == os.path.normpath(root)


def test_ocr_side_defaults_to_inference_side():
    s = Settings.from_env({"AI_MAX_INFERENCE_SIDE": "768"})
    assert s.ocr_max_side == 768


def test_log_level_falls_back_to_shared_log_level():
    assert Settings.from_env({"LOG_LEVEL": "debug"}).log_level == "DEBUG"
    assert Settings.from_env({"LOG_LEVEL": "debug", "AI_LOG_LEVEL": "warning"}).log_level == "WARNING"


def test_runtime_env_points_caches_at_model_dir_without_overriding_explicit_values():
    s = Settings.from_env({"AI_MODEL_DIR": "/data/models", "AI_OFFLINE": "true", "AI_TORCH_THREADS": "3"})
    env = {"TORCH_HOME": "/custom/torch"}
    apply_runtime_env(s, env)
    assert env["HF_HOME"].replace("\\", "/") == "/data/models/huggingface"
    assert env["REMBG_HOME"].replace("\\", "/") == "/data/models/rembg"
    assert env["TORCH_HOME"] == "/custom/torch"
    assert env["HF_HUB_OFFLINE"] == "1" and env["TRANSFORMERS_OFFLINE"] == "1"
    assert env["OMP_NUM_THREADS"] == "3"


def test_torch_threads_split_cpus_between_concurrent_jobs(monkeypatch):
    monkeypatch.setattr("cloudmedia_ai.config._available_cpus", lambda: 16)
    assert effective_torch_threads(Settings(max_concurrency=2)) == 8
    assert effective_torch_threads(Settings(max_concurrency=64)) == 1
    assert effective_torch_threads(Settings(torch_threads=5)) == 5


def test_model_descriptions_exist_for_every_feature():
    s = Settings()
    for feature in FEATURES:
        assert s.model_description(feature)
