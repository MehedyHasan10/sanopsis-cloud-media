'use strict';
// Request-shape tests against a local http.createServer test double.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sdk = require('../dist/cjs/index.js');
const { startServer, parseMultipart, asset } = require('./helpers.cjs');

const creds = { apiKey: 'key_123', apiSecret: 'secret_456' };
const basic = 'Basic ' + Buffer.from('key_123:secret_456').toString('base64');

test('upload: multipart shape, Basic auth, fields before file', async () => {
  const server = await startServer(() => ({ status: 201, json: asset() }));
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds });
    const result = await client.upload(Buffer.from('abc'), {
      filename: 'shoe.jpg',
      folder: 'products/shoes',
      publicId: 'shoe-1',
      access: 'PRIVATE',
      tags: ['red', 'sale'],
      title: 'Red shoe',
      description: 'A shoe',
      altText: 'Red shoe on white',
      uploadPreset: 'catalog',
      overwrite: true,
      eager: [{ width: 300, crop: 'fill' }, 'w_600'],
    });
    assert.equal(result.id, 'a1');
    const [req] = server.requests;
    assert.equal(req.method, 'POST');
    assert.equal(req.path, '/api/v1/upload');
    assert.equal(req.headers.authorization, basic);
    assert.match(req.headers['user-agent'], /^cloudmedia-js\//);
    assert.match(req.headers['content-type'], /^multipart\/form-data; boundary=/);
    const parts = await parseMultipart(req);
    assert.deepEqual(
      parts.map((p) => p.name),
      ['folder', 'publicId', 'access', 'tags', 'title', 'description', 'altText', 'uploadPreset', 'overwrite', 'eager', 'file'],
    );
    const field = (name) => parts.find((p) => p.name === name).value;
    assert.equal(field('tags'), 'red,sale');
    assert.equal(field('overwrite'), 'true');
    assert.equal(field('eager'), 'w_300,c_fill;w_600');
    const file = parts.at(-1);
    assert.equal(file.filename, 'shoe.jpg');
    assert.equal(file.type, 'image/jpeg');
    assert.equal(file.content.toString(), 'abc');
  } finally {
    await server.close();
  }
});

test('upload from a file path (Node) uses the basename and file bytes', async () => {
  const server = await startServer(() => ({ status: 201, json: asset() }));
  const tmp = path.join(os.tmpdir(), `cm-sdk-${process.pid}.png`);
  fs.writeFileSync(tmp, Buffer.from([1, 2, 3, 4]));
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url + '/api/v1/', ...creds });
    await client.upload(tmp);
    const parts = await parseMultipart(server.requests[0]);
    assert.equal(server.requests[0].path, '/api/v1/upload', 'apiUrl already ending with /api/v1 is not doubled');
    assert.equal(parts[0].name, 'file');
    assert.equal(parts[0].filename, path.basename(tmp));
    assert.equal(parts[0].type, 'image/png');
    assert.deepEqual([...parts[0].content], [1, 2, 3, 4]);
  } finally {
    fs.rmSync(tmp, { force: true });
    await server.close();
  }
});

test('upload token mode sends X-Upload-Token and no Authorization', async () => {
  const server = await startServer(() => ({ status: 201, json: asset() }));
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, uploadToken: 'tok_abc' });
    await client.upload(new Blob(['x']), { filename: 'a.txt' });
    const req = server.requests[0];
    assert.equal(req.headers['x-upload-token'], 'tok_abc');
    assert.equal(req.headers.authorization, undefined);
  } finally {
    await server.close();
  }
});

test('signed form params are sent as-is without Authorization', async () => {
  const server = await startServer(() => ({ status: 201, json: asset() }));
  try {
    const signer = new sdk.CloudMedia(creds);
    const signedParams = signer.signUploadParamsSync({ folder: 'user-42', publicId: 'avatar' }, 1700000000);
    const browser = new sdk.CloudMedia({ apiUrl: server.url });
    await browser.upload(new Blob(['x']), { filename: 'a.png', signedParams });
    const req = server.requests[0];
    assert.equal(req.headers.authorization, undefined);
    const parts = await parseMultipart(req);
    const fields = Object.fromEntries(parts.filter((p) => p.value !== undefined).map((p) => [p.name, p.value]));
    assert.deepEqual(fields, signedParams);
    assert.equal(parts.at(-1).name, 'file');
  } finally {
    await server.close();
  }
});

test('retries 429 honouring Retry-After, then succeeds', async () => {
  let calls = 0;
  const server = await startServer(() => {
    calls += 1;
    if (calls === 1) return { status: 429, headers: { 'retry-after': '0' }, json: { statusCode: 429, error: 'Too Many Requests', message: 'slow down', details: { retryAfterSeconds: 0 } } };
    if (calls === 2) return { status: 503, json: { statusCode: 503, error: 'Service Unavailable', message: 'busy', details: { retryAfterSeconds: 0 } } };
    return { json: asset() };
  });
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds, maxRetries: 2 });
    const result = await client.assets.get('a1');
    assert.equal(result.id, 'a1');
    assert.equal(server.requests.length, 3);
  } finally {
    await server.close();
  }
});

test('does not retry when Retry-After exceeds maxRetryDelay; RateLimitError exposes retryAfter', async () => {
  const server = await startServer(() => ({ status: 429, headers: { 'retry-after': '120' }, json: { statusCode: 429, error: 'Too Many Requests', message: 'API key rate limit exceeded', requestId: 'req-1', details: { retryAfterSeconds: 120 } } }));
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds, maxRetries: 3, maxRetryDelay: 1000 });
    await assert.rejects(client.assets.list(), (err) => {
      assert.ok(err instanceof sdk.RateLimitError);
      assert.equal(err.statusCode, 429);
      assert.equal(err.retryAfter, 120);
      assert.equal(err.requestId, 'req-1');
      return true;
    });
    assert.equal(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

test('error envelope → typed error with statusCode, message, requestId, details', async () => {
  const server = await startServer((req) =>
    req.path.endsWith('/missing')
      ? { status: 404, headers: { 'x-request-id': 'hdr-id' }, json: { statusCode: 404, error: 'Not Found', message: 'Asset not found' } }
      : { status: 400, json: { statusCode: 400, error: 'Bad Request', message: 'Validation failed', requestId: 'body-id', details: ['tags must be an array'] } },
  );
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds, maxRetries: 0 });
    await assert.rejects(client.assets.get('missing'), (err) => {
      assert.ok(err instanceof sdk.NotFoundError && err instanceof sdk.CloudMediaApiError && err instanceof sdk.CloudMediaError);
      assert.equal(err.statusCode, 404);
      assert.equal(err.message, 'Asset not found');
      assert.equal(err.requestId, 'hdr-id');
      return true;
    });
    await assert.rejects(client.assets.update('a1', { tags: 'x' }), (err) => {
      assert.ok(err instanceof sdk.ValidationError);
      assert.equal(err.requestId, 'body-id');
      assert.deepEqual(err.details, ['tags must be an array']);
      return true;
    });
  } finally {
    await server.close();
  }
});

test('network errors become ConnectionError; timeouts become TimeoutError', async () => {
  const client = new sdk.CloudMedia({ apiUrl: 'http://127.0.0.1:1', ...creds, maxRetries: 0 });
  await assert.rejects(client.assets.list(), sdk.ConnectionError);
  const server = await startServer(() => new Promise((resolve) => setTimeout(() => resolve({ json: {} }), 500)));
  try {
    const slow = new sdk.CloudMedia({ apiUrl: server.url, ...creds, maxRetries: 0, timeout: 50 });
    await assert.rejects(slow.assets.list(), sdk.TimeoutError);
  } finally {
    await server.close();
  }
});

test('resumable upload: session JSON, exact part sizes, X-Part-Sha256, resume skips parts, complete', async () => {
  const data = Buffer.alloc(25, 0);
  for (let i = 0; i < data.length; i++) data[i] = i;
  const sessions = {};
  const server = await startServer((req) => {
    if (req.method === 'POST' && req.path === '/api/v1/upload/sessions') {
      const body = JSON.parse(req.body.toString());
      sessions.s1 = { id: 's1', assetId: 'a9', filename: body.filename, size: body.size, partSize: 10, totalParts: 3, uploadedParts: [], status: 'ACTIVE', expiresAt: '2030-01-01T00:00:00Z' };
      return { status: 201, json: sessions.s1 };
    }
    if (req.method === 'GET' && req.path === '/api/v1/upload/sessions/s1') return { json: { ...sessions.s1, uploadedParts: [1] } };
    const part = /^\/api\/v1\/upload\/sessions\/s1\/parts\/(\d+)$/.exec(req.path);
    if (req.method === 'PUT' && part) return { json: { partNumber: Number(part[1]), etag: 'e', size: req.body.length } };
    if (req.method === 'POST' && req.path === '/api/v1/upload/sessions/s1/complete') return { json: asset({ id: 'a9' }) };
    return { status: 404, json: { statusCode: 404, error: 'Not Found', message: req.path } };
  });
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds, chunkThreshold: 16 });
    const progress = [];
    let seenSession;
    const result = await client.upload(data, {
      filename: 'big.mp4',
      folder: 'videos',
      tags: ['a', 'b'],
      eager: ['w_300'],
      partConcurrency: 1,
      onSession: (s) => (seenSession = s.id),
      onProgress: (p) => progress.push(p.loaded),
    });
    assert.equal(result.id, 'a9');
    assert.equal(seenSession, 's1');
    const create = JSON.parse(server.requests[0].body.toString());
    assert.deepEqual(create, { filename: 'big.mp4', size: 25, folder: 'videos', tags: ['a', 'b'], eager: ['w_300'] });
    const puts = server.requests.filter((r) => r.method === 'PUT');
    assert.deepEqual(puts.map((r) => r.path.split('/').pop()), ['1', '2', '3']);
    assert.deepEqual(puts.map((r) => r.body.length), [10, 10, 5]);
    for (const r of puts) {
      assert.equal(r.headers['content-type'], 'application/octet-stream');
      assert.equal(r.headers['x-part-sha256'], createHash('sha256').update(r.body).digest('hex'));
      assert.equal(r.headers.authorization, basic);
    }
    assert.deepEqual(Buffer.concat(puts.map((r) => r.body)), data);
    assert.equal(progress.at(-1), 25);

    // Resume: the server already has part 1.
    server.requests.length = 0;
    await client.resumeUpload('s1', data, { filename: 'big.mp4' });
    assert.deepEqual(server.requests.map((r) => `${r.method} ${r.path}`), [
      'GET /api/v1/upload/sessions/s1',
      'PUT /api/v1/upload/sessions/s1/parts/2',
      'PUT /api/v1/upload/sessions/s1/parts/3',
      'POST /api/v1/upload/sessions/s1/complete',
    ]);
    await assert.rejects(client.resumeUpload('s1', Buffer.alloc(3)), /expects 25 bytes/);
  } finally {
    await server.close();
  }
});

test('uploadMany reports per-file results without throwing; uploadBulk sends files parts', async () => {
  const server = await startServer((req) => {
    if (req.path === '/api/v1/upload/bulk') return { json: { results: [{ filename: 'a.txt', asset: asset() }] } };
    return req.headers['content-length'] && Number(req.headers['content-length']) > 0 && req.body.includes('bad.txt')
      ? { status: 415, json: { statusCode: 415, error: 'Unsupported Media Type', message: 'nope' } }
      : { status: 201, json: asset() };
  });
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds, maxRetries: 0 });
    const results = await client.uploadMany([{ file: Buffer.from('1'), options: { filename: 'good.txt' } }, { file: Buffer.from('2'), options: { filename: 'bad.txt' } }]);
    assert.equal(results[0].filename, 'good.txt');
    assert.ok(results[0].asset);
    assert.equal(results[1].error.statusCode, 415);
    server.requests.length = 0;
    await client.uploadBulk([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')], { folder: 'f' });
    const parts = await parseMultipart(server.requests[0]);
    assert.deepEqual(parts.map((p) => p.name), ['folder', 'files', 'files']);
  } finally {
    await server.close();
  }
});

test('assets: list query, pagination iterator, purge, bulk, transform, signed-url', async () => {
  const server = await startServer((req) => {
    if (req.path === '/api/v1/assets' && req.method === 'GET') {
      const page = Number(req.query.page || 1);
      return { json: { items: [asset({ id: `a${page}` })], total: 2, page, pageSize: 1, totalPages: 2 } };
    }
    if (req.path === '/api/v1/assets/bulk') return { json: { succeeded: ['a1'], failed: [] } };
    if (req.path.endsWith('/transform')) return { json: { url: 'https://m/x', size: 1, width: 1, height: 1, format: 'webp', cached: false } };
    if (req.path.endsWith('/signed-url')) return { json: { url: 'https://m/x?sig', expiresAt: '2030-01-01T00:00:00Z' } };
    if (req.method === 'DELETE') return { status: 204 };
    return { json: asset() };
  });
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds });
    await client.assets.list({ q: 'shoe', tags: ['a', 'b'], favorite: true, from: new Date('2026-01-01T00:00:00Z'), category: 'IMAGE', pageSize: 50 });
    assert.deepEqual(server.requests[0].query, { q: 'shoe', tags: 'a,b', favorite: 'true', from: '2026-01-01T00:00:00.000Z', category: 'IMAGE', pageSize: '50' });

    server.requests.length = 0;
    const ids = [];
    for await (const a of client.assets.iterate({ folder: 'products' })) ids.push(a.id);
    assert.deepEqual(ids, ['a1', 'a2']);
    assert.deepEqual(server.requests.map((r) => r.query.page), ['1', '2']);
    assert.equal(server.requests[0].query.pageSize, '100');

    server.requests.length = 0;
    assert.equal(await client.assets.delete('a1'), undefined);
    await client.assets.purge('a1');
    assert.deepEqual(server.requests.map((r) => `${r.method} ${r.path}?${new URLSearchParams(r.query)}`), ['DELETE /api/v1/assets/a1?', 'DELETE /api/v1/assets/a1?permanent=true']);

    server.requests.length = 0;
    await client.assets.bulk('move', ['a1', 'a2'], { folderId: 'f1' });
    assert.deepEqual(JSON.parse(server.requests[0].body), { action: 'move', ids: ['a1', 'a2'], folderId: 'f1' });
    await client.assets.transform('a1', { width: 300, crop: 'fill', format: 'webp' });
    assert.deepEqual(JSON.parse(server.requests[1].body), { transformation: 'w_300,c_fill,f_webp' });
    await client.assets.signedUrl('a1', { expiresIn: 600, transformation: { width: 100 } });
    assert.deepEqual(JSON.parse(server.requests[2].body), { expiresIn: 600, transformation: 'w_100' });
    await client.assets.update('a1', { filename: 'new.jpg', folderId: null, tags: ['x'], access: 'SIGNED' });
    assert.equal(server.requests[3].method, 'PATCH');
    assert.deepEqual(JSON.parse(server.requests[3].body), { filename: 'new.jpg', folderId: null, tags: ['x'], access: 'SIGNED' });
  } finally {
    await server.close();
  }
});

test('replaceFile sends comment then file with PUT; download returns bytes', async () => {
  const server = await startServer((req) => (req.path.endsWith('/download') ? { headers: { 'content-type': 'image/jpeg' }, body: Buffer.from([9, 8, 7]) } : { json: asset({ version: 2 }) }));
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds });
    await client.assets.replaceFile('a1', Buffer.from('new'), { filename: 'v2.jpg', comment: 'retouched' });
    const req = server.requests[0];
    assert.equal(req.method, 'PUT');
    assert.equal(req.path, '/api/v1/assets/a1/file');
    assert.deepEqual((await parseMultipart(req)).map((p) => p.name), ['comment', 'file']);
    const bytes = new Uint8Array(await client.assets.download('a1'));
    assert.deepEqual([...bytes], [9, 8, 7]);
  } finally {
    await server.close();
  }
});

test('createUploadToken posts constraints and fills header/uploadUrl defaults', async () => {
  const server = await startServer(() => ({ status: 201, json: { token: 'tok', expiresAt: '2030-01-01T00:00:00Z' } }));
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds });
    const res = await client.createUploadToken({ folder: 'user-1', maxBytes: 1000, allowedFormats: ['jpg', 'png'], expiresIn: 600 });
    assert.deepEqual(JSON.parse(server.requests[0].body), { folder: 'user-1', maxBytes: 1000, allowedFormats: ['jpg', 'png'], expiresIn: 600 });
    assert.equal(server.requests[0].path, '/api/v1/upload/presigned');
    assert.equal(res.header, 'X-Upload-Token');
    assert.equal(res.uploadUrl, `${server.url}/api/v1/upload`);
  } finally {
    await server.close();
  }
});

test('folders, jobs.wait polling, usage', async () => {
  let polls = 0;
  const server = await startServer((req) => {
    if (req.path === '/api/v1/jobs/j1') {
      polls += 1;
      return { json: { id: 'j1', status: polls < 3 ? 'ACTIVE' : 'COMPLETED', progress: polls * 33 } };
    }
    if (req.path === '/api/v1/usage') return { json: { storageBytes: 10 } };
    if (req.path === '/api/v1/folders' && req.method === 'POST') return { status: 201, json: { id: 'f1', path: 'a/b' } };
    return { json: [] };
  });
  try {
    const client = new sdk.CloudMedia({ apiUrl: server.url, ...creds });
    await client.folders.create({ path: 'a/b' });
    assert.deepEqual(JSON.parse(server.requests[0].body), { path: 'a/b' });
    await client.folders.list({ parentId: 'root' });
    assert.equal(server.requests[1].query.parentId, 'root');
    const seen = [];
    const job = await client.waitForJob('j1', { interval: 5, onProgress: (j) => seen.push(j.status) });
    assert.equal(job.status, 'COMPLETED');
    assert.deepEqual(seen, ['ACTIVE', 'ACTIVE', 'COMPLETED']);
    assert.deepEqual(await client.getUsage(), { storageBytes: 10 });
    polls = -1000;
    await assert.rejects(client.jobs.wait('j1', { interval: 5, timeout: 20 }), /Timed out waiting for job/);
  } finally {
    await server.close();
  }
});

test('fromEnv reads CLOUDMEDIA_* variables', () => {
  const saved = { ...process.env };
  Object.assign(process.env, {
    CLOUDMEDIA_API_URL: 'https://api.example.com',
    CLOUDMEDIA_MEDIA_URL: 'https://media.example.com',
    CLOUDMEDIA_CLOUD_NAME: 'acme',
    CLOUDMEDIA_API_KEY: 'k',
    CLOUDMEDIA_API_SECRET: 's',
  });
  try {
    const client = sdk.CloudMedia.fromEnv();
    assert.equal(client.url('x', { format: 'jpg' }), 'https://media.example.com/acme/x.jpg');
    assert.equal(client.http.url('/assets'), 'https://api.example.com/api/v1/assets');
  } finally {
    process.env = saved;
  }
});

test('refuses an API secret in a browser unless explicitly allowed', () => {
  global.window = {};
  global.document = {};
  try {
    // isBrowser is evaluated at module load, so load a fresh copy of the dist.
    const dist = path.join(__dirname, '..', 'dist', 'cjs');
    for (const key of Object.keys(require.cache)) if (key.startsWith(dist)) delete require.cache[key];
    const fresh = require('../dist/cjs/index.js');
    assert.throws(() => new fresh.CloudMedia({ apiKey: 'k', apiSecret: 's' }), fresh.ConfigurationError);
    assert.doesNotThrow(() => new fresh.CloudMedia({ apiKey: 'k', apiSecret: 's', dangerouslyAllowBrowser: true }));
    assert.doesNotThrow(() => new fresh.CloudMedia({ mediaUrl: 'https://m', cloudName: 'c' }));
  } finally {
    delete global.window;
    delete global.document;
  }
});
