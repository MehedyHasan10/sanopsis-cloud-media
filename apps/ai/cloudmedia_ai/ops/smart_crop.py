"""No-ML focal-region detection for smart cropping.

1. Saliency map - spectral residual (Hou & Zhang, CVPR 2007), the algorithm behind OpenCV's
   ``saliency.StaticSaliencySpectralResidual`` (which only ships in the opencv-contrib build), so
   it is implemented here in numpy with two robustness fixes:
     * computed on three opponent-colour channels (luminance, red-green, yellow-blue) and summed,
       weighted by each channel's contrast - a red object on a grey background of the same
       luminance is invisible to the greyscale-only original;
     * each mean-subtracted channel is tapered to zero at the borders (Tukey window) before the
       FFT, so the implicit periodic extension has no artificial edge where the left/right
       (top/bottom) borders differ. (Mirror padding is NOT used: it duplicates the subject, and
       spectral residual by design suppresses repeated structure.)
   Falls back to gradient energy (blurred gradient magnitude) when the map is degenerate.
2. Saliency is squared (peaks over diffuse texture), a mild centre prior breaks ties, and only
   values above mean + 1 std are kept.
3. The focal box spans the 5th..95th percentile of the remaining saliency mass on each axis,
   padded by 4% and at least 10% of each dimension.

``score`` measures how concentrated the saliency is: (mass inside - box area) / (1 - box area):
0 for uniform saliency, approaching 1 for a small, clearly salient subject.
The box is returned in source-image pixel coordinates.
"""

from __future__ import annotations

import numpy as np
from PIL import Image

from ..results import Box
from ._filters import box3, gaussian_blur, gradient_magnitude, resize_float

SR_SIZE = 64  # spectral residual works on a 64x64 thumbnail (as in the paper / OpenCV)
GRID_SIDE = 128  # resolution of the map the box is computed on
LOW_PCT, HIGH_PCT = 0.05, 0.95
PADDING = 0.04
MIN_FRACTION = 0.10
MIN_CHANNEL_STD = 0.01  # channels flatter than this (in 0..1 units) carry no information
TAPER = 0.06  # fraction of each axis inside the Tukey fall-off (3% per border)
PEAK_POWER = 2.0  # emphasise peaks over diffuse background saliency
THRESHOLD_STD = 1.0  # keep saliency above mean + THRESHOLD_STD * std


def tukey(n: int, alpha: float = TAPER) -> np.ndarray:
    """1-D Tukey (tapered cosine) window: flat in the middle, cosine fall-off over alpha/2 per side."""
    if n < 3 or alpha <= 0:
        return np.ones(n)
    x = np.linspace(0.0, 1.0, n)
    w = np.ones(n)
    left, right = x < alpha / 2, x > 1 - alpha / 2
    w[left] = 0.5 * (1 + np.cos(np.pi * (2 * x[left] / alpha - 1)))
    w[right] = 0.5 * (1 + np.cos(np.pi * (2 * x[right] / alpha - 2 / alpha + 1)))
    return w


def spectral_residual(channel: np.ndarray) -> np.ndarray:
    """Spectral-residual saliency of one 2-D channel (border-tapered to avoid FFT wrap artefacts)."""
    h, w = channel.shape
    tapered = (channel - channel.mean()) * np.outer(tukey(h), tukey(w))
    f = np.fft.fft2(tapered)
    log_amp = np.log(np.abs(f) + 1e-9)
    phase = np.angle(f)
    residual = log_amp - box3(log_amp)
    sal = np.abs(np.fft.ifft2(np.exp(residual + 1j * phase))) ** 2
    return gaussian_blur(sal, sigma=2.5)


def opponent_channels(rgb: np.ndarray) -> list[np.ndarray]:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    return [0.299 * r + 0.587 * g + 0.114 * b, r - g, (r + g) / 2.0 - b]


def gradient_energy(gray: np.ndarray) -> np.ndarray:
    return gaussian_blur(gradient_magnitude(gray), sigma=max(1.0, min(gray.shape) / 40.0))


def saliency_map(image: Image.Image) -> tuple[np.ndarray, str]:
    """Saliency on a grid whose longest edge is GRID_SIDE (aspect ratio preserved), in 0..1."""
    w, h = image.size
    scale = GRID_SIDE / max(w, h)
    gw, gh = max(1, round(w * scale)), max(1, round(h * scale))
    rgb = image.convert("RGB")

    method = "spectral_residual"
    small = np.asarray(rgb.resize((SR_SIZE, SR_SIZE), Image.Resampling.BILINEAR), dtype=np.float64) / 255.0
    total = np.zeros((SR_SIZE, SR_SIZE))
    for channel in opponent_channels(small):
        spread = float(channel.std())
        if spread < MIN_CHANNEL_STD:
            continue
        sal = spectral_residual(channel)
        peak = float(sal.max())
        if np.isfinite(peak) and peak > 0:
            total += spread * (sal / peak)
    sal = resize_float(total, gw, gh)
    if not _informative(sal):
        method = "gradient_energy"
        grid_gray = np.asarray(rgb.convert("L").resize((gw, gh), Image.Resampling.BILINEAR), dtype=np.float64)
        sal = gradient_energy(grid_gray)
    if not _informative(sal):
        return np.zeros((gh, gw)), "none"
    sal = sal - sal.min()
    return sal / sal.max(), method


def focal_box(image: Image.Image, source_width: int, source_height: int) -> Box:
    sal, _method = saliency_map(image)
    gh, gw = sal.shape
    if not sal.any():
        return _scale_box(0, 0, gw, gh, gw, gh, source_width, source_height, 0.0)

    yy, xx = np.mgrid[0:gh, 0:gw]
    prior = np.exp(-(((xx + 0.5) / gw - 0.5) ** 2 + ((yy + 0.5) / gh - 0.5) ** 2) / (2 * 0.3**2))
    weighted = (sal**PEAK_POWER) * (0.7 + 0.3 * prior)
    weighted = np.clip(weighted - (weighted.mean() + THRESHOLD_STD * weighted.std()), 0.0, None)
    total = weighted.sum()
    if total <= 0:
        return _scale_box(0, 0, gw, gh, gw, gh, source_width, source_height, 0.0)

    x0, x1 = _mass_span(weighted.sum(axis=0), total)
    y0, y1 = _mass_span(weighted.sum(axis=1), total)
    x0, x1 = _pad_and_clamp(x0, x1, gw)
    y0, y1 = _pad_and_clamp(y0, y1, gh)

    mass = weighted[y0:y1, x0:x1].sum() / total
    area = ((x1 - x0) * (y1 - y0)) / float(gw * gh)
    score = 0.0 if area >= 1.0 else max(0.0, (mass - area) / (1.0 - area))
    return _scale_box(x0, y0, x1, y1, gw, gh, source_width, source_height, score)


def _informative(a: np.ndarray) -> bool:
    return bool(np.isfinite(a).all()) and float(a.max() - a.min()) > 1e-12


def _mass_span(profile: np.ndarray, total: float) -> tuple[int, int]:
    cdf = np.cumsum(profile) / total
    lo = int(np.searchsorted(cdf, LOW_PCT, side="left"))
    hi = int(np.searchsorted(cdf, HIGH_PCT, side="left")) + 1
    return lo, max(hi, lo + 1)


def _pad_and_clamp(lo: int, hi: int, n: int) -> tuple[int, int]:
    pad = int(round(PADDING * n))
    lo, hi = max(0, lo - pad), min(n, hi + pad)
    minimum = max(1, int(round(MIN_FRACTION * n)))
    if hi - lo < minimum:
        centre = (lo + hi) / 2.0
        lo = int(round(centre - minimum / 2.0))
        lo = min(max(0, lo), n - minimum)
        hi = lo + minimum
    return lo, hi


def _scale_box(x0: int, y0: int, x1: int, y1: int, gw: int, gh: int, sw: int, sh: int, score: float) -> Box:
    sx, sy = sw / gw, sh / gh
    left, top = int(round(x0 * sx)), int(round(y0 * sy))
    right, bottom = min(sw, int(round(x1 * sx))), min(sh, int(round(y1 * sy)))
    return Box(
        label="focus",
        score=round(float(min(1.0, score)), 4),
        x=left,
        y=top,
        width=max(1, right - left),
        height=max(1, bottom - top),
    )
