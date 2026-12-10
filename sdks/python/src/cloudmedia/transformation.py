"""Transformation building.

    transformation := step ("/" step)*
    step           := param ("," param)*
    param          := key "_" value

``serialize_step`` reproduces ``serializeStep`` from packages/shared/src/transformations.ts: the
canonical parameter order the delivery service uses as its derivative cache key.
``build_transformation`` turns option dicts (``{"width": 500, "crop": "fill"}``) into that form.
Option keys may be camelCase (``aspectRatio``) or snake_case (``aspect_ratio``).
"""

from __future__ import annotations

import math
import re
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Union
from urllib.parse import quote

from .errors import TransformationError

GRAVITIES = ("auto", "entropy", "center", "north", "south", "east", "west", "north_east", "north_west", "south_east", "south_west")
CROP_MODES = ("fill", "fit", "limit", "pad", "scale", "crop", "thumb")
FLAGS = ("attachment", "keep_metadata", "progressive", "lossless", "animated", "no_enlarge")
VIDEO_CODECS = ("h264", "h265", "vp9", "av1")
AUDIO_CODECS = ("aac", "opus", "mp3", "none")

#: effect name -> (max value, default value or None). max == 0 means "takes no value".
EFFECTS: Dict[str, tuple] = {
    "grayscale": (0, None),
    "sepia": (100, 80),
    "blur": (2000, 100),
    "sharpen": (2000, 100),
    "brightness": (100, 20),
    "contrast": (100, 20),
    "saturation": (100, 20),
    "hue": (360, 90),
    "negate": (0, None),
    "pixelate": (200, 10),
    "trim": (100, 10),
}

TRANSFORMATION_OPTION_KEYS = frozenset(
    [
        "width", "height", "crop", "gravity", "x", "y", "aspectRatio", "quality", "format", "radius", "angle",
        "effect", "effects", "background", "border", "watermark", "overlay", "text", "dpr", "named", "flags",
        "page", "startOffset", "endOffset", "duration", "videoCodec", "audioCodec", "bitrate", "fps", "streamingProfile",
    ]
)

_NAMED_COLORS = {
    "white": "#ffffff",
    "black": "#000000",
    "transparent": "#00000000",
    "red": "#ff0000",
    "green": "#008000",
    "blue": "#0000ff",
    "gray": "#808080",
    "grey": "#808080",
    "yellow": "#ffff00",
    "orange": "#ffa500",
    "purple": "#800080",
    "pink": "#ffc0cb",
    "indigo": "#4f46e5",
}

TransformationInput = Union[str, Mapping[str, Any], Sequence[Union[str, Mapping[str, Any]]], None]

_SNAKE = re.compile(r"_([a-z0-9])")


def camel_case(key: str) -> str:
    """``aspect_ratio`` -> ``aspectRatio`` (camelCase keys are returned unchanged)."""
    return _SNAKE.sub(lambda m: m.group(1).upper(), key)


def camelize_keys(value: Any) -> Any:
    """Recursively converts dict keys to camelCase (values are untouched)."""
    if isinstance(value, Mapping):
        return {camel_case(str(k)): camelize_keys(v) for k, v in value.items()}
    return value


# ---------------------------------------------------------------------------------------------
# Encoding / number formatting identical to the JavaScript implementation
# ---------------------------------------------------------------------------------------------


def encode_uri_component(text: str) -> str:
    """Equivalent of JavaScript ``encodeURIComponent``."""
    return quote(text, safe="-_.!~*'()")


def format_number(n: Union[int, float]) -> str:
    """``String(Math.round(n * 10000) / 10000)`` from the server serializer, computed exactly."""
    if isinstance(n, bool):
        raise TransformationError("boolean is not a number")
    if isinstance(n, int):
        return str(n)
    if float(n).is_integer():
        return str(int(n))
    r = math.floor(n * 10000 + 0.5)
    sign = "-" if r < 0 else ""
    whole, frac = divmod(abs(r), 10000)
    frac_str = f"{frac:04d}".rstrip("0")
    if whole == 0 and not frac_str:
        return "0"
    return f"{sign}{whole}" + (f".{frac_str}" if frac_str else "")


def _plain_number(n: Union[int, float]) -> str:
    """JavaScript ``String(n)`` for effect values."""
    if isinstance(n, float) and n.is_integer():
        return str(int(n))
    return str(n) if isinstance(n, int) else repr(n)


def parse_color(key: str, raw: str) -> str:
    """Normalises a color (``white``, ``#fff``, ``rgb:ff0000``, ``ff000080``) to ``#rrggbb[aa]``."""
    if not isinstance(raw, str):
        raise TransformationError(f"{key} must be a hex color (rgb:rrggbb) or a color name")
    named = _NAMED_COLORS.get(raw.lower())
    if named:
        return named
    hexv = re.sub(r"^#", "", re.sub(r"^rgb:", "", raw, flags=re.I)).lower()
    if re.fullmatch(r"[0-9a-f]{3}", hexv):
        return "#" + "".join(c + c for c in hexv)
    if re.fullmatch(r"[0-9a-f]{6}([0-9a-f]{2})?", hexv):
        return "#" + hexv
    raise TransformationError(f"{key} must be a hex color (rgb:rrggbb) or a color name")


def _serialize_color(color: str) -> str:
    return "rgb:" + color.lstrip("#")


def _serialize_bitrate(value: Union[int, float]) -> str:
    v = int(value) if float(value).is_integer() else value
    if isinstance(v, int) and v % 1_000_000 == 0:
        return f"{v // 1_000_000}m"
    if isinstance(v, int) and v % 1_000 == 0:
        return f"{v // 1_000}k"
    return format_number(v)


def serialize_step(step: Mapping[str, Any]) -> str:
    """Emits a normalised step (camelCase keys, as produced by :func:`to_step`) in canonical order."""
    out: List[str] = []

    def push(key: str, value: Any) -> None:
        if value is None or value == "":
            return
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            out.append(f"{key}_{format_number(value)}")
        else:
            out.append(f"{key}_{value}")

    if step.get("named"):
        return f"t_{step['named']}"
    push("w", step.get("width"))
    push("h", step.get("height"))
    push("ar", step.get("aspectRatio"))
    push("c", step.get("crop"))
    push("g", step.get("gravity"))
    push("x", step.get("x"))
    push("y", step.get("y"))
    push("pg", step.get("page"))
    push("so", step.get("startOffset"))
    push("eo", step.get("endOffset"))
    push("du", step.get("duration"))
    push("a", step.get("angle"))
    push("r", step.get("radius"))
    effects = step.get("effects") or []
    if effects:
        push("e", ".".join(e["name"] if e.get("value") is None else f"{e['name']}:{_plain_number(e['value'])}" for e in effects))
    if step.get("background"):
        push("bg", _serialize_color(step["background"]))
    if step.get("border"):
        push("bo", f"{format_number(step['border']['width'])}_{_serialize_color(step['border']['color'])}")
    wm = step.get("watermark")
    if wm:
        push("wm", wm["publicId"].replace("/", ":"))
        push("wmg", wm.get("gravity"))
        push("wmo", wm.get("opacity"))
        push("wms", wm.get("scale"))
    ov = step.get("overlay")
    if ov:
        push("l", ov["publicId"].replace("/", ":"))
        push("lw", ov.get("width"))
        push("lg", ov.get("gravity"))
        push("lx", ov.get("x"))
        push("ly", ov.get("y"))
        push("lo", ov.get("opacity"))
    tx = step.get("text")
    if tx:
        push("tx", encode_uri_component(tx["text"]))
        push("txs", tx.get("size"))
        if tx.get("color"):
            push("txc", _serialize_color(tx["color"]))
        push("txg", tx.get("gravity"))
        if tx.get("font"):
            push("txf", encode_uri_component(tx["font"]))
        push("txx", tx.get("x"))
        push("txy", tx.get("y"))
    push("vc", step.get("videoCodec"))
    push("ac", step.get("audioCodec"))
    if step.get("bitrate") is not None:
        push("br", _serialize_bitrate(step["bitrate"]))
    push("fps", step.get("fps"))
    push("sp", step.get("streamingProfile"))
    push("dpr", step.get("dpr"))
    push("q", step.get("quality"))
    push("f", step.get("format"))
    if step.get("flags"):
        push("fl", ".".join(sorted(step["flags"])))
    return ",".join(out)


# ---------------------------------------------------------------------------------------------
# Options -> normalised step
# ---------------------------------------------------------------------------------------------

_INT_RE = re.compile(r"^-?\d+$")


def _to_number(key: str, value: Any) -> Union[int, float]:
    if isinstance(value, bool):
        raise TransformationError(f"{key} must be a number")
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not math.isfinite(value):
            raise TransformationError(f"{key} must be a number")
        return value
    if isinstance(value, str) and value.strip():
        s = value.strip()
        try:
            return int(s) if _INT_RE.match(s) else float(s)
        except ValueError:
            pass
    raise TransformationError(f"{key} must be a number")


def _opt_number(key: str, value: Any) -> Optional[Union[int, float]]:
    return None if value is None else _to_number(key, value)


def _aspect_ratio(value: Any) -> Union[int, float]:
    if isinstance(value, str):
        m = re.fullmatch(r"(\d{1,4}):(\d{1,4})", value.strip())
        if m:
            if int(m.group(2)) == 0 or int(m.group(1)) == 0:
                raise TransformationError("aspectRatio is out of range")
            return int(m.group(1)) / int(m.group(2))
    n = _to_number("aspectRatio", value)
    if n <= 0:
        raise TransformationError("aspectRatio must be positive")
    return n


def parse_effect(value: Any) -> Dict[str, Any]:
    """``'blur'``, ``'blur:300'`` or ``{'name': 'blur', 'value': 300}`` -> normalised effect."""
    if isinstance(value, str):
        name, sep, raw = value.partition(":")
        amount = _to_number(f"effect {name}", raw) if sep and raw != "" else None
    elif isinstance(value, Mapping):
        name = str(value.get("name"))
        amount = _opt_number(f"effect {name}", value.get("value"))
    else:
        raise TransformationError("effect must be a string or {name, value}")
    if name not in EFFECTS:
        raise TransformationError(f'Unknown effect "{name}". Supported: {", ".join(EFFECTS)}')
    max_value, default = EFFECTS[name]
    if amount is None:
        return {"name": name} if default is None else {"name": name, "value": default}
    if max_value == 0:
        raise TransformationError(f'Effect "{name}" takes no value')
    return {"name": name, "value": amount}


def _bitrate(value: Any) -> Union[int, float]:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value
    m = re.fullmatch(r"(\d{1,9})([km]?)", str(value).strip(), flags=re.I)
    if not m:
        raise TransformationError("bitrate must be a number or look like 800k / 2m")
    unit = m.group(2).lower()
    return int(m.group(1)) * (1_000_000 if unit == "m" else 1_000 if unit == "k" else 1)


def _compact(d: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}


def to_step(options: Mapping[str, Any]) -> Dict[str, Any]:
    """Converts friendly options into a normalised step. Raises :class:`TransformationError`."""
    if not isinstance(options, Mapping):
        raise TransformationError("Transformation options must be a mapping")
    o = {k: v for k, v in camelize_keys(options).items() if v is not None}
    for key in o:
        if key not in TRANSFORMATION_OPTION_KEYS:
            raise TransformationError(f'Unknown transformation option "{key}"')
    if "named" in o:
        if len(o) > 1:
            raise TransformationError("named (t_) must be the only option in its step")
        return {"named": str(o["named"])}

    step: Dict[str, Any] = {}
    step["width"] = _opt_number("width", o.get("width"))
    step["height"] = _opt_number("height", o.get("height"))
    if "aspectRatio" in o:
        step["aspectRatio"] = _aspect_ratio(o["aspectRatio"])
    step["crop"] = o.get("crop")
    step["gravity"] = o.get("gravity")
    step["x"] = _opt_number("x", o.get("x"))
    step["y"] = _opt_number("y", o.get("y"))
    step["page"] = _opt_number("page", o.get("page"))
    step["startOffset"] = _opt_number("startOffset", o.get("startOffset"))
    step["endOffset"] = _opt_number("endOffset", o.get("endOffset"))
    step["duration"] = _opt_number("duration", o.get("duration"))
    if "angle" in o:
        step["angle"] = o["angle"] if o["angle"] in ("auto", "hflip", "vflip") else _to_number("angle", o["angle"])
    if "radius" in o:
        step["radius"] = "max" if o["radius"] == "max" else _to_number("radius", o["radius"])

    effects: List[Any] = []
    if "effect" in o:
        effects.append(o["effect"])
    if o.get("effects"):
        effects.extend(o["effects"])
    if effects:
        parsed = [parse_effect(e) for e in effects]
        if len({e["name"] for e in parsed}) != len(parsed):
            raise TransformationError("Duplicate effect in one step")
        step["effects"] = parsed
    if o.get("background"):
        step["background"] = parse_color("background", o["background"])
    border = o.get("border")
    if border:
        if isinstance(border, str):
            i = border.find("_")
            if i <= 0:
                raise TransformationError("border must look like '4_rgb:000000' or {width, color}")
            step["border"] = {"width": _to_number("border", border[:i]), "color": parse_color("border", border[i + 1 :])}
        else:
            step["border"] = {"width": _to_number("border.width", border.get("width")), "color": parse_color("border", border.get("color"))}
    wm = o.get("watermark")
    if wm:
        wm = {"publicId": wm} if isinstance(wm, str) else wm
        if not wm.get("publicId"):
            raise TransformationError("watermark.publicId is required")
        step["watermark"] = _compact(
            {
                "publicId": wm["publicId"],
                "gravity": wm.get("gravity"),
                "opacity": _opt_number("watermark.opacity", wm.get("opacity")),
                "scale": _opt_number("watermark.scale", wm.get("scale")),
            }
        )
    ov = o.get("overlay")
    if ov:
        ov = {"publicId": ov} if isinstance(ov, str) else ov
        if not ov.get("publicId"):
            raise TransformationError("overlay.publicId is required")
        step["overlay"] = _compact(
            {
                "publicId": ov["publicId"],
                "width": _opt_number("overlay.width", ov.get("width")),
                "gravity": ov.get("gravity"),
                "x": _opt_number("overlay.x", ov.get("x")),
                "y": _opt_number("overlay.y", ov.get("y")),
                "opacity": _opt_number("overlay.opacity", ov.get("opacity")),
            }
        )
    tx = o.get("text")
    if tx is not None:
        tx = {"text": tx} if isinstance(tx, str) else tx
        if not tx.get("text"):
            raise TransformationError("text.text is required")
        step["text"] = _compact(
            {
                "text": tx["text"],
                "size": _opt_number("text.size", tx.get("size")),
                "color": parse_color("text.color", tx["color"]) if tx.get("color") else None,
                "gravity": tx.get("gravity"),
                "font": tx.get("font"),
                "x": _opt_number("text.x", tx.get("x")),
                "y": _opt_number("text.y", tx.get("y")),
            }
        )
    step["videoCodec"] = o.get("videoCodec")
    step["audioCodec"] = o.get("audioCodec")
    if "bitrate" in o:
        step["bitrate"] = _bitrate(o["bitrate"])
    step["fps"] = _opt_number("fps", o.get("fps"))
    step["streamingProfile"] = o.get("streamingProfile")
    if "dpr" in o:
        step["dpr"] = "auto" if o["dpr"] == "auto" else _to_number("dpr", o["dpr"])
    if "quality" in o:
        step["quality"] = "auto" if o["quality"] == "auto" else _to_number("quality", o["quality"])
    if o.get("format"):
        fmt = str(o["format"]).lower()
        step["format"] = "jpg" if fmt == "jpeg" else fmt
    if "flags" in o:
        flags = o["flags"]
        items = [str(f) for f in flags] if isinstance(flags, (list, tuple, set)) else str(flags).split(".")
        step["flags"] = sorted({f for f in items if f})
    return _compact(step)


def _trim_slashes(s: str) -> str:
    return s.strip("/")


def build_transformation(value: TransformationInput) -> str:
    """Builds a transformation string.

    >>> build_transformation({"width": 500, "height": 300, "crop": "fill", "quality": "auto"})
    'w_500,h_300,c_fill,q_auto'
    >>> build_transformation([{"width": 800}, "e_grayscale"])
    'w_800/e_grayscale'
    """
    if value is None:
        return ""
    if isinstance(value, str):
        return _trim_slashes(value)
    steps: Iterable[Any] = [value] if isinstance(value, Mapping) else value
    parts = []
    for s in steps:
        part = _trim_slashes(s) if isinstance(s, str) else serialize_step(to_step(s))
        if part:
            parts.append(part)
    return "/".join(parts)
