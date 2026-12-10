// Minimal webhook receiver (node:http, no framework) + an upload-token endpoint for browsers.
//   CLOUDMEDIA_WEBHOOK_SECRET=whsec_… node webhook-server.mjs
// Configure the webhook in the dashboard (or POST /api/v1/webhooks) to point at http://<host>:3000/webhooks/cloudmedia
import { createServer } from 'node:http';
import { CloudMedia, constructWebhookEvent, WebhookSignatureError } from '@cloudmedia/sdk';

const secret = process.env.CLOUDMEDIA_WEBHOOK_SECRET;
if (!secret) throw new Error('Set CLOUDMEDIA_WEBHOOK_SECRET');
const cm = CloudMedia.fromEnv();

async function readRaw(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks); // keep the RAW bytes: the signature covers them exactly
}

const server = createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/webhooks/cloudmedia') {
    const raw = await readRaw(req);
    try {
      const event = await constructWebhookEvent(raw, req.headers['x-cloudmedia-signature'], secret, { tolerance: 300 });
      console.log(`[${event.createdAt}] ${event.event}`, JSON.stringify(event.data));
      if (event.event === 'asset.processed') {
        // e.g. warm a derivative, update your DB, notify a user …
      }
      res.writeHead(204).end();
    } catch (err) {
      console.warn('rejected webhook:', err instanceof WebhookSignatureError ? err.message : err);
      res.writeHead(400).end();
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/api/upload-token') {
    // AUTHORISE THE USER HERE (session cookie, JWT …) before minting a token.
    const token = await cm.createUploadToken({ folder: 'user-uploads', maxBytes: 20 * 1024 * 1024, allowedFormats: ['jpg', 'png', 'webp'], expiresIn: 600 });
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(token));
    return;
  }

  res.writeHead(404).end();
});

server.listen(3000, () => console.log('listening on http://localhost:3000'));
