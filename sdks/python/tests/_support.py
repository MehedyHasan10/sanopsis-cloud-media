"""Test support: shared vectors, sys.path setup, and a local HTTP test double recording requests."""

from __future__ import annotations

import email
import email.policy
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import parse_qsl, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "src")
if SRC not in sys.path:
    sys.path.insert(0, SRC)

with open(os.path.join(HERE, "..", "..", "test-vectors.json"), encoding="utf-8") as fh:
    VECTORS: Dict[str, Any] = json.load(fh)


class Recorded:
    def __init__(self, method: str, path: str, query: Dict[str, str], headers: Dict[str, str], body: bytes) -> None:
        self.method = method
        self.path = path
        self.query = query
        self.headers = headers
        self.body = body

    def json(self) -> Any:
        return json.loads(self.body.decode("utf-8"))

    def multipart(self) -> List[Dict[str, Any]]:
        """Parses a multipart/form-data body; returns parts in order."""
        raw = f"Content-Type: {self.headers['content-type']}\r\n\r\n".encode() + self.body
        msg = email.message_from_bytes(raw, policy=email.policy.HTTP)
        parts = []
        for part in msg.iter_parts():
            disp = part.get("Content-Disposition", "")
            params = dict(part["Content-Disposition"].params) if disp else {}
            entry: Dict[str, Any] = {"name": params.get("name")}
            content = part.get_payload(decode=True)
            if "filename" in params:
                entry.update(filename=params["filename"], type=part.get_content_type(), content=content)
            else:
                entry["value"] = content.decode("utf-8")
            parts.append(entry)
        return parts


Reply = Dict[str, Any]


class FakeApi:
    """Local http.server test double. ``handler(req, requests) -> {status, headers, json|body}``."""

    def __init__(self, handler: Callable[[Recorded, List[Recorded]], Optional[Reply]]) -> None:
        self.handler = handler
        self.requests: List[Recorded] = []
        api = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args: Any) -> None:  # silence
                pass

            def _handle(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                parsed = urlsplit(self.path)
                rec = Recorded(self.command, parsed.path, dict(parse_qsl(parsed.query)), {k.lower(): v for k, v in self.headers.items()}, body)
                api.requests.append(rec)
                reply = api.handler(rec, api.requests) or {}
                payload = reply.get("body", b"")
                headers = dict(reply.get("headers", {}))
                if "json" in reply:
                    payload = json.dumps(reply["json"]).encode("utf-8")
                    headers["Content-Type"] = "application/json"
                status = reply.get("status", 200)
                self.send_response(status)
                for k, v in headers.items():
                    self.send_header(k, v)
                if status != 204:
                    self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                if status != 204 and self.command != "HEAD":
                    self.wfile.write(payload)

            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = _handle

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self) -> "FakeApi":
        self.thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self.server.shutdown()
        self.server.server_close()


def asset(**overrides: Any) -> Dict[str, Any]:
    base = {
        "id": "a1",
        "projectId": "p1",
        "publicId": "products/shoe",
        "filename": "shoe.jpg",
        "format": "jpg",
        "extension": "jpg",
        "category": "IMAGE",
        "size": 3,
        "status": "READY",
        "access": "PUBLIC",
        "version": 1,
        "tags": [],
    }
    base.update(overrides)
    return base
