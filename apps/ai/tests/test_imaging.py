from __future__ import annotations

import numpy as np
import pytest
from PIL import Image

from cloudmedia_ai.errors import ImageTooLarge, UnsupportedImage
from cloudmedia_ai.imaging import bound_image, configure_pillow, decode_image

from .conftest import encode, textured_image

LIMIT = 100_000_000


def test_configure_pillow_sets_global_bomb_limit():
    original = Image.MAX_IMAGE_PIXELS
    try:
        configure_pillow(1234)
        assert Image.MAX_IMAGE_PIXELS == 1234
    finally:
        configure_pillow(original)


def test_rejects_images_over_the_pixel_limit_before_decoding():
    data = encode(Image.new("RGB", (1200, 1000), "white"))
    with pytest.raises(ImageTooLarge, match="1.2 MP"):
        decode_image(data, max_pixels=1_000_000, max_side=1024)


def test_decompression_bomb_is_rejected_cheaply(recwarn):
    # 12000 x 12000 = 144 MP, but only a few KB compressed: a classic bomb.
    bomb = encode(Image.new("1", (12_000, 12_000)), optimize=True)
    assert len(bomb) < 100_000
    configure_pillow(LIMIT)  # pytest resets warning filters per test; re-apply the production setup
    with pytest.raises(ImageTooLarge):
        decode_image(bomb, max_pixels=LIMIT, max_side=1024)
    assert not [w for w in recwarn if issubclass(w.category, Image.DecompressionBombWarning)]


def test_pillow_hard_limit_is_mapped_to_image_too_large():
    original = Image.MAX_IMAGE_PIXELS
    try:
        configure_pillow(1_000)  # Pillow raises DecompressionBombError above 2x this
        data = encode(Image.new("L", (100, 100)))
        with pytest.raises(ImageTooLarge):
            decode_image(data, max_pixels=LIMIT, max_side=64)
    finally:
        configure_pillow(original)


def test_downscales_to_working_size_and_keeps_source_dimensions():
    data = encode(textured_image(3000, 2000), "JPEG", quality=85)
    decoded = decode_image(data, max_pixels=LIMIT, max_side=1024)
    assert max(decoded.image.size) == 1024
    assert (decoded.source_width, decoded.source_height) == (3000, 2000)
    assert decoded.image.mode == "RGB"
    assert decoded.scale_x == pytest.approx(3000 / 1024, rel=1e-3)


def test_never_upscales_small_images():
    decoded = decode_image(encode(textured_image(200, 100)), max_pixels=LIMIT, max_side=1024)
    assert decoded.image.size == (200, 100)


def test_exif_orientation_is_applied_and_reported_in_display_space():
    img = Image.new("RGB", (200, 100), "red")
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90 CW on display
    data = encode(img, "JPEG", exif=exif.tobytes())
    decoded = decode_image(data, max_pixels=LIMIT, max_side=1024)
    assert decoded.image.size == (100, 200)
    assert (decoded.source_width, decoded.source_height) == (100, 200)


def test_exif_orientation_with_draft_downscale():
    img = textured_image(2400, 1200)
    exif = Image.Exif()
    exif[0x0112] = 8
    decoded = decode_image(encode(img, "JPEG", exif=exif.tobytes()), max_pixels=LIMIT, max_side=600)
    assert (decoded.source_width, decoded.source_height) == (1200, 2400)
    assert decoded.image.size[1] == 600 and decoded.image.size[0] == 300


def test_alpha_is_flattened_on_white_unless_kept():
    rgba = Image.new("RGBA", (10, 10), (255, 0, 0, 0))
    data = encode(rgba)
    flat = decode_image(data, max_pixels=LIMIT, max_side=1024)
    assert flat.has_alpha and flat.image.mode == "RGB"
    assert flat.image.getpixel((5, 5)) == (255, 255, 255)
    kept = decode_image(data, max_pixels=LIMIT, max_output_pixels=10_000, keep_alpha=True)
    assert kept.image.mode == "RGBA" and kept.image.getpixel((5, 5))[3] == 0


def test_sixteen_bit_greyscale_is_normalised():
    arr = (np.linspace(0, 65535, 64 * 64).reshape(64, 64)).astype(np.uint16)
    data = encode(Image.fromarray(arr))
    decoded = decode_image(data, max_pixels=LIMIT, max_side=1024)
    assert decoded.image.mode == "RGB"
    px = np.asarray(decoded.image)
    assert px.min() == 0 and px.max() >= 250


def test_area_bound_for_background_removal():
    decoded = decode_image(encode(textured_image(2000, 1000)), max_pixels=LIMIT, max_output_pixels=500_000)
    w, h = decoded.image.size
    assert w * h <= 500_000 and abs(w / h - 2.0) < 0.01


@pytest.mark.parametrize(
    "payload",
    [b"", b"not an image at all", b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n", b"%PDF-1.7\n"],
)
def test_garbage_and_disallowed_formats_are_rejected(payload):
    with pytest.raises(UnsupportedImage):
        decode_image(payload, max_pixels=LIMIT, max_side=1024)


def test_truncated_image_is_rejected():
    data = encode(textured_image(400, 300), "JPEG")
    with pytest.raises(UnsupportedImage):
        decode_image(data[: len(data) // 2], max_pixels=LIMIT, max_side=1024)


def test_bound_image_is_identity_when_within_limits():
    img = Image.new("RGB", (50, 40))
    assert bound_image(img, max_side=100, max_pixels=10_000) is img
