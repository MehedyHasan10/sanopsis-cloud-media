'use strict';
// Cross-language contract: every case in sdks/test-vectors.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../dist/cjs/index.js');
const { vectors } = require('./helpers.cjs');

const cfg = (c) => ({ ...vectors.config, ...(c || {}) });

test('transformations: options → canonical string', () => {
  for (const t of vectors.transformations) {
    assert.equal(sdk.buildTransformation(t.options), t.expected, t.name);
  }
});

test('transformations: invalid options throw TransformationError', () => {
  for (const t of vectors.transformationErrors) {
    assert.throws(() => sdk.buildTransformation(t.options), sdk.TransformationError, t.name);
  }
});

test('delivery urls', () => {
  for (const u of vectors.urls) {
    assert.equal(sdk.buildUrl(cfg(u.config), u.publicId, u.options), u.expected, u.name);
    const client = new sdk.CloudMedia(cfg(u.config));
    assert.equal(client.url(u.publicId, u.options), u.expected, `${u.name} (client)`);
  }
});

test('signed delivery urls (sync, node:crypto)', () => {
  for (const s of vectors.signedUrls) {
    const c = cfg(s.config);
    assert.equal(sdk.deliverySignaturePayload(s.path, s.options.expiresAt, c.apiKey), s.payload, `${s.name} payload`);
    assert.equal(sdk.buildUrl(c, s.publicId, s.options), s.expected, s.name);
  }
});

test('signed delivery urls (async)', async () => {
  for (const s of vectors.signedUrls) {
    const client = new sdk.CloudMedia(cfg(s.config));
    const { signed, ...rest } = s.options;
    assert.equal(await client.signedUrl(s.publicId, rest), s.expected, s.name);
  }
});

test('upload signatures', async () => {
  const { apiKey, apiSecret } = vectors.config;
  for (const u of vectors.uploadSignatures) {
    assert.equal(sdk.uploadSignaturePayload(u.params), u.payload, `${u.name} payload`);
    assert.deepEqual(sdk.signUploadParamsSync(apiKey, apiSecret, u.params), u.signedParams, `${u.name} sync`);
    assert.deepEqual(await sdk.signUploadParams(apiKey, apiSecret, u.params), u.signedParams, `${u.name} async`);
    assert.equal(u.signedParams.signature, u.signature);
  }
});

test('webhook signatures', async () => {
  const { secret } = vectors.webhooks;
  for (const w of vectors.webhooks.cases) {
    const opts = { now: w.now, tolerance: w.tolerance };
    assert.equal(sdk.verifyWebhookSignatureSync(w.body, w.header, secret, opts), w.valid, `${w.name} (sync)`);
    assert.equal(await sdk.verifyWebhookSignature(w.body, w.header, secret, opts), w.valid, `${w.name} (async)`);
    assert.equal(await sdk.verifyWebhookSignature(new TextEncoder().encode(w.body), w.header, secret, opts), w.valid, `${w.name} (bytes)`);
  }
});

test('srcset', () => {
  for (const s of vectors.srcsets) {
    assert.equal(sdk.buildSrcset(vectors.config, s.publicId, s.options), s.expected, s.name);
  }
});
