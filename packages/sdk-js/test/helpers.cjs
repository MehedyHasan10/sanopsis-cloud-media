'use strict';
// Test helpers: a local HTTP test server that records requests and replies from a handler.
// (A test double for the CloudMedia API — used only to assert request shapes.)

const http = require('node:http');
const path = require('node:path');

const vectors = require(path.join(__dirname, '..', '..', '..', 'sdks', 'test-vectors.json'));

/**
 * Starts a server. `handler(req)` receives { method, path, query, headers, body (Buffer) } and
 * returns { status?, headers?, json?, body? } (or a Promise of it).
 */
async function startServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://localhost');
      const record = {
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      requests.push(record);
      try {
        const reply = (await handler(record, requests)) || {};
        const headers = { ...(reply.headers || {}) };
        let body = reply.body;
        if (reply.json !== undefined) {
          headers['content-type'] = 'application/json';
          body = JSON.stringify(reply.json);
        }
        res.writeHead(reply.status || 200, headers);
        res.end(body);
      } catch (err) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ statusCode: 500, error: 'Internal Server Error', message: String(err && err.message) }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Parses a multipart/form-data request body with the platform's own parser; keeps order. */
async function parseMultipart(record) {
  const form = await new Response(record.body, { headers: { 'content-type': record.headers['content-type'] } }).formData();
  const entries = [];
  for (const [name, value] of form.entries()) {
    if (typeof value === 'string') entries.push({ name, value });
    else entries.push({ name, filename: value.name, type: value.type, content: Buffer.from(await value.arrayBuffer()) });
  }
  return entries;
}

function asset(overrides = {}) {
  return {
    id: 'a1',
    projectId: 'p1',
    publicId: 'products/shoe',
    filename: 'shoe.jpg',
    originalFilename: 'shoe.jpg',
    format: 'jpg',
    extension: 'jpg',
    mime: 'image/jpeg',
    category: 'IMAGE',
    size: 3,
    status: 'READY',
    access: 'PUBLIC',
    version: 1,
    tags: [],
    ...overrides,
  };
}

module.exports = { vectors, startServer, parseMultipart, asset };
