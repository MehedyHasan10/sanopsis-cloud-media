"""urllib-based transport: auth, timeouts, retries (429/5xx/network) honouring Retry-After."""

from __future__ import annotations

import base64
import json
import random
import socket
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Callable, Dict, Iterable, Mapping, Optional, Union
from urllib.parse import quote

from ._version import __version__
from .errors import APIConnectionError, APIError, APITimeoutError, api_error_for, retry_after_seconds

USER_AGENT = f"cloudmedia-python/{__version__}"

BodyFactory = Callable[[], Union[bytes, Iterable[bytes]]]


def api_base(api_url: str) -> str:
    trimmed = api_url.rstrip("/")
    return trimmed if trimmed.endswith("/api/v1") else f"{trimmed}/api/v1"


def _query_value(value: Any) -> Optional[str]:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, datetime):
        return value.isoformat().replace("+00:00", "Z")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (list, tuple, set)):
        return ",".join(str(v) for v in value)
    return str(value)


def encode_query(query: Optional[Mapping[str, Any]]) -> str:
    if not query:
        return ""
    parts = []
    for key, value in query.items():
        s = _query_value(value)
        if s is None or s == "":
            continue
        parts.append(f"{quote(str(key), safe='')}={quote(s, safe='')}")
    return f"?{'&'.join(parts)}" if parts else ""


def backoff_delay(attempt: int, max_delay: float) -> float:
    """Exponential back-off with jitter: 0.5 s, 1 s, 2 s ... capped (seconds)."""
    base = min(max_delay, 0.5 * (2**attempt))
    return base * (0.75 + random.random() * 0.5)


@dataclass
class Response:
    status: int
    headers: Dict[str, str]
    body: bytes

    def json(self) -> Any:
        if not self.body:
            return None
        return json.loads(self.body.decode("utf-8"))


@dataclass
class HttpClient:
    api_url: str
    api_key: Optional[str] = None
    api_secret: Optional[str] = None
    access_token: Optional[str] = None
    timeout: float = 60.0
    max_retries: int = 2
    max_retry_delay: float = 60.0
    headers: Dict[str, str] = field(default_factory=dict)
    #: Injectable for tests.
    sleep: Callable[[float], None] = time.sleep
    opener: Optional[urllib.request.OpenerDirector] = None

    def url(self, path: str, query: Optional[Mapping[str, Any]] = None) -> str:
        if not self.api_url:
            from .errors import ConfigurationError

            raise ConfigurationError("api_url is required for API calls")
        return api_base(self.api_url) + path + encode_query(query)

    def auth_headers(self) -> Dict[str, str]:
        if self.api_key and self.api_secret:
            token = base64.b64encode(f"{self.api_key}:{self.api_secret}".encode("utf-8")).decode("ascii")
            return {"Authorization": f"Basic {token}"}
        if self.access_token:
            return {"Authorization": f"Bearer {self.access_token}"}
        return {}

    # -----------------------------------------------------------------------------------------

    def request(
        self,
        method: str,
        path: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        json_body: Any = None,
        body: Optional[BodyFactory] = None,
        headers: Optional[Mapping[str, str]] = None,
        auth: bool = True,
        raw: bool = False,
        stream_to: Optional[Callable[[bytes], None]] = None,
        timeout: Optional[float] = None,
    ) -> Any:
        """Sends a request with retries. Returns parsed JSON (or bytes with ``raw=True``)."""
        hdrs: Dict[str, str] = {"Accept": "application/json", "User-Agent": USER_AGENT, **self.headers}
        if auth:
            hdrs.update(self.auth_headers())
        factory = body
        if json_body is not None:
            encoded = json.dumps(json_body, separators=(",", ":")).encode("utf-8")
            hdrs["Content-Type"] = "application/json"
            factory = lambda: encoded  # noqa: E731
        if headers:
            hdrs.update(headers)
        url = self.url(path, query)
        response = self._send(method, url, hdrs, factory, timeout, stream_to)
        if raw or stream_to:
            return response.body
        if response.status == 204 or not response.body:
            return None
        ctype = response.headers.get("content-type", "")
        text = response.body.decode("utf-8", errors="replace")
        if "json" in ctype or text.lstrip()[:1] in ("{", "[", '"'):
            try:
                return json.loads(text)
            except ValueError:
                pass
        return text

    def _open(self, req: urllib.request.Request, timeout: float):  # pragma: no cover - thin wrapper
        if self.opener is not None:
            return self.opener.open(req, timeout=timeout)
        return urllib.request.urlopen(req, timeout=timeout)

    def _send(
        self,
        method: str,
        url: str,
        headers: Dict[str, str],
        factory: Optional[BodyFactory],
        timeout: Optional[float],
        stream_to: Optional[Callable[[bytes], None]],
    ) -> Response:
        attempt = 0
        while True:
            data = factory() if factory else None
            req = urllib.request.Request(url, data=data, headers=headers, method=method)  # type: ignore[arg-type]
            try:
                with self._open(req, timeout if timeout is not None else self.timeout) as res:
                    resp_headers = {k.lower(): v for k, v in res.headers.items()}
                    if stream_to is not None:
                        while True:
                            chunk = res.read(256 * 1024)
                            if not chunk:
                                break
                            stream_to(chunk)
                        return Response(res.status, resp_headers, b"")
                    return Response(res.status, resp_headers, res.read())
            except urllib.error.HTTPError as http_err:
                error = self._error(http_err)
                retryable = http_err.code == 429 or http_err.code >= 500
                if retryable and attempt < self.max_retries:
                    wait = retry_after_seconds(error.headers, error.details)
                    delay = wait if wait is not None else backoff_delay(attempt, self.max_retry_delay)
                    if delay <= self.max_retry_delay:
                        self.sleep(delay)
                        attempt += 1
                        continue
                raise error from None
            except (socket.timeout, TimeoutError) as exc:
                failure: Exception = APITimeoutError(f"Request timed out: {method} {url}")
                cause: Exception = exc
            except urllib.error.URLError as exc:
                reason = exc.reason
                if isinstance(reason, (socket.timeout, TimeoutError)):
                    failure, cause = APITimeoutError(f"Request timed out: {method} {url}"), exc
                else:
                    failure, cause = APIConnectionError(f"Network error: {method} {url}: {reason}"), exc
            except (ConnectionError, OSError) as exc:
                failure, cause = APIConnectionError(f"Network error: {method} {url}: {exc}"), exc
            if attempt < self.max_retries:
                self.sleep(backoff_delay(attempt, self.max_retry_delay))
                attempt += 1
                continue
            raise failure from cause

    @staticmethod
    def _error(http_err: urllib.error.HTTPError) -> APIError:
        headers = {k.lower(): v for k, v in (http_err.headers.items() if http_err.headers else [])}
        try:
            raw = http_err.read()
        except Exception:  # pragma: no cover - defensive
            raw = b""
        text = raw.decode("utf-8", errors="replace")
        body: Any = text
        try:
            body = json.loads(text) if text else None
        except ValueError:
            pass
        envelope = body if isinstance(body, dict) else {}
        message = envelope.get("message") if isinstance(envelope.get("message"), str) and envelope.get("message") else (text[:500] if text else f"HTTP {http_err.code}")
        return api_error_for(
            http_err.code,
            message,
            error=envelope.get("error") if isinstance(envelope.get("error"), str) else (http_err.reason or ""),
            request_id=envelope.get("requestId") if isinstance(envelope.get("requestId"), str) else headers.get("x-request-id"),
            details=envelope.get("details"),
            headers=headers,
            body=body,
        )
