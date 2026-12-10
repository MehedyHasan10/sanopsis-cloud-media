'use strict';
// React components (server-rendered markup) and Next.js helpers.
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const sdk = require('../dist/cjs/index.js');
const { CloudMediaImage, CloudMediaVideo, CloudMediaProvider, UploadButton, imageAttributes, videoSources } = require('../dist/cjs/react.js');
const next = require('../dist/cjs/next.js');
const { startServer } = require('./helpers.cjs');

const h = React.createElement;
const config = { mediaUrl: 'https://media.example.com', cloudName: 'demo' };

test('imageAttributes: width goes into the options step with q_auto,f_auto; srcset capped at 2x', () => {
  const attrs = imageAttributes(config, { publicId: 'products/shoe', options: { width: 800, height: 600, crop: 'fill' }, width: 400 });
  assert.equal(attrs.src, 'https://media.example.com/demo/w_400,h_300,c_fill,q_auto,f_auto/products/shoe');
  const entries = attrs.srcSet.split(', ');
  assert.deepEqual(entries.map((e) => Number(e.split(' ')[1].slice(0, -1))), [320, 400, 480, 640, 768, 800]);
  assert.equal(entries[0], 'https://media.example.com/demo/w_320,h_240,c_fill,q_auto,f_auto/products/shoe 320w');
  assert.equal(attrs.sizes, '(max-width: 400px) 100vw, 400px');
});

test('imageAttributes: string transformation gets a c_limit sizing step; explicit widths; no auto', () => {
  const attrs = imageAttributes(config, { publicId: 'hero', transformation: 'e_grayscale', format: 'jpg', responsive: [300, 600], autoFormat: false });
  assert.equal(attrs.srcSet, 'https://media.example.com/demo/e_grayscale/w_300,c_limit/hero.jpg 300w, https://media.example.com/demo/e_grayscale/w_600,c_limit/hero.jpg 600w');
  assert.equal(attrs.src, 'https://media.example.com/demo/e_grayscale/w_600,c_limit/hero.jpg');
  assert.equal(attrs.sizes, '100vw');
  const plain = imageAttributes(config, { publicId: 'hero', responsive: false });
  assert.equal(plain.src, 'https://media.example.com/demo/q_auto,f_auto/hero');
  assert.equal(plain.srcSet, undefined);
});

test('<CloudMediaImage> renders img with srcset from provider config', () => {
  const html = renderToStaticMarkup(
    h(CloudMediaProvider, config, h(CloudMediaImage, { publicId: 'products/shoe', width: 300, height: 200, alt: 'Shoe', options: { crop: 'fill', gravity: 'auto' }, className: 'pic' })),
  );
  assert.match(html, /^<img /);
  assert.match(html, /src="https:\/\/media\.example\.com\/demo\/w_300,c_fill,g_auto,q_auto,f_auto\/products\/shoe"/);
  assert.match(html, /srcSet="[^"]*w_600,c_fill,g_auto,q_auto,f_auto\/products\/shoe 600w"/);
  assert.match(html, /alt="Shoe"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /class="pic"/);
  assert.match(html, /width="300"/);
});

test('<CloudMediaVideo> renders poster (so_0,f_jpg), HLS and MP4 sources', () => {
  const { sources, poster } = videoSources(config, { publicId: 'promo/clip', hls: true, transformation: { width: 1280 } });
  assert.equal(poster, 'https://media.example.com/demo/videos/so_0,f_jpg/promo/clip.jpg');
  assert.deepEqual(sources, [
    { src: 'https://media.example.com/demo/videos/promo/clip.m3u8', type: 'application/vnd.apple.mpegurl' },
    { src: 'https://media.example.com/demo/videos/w_1280/promo/clip.mp4', type: 'video/mp4' },
  ]);
  const html = renderToStaticMarkup(h(CloudMediaVideo, { ...config, publicId: 'clip', poster: { startOffset: 2.5 }, muted: true }));
  assert.match(html, /poster="https:\/\/media\.example\.com\/demo\/videos\/so_2\.5,f_jpg\/clip\.jpg"/);
  assert.match(html, /<source src="https:\/\/media\.example\.com\/demo\/videos\/clip\.mp4" type="video\/mp4"\/>/);
  assert.match(html, /controls=""/);
});

test('<UploadButton> renders a hidden file input and a button', () => {
  const html = renderToStaticMarkup(h(UploadButton, { tokenEndpoint: '/api/upload-token', accept: 'image/*' }, 'Add photo'));
  assert.match(html, /<input type="file" hidden="" accept="image\/\*"/);
  assert.match(html, /<button type="button">Add photo<\/button>/);
});

test('uploadWithToken (fetch fallback) posts multipart with the token header to uploadUrl', async () => {
  const server = await startServer(() => ({ status: 201, json: { id: 'a1' } }));
  try {
    const progress = [];
    const asset = await sdk.uploadWithToken(new File(['hello'], 'hello.txt', { type: 'text/plain' }), {
      token: { token: 'tok', expiresAt: '', uploadUrl: `${server.url}/api/v1/upload`, header: 'X-Upload-Token' },
      fields: { folder: 'inbox', tags: ['a'] },
      onProgress: (p) => progress.push(p.ratio),
    });
    assert.equal(asset.id, 'a1');
    const req = server.requests[0];
    assert.equal(req.headers['x-upload-token'], 'tok');
    assert.equal(req.headers.authorization, undefined);
    assert.deepEqual(progress, [0, 1]);
    await assert.rejects(sdk.uploadWithToken(new Blob(['x']), { token: 'tok' }), /Upload URL unknown/);
  } finally {
    await server.close();
  }
});

test('next/image loader', () => {
  const loader = next.createCloudMediaLoader(config);
  assert.equal(loader({ src: 'products/shoe', width: 640 }), 'https://media.example.com/demo/w_640,c_limit,q_auto,f_auto/products/shoe');
  assert.equal(loader({ src: '/products/shoe.jpg', width: 1080, quality: 75 }), 'https://media.example.com/demo/w_1080,c_limit,q_75/products/shoe.jpg');
  assert.equal(loader({ src: 'https://elsewhere.example.com/a.png', width: 10 }), 'https://elsewhere.example.com/a.png');
  const fill = next.createCloudMediaLoader({ ...config, transformation: { crop: 'fill', gravity: 'auto', aspectRatio: '1:1' }, category: 'image' });
  assert.equal(fill({ src: 'avatar', width: 96 }), 'https://media.example.com/demo/images/w_96,ar_1,c_fill,g_auto,q_auto,f_auto/avatar');
  process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL = 'https://cdn.example.com';
  process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME = 'acme';
  try {
    assert.equal(next.cloudMediaLoader({ src: 'x', width: 16 }), 'https://cdn.example.com/acme/w_16,c_limit,q_auto,f_auto/x');
  } finally {
    delete process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL;
    delete process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME;
  }
  assert.deepEqual(next.splitPublicId('a/b.c/file.v2'), { publicId: 'a/b.c/file.v2' });
});

test('createUploadTokenHandler: authorize, constraints precedence, validation', async () => {
  const api = await startServer((req) => ({ status: 201, json: { token: 'tok_1', expiresAt: '2030-01-01T00:00:00Z', echo: JSON.parse(req.body.toString()) } }));
  try {
    const client = new sdk.CloudMedia({ apiUrl: api.url, apiKey: 'k', apiSecret: 's' });
    const handler = next.createUploadTokenHandler({
      client,
      authorize: (req) => (req.headers.get('cookie') === 'session=ok' ? { folder: 'users/42' } : false),
      defaults: { maxBytes: 5_000_000, allowedFormats: ['jpg', 'png'], expiresIn: 300 },
      allowClientOptions: ['tags', 'folder'],
    });
    const call = (body, cookie = 'session=ok') =>
      handler(new Request('http://app.local/api/upload-token', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }));

    const denied = await call({}, 'session=bad');
    assert.equal(denied.status, 401);

    const ok = await call({ filename: 'a.jpg', size: 10, tags: ['x'], folder: 'attacker' });
    assert.equal(ok.status, 200);
    const json = await ok.json();
    assert.equal(json.token, 'tok_1');
    assert.equal(json.header, 'X-Upload-Token');
    assert.equal(json.uploadUrl, `${api.url}/api/v1/upload`);
    // authorize() overrides beat client values; defaults are applied; client may set tags.
    assert.deepEqual(json.echo, { tags: ['x'], folder: 'users/42', maxBytes: 5_000_000, allowedFormats: ['jpg', 'png'], expiresIn: 300 });

    const bad = await call({ tags: 'not-an-array' });
    assert.equal(bad.status, 400);
    const notJson = await handler(new Request('http://app.local/x', { method: 'POST', headers: { cookie: 'session=ok' }, body: '{' }));
    assert.equal(notJson.status, 400);
  } finally {
    await api.close();
  }
});
