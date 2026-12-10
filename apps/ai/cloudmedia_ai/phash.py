"""64-bit perceptual hash (pHash) as 16 lowercase hex characters, for duplicate detection.

Uses ``imagehash.phash`` when installed (it is in the Docker image). The numpy fallback implements
the identical algorithm (32x32 LANCZOS greyscale -> 2-D DCT-II -> top-left 8x8 block -> bit = coef
> median, row-major, MSB first); the test-suite asserts both produce the same hash.

Two images are near-duplicates when the Hamming distance between their hashes is small
(<= 4: same image re-encoded/resized; <= 10: visually similar). The worker can compute it in SQL as
``bit_count(('x' || a)::bit(64) # ('x' || b)::bit(64))``.
"""

from __future__ import annotations

import functools

import numpy as np
from PIL import Image

HASH_SIZE = 8
HIGHFREQ_FACTOR = 4


def phash_hex(image: Image.Image) -> str:
    try:
        import imagehash
    except ImportError:  # pragma: no cover - exercised when imagehash/scipy are absent
        return phash_hex_numpy(image)
    return str(imagehash.phash(image, hash_size=HASH_SIZE, highfreq_factor=HIGHFREQ_FACTOR))


def phash_hex_numpy(image: Image.Image) -> str:
    size = HASH_SIZE * HIGHFREQ_FACTOR
    pixels = np.asarray(image.convert("L").resize((size, size), Image.Resampling.LANCZOS), dtype=np.float64)
    basis = _dct_matrix(size)
    dct = basis @ pixels @ basis.T  # scipy.fftpack.dct(dct(x, axis=0), axis=1), norm=None
    low = dct[:HASH_SIZE, :HASH_SIZE].copy()
    # Coefficients that are zero in exact arithmetic come out as +-1e-10 noise from the matrix
    # product; snap them to 0 so flat/gradient images hash like the FFT-based imagehash.
    low[np.abs(low) < 1e-7 * max(1.0, float(np.abs(low).max()))] = 0.0
    bits = (low > np.median(low)).flatten()
    value = 0
    for bit in bits:
        value = (value << 1) | int(bit)
    return f"{value:0{HASH_SIZE * HASH_SIZE // 4}x}"


def hamming_distance(a: str, b: str) -> int:
    if len(a) != len(b):
        raise ValueError("hashes must have the same length")
    return (int(a, 16) ^ int(b, 16)).bit_count()


@functools.lru_cache(maxsize=4)
def _dct_matrix(n: int) -> np.ndarray:
    k = np.arange(n).reshape(-1, 1)
    i = np.arange(n).reshape(1, -1)
    return 2.0 * np.cos(np.pi * k * (2 * i + 1) / (2 * n))
