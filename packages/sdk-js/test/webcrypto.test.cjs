'use strict';
// Runs the async signing paths with node:crypto hidden, forcing the WebCrypto (crypto.subtle)
// implementation used in browsers / edge runtimes, and checks it against the shared vectors.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { vectors } = require('./helpers.cjs');

function loadWithoutNodeCrypto() {
  const dist = path.join(__dirname, '..', 'dist', 'cjs');
  for (const key of Object.keys(require.cache)) if (key.startsWith(dist)) delete require.cache[key];
  const original = process.getBuiltinModule;
  process.getBuiltinModule = undefined;
  try {
    const sdk = require('../dist/cjs/index.js');
    const crypto = require('../dist/cjs/crypto.js');
    assert.equal(crypto.nodeCrypto(), undefined, 'node:crypto must be hidden');
    return sdk;
  } finally {
    process.getBuiltinModule = original;
  }
}

test('WebCrypto fallback produces identical signatures', async () => {
  const sdk = loadWithoutNodeCrypto();
  const { apiKey, apiSecret } = vectors.config;
  for (const u of vectors.uploadSignatures) {
    assert.deepEqual(await sdk.signUploadParams(apiKey, apiSecret, u.params), u.signedParams, u.name);
  }
  for (const s of vectors.signedUrls) {
    const { signed, ...rest } = s.options;
    assert.equal(await sdk.buildSignedUrl({ ...vectors.config, ...(s.config || {}) }, s.publicId, rest), s.expected, s.name);
  }
  for (const w of vectors.webhooks.cases) {
    assert.equal(await sdk.verifyWebhookSignature(w.body, w.header, vectors.webhooks.secret, { now: w.now, tolerance: w.tolerance }), w.valid, w.name);
  }
  // Synchronous signing is Node-only and must say so instead of silently failing.
  assert.throws(() => sdk.buildUrl(vectors.config, 'x', { signed: true }), sdk.ConfigurationError);
});
