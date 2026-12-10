"""Safe image decoding: format allow-list, pixel-count guard, EXIF orientation, bounded size.

Decompression-bomb defence is layered:
  1. ``Image.MAX_IMAGE_PIXELS`` is set to ``AI_MAX_INPUT_PIXELS`` (Pillow raises
     ``DecompressionBombError`` above 2x and warns above 1x while parsing headers);
  2. the header dimensions are checked explicitly *before* any pixel data is decoded, so anything
     above the limit is rejected without allocating the bitmap;
  3. large JPEGs are decoded with DCT-domain down-scaling (``draft``), so a 100 MP JPEG never
     materialises at full resolution when only a 1024 px working copy is needed.
"""

from __future__ import annotations

import io
import math
import warnings
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from .errors import ImageTooLarge, UnsupportedImage

# Formats Pillow may parse. Deliberately excludes EPS/PS (would shell out to Ghostscript), PDF,
# and other exotic plugins. HEIC is not supported by Pillow itself: the worker should send a
# JPEG/PNG/WebP rendition for those (see docs/AI.md).
ALLOWED_FORMATS: tuple[str, ...] = ("JPEG", "MPO", "PNG", "WEBP", "GIF", "BMP", "TIFF", "AVIF")

_ORIENTATION_TAG = 0x0112
_ALPHA_MODES = {"RGBA", "LA", "PA", "RGBa", "La"}
_HIGH_BIT_MODES = {"I;16", "I;16B", "I;16L", "I;16N", "I", "F"}


def configure_pillow(max_pixels: int) -> None:
    """Process-wide Pillow guard; call once at start-up (and in tests).

    Pillow only *warns* between 1x and 2x MAX_IMAGE_PIXELS; the warning is escalated to an error
    (mapped to ImageTooLarge) so the limit is a hard limit.
    """
    Image.MAX_IMAGE_PIXELS = max_pixels
    warnings.filterwarnings("error", category=Image.DecompressionBombWarning)


def allowed_formats() -> list[str]:
    Image.init()
    return [f for f in ALLOWED_FORMATS if f in Image.OPEN]


@dataclass
class DecodedImage:
    #: RGB image (RGBA only when ``keep_alpha`` was requested and the source has alpha),
    #: EXIF-oriented and bounded by the requested size limits.
    image: Image.Image
    #: Full-resolution size of the EXIF-oriented source; bounding boxes are reported in this space.
    source_width: int
    source_height: int
    format: str
    has_alpha: bool
    #: Source ICC profile, kept only when the pixel values were not colour-converted (RGB/RGBA).
    icc_profile: bytes | None = None

    @property
    def scale_x(self) -> float:
        return self.source_width / self.image.width

    @property
    def scale_y(self) -> float:
        return self.source_height / self.image.height


def check_dimensions(width: int, height: int, max_pixels: int) -> None:
    if width <= 0 or height <= 0:
        raise UnsupportedImage(f"invalid image dimensions {width}x{height}")
    pixels = width * height
    if pixels > max_pixels:
        raise ImageTooLarge(
            f"image is {width}x{height} ({pixels / 1e6:.1f} MP); the limit is {max_pixels / 1e6:.1f} MP"
        )


def decode_image(
    data: bytes,
    *,
    max_pixels: int,
    max_side: int | None = None,
    max_output_pixels: int | None = None,
    keep_alpha: bool = False,
) -> DecodedImage:
    """Decode ``data`` into a bounded RGB(A) image.

    ``max_side`` bounds the longest edge of the result (analysis working copy). ``max_output_pixels``
    bounds the area instead (background removal keeps as much resolution as allowed).
    Alpha is composited over white unless ``keep_alpha`` is set.
    """
    if not data:
        raise UnsupportedImage("the object is empty")
    try:
        im = Image.open(io.BytesIO(data), formats=allowed_formats())
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageTooLarge(str(exc)) from None
    except UnidentifiedImageError:
        raise UnsupportedImage(
            "unrecognised or unsupported image format (supported: " + ", ".join(allowed_formats()) + ")"
        ) from None
    except (OSError, ValueError, SyntaxError, EOFError) as exc:
        raise UnsupportedImage(f"could not read the image header: {exc}") from None

    with im:
        fmt = im.format or "UNKNOWN"
        width, height = im.size
        check_dimensions(width, height, max_pixels)
        orientation = _orientation(im)
        icc = im.info.get("icc_profile") if im.mode in ("RGB", "RGBA") else None
        src_w, src_h = (height, width) if orientation in (5, 6, 7, 8) else (width, height)

        if fmt in ("JPEG", "MPO"):
            target = _draft_target(width, height, max_side, max_output_pixels)
            if target is not None:
                im.draft("RGB", target)
        try:
            im.load()
            ImageOps.exif_transpose(im, in_place=True)
            out, has_alpha = _normalise_mode(im, keep_alpha)
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise ImageTooLarge(str(exc)) from None
        except (OSError, ValueError, SyntaxError, EOFError, MemoryError) as exc:
            raise UnsupportedImage(f"could not decode the image: {exc}") from None

    out = bound_image(out, max_side=max_side, max_pixels=max_output_pixels)
    return DecodedImage(
        image=out,
        source_width=src_w,
        source_height=src_h,
        format=fmt,
        has_alpha=has_alpha,
        icc_profile=icc if isinstance(icc, bytes) and icc else None,
    )


def bound_image(image: Image.Image, *, max_side: int | None = None, max_pixels: int | None = None) -> Image.Image:
    """Down-scale (never up-scale) so the longest edge <= max_side and area <= max_pixels."""
    w, h = image.size
    factor = 1.0
    if max_side and max(w, h) > max_side:
        factor = min(factor, max_side / max(w, h))
    if max_pixels and w * h > max_pixels:
        factor = min(factor, math.sqrt(max_pixels / (w * h)))
    if factor >= 1.0:
        return image
    size = (max(1, round(w * factor)), max(1, round(h * factor)))
    return image.resize(size, Image.Resampling.LANCZOS, reducing_gap=3.0)


def _draft_target(width: int, height: int, max_side: int | None, max_pixels: int | None) -> tuple[int, int] | None:
    factor = 1.0
    if max_side and max(width, height) > max_side:
        factor = min(factor, max_side / max(width, height))
    if max_pixels and width * height > max_pixels:
        factor = min(factor, math.sqrt(max_pixels / (width * height)))
    if factor >= 1.0:
        return None
    # draft() picks the largest DCT scale whose result is still >= the requested size.
    return max(1, math.ceil(width * factor)), max(1, math.ceil(height * factor))


def _orientation(im: Image.Image) -> int:
    try:
        value = im.getexif().get(_ORIENTATION_TAG, 1)
        return int(value) if isinstance(value, int) else 1
    except Exception:  # malformed EXIF must not fail the request
        return 1


def _normalise_mode(im: Image.Image, keep_alpha: bool) -> tuple[Image.Image, bool]:
    if im.mode in _HIGH_BIT_MODES:
        arr = np.asarray(im, dtype=np.float32)
        top = 65535.0 if im.mode.startswith("I;16") else max(1.0, float(np.nanmax(arr)) if arr.size else 1.0)
        arr = np.nan_to_num(arr * (255.0 / top), nan=0.0)
        im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))  # 2-D uint8 -> mode "L"

    has_alpha = im.mode in _ALPHA_MODES or "transparency" in im.info
    if has_alpha:
        rgba = im.convert("RGBA")
        if keep_alpha:
            return rgba, True
        flattened = Image.new("RGB", rgba.size, (255, 255, 255))
        flattened.paste(rgba, mask=rgba.getchannel("A"))
        return flattened, True
    return im.convert("RGB"), False
