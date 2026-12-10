from __future__ import annotations

import numpy as np
import pytest
from PIL import Image

from cloudmedia_ai.ops.smart_crop import focal_box, gradient_energy, saliency_map, spectral_residual


def _scene(width=640, height=480, obj=(420, 60, 560, 180), seed=0) -> Image.Image:
    """Smooth, slightly noisy background with one saturated object at ``obj`` (x0, y0, x1, y1)."""
    rng = np.random.default_rng(seed)
    bg = np.tile(np.linspace(90, 130, width), (height, 1)) + rng.normal(0, 3, (height, width))
    img = np.stack([bg, bg, bg], axis=-1)
    x0, y0, x1, y1 = obj
    img[y0:y1, x0:x1] = [220, 40, 40]
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


def _contains(box, x, y) -> bool:
    return box.x <= x <= box.x + box.width and box.y <= y <= box.y + box.height


def _iou(box, obj) -> float:
    ix = max(0, min(box.x + box.width, obj[2]) - max(box.x, obj[0]))
    iy = max(0, min(box.y + box.height, obj[3]) - max(box.y, obj[1]))
    inter = ix * iy
    return inter / (box.width * box.height + (obj[2] - obj[0]) * (obj[3] - obj[1]) - inter)


OBJECTS = [
    (420, 60, 560, 180),  # top right
    (40, 300, 160, 440),  # bottom left; same grey luminance as the background there (colour only)
    (260, 180, 380, 300),  # centre
    (0, 0, 100, 100),  # touching the corner
    (560, 400, 640, 480),  # touching the opposite corner
    (100, 50, 200, 430),  # tall
]


@pytest.mark.parametrize("obj", OBJECTS)
def test_focal_box_covers_the_salient_object(obj):
    box = focal_box(_scene(obj=obj, seed=OBJECTS.index(obj)), 640, 480)
    cx, cy = (obj[0] + obj[2]) / 2, (obj[1] + obj[3]) / 2
    assert _contains(box, cx, cy)
    assert _iou(box, obj) >= 0.3, box
    assert box.label == "focus" and 0.5 < box.score <= 1.0


def test_coordinates_are_scaled_to_source_pixels():
    obj = (420, 60, 560, 180)
    box = focal_box(_scene(obj=obj), 6400, 4800)  # working copy of a 10x larger original
    assert _contains(box, 4900, 1200)
    assert box.x + box.width <= 6400 and box.y + box.height <= 4800


def test_flat_image_returns_full_frame_with_zero_confidence():
    box = focal_box(Image.new("RGB", (300, 200), (90, 90, 90)), 300, 200)
    assert (box.x, box.y, box.width, box.height) == (0, 0, 300, 200)
    assert box.score == 0.0


def test_box_stays_within_bounds_for_extreme_aspect_ratios():
    for size in ((2000, 50), (50, 2000), (3, 3), (1, 1)):
        img = Image.new("RGB", size, "white")
        img.paste((0, 0, 0), (0, 0, max(1, size[0] // 4), max(1, size[1] // 4)))
        box = focal_box(img, *size)
        assert 0 <= box.x and 0 <= box.y
        assert box.x + box.width <= size[0] and box.y + box.height <= size[1]
        assert box.width >= 1 and box.height >= 1


def test_saliency_map_is_normalised_and_aspect_preserving():
    sal, method = saliency_map(_scene())
    assert method in ("spectral_residual", "opencv_spectral_residual", "gradient_energy")
    assert sal.shape == (96, 128)
    assert sal.min() == pytest.approx(0.0) and sal.max() == pytest.approx(1.0)


def test_numpy_primitives_are_finite():
    rng = np.random.default_rng(0)
    a = rng.random((64, 64))
    assert np.isfinite(spectral_residual(a)).all()
    assert np.isfinite(gradient_energy(a)).all()
