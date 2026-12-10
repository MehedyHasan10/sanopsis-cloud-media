"""Error hierarchy. Every exception raised by the SDK derives from :class:`CloudMediaError`."""

from __future__ import annotations

import email.utils
import time
from typing import Any, Mapping, Optional


class CloudMediaError(Exception):
    """Base error.

    Attributes:
        status_code: HTTP status, or 0 when no response was received / local validation failed.
        message: Human readable message.
        request_id: Request id from the error envelope or the ``X-Request-Id`` header.
        details: Machine-readable details from the envelope (validation messages, ``retryAfterSeconds`` ...).
    """

    def __init__(self, message: str, *, status_code: int = 0, request_id: Optional[str] = None, details: Any = None) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.request_id = request_id
        self.details = details

    def __str__(self) -> str:  # pragma: no cover - trivial
        suffix = f" (request id {self.request_id})" if self.request_id else ""
        return f"{self.message}{suffix}"


class APIError(CloudMediaError):
    """The API answered with a non-2xx status."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        error: str = "",
        request_id: Optional[str] = None,
        details: Any = None,
        headers: Optional[Mapping[str, str]] = None,
        body: Any = None,
    ) -> None:
        super().__init__(message, status_code=status_code, request_id=request_id, details=details)
        self.error = error
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self.body = body


class ValidationError(APIError):
    """400 / 422."""


class AuthenticationError(APIError):
    """401."""


class PermissionDeniedError(APIError):
    """403."""


class NotFoundError(APIError):
    """404."""


class ConflictError(APIError):
    """409."""


class PayloadTooLargeError(APIError):
    """413."""


class RateLimitError(APIError):
    """429. ``retry_after`` is the number of seconds the server asked to wait, when known."""

    @property
    def retry_after(self) -> Optional[float]:
        return retry_after_seconds(self.headers, self.details)


class ServerError(APIError):
    """5xx."""


class APIConnectionError(CloudMediaError):
    """No response: DNS/TCP/TLS failure."""


class APITimeoutError(APIConnectionError):
    """The request timed out."""


class TransformationError(CloudMediaError, ValueError):
    """Invalid transformation / URL options (raised locally)."""


class WebhookSignatureError(CloudMediaError):
    """Webhook signature missing, malformed, expired or not matching."""


class ConfigurationError(CloudMediaError):
    """Missing configuration (credentials, media URL, ...)."""


def api_error_for(status: int, message: str, **kwargs: Any) -> APIError:
    if status in (400, 422):
        cls: type = ValidationError
    elif status == 401:
        cls = AuthenticationError
    elif status == 403:
        cls = PermissionDeniedError
    elif status == 404:
        cls = NotFoundError
    elif status == 409:
        cls = ConflictError
    elif status == 413:
        cls = PayloadTooLargeError
    elif status == 429:
        cls = RateLimitError
    elif status >= 500:
        cls = ServerError
    else:
        cls = APIError
    return cls(message, status_code=status, **kwargs)


def retry_after_seconds(headers: Mapping[str, str], details: Any = None, now: Optional[float] = None) -> Optional[float]:
    """Seconds to wait from ``Retry-After`` (delta-seconds or HTTP date) or ``details.retryAfterSeconds``."""
    raw = None
    for key, value in headers.items():
        if key.lower() == "retry-after":
            raw = value
            break
    if raw is not None and raw.strip():
        value = raw.strip()
        try:
            return float(value)
        except ValueError:
            try:
                parsed = email.utils.parsedate_to_datetime(value)
                return max(0.0, parsed.timestamp() - (now if now is not None else time.time()))
            except (TypeError, ValueError):
                pass
    if isinstance(details, Mapping) and "retryAfterSeconds" in details:
        try:
            seconds = float(details["retryAfterSeconds"])
            if seconds >= 0:
                return seconds
        except (TypeError, ValueError):
            pass
    return None
