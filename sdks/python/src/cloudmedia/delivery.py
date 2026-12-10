"""Delivery URL building (no network).

    {media_url}/{cloud_name}/{type?}/{transformation?}/{v<version>?}/{public_id}.{ext}

Signed delivery URLs follow docs/API.md:
    sig = base64url(HMAC_SHA256(api_secret, "<api_key>\\n<path>\\n<exp>")), appended as ?exp=&sig=&key=
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import math
import time
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple
from urllib.parse import urlsplit

from .errors import ConfigurationError, TransformationError
from .transformation import (
    TRANSFORMATION_OPTION_KEYS,
    build_transformation,
    camelize_keys,
    encode_uri_component,
    serialize_step,
    to_step,
)

CATEGORY_URL_SEGMENT = {"IMAGE": "images", "VIDEO": "videos", "AUDIO": "audio", "DOCUMENT": "documents", "ARCHIVE": "files"}
_TYPE_ALIASES = {
    "image": "IMAGE", "images": "IMAGE",
    "video": "VIDEO", "videos": "VIDEO",
    "audio": "AUDIO",
    "document": "DOCUMENT", "documents": "DOCUMENT",
    "archive": "ARCHIVE", "archives": "ARCHIVE", "file": "ARCHIVE", "files": "ARCHIVE",
}

URL_ONLY_KEYS = frozenset(["transformation", "format", "version", "category", "resourceType", "signed", "expiresIn", "expiresAt", "download"])
DEFAULT_SRCSET_WIDTHS: Tuple[int, ...] = (320, 480, 640, 768, 1024, 1280, 1600, 1920)


def normalize_category(value: Optional[str]) -> Optional[str]:
    """``image`` / ``images`` / ``IMAGE`` -> ``IMAGE`` (None stays None)."""
    if not value:
        return None
    upper = value.upper()
    if upper in CATEGORY_URL_SEGMENT:
        return upper
    alias = _TYPE_ALIASES.get(value.lower())
    if not alias:
        raise TransformationError(f'Unknown resource type "{value}" (use image, video, audio, document or archive)')
    return alias


def build_delivery_path(
    public_id: str,
    *,
    cloud_name: Optional[str] = None,
    category: Optional[str] = None,
    extension: Optional[str] = None,
    transformation: str = "",
    version: Optional[int] = None,
) -> str:
    """Same as ``buildDeliveryPath`` in packages/shared/src/delivery-url.ts. Returns a path starting with ``/``."""
    parts: List[str] = []
    if cloud_name:
        parts.append(cloud_name)
    if category:
        parts.append(CATEGORY_URL_SEGMENT[category])
    if transformation:
        parts.append(transformation)
    if version:
        parts.append(f"v{version}")
    encoded = "/".join(encode_uri_component(s) for s in public_id.split("/"))
    parts.append(f"{encoded}.{extension}" if extension else encoded)
    return "/" + "/".join(parts)


def delivery_signature_payload(path: str, expires_at: int, api_key: Optional[str] = None) -> str:
    """The exact string covered by a delivery signature: ``"<api_key>\\n<path>\\n<exp>"``."""
    return f"{api_key or ''}\n{path}\n{expires_at}"


def base64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _normalize_options(options: Mapping[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in camelize_keys(dict(options)).items() if v is not None}


def resolve_transformation(options: Mapping[str, Any]) -> str:
    """Transformation string from ``transformation`` plus inline options (appended as the last step)."""
    opts = _normalize_options(options)
    inline: Dict[str, Any] = {}
    for key, value in opts.items():
        if key in URL_ONLY_KEYS:
            continue
        if key not in TRANSFORMATION_OPTION_KEYS:
            raise TransformationError(f'Unknown url option "{key}"')
        inline[key] = value
    parts = []
    base = build_transformation(opts.get("transformation"))
    if base:
        parts.append(base)
    if inline:
        step = serialize_step(to_step(inline))
        if step:
            parts.append(step)
    return "/".join(parts)


def _version(value: Any) -> Optional[int]:
    if value is None or value == "":
        return None
    if isinstance(value, str):
        value = value[1:] if value[:1] in ("v", "V") else value
        if not value.isdigit():
            raise TransformationError("version must be a positive integer")
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise TransformationError("version must be a positive integer")
    return value or None


def _prepare(media_url: Optional[str], cloud_name: Optional[str], public_id: str, opts: Dict[str, Any]) -> Tuple[str, str, str, List[Tuple[str, str]]]:
    if not media_url:
        raise ConfigurationError("media_url is required to build delivery URLs")
    if not public_id:
        raise TransformationError("public_id is required")
    base = media_url.rstrip("/")
    base_path = urlsplit(base).path.rstrip("/")
    fmt = opts.get("format")
    ext = None
    if fmt:
        ext = str(fmt).lower()
        ext = "jpg" if ext == "jpeg" else ext
    path = build_delivery_path(
        public_id.lstrip("/"),
        cloud_name=cloud_name or None,
        category=normalize_category(opts.get("category") or opts.get("resourceType")),
        extension=ext,
        transformation=resolve_transformation(opts),
        version=_version(opts.get("version")),
    )
    query = [("dl", "1")] if opts.get("download") else []
    return base, base_path, path, query


def _assemble(base: str, path: str, query: List[Tuple[str, str]], signature: Optional[Tuple[int, str, str]] = None) -> str:
    q: List[Tuple[str, str]] = []
    if signature:
        exp, sig, key = signature
        q.append(("exp", str(exp)))
        q.append(("sig", sig))
        if key:
            q.append(("key", key))
    q.extend(query)
    qs = "&".join(f"{encode_uri_component(k)}={encode_uri_component(v)}" for k, v in q)
    return base + path + (f"?{qs}" if qs else "")


def build_url(
    public_id: str,
    *,
    media_url: Optional[str],
    cloud_name: Optional[str] = None,
    api_key: Optional[str] = None,
    api_secret: Optional[str] = None,
    now: Optional[float] = None,
    **options: Any,
) -> str:
    """Builds a delivery URL. Options: ``transformation``, ``format`` (extension), ``version``,
    ``category``/``resource_type``, ``signed``, ``expires_in`` (default 3600), ``expires_at``,
    ``download`` and any inline transformation option (``width``, ``crop`` ...)."""
    opts = _normalize_options(options)
    base, base_path, path, query = _prepare(media_url, cloud_name, public_id, opts)
    if not opts.get("signed"):
        return _assemble(base, path, query)
    if not api_key or not api_secret:
        raise ConfigurationError("Signed URLs need api_key and api_secret (server-side only)")
    if opts.get("expiresAt") is not None:
        exp = int(math.floor(float(opts["expiresAt"])))
    else:
        current = time.time() if now is None else now
        exp = int(math.floor(current)) + int(opts.get("expiresIn") or 3600)
    payload = delivery_signature_payload(base_path + path, exp, api_key)
    sig = base64url(hmac.new(api_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).digest())
    return _assemble(base, path, query, (exp, sig, api_key))


def with_width(options: Mapping[str, Any], width: int) -> Dict[str, Any]:
    """Applies a target width the same way in every SDK: into the last options-dict step (scaling a
    pixel height proportionally, half-up), otherwise by appending a ``w_<width>,c_limit`` step."""
    opts = _normalize_options(options)

    def scale(step: Mapping[str, Any]) -> Dict[str, Any]:
        nxt = dict(step)
        nxt["width"] = width
        w0, h0 = step.get("width"), step.get("height")
        try:
            w0 = float(w0) if w0 is not None else None
            h0 = float(h0) if h0 is not None else None
        except (TypeError, ValueError):
            w0 = h0 = None
        if w0 is not None and h0 is not None and w0 > 1 and h0 > 1:
            nxt["height"] = int(math.floor(h0 * width / w0 + 0.5))
        return nxt

    inline = {k: v for k, v in opts.items() if k not in URL_ONLY_KEYS}
    if inline:
        rest = {k: v for k, v in opts.items() if k in URL_ONLY_KEYS}
        return {**rest, **scale(inline)}
    t = opts.get("transformation")
    if isinstance(t, Mapping):
        return {**opts, "transformation": scale(camelize_keys(t))}
    if isinstance(t, (list, tuple)) and t and isinstance(t[-1], Mapping):
        chain = list(t)
        chain[-1] = scale(camelize_keys(chain[-1]))
        return {**opts, "transformation": chain}
    chain = [] if t in (None, "") else (list(t) if isinstance(t, (list, tuple)) else [t])
    chain.append({"width": width, "crop": "limit"})
    return {**opts, "transformation": chain}


def build_srcset(
    public_id: str,
    *,
    media_url: Optional[str],
    cloud_name: Optional[str] = None,
    widths: Optional[Sequence[float]] = None,
    api_key: Optional[str] = None,
    api_secret: Optional[str] = None,
    **options: Any,
) -> str:
    """``srcset`` attribute value: ``"<url> 320w, <url> 640w, ..."``."""
    ws = sorted({int(math.floor(float(w) + 0.5)) for w in (widths or DEFAULT_SRCSET_WIDTHS)})
    entries = []
    for w in ws:
        if w <= 0:
            continue
        url = build_url(public_id, media_url=media_url, cloud_name=cloud_name, api_key=api_key, api_secret=api_secret, **with_width(options, w))
        entries.append(f"{url} {w}w")
    return ", ".join(entries)
