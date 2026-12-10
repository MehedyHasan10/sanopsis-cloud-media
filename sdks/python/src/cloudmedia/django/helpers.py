"""Framework-light helpers used by the storage backend and template tags (no Django import at module level)."""

from __future__ import annotations

import html
import os
import re
import unicodedata
from typing import Any, Dict, Mapping, Optional, Sequence, Tuple

from ..client import CloudMedia
from ..delivery import DEFAULT_SRCSET_WIDTHS, build_url, with_width

#: Extensions that are split off stored names to become the delivery format.
KNOWN_EXTENSIONS = frozenset(
    "jpg jpeg png webp avif gif bmp tif tiff heic heif svg mp4 m4v mov avi mkv webm mpeg mpg mp3 wav aac flac ogg opus m4a "
    "pdf doc docx xls xlsx ppt pptx csv txt md json zip rar tar gz tgz 7z m3u8".split()
)

_client_cache: Dict[str, CloudMedia] = {}


def settings_dict() -> Dict[str, Any]:
    """``settings.CLOUDMEDIA`` when Django is configured, else ``{}``."""
    try:
        from django.conf import settings  # type: ignore

        return dict(getattr(settings, "CLOUDMEDIA", {}) or {})
    except Exception:
        return {}


def get_client(overrides: Optional[Mapping[str, Any]] = None) -> CloudMedia:
    """Client configured from ``settings.CLOUDMEDIA`` (keys API_URL, MEDIA_URL, CLOUD_NAME, API_KEY,
    API_SECRET, TIMEOUT) with the ``CLOUDMEDIA_*`` environment variables as fallback."""
    conf = {**settings_dict(), **(overrides or {})}

    def pick(key: str) -> Optional[str]:
        return conf.get(key) or os.environ.get(f"CLOUDMEDIA_{key}") or None

    config = {
        "api_url": pick("API_URL"),
        "media_url": pick("MEDIA_URL"),
        "cloud_name": pick("CLOUD_NAME"),
        "api_key": pick("API_KEY"),
        "api_secret": pick("API_SECRET"),
    }
    timeout = conf.get("TIMEOUT")
    cache_key = repr(sorted(config.items())) + repr(timeout)
    client = _client_cache.get(cache_key)
    if client is None:
        client = CloudMedia(**config, **({"timeout": float(timeout)} if timeout else {}))
        _client_cache[cache_key] = client
    return client


def split_name(name: str) -> Tuple[str, Optional[str]]:
    """``"products/shoe.jpg"`` -> ``("products/shoe", "jpg")``; unknown extensions stay in the public id."""
    clean = name.replace("\\", "/").lstrip("/")
    base, dot, ext = clean.rpartition(".")
    if dot and base and "/" not in ext and ext.lower() in KNOWN_EXTENSIONS:
        return base, ext.lower()
    return clean, None


def slugify_segment(text: str) -> str:
    """Valid public-id segment from arbitrary text (mirrors the server's slugifyFilename)."""
    normalized = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in normalized if not unicodedata.combining(c))
    slug = re.sub(r"[^A-Za-z0-9_.-]+", "_", stripped)
    slug = re.sub(r"_{2,}", "_", slug).strip("._")[:100]
    return slug or "file"


def _name_of(value: Any) -> str:
    """Accepts a FieldFile / File (``.name``), an asset dict (``publicId``) or a string."""
    if value is None:
        return ""
    if isinstance(value, Mapping):
        public_id = value.get("publicId") or ""
        ext = value.get("extension") or value.get("format")
        return f"{public_id}.{ext}" if public_id and ext else public_id
    name = getattr(value, "name", value)
    return str(name or "")


def media_url(value: Any, client: Optional[CloudMedia] = None, **options: Any) -> str:
    """Delivery URL for a stored file / public id, with transformation options (``width=400, crop="fill"``)."""
    name = _name_of(value)
    if not name:
        return ""
    public_id, ext = split_name(name)
    if ext and "format" not in options:
        options["format"] = ext
    cm = client or get_client()
    return cm.url(public_id, **options)


def srcset(value: Any, widths: Optional[Sequence[int]] = None, client: Optional[CloudMedia] = None, **options: Any) -> str:
    name = _name_of(value)
    if not name:
        return ""
    public_id, ext = split_name(name)
    if ext and "format" not in options:
        options["format"] = ext
    cm = client or get_client()
    return cm.srcset(public_id, widths=widths, **options)


def parse_widths(value: Any) -> Optional[Sequence[int]]:
    if value is None or value == "":
        return None
    if isinstance(value, str):
        return [int(v) for v in re.split(r"[,\s]+", value.strip()) if v]
    return [int(v) for v in value]


def image_tag(
    value: Any,
    alt: str = "",
    width: Optional[int] = None,
    height: Optional[int] = None,
    sizes: Optional[str] = None,
    widths: Any = None,
    client: Optional[CloudMedia] = None,
    loading: str = "lazy",
    css_class: Optional[str] = None,
    **options: Any,
) -> str:
    """``<img>`` with ``src``/``srcset``/``sizes``. ``width`` is the display width (src uses it; srcset goes up to 2x)."""
    name = _name_of(value)
    if not name:
        return ""
    public_id, ext = split_name(name)
    if ext and "format" not in options:
        options["format"] = ext
    cm = client or get_client()
    candidates = list(parse_widths(widths) or DEFAULT_SRCSET_WIDTHS)
    if width:
        w = int(width)
        candidates = sorted({c for c in candidates if c <= 2 * w} | {w, min(2 * w, 8192)})
    src_width = int(width) if width else max(candidates)
    src = build_url(public_id, media_url=cm.media_url, cloud_name=cm.cloud_name, api_key=cm.api_key, api_secret=cm.api_secret, **with_width(options, src_width))
    srcset_value = cm.srcset(public_id, widths=candidates, **options)
    sizes_value = sizes or (f"(max-width: {int(width)}px) 100vw, {int(width)}px" if width else "100vw")
    attrs = [("src", src), ("srcset", srcset_value), ("sizes", sizes_value), ("alt", alt or ""), ("loading", loading), ("decoding", "async")]
    if width:
        attrs.append(("width", str(int(width))))
    if height:
        attrs.append(("height", str(int(height))))
    if css_class:
        attrs.append(("class", css_class))
    return "<img " + " ".join(f'{k}="{html.escape(v, quote=True)}"' for k, v in attrs) + ">"
