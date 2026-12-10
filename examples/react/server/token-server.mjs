// Tiny backend for the React example: mints upload tokens (the only place the API secret lives).
//   CLOUDMEDIA_API_URL=… CLOUDMEDIA_API_KEY=… CLOUDMEDIA_API_SECRET=… node server/token-server.mjs
import { createServer } from 'node:http';
import { CloudMedia } from '@cloudmedia/sdk';

const cm = CloudMedia.fromEnv();
const ALLOWED_ORIGIN = process.env.APP_ORIGIN ?? 'http://localhost:5173';
const MAX_BYTES = 50 * 1024 * 1024;

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  if (req.method !== 'POST' || req.url !== '/api/upload-token') return res.writeHead(404).end();

  // AUTHORISE THE USER HERE (cookie session, JWT …). Never mint tokens for anonymous callers in production.
  let body = '';
  for await (const chunk of req) body += chunk;
  const { size = 0 } = JSON.parse(body || '{}');
  if (size > MAX_BYTES) return res.writeHead(413, { 'content-type': 'application/json' }).end('{"error":"File too large"}');

  try {
    const token = await cm.createUploadToken({ folder: 'react-example', maxBytes: MAX_BYTES, allowedFormats: ['jpg', 'png', 'webp', 'gif', 'mp4', 'webm'], expiresIn: 600 });
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(token));
  } catch (err) {
    console.error(err);
    res.writeHead(502, { 'content-type': 'application/json' }).end('{"error":"Could not create upload token"}');
  }
}).listen(4000, () => console.log('token server on http://localhost:4000'));
