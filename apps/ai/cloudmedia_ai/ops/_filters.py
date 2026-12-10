"""Tiny numpy filters (reflect padding, separable kernels) so ops do not require OpenCV/scipy."""

from __future__ import annotations

import numpy as np


def box3(a: np.ndarray) -> np.ndarray:
    p = np.pad(a, 1, mode="reflect")
    h, w = a.shape
    out = np.zeros_like(a, dtype=np.float64)
    for dy in range(3):
        for dx in range(3):
            out += p[dy : dy + h, dx : dx + w]
    return out / 9.0


def gaussian_blur(a: np.ndarray, sigma: float) -> np.ndarray:
    if sigma <= 0:
        return a.astype(np.float64)
    radius = max(1, int(round(3 * sigma)))
    x = np.arange(-radius, radius + 1, dtype=np.float64)
    kernel = np.exp(-(x**2) / (2 * sigma * sigma))
    kernel /= kernel.sum()
    out = a.astype(np.float64)
    for axis in (0, 1):
        n = out.shape[axis]
        r = min(radius, n - 1)
        if r <= 0:
            continue
        k = kernel[radius - r : radius + r + 1]
        k = k / k.sum()
        pad = [(0, 0), (0, 0)]
        pad[axis] = (r, r)
        p = np.pad(out, pad, mode="reflect")
        acc = np.zeros_like(out)
        for i, weight in enumerate(k):
            acc += weight * (p[i : i + n, :] if axis == 0 else p[:, i : i + n])
        out = acc
    return out


def gradient_magnitude(g: np.ndarray) -> np.ndarray:
    """Central-difference gradient magnitude (same shape as input, edges replicated)."""
    p = np.pad(g.astype(np.float32, copy=False), 1, mode="edge")
    gx = (p[1:-1, 2:] - p[1:-1, :-2]) / 2.0
    gy = (p[2:, 1:-1] - p[:-2, 1:-1]) / 2.0
    return np.hypot(gx, gy)


def resize_float(a: np.ndarray, width: int, height: int) -> np.ndarray:
    """Bilinear resize of a float map via Pillow's 32-bit float mode."""
    from PIL import Image

    img = Image.fromarray(np.ascontiguousarray(a, dtype=np.float32))  # float32 -> mode "F"
    return np.asarray(img.resize((width, height), Image.Resampling.BILINEAR), dtype=np.float64)
