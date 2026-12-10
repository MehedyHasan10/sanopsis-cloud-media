from __future__ import annotations

import io
import re

import numpy as np
import pytest
from PIL import Image, ImageFilter

from cloudmedia_ai.phash import hamming_distance, phash_hex, phash_hex_numpy

from .conftest import textured_image


def _photo(seed: int) -> Image.Image:
    rng = np.random.default_rng(seed)
    base = np.asarray(textured_image(640, 480, seed=seed), dtype=float)
    yy, xx = np.mgrid[0:480, 0:640]
    shade = 60 * np.sin(xx / rng.uniform(40, 90)) * np.cos(yy / rng.uniform(40, 90))
    return Image.fromarray(np.clip(base + shade[..., None], 0, 255).astype(np.uint8))


def _jpeg_roundtrip(img: Image.Image, quality: int = 70) -> Image.Image:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality)
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGB")


@pytest.mark.parametrize("fn", [phash_hex, phash_hex_numpy])
def test_format_is_16_lowercase_hex(fn):
    assert re.fullmatch(r"[0-9a-f]{16}", fn(_photo(1)))


@pytest.mark.parametrize("fn", [phash_hex, phash_hex_numpy])
def test_near_duplicates_are_close_and_different_images_are_far(fn):
    original = _photo(1)
    variants = [
        original.resize((320, 240), Image.Resampling.LANCZOS),
        _jpeg_roundtrip(original, 60),
        original.filter(ImageFilter.GaussianBlur(1)),
    ]
    for variant in variants:
        assert hamming_distance(fn(original), fn(variant)) <= 6
    assert hamming_distance(fn(original), fn(_photo(2))) > 16


def test_numpy_fallback_matches_imagehash_bit_for_bit():
    pytest.importorskip("imagehash")
    import imagehash

    gradient = Image.fromarray(np.tile(np.linspace(0, 255, 256), (128, 1)).astype(np.uint8))
    samples = [_photo(seed) for seed in range(6)] + [textured_image(300, 200, seed=9), gradient]
    for img in samples:
        assert phash_hex_numpy(img) == str(imagehash.phash(img))


def test_hamming_distance():
    assert hamming_distance("0000000000000000", "0000000000000000") == 0
    assert hamming_distance("ffffffffffffffff", "0000000000000000") == 64
    assert hamming_distance("8000000000000001", "0000000000000000") == 2
    with pytest.raises(ValueError):
        hamming_distance("ff", "ffff")
