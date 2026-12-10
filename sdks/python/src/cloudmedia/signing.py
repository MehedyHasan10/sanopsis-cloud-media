"""Server-side signing helpers and webhook verification.

API secrets must never be shipped to browsers or mobile apps: sign on your backend and hand the
signed fields (or an upload token) to the client.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, List, Mapping, Optional, Tuple, Union

from .errors import ConfigurationError, WebhookSignatureError

WEBHOOK_SIGNATURE_HEADER = "X-CloudMedia-Signature"
DEFAULT_WEBHOOK_TOLERANCE = 300
_EXCLUDED = ("file", "api_key", "signature")


def form_value(value: Any) -> Optional[str]:
    """The exact string sent for a form value: lists -> comma list, booleans -> true/false."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (list, tuple)):
        return ",".join(form_value(v) or "" for v in value)
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def upload_signature_payload(params: Mapping[str, Any]) -> str:
    """Sorted ``k=v`` pairs joined by ``&`` (excluding ``file``, ``api_key``, ``signature`` and empty values)."""
    flat = {k: form_value(v) for k, v in params.items()}
    keys = sorted(k for k, v in flat.items() if v not in (None, "") and k not in _EXCLUDED)
    return "&".join(f"{k}={flat[k]}" for k in keys)


def sign_upload_params(api_key: Optional[str], api_secret: Optional[str], params: Mapping[str, Any], timestamp: Optional[int] = None) -> Dict[str, str]:
    """Fields for a Cloudinary-style signed upload: ``signature = hex(HMAC_SHA256(api_secret, payload))``.

    Returns the cleaned fields plus ``api_key``, ``timestamp`` and ``signature`` (all strings).
    """
    if not api_key or not api_secret:
        raise ConfigurationError("sign_upload_params needs api_key and api_secret (server-side only)")
    fields: Dict[str, str] = {}
    for k, v in params.items():
        s = form_value(v)
        if s not in (None, "") and k not in _EXCLUDED:
            fields[k] = s  # type: ignore[assignment]
    if timestamp is None:
        timestamp = int(fields["timestamp"]) if fields.get("timestamp") else int(time.time())
    fields["timestamp"] = str(int(timestamp))
    payload = upload_signature_payload(fields)
    signature = hmac.new(api_secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return {**fields, "api_key": api_key, "timestamp": fields["timestamp"], "signature": signature}


# ---------------------------------------------------------------------------------------------
# Webhooks
# ---------------------------------------------------------------------------------------------

_HEX64 = re.compile(r"^[0-9a-fA-F]{64}$")
_TS = re.compile(r"^\d{1,12}$")


def parse_signature_header(header: Optional[str]) -> Optional[Tuple[int, List[str]]]:
    """Parses ``t=<unix>,v1=<hex>[,v1=<hex>...]``. Returns ``(timestamp, signatures)`` or None."""
    if not header:
        return None
    timestamp: Optional[int] = None
    signatures: List[str] = []
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if not sep or not key.strip():
            continue
        key, value = key.strip(), value.strip()
        if key == "t" and _TS.match(value):
            timestamp = int(value)
        elif key == "v1" and _HEX64.match(value):
            signatures.append(value.lower())
    if timestamp is None or not signatures:
        return None
    return timestamp, signatures


def _to_bytes(payload: Union[str, bytes, bytearray, memoryview]) -> bytes:
    return payload.encode("utf-8") if isinstance(payload, str) else bytes(payload)


def verify_webhook_signature(
    payload: Union[str, bytes],
    header: Optional[str],
    secret: str,
    *,
    tolerance: Optional[float] = DEFAULT_WEBHOOK_TOLERANCE,
    now: Optional[float] = None,
) -> bool:
    """True when ``X-CloudMedia-Signature`` matches ``hex(HMAC_SHA256(secret, "<t>.<raw body>"))`` and
    ``t`` is within ``tolerance`` seconds of now. Pass the RAW request body (bytes or str)."""
    try:
        assert_valid_webhook(payload, header, secret, tolerance=tolerance, now=now)
        return True
    except WebhookSignatureError:
        return False


def assert_valid_webhook(
    payload: Union[str, bytes],
    header: Optional[str],
    secret: str,
    *,
    tolerance: Optional[float] = DEFAULT_WEBHOOK_TOLERANCE,
    now: Optional[float] = None,
) -> None:
    """Like :func:`verify_webhook_signature` but raises :class:`WebhookSignatureError`."""
    if not secret:
        raise ConfigurationError("Webhook secret is required")
    parsed = parse_signature_header(header)
    if not parsed:
        raise WebhookSignatureError(f"Missing or malformed {WEBHOOK_SIGNATURE_HEADER} header")
    timestamp, signatures = parsed
    current = time.time() if now is None else now
    if tolerance is not None and abs(current - timestamp) > tolerance:
        raise WebhookSignatureError("Webhook timestamp is outside the tolerance window")
    expected = hmac.new(secret.encode("utf-8"), f"{timestamp}.".encode("ascii") + _to_bytes(payload), hashlib.sha256).hexdigest()
    matched = False
    for sig in signatures:
        matched = hmac.compare_digest(expected, sig) or matched
    if not matched:
        raise WebhookSignatureError("Webhook signature does not match")


def construct_webhook_event(
    payload: Union[str, bytes],
    header: Optional[str],
    secret: str,
    *,
    tolerance: Optional[float] = DEFAULT_WEBHOOK_TOLERANCE,
    now: Optional[float] = None,
) -> Dict[str, Any]:
    """Verifies the signature and returns the parsed event ``{id, event, createdAt, projectId, data}``."""
    assert_valid_webhook(payload, header, secret, tolerance=tolerance, now=now)
    try:
        return json.loads(_to_bytes(payload).decode("utf-8"))
    except ValueError as exc:
        raise WebhookSignatureError("Webhook body is not valid JSON") from exc


def sign_webhook_payload(payload: Union[str, bytes], secret: str, timestamp: Optional[int] = None) -> str:
    """Builds a signature header value (useful to test your webhook endpoint)."""
    t = int(time.time()) if timestamp is None else int(timestamp)
    digest = hmac.new(secret.encode("utf-8"), f"{t}.".encode("ascii") + _to_bytes(payload), hashlib.sha256).hexdigest()
    return f"t={t},v1={digest}"
