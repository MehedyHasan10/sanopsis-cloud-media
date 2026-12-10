from __future__ import annotations

import numpy as np
import pytest
from PIL import Image, ImageFilter

from cloudmedia_ai.ops.quality import ISSUE_ORDER, assess_quality, laplacian_variance, noise_sigma

from .conftest import textured_image


def _q(img: Image.Image, source=None):
    w, h = source or img.size
    return assess_quality(img, w, h)


def _gradient(width=800, height=600) -> Image.Image:
    row = np.linspace(60, 190, width)
    return Image.fromarray(np.tile(row, (height, 1)).astype(np.uint8)).convert("RGB")


def test_sharp_well_exposed_image_has_no_issues_and_high_score():
    q = _q(textured_image(800, 600))
    assert q.issues == []
    assert q.sharpness > 0.8 and q.score > 0.8
    assert 0.35 < q.brightness < 0.65
    assert q.noise < 0.1


def test_blur_lowers_sharpness_and_is_flagged():
    sharp = textured_image(800, 600)
    blurred = sharp.filter(ImageFilter.GaussianBlur(6))
    qs, qb = _q(sharp), _q(blurred)
    assert qb.sharpness < qs.sharpness
    assert "blurry" in qb.issues and "blurry" not in qs.issues
    assert qb.score < qs.score


def test_dark_image_is_flagged():
    dark = Image.fromarray((np.asarray(textured_image()) * 0.12).astype(np.uint8))
    q = _q(dark)
    assert "too_dark" in q.issues and q.brightness < 0.1


def test_overexposed_image_is_flagged():
    bright = Image.fromarray(np.clip(np.asarray(textured_image()).astype(int) + 200, 0, 255).astype(np.uint8))
    q = _q(bright)
    assert "overexposed" in q.issues and q.brightness > 0.9


def test_flat_image_is_low_contrast():
    q = _q(Image.new("RGB", (800, 600), (128, 128, 128)))
    assert "low_contrast" in q.issues and q.contrast == 0.0


def test_noise_is_detected_and_ordered():
    clean = _gradient()
    rng = np.random.default_rng(1)
    noisy = Image.fromarray(
        np.clip(np.asarray(clean, float) + rng.normal(0, 20, (600, 800, 3)), 0, 255).astype(np.uint8)
    )
    qc, qn = _q(clean), _q(noisy)
    assert qn.noise > qc.noise + 0.3
    assert "noisy" in qn.issues and "noisy" not in qc.issues


def test_low_resolution_uses_source_dimensions():
    img = textured_image(400, 300)
    assert "low_resolution" in _q(img).issues
    # The same pixels analysed as a rendition of a 12 MP original are not low resolution.
    assert "low_resolution" not in _q(img, source=(4000, 3000)).issues


def test_all_values_are_in_unit_range_and_issues_are_known():
    for img in (textured_image(), _gradient(), Image.new("RGB", (5, 5)), Image.new("RGB", (1, 1), "white")):
        q = _q(img)
        for value in (q.score, q.sharpness, q.brightness, q.contrast, q.noise):
            assert 0.0 <= value <= 1.0
        assert set(q.issues) <= set(ISSUE_ORDER)


def test_scale_invariance_of_analysis():
    big = textured_image(2048, 1536, seed=3)
    small = big.resize((512, 384), Image.Resampling.LANCZOS)
    assert _q(big).sharpness == pytest.approx(_q(small, source=big.size).sharpness, abs=0.05)


def test_primitives_on_degenerate_inputs():
    assert laplacian_variance(np.zeros((2, 2))) == 0.0
    assert noise_sigma(np.zeros((2, 2))) == 0.0
    assert noise_sigma(np.full((50, 50), 7.0)) == 0.0
