"""Stdlib webhook receiver + upload-token endpoint (no framework).

    CLOUDMEDIA_WEBHOOK_SECRET=whsec_... python webhook_server.py   # listens on :8000

    POST /webhooks/cloudmedia   verifies X-CloudMedia-Signature on the raw body
    POST /api/upload-token      returns {token, expiresAt, uploadUrl, header} for a browser/mobile upload
"""

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from cloudmedia import CloudMedia, CloudMediaError, WebhookSignatureError, construct_webhook_event

SECRET = os.environ.get("CLOUDMEDIA_WEBHOOK_SECRET", "")
cm = CloudMedia.from_env()


class Handler(BaseHTTPRequestHandler):
    def _reply(self, status: int, payload=None) -> None:
        body = b"" if payload is None else json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))  # RAW bytes: the signature covers them
        if self.path == "/webhooks/cloudmedia":
            try:
                event = construct_webhook_event(raw, self.headers.get("X-CloudMedia-Signature"), SECRET)
            except WebhookSignatureError as err:
                self._reply(400, {"error": err.message})
                return
            print(f"[{event.get('createdAt')}] {event['event']}: {json.dumps(event.get('data'))}")
            self._reply(204)
        elif self.path == "/api/upload-token":
            # AUTHORISE THE CALLER HERE before minting a token.
            try:
                token = cm.create_upload_token(folder="uploads", max_bytes=20 * 1024 * 1024, allowed_formats=["jpg", "png", "webp"], expires_in=600)
            except CloudMediaError as err:
                self._reply(502, {"error": "Could not create upload token", "requestId": err.request_id})
                return
            self._reply(200, token)
        else:
            self._reply(404, {"error": "Not found"})


if __name__ == "__main__":
    if not SECRET:
        raise SystemExit("Set CLOUDMEDIA_WEBHOOK_SECRET")
    print("listening on http://localhost:8000")
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
