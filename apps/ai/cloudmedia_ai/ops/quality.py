"""No-ML image quality assessment.

All metrics are computed on a greyscale copy whose longest edge is at most ``ANALYSIS_SIDE`` px, so
scores are comparable between a 12 MP original and a 1024 px rendition. Every value is in 0..1.

* sharpness  - variance of the 4-neighbour Laplacian, mapped through v / (v + SHARPNESS_K).
* brightness - mean luminance / 255.
* contrast   - RMS contrast: std(luminance) / 127.5 (1.0 = half black, half white).
* noise      - Immerkaer (1996) fast noise sigma, measured on the 75% least-textured pixels so
               edges and fine texture are not mistaken for noise, mapped through 1 - exp(-sigma/10).
* score      - weighted blend: 40% sharpness, 20% exposure, 15% contrast, 15% (1 - noise),
               10% resolution (saturates at 2 MP).

Issues are heuristics meant for UI hints and sorting, not hard rejection:
``blurry``, ``too_dark``, ``overexposed``, ``low_contrast``, ``noisy``, ``low_resolution``.
Known limitation: product shots on a pure-white backdrop can be reported as ``overexposed``.
"""

from __future__ import annotations

import math

import numpy as np
from PIL import Image

from ..results import QualityResult
from ._filters import gradient_magnitude

ANALYSIS_SIDE = 512
SHARPNESS_K = 100.0
NOISE_SIGMA_SCALE = 10.0
LOW_RESOLUTION_PIXELS = 640 * 480
FULL_RESOLUTION_PIXELS = 2_000_000

BLURRY_BELOW = 0.30  # sharpness  (Laplacian variance < ~43)
DARK_BELOW = 0.22  # brightness
DARK_CLIPPED_ABOVE = 0.50  # fraction of near-black pixels
BRIGHT_ABOVE = 0.80  # brightness ...
BRIGHT_CLIPPED_ABOVE = 0.30  # ... together with this fraction of near-white pixels
VERY_BRIGHT_ABOVE = 0.92
LOW_CONTRAST_BELOW = 0.10  # RMS contrast (std < ~13 grey levels)
NOISY_ABOVE = 0.40  # noise (sigma > ~5 grey levels at analysis scale)

ISSUE_ORDER = ("blurry", "too_dark", "overexposed", "low_contrast", "noisy", "low_resolution")


def assess_quality(image: Image.Image, source_width: int, source_height: int) -> QualityResult:
    gray = image.convert("L")
    if max(gray.size) > ANALYSIS_SIDE:
        gray = gray.copy()
        gray.thumbnail((ANALYSIS_SIDE, ANALYSIS_SIDE), Image.Resampling.LANCZOS)
    g = np.asarray(gray, dtype=np.float32)

    brightness = float(g.mean(dtype=np.float64) / 255.0)
    contrast = float(min(1.0, g.std(dtype=np.float64) / 127.5))
    lap_var = laplacian_variance(g)
    sharpness = lap_var / (lap_var + SHARPNESS_K)
    sigma = noise_sigma(g)
    noise = 1.0 - math.exp(-sigma / NOISE_SIGMA_SCALE)
    dark_fraction = float((g < 16).mean())
    bright_fraction = float((g > 239).mean())
    source_pixels = max(0, source_width) * max(0, source_height)

    issues: list[str] = []
    if sharpness < BLURRY_BELOW:
        issues.append("blurry")
    if brightness < DARK_BELOW or dark_fraction > DARK_CLIPPED_ABOVE:
        issues.append("too_dark")
    if brightness > VERY_BRIGHT_ABOVE or (brightness > BRIGHT_ABOVE and bright_fraction > BRIGHT_CLIPPED_ABOVE):
        issues.append("overexposed")
    if contrast < LOW_CONTRAST_BELOW:
        issues.append("low_contrast")
    if noise > NOISY_ABOVE:
        issues.append("noisy")
    if source_pixels < LOW_RESOLUTION_PIXELS:
        issues.append("low_resolution")

    exposure_score = 1.0 - min(1.0, abs(brightness - 0.5) / 0.5) ** 2
    contrast_score = min(1.0, contrast / 0.25)
    resolution_score = math.sqrt(min(1.0, source_pixels / FULL_RESOLUTION_PIXELS))
    score = (
        0.40 * sharpness
        + 0.20 * exposure_score
        + 0.15 * contrast_score
        + 0.15 * (1.0 - noise)
        + 0.10 * resolution_score
    )
    return QualityResult(
        score=_unit(score),
        sharpness=_unit(sharpness),
        brightness=_unit(brightness),
        contrast=_unit(contrast),
        noise=_unit(noise),
        issues=issues,
    )


def laplacian_variance(g: np.ndarray) -> float:
    if g.shape[0] < 3 or g.shape[1] < 3:
        return 0.0
    lap = g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:] - 4.0 * g[1:-1, 1:-1]
    return float(lap.var(dtype=np.float64))


def noise_sigma(g: np.ndarray) -> float:
    """Immerkaer's estimator restricted to low-gradient pixels (in grey levels, 0..255 scale)."""
    if g.shape[0] < 3 or g.shape[1] < 3:
        return 0.0
    conv = (
        g[:-2, :-2] - 2 * g[:-2, 1:-1] + g[:-2, 2:]
        - 2 * g[1:-1, :-2] + 4 * g[1:-1, 1:-1] - 2 * g[1:-1, 2:]
        + g[2:, :-2] - 2 * g[2:, 1:-1] + g[2:, 2:]
    )  # fmt: skip
    grad = gradient_magnitude(g)[1:-1, 1:-1]
    mask = grad <= np.percentile(grad, 75)
    if not mask.any():
        return 0.0
    return float(math.sqrt(math.pi / 2.0) * np.abs(conv[mask]).mean(dtype=np.float64) / 6.0)


def _unit(value: float) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(min(1.0, max(0.0, value)), 4)
