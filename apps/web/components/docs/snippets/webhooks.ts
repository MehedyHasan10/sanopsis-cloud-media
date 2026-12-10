import type { DocsValues } from '../docs-values';
import { code, CURL_AUTH, type Snippet } from './common';

export function createWebhookSnippet(v: DocsValues): string {
  return code`
    # Needs the "webhooks:manage" scope (or create it in the dashboard)
    curl -X POST "${v.apiBase}/webhooks" \\
      ${CURL_AUTH} \\
      -H "Content-Type: application/json" \\
      -d '{"url":"https://your-app.example/webhooks/cloudmedia","events":["asset.uploaded","asset.deleted","job.failed"],"name":"Catalog sync"}'
    # The response contains "secret" exactly once: store it as CLOUDMEDIA_WEBHOOK_SECRET.
    # Rotate with POST /webhooks/:id/rotate-secret, send a test event with POST /webhooks/:id/test.
  `;
}

export function webhookPayloadJson(v: DocsValues): string {
  return JSON.stringify(
    {
      id: '0193c1e2-7a10-7c3e-9f51-2b8d4e6a0c11',
      event: 'asset.uploaded',
      createdAt: '2026-01-01T12:00:00.000Z',
      projectId: v.projectId,
      data: { assetId: '<asset_id>', publicId: 'products/red-sneaker', format: 'jpg', size: 245811, access: 'PUBLIC' },
    },
    null,
    2,
  );
}

export function webhookHeadersText(v: DocsValues): string {
  return code`
    POST /webhooks/cloudmedia HTTP/1.1
    Content-Type: application/json
    User-Agent: ${v.appName}-Webhooks/1.0
    X-CloudMedia-Event: asset.uploaded
    X-CloudMedia-Delivery: 0193c1e2-7a10-7c3e-9f51-2b8d4e6a0c11
    X-CloudMedia-Signature: t=1767268800,v1=5f2b8c…
  `;
}

export function verifyWebhookSnippets(): Snippet[] {
  return [
    {
      lang: 'javascript',
      label: 'Node.js',
      code: code`
        import crypto from 'node:crypto';
        import express from 'express';

        const SECRET = process.env.CLOUDMEDIA_WEBHOOK_SECRET;
        const TOLERANCE_SECONDS = 300;

        // X-CloudMedia-Signature: t=<unix>,v1=<hex HMAC_SHA256(secret, "<t>.<raw body>")>
        function verifyWebhook(rawBody, header, secret) {
          let timestamp = NaN;
          const signatures = [];
          for (const part of (header || '').split(',')) {
            const [key, value] = part.trim().split('=');
            if (key === 't') timestamp = Number(value);
            else if (key === 'v1' && value) signatures.push(value.toLowerCase());
          }
          if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > TOLERANCE_SECONDS) return false;
          const expected = Buffer.from(crypto.createHmac('sha256', secret).update(timestamp + '.').update(rawBody).digest('hex'));
          return signatures.some((signature) => {
            const received = Buffer.from(signature);
            return received.length === expected.length && crypto.timingSafeEqual(received, expected);
          });
        }

        const app = express();

        // Verify the RAW body: re-serialised JSON would not match the signature.
        app.post('/webhooks/cloudmedia', express.raw({ type: 'application/json' }), (req, res) => {
          if (!verifyWebhook(req.body, req.get('X-CloudMedia-Signature'), SECRET)) {
            return res.status(400).send('Invalid signature');
          }
          const event = JSON.parse(req.body.toString('utf8'));
          // Deliveries can be retried: de-duplicate on event.id (also sent as X-CloudMedia-Delivery).
          console.log(event.event, event.data);
          res.sendStatus(204);
        });

        app.listen(3000);
      `,
    },
    {
      lang: 'sdk',
      code: code`
        import express from 'express';
        import { constructWebhookEvent, WEBHOOK_SIGNATURE_HEADER } from '@cloudmedia/sdk';

        const app = express();

        app.post('/webhooks/cloudmedia', express.raw({ type: 'application/json' }), async (req, res) => {
          let event;
          try {
            // Checks the HMAC (constant-time) and the timestamp tolerance, then parses the JSON.
            event = await constructWebhookEvent(req.body, req.get(WEBHOOK_SIGNATURE_HEADER), process.env.CLOUDMEDIA_WEBHOOK_SECRET, { tolerance: 300 });
          } catch {
            return res.status(400).send('Invalid signature');
          }
          console.log(event.event, event.data);
          res.sendStatus(204);
        });

        app.listen(3000);
      `,
    },
    {
      lang: 'python',
      label: 'Python (Flask)',
      code: code`
        import hashlib
        import hmac
        import os
        import time

        from flask import Flask, abort, request

        SECRET = os.environ["CLOUDMEDIA_WEBHOOK_SECRET"].encode()
        TOLERANCE_SECONDS = 300

        app = Flask(__name__)


        def verify_webhook(raw_body: bytes, header: str) -> bool:
            timestamp, signatures = None, []
            for part in header.split(","):
                key, _, value = part.strip().partition("=")
                if key == "t" and value.isdigit():
                    timestamp = int(value)
                elif key == "v1" and value:
                    signatures.append(value.lower().encode())
            if timestamp is None or abs(time.time() - timestamp) > TOLERANCE_SECONDS:
                return False
            expected = hmac.new(SECRET, f"{timestamp}.".encode() + raw_body, hashlib.sha256).hexdigest().encode()
            return any(hmac.compare_digest(expected, signature) for signature in signatures)


        @app.post("/webhooks/cloudmedia")
        def cloudmedia_webhook():
            raw_body = request.get_data()  # raw bytes, before any JSON parsing
            if not verify_webhook(raw_body, request.headers.get("X-CloudMedia-Signature", "")):
                abort(400)
            event = request.get_json()
            # Deliveries can be retried: de-duplicate on event["id"].
            print(event["event"], event["data"])
            return "", 204
      `,
    },
    {
      lang: 'php',
      code: code`
        <?php
        function verify_cloudmedia_webhook(string $payload, string $header, string $secret, int $tolerance = 300): bool
        {
            $timestamp = null;
            $signatures = [];
            foreach (explode(',', $header) as $part) {
                $pair = explode('=', trim($part), 2);
                if (count($pair) !== 2) {
                    continue;
                }
                [$key, $value] = $pair;
                if ($key === 't' && ctype_digit($value)) {
                    $timestamp = (int) $value;
                } elseif ($key === 'v1' && $value !== '') {
                    $signatures[] = strtolower($value);
                }
            }
            if ($timestamp === null || abs(time() - $timestamp) > $tolerance) {
                return false;
            }
            $expected = hash_hmac('sha256', $timestamp . '.' . $payload, $secret);
            foreach ($signatures as $signature) {
                if (hash_equals($expected, $signature)) {
                    return true;
                }
            }
            return false;
        }

        $payload = file_get_contents('php://input'); // raw body
        $header = $_SERVER['HTTP_X_CLOUDMEDIA_SIGNATURE'] ?? '';
        if (!verify_cloudmedia_webhook($payload, $header, getenv('CLOUDMEDIA_WEBHOOK_SECRET'))) {
            http_response_code(400);
            exit('Invalid signature');
        }
        $event = json_decode($payload, true);
        // Deliveries can be retried: de-duplicate on $event['id'].
        http_response_code(204);
      `,
    },
  ];
}
