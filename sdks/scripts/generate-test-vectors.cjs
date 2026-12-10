#!/usr/bin/env node
/**
 * Generates sdks/test-vectors.json — the cross-language contract every SDK test suite checks.
 *
 * Expected values are computed ONLY from the platform's source of truth (@cloudmedia/shared:
 * serializeStep / buildDeliveryPath / deliverySignaturePayload / uploadSignaturePayload) and
 * node:crypto — never from an SDK — so the SDKs are verified against the server's behaviour.
 *
 *   npm run build -w @cloudmedia/shared && node sdks/scripts/generate-test-vectors.cjs
 */
'use strict';

const { createHmac } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const shared = require('@cloudmedia/shared');

const config = {
  mediaUrl: 'https://media.example.com',
  cloudName: 'demo',
  apiKey: 'cm_test_key',
  apiSecret: 'cm_test_secret_0123456789',
};

// -------------------------------------------------------------------------------------------
// Transformations: SDK options → canonical string (computed from the equivalent shared step)
// -------------------------------------------------------------------------------------------
const transformationCases = [
  ['basic fill', { width: 500, height: 300, crop: 'fill', gravity: 'auto', quality: 'auto', format: 'webp' }, { width: 500, height: 300, crop: 'fill', gravity: 'auto', quality: 'auto', format: 'webp' }],
  ['key order does not matter', { format: 'webp', quality: 80, crop: 'fill', height: 700, width: 500 }, { width: 500, height: 700, crop: 'fill', quality: 80, format: 'webp' }],
  ['fractional width', { width: 0.5 }, { width: 0.5 }],
  ['string numbers', { width: '640', height: 0.25 }, { width: 640, height: 0.25 }],
  ['aspect ratio W:H', { aspectRatio: '16:9', crop: 'fill', width: 1200 }, { width: 1200, aspectRatio: 1.7778, crop: 'fill' }],
  ['aspect ratio 4:3', { aspectRatio: '4:3' }, { aspectRatio: 1.3333 }],
  ['aspect ratio number + named background', { aspectRatio: 1.5, width: 600, crop: 'pad', background: 'white' }, { width: 600, aspectRatio: 1.5, crop: 'pad', background: '#ffffff' }],
  ['effect default value', { effect: 'blur' }, { effects: [{ name: 'blur', value: 100 }] }],
  ['effects list', { effects: ['grayscale', 'sharpen:50', { name: 'brightness', value: -20 }] }, { effects: [{ name: 'grayscale' }, { name: 'sharpen', value: 50 }, { name: 'brightness', value: -20 }] }],
  ['effect object default', { quality: 'auto', effect: { name: 'pixelate' } }, { quality: 'auto', effects: [{ name: 'pixelate', value: 10 }] }],
  ['sepia default + hflip', { effect: 'sepia', angle: 'hflip' }, { angle: 'hflip', effects: [{ name: 'sepia', value: 80 }] }],
  ['radius max, angle, short hex', { radius: 'max', angle: 90, background: '#F00' }, { angle: 90, radius: 'max', background: '#ff0000' }],
  ['rgb background', { background: 'rgb:00FF00', crop: 'pad', width: 200, height: 200 }, { width: 200, height: 200, crop: 'pad', background: '#00ff00' }],
  ['border object', { border: { width: 4, color: 'black' } }, { border: { width: 4, color: '#000000' } }],
  ['border string with alpha', { border: '2_rgb:FF000080' }, { border: { width: 2, color: '#ff000080' } }],
  ['watermark', { watermark: { publicId: 'brand/logo', gravity: 'south_east', opacity: 60, scale: 20 } }, { watermark: { publicId: 'brand/logo', gravity: 'south_east', opacity: 60, scale: 20 } }],
  ['watermark string', { watermark: 'logo', width: 1000 }, { width: 1000, watermark: { publicId: 'logo' } }],
  ['overlay', { overlay: { publicId: 'badges/new', width: 120, gravity: 'north_west', x: 10, y: 10, opacity: 90 } }, { overlay: { publicId: 'badges/new', width: 120, gravity: 'north_west', x: 10, y: 10, opacity: 90 } }],
  ['text overlay full', { text: { text: 'Hello, World! 50% off/now', size: 48, color: 'yellow', gravity: 'south', font: 'Georgia', x: 0, y: 20 } }, { text: { text: 'Hello, World! 50% off/now', size: 48, color: '#ffff00', gravity: 'south', font: 'Georgia', x: 0, y: 20 } }],
  ['text overlay unicode + reserved', { text: "Café ☕ \"quoted\" (1/2)*'~!" }, { text: { text: "Café ☕ \"quoted\" (1/2)*'~!" } }],
  ['text font with space', { text: { text: 'Hi', font: 'sans-serif', color: '#123' } }, { text: { text: 'Hi', font: 'sans-serif', color: '#112233' } }],
  ['dpr number', { dpr: 2, width: 300 }, { width: 300, dpr: 2 }],
  ['all auto', { dpr: 'auto', quality: 'auto', format: 'auto' }, { dpr: 'auto', quality: 'auto', format: 'auto' }],
  ['named transformation', { named: 'thumbnail' }, { named: 'thumbnail' }],
  ['flags deduped and sorted', { flags: ['progressive', 'attachment', 'progressive'] }, { flags: ['attachment', 'progressive'] }],
  ['single flag string', { flags: 'lossless' }, { flags: ['lossless'] }],
  ['video', { width: 1280, startOffset: 2.5, endOffset: 10, videoCodec: 'h264', audioCodec: 'aac', bitrate: '2m', fps: 30, format: 'mp4' }, { width: 1280, startOffset: 2.5, endOffset: 10, videoCodec: 'h264', audioCodec: 'aac', bitrate: 2000000, fps: 30, format: 'mp4' }],
  ['bitrate number k', { bitrate: 800000 }, { bitrate: 800000 }],
  ['bitrate string k', { bitrate: '1500k' }, { bitrate: 1500000 }],
  ['bitrate plain', { bitrate: 64500 }, { bitrate: 64500 }],
  ['document page', { page: 3, format: 'png', width: 800 }, { width: 800, page: 3, format: 'png' }],
  ['crop with offsets', { crop: 'crop', x: 100, y: -50, width: 400, height: 400, gravity: 'north_west' }, { width: 400, height: 400, crop: 'crop', gravity: 'north_west', x: 100, y: -50 }],
  ['decimal rounding', { duration: 5.12345, startOffset: 0 }, { startOffset: 0, duration: 5.12345 }],
  ['streaming profile', { streamingProfile: 'hd', format: 'm3u8' }, { streamingProfile: 'hd', format: 'm3u8' }],
  ['jpeg alias', { format: 'jpeg' }, { format: 'jpg' }],
];

const chainCases = [
  ['chain of options and strings', [{ width: 800, crop: 'limit' }, 'e_grayscale', { overlay: { publicId: 'logo', gravity: 'south_east' } }], [{ width: 800, crop: 'limit' }, 'e_grayscale', { overlay: { publicId: 'logo', gravity: 'south_east' } }]],
  ['raw string passthrough', 'w_300,h_200,c_fill', ['w_300,h_200,c_fill']],
  ['two option steps', [{ width: 1000, crop: 'scale' }, { radius: 20, background: 'transparent' }], [{ width: 1000, crop: 'scale' }, { radius: 20, background: '#00000000' }]],
];

const errorCases = [
  ['unknown option', { widht: 100 }],
  ['unknown effect', { effect: 'glow' }],
  ['bad color', { background: 'notacolor' }],
  ['named must be alone', { named: 'thumb', width: 100 }],
  ['effect takes no value', { effect: 'grayscale:5' }],
  ['duplicate effect', { effects: ['blur', 'blur:5'] }],
];

function serializeChain(steps) {
  return steps.map((s) => (typeof s === 'string' ? s : shared.serializeStep(s))).filter(Boolean).join('/');
}

const transformations = [];
for (const [name, options, step] of transformationCases) {
  const expected = shared.serializeStep(step);
  // Sanity: the expected string is valid and already canonical for the server parser.
  const canonical = shared.canonicalTransformation(expected);
  if (canonical !== expected) throw new Error(`${name}: ${expected} is not canonical (${canonical})`);
  transformations.push({ name, options, expected });
}
for (const [name, options, steps] of chainCases) {
  const expected = serializeChain(steps);
  if (shared.canonicalTransformation(expected) !== expected) throw new Error(`${name}: not canonical`);
  transformations.push({ name, options, expected });
}
const transformationErrors = errorCases.map(([name, options]) => ({ name, options }));

// -------------------------------------------------------------------------------------------
// Delivery URLs
// -------------------------------------------------------------------------------------------
const CATEGORY = { image: 'IMAGE', video: 'VIDEO', audio: 'AUDIO', document: 'DOCUMENT', archive: 'ARCHIVE', IMAGE: 'IMAGE', images: 'IMAGE' };

function deliveryUrl(cfg, publicId, { category, transformation, extension, version, query }) {
  return shared.buildDeliveryUrl({
    baseUrl: cfg.mediaUrl,
    cloudName: cfg.cloudName || undefined,
    category: category ? CATEGORY[category] : undefined,
    publicId,
    extension,
    transformation,
    version,
    query,
  });
}

const urlCases = [
  ['bare public id', 'sample', {}, {}],
  ['extension only', 'products/shoe', { format: 'jpg' }, { extension: 'jpg' }],
  ['type + transformation object', 'products/shoe', { category: 'image', format: 'webp', transformation: { width: 500, height: 700, quality: 80, format: 'webp', crop: 'fill' } }, { category: 'image', extension: 'webp', transformation: [{ width: 500, height: 700, crop: 'fill', quality: 80, format: 'webp' }] }],
  ['inline options + version', 'products/shoe', { width: 300, crop: 'fill', format: 'avif', version: 3 }, { extension: 'avif', version: 3, transformation: [{ width: 300, crop: 'fill' }] }],
  ['video HLS', 'clip', { category: 'video', format: 'm3u8' }, { category: 'video', extension: 'm3u8' }],
  ['video poster', 'clip', { category: 'video', transformation: { startOffset: 0, format: 'jpg' }, format: 'jpg' }, { category: 'video', extension: 'jpg', transformation: [{ startOffset: 0, format: 'jpg' }] }],
  ['document download', 'docs/catalog', { category: 'document', format: 'pdf', download: true }, { category: 'document', extension: 'pdf', query: { dl: 1 } }],
  ['archive type', 'backup', { category: 'archive', format: 'zip' }, { category: 'archive', extension: 'zip' }],
  ['upper-case category', 'logo', { category: 'IMAGE', format: 'png' }, { category: 'IMAGE', extension: 'png' }],
  ['plural category', 'logo', { category: 'images', format: 'png' }, { category: 'images', extension: 'png' }],
  ['string transformation + inline step', 'a/b/c', { transformation: 't_thumbnail', effect: 'grayscale', format: 'png' }, { extension: 'png', transformation: 't_thumbnail/e_grayscale' }],
  ['version string with v', 'x', { version: 'v12' }, { version: 12 }],
  ['custom domain (no cloud name)', 'product', { width: 300, format: 'jpg' }, { extension: 'jpg', transformation: [{ width: 300 }] }, { mediaUrl: 'https://img.customer.com/', cloudName: null }],
  ['media url with path prefix', 'x', { format: 'png' }, { extension: 'png' }, { mediaUrl: 'https://cdn.example.com/media' }],
];

const urls = urlCases.map(([name, publicId, options, build, cfgOverride]) => {
  const cfg = { ...config, ...(cfgOverride || {}) };
  const expected = deliveryUrl(cfg, publicId, build);
  const entry = { name, publicId, options, expected };
  if (cfgOverride) entry.config = cfgOverride;
  return entry;
});

// -------------------------------------------------------------------------------------------
// Signed delivery URLs: sig = base64url(HMAC_SHA256(secret, "<key>\n<path>\n<exp>"))
// -------------------------------------------------------------------------------------------
const EXP = 1767225600; // 2026-01-01T00:00:00Z
const signedCases = [
  ['signed document', 'private/report', { category: 'document', format: 'pdf', signed: true, expiresAt: EXP }, { category: 'document', extension: 'pdf' }],
  ['signed transformed image', 'photos/cat', { width: 400, crop: 'fill', format: 'webp', version: 2, signed: true, expiresAt: EXP }, { extension: 'webp', version: 2, transformation: [{ width: 400, crop: 'fill' }] }],
  ['signed download', 'exports/data', { category: 'archive', format: 'zip', download: true, signed: true, expiresAt: EXP + 3600 }, { category: 'archive', extension: 'zip' }, { dl: true }],
  ['signed with media path prefix', 'secret/pic', { format: 'jpg', signed: true, expiresAt: EXP }, { extension: 'jpg' }, null, { mediaUrl: 'https://cdn.example.com/media' }],
];

const signedUrls = signedCases.map(([name, publicId, options, build, extra, cfgOverride]) => {
  const cfg = { ...config, ...(cfgOverride || {}) };
  const exp = options.expiresAt;
  const unsigned = deliveryUrl(cfg, publicId, build);
  const path = new URL(unsigned).pathname;
  const payload = shared.deliverySignaturePayload(path, exp, cfg.apiKey);
  const sig = createHmac('sha256', cfg.apiSecret).update(payload).digest('base64url');
  let expected = `${unsigned}?exp=${exp}&sig=${sig}&key=${encodeURIComponent(cfg.apiKey)}`;
  if (extra && extra.dl) expected += '&dl=1';
  const entry = { name, publicId, options, path, payload, signature: sig, expected };
  if (cfgOverride) entry.config = cfgOverride;
  return entry;
});

// -------------------------------------------------------------------------------------------
// Signed upload params: signature = hex(HMAC_SHA256(secret, sorted k=v joined by &))
// -------------------------------------------------------------------------------------------
const uploadCases = [
  ['typical upload', { timestamp: EXP, folder: 'products', publicId: 'shoe-1', tags: ['a', 'b'], overwrite: true, eager: 'w_300,c_fill;w_600' }],
  ['excluded and empty fields', { file: 'ignored', api_key: 'ignored', signature: 'old', timestamp: EXP, empty: '', access: 'PRIVATE' }],
  ['byte-order sorting', { timestamp: EXP, public_id: 'x', Zeta: '1', alpha: '2', 'a-b': '3', a_b: '4' }],
  ['unicode and false', { timestamp: EXP, title: 'Café ☕', overwrite: false, maxBytes: 0 }],
];

function formValue(v) {
  return Array.isArray(v) ? v.join(',') : String(v);
}

const uploadSignatures = uploadCases.map(([name, params]) => {
  const flat = {};
  for (const [k, v] of Object.entries(params)) flat[k] = formValue(v);
  const payload = shared.uploadSignaturePayload(flat);
  const signature = createHmac('sha256', config.apiSecret).update(payload).digest('hex');
  const signedParams = {};
  for (const [k, v] of Object.entries(flat)) if (v !== '' && !['file', 'api_key', 'signature'].includes(k)) signedParams[k] = v;
  Object.assign(signedParams, { api_key: config.apiKey, timestamp: String(params.timestamp), signature });
  return { name, params, payload, signature, signedParams };
});

// -------------------------------------------------------------------------------------------
// Webhooks: X-CloudMedia-Signature: t=<unix>,v1=hex(HMAC_SHA256(secret, "<t>.<body>"))
// -------------------------------------------------------------------------------------------
const webhookSecret = 'whsec_test_secret';
const body = '{"id":"evt_1","event":"asset.uploaded","createdAt":"2026-01-01T00:00:00.000Z","projectId":"p1","data":{"id":"a1","filename":"café.jpg"}}';
const sign = (t, b, secret = webhookSecret) => createHmac('sha256', secret).update(`${t}.${b}`).digest('hex');
const good = sign(EXP, body);
const webhooks = [
  { name: 'valid', body, header: `t=${EXP},v1=${good}`, now: EXP + 10, valid: true },
  { name: 'valid with spaces', body, header: `t=${EXP}, v1=${good}`, now: EXP, valid: true },
  { name: 'valid upper-case hex', body, header: `t=${EXP},v1=${good.toUpperCase()}`, now: EXP, valid: true },
  { name: 'one of several v1 matches (secret rotation)', body, header: `t=${EXP},v1=${sign(EXP, body, 'old_secret')},v1=${good}`, now: EXP, valid: true },
  { name: 'tampered body', body: body.replace('a1', 'a2'), header: `t=${EXP},v1=${good}`, now: EXP, valid: false },
  { name: 'wrong secret', body, header: `t=${EXP},v1=${sign(EXP, body, 'other')}`, now: EXP, valid: false },
  { name: 'too old', body, header: `t=${EXP},v1=${good}`, now: EXP + 301, valid: false },
  { name: 'too far in the future', body, header: `t=${EXP},v1=${good}`, now: EXP - 301, valid: false },
  { name: 'custom tolerance', body, header: `t=${EXP},v1=${good}`, now: EXP + 3000, tolerance: 3600, valid: true },
  { name: 'timestamp swapped', body, header: `t=${EXP + 1},v1=${good}`, now: EXP, valid: false },
  { name: 'malformed header', body, header: 'garbage', now: EXP, valid: false },
  { name: 'missing v1', body, header: `t=${EXP}`, now: EXP, valid: false },
  { name: 'empty header', body, header: '', now: EXP, valid: false },
];

// -------------------------------------------------------------------------------------------
// srcset: width goes into the last options-object step (pixel height scaled, half-up rounding);
// otherwise a "w_<w>,c_limit" step is appended.
// -------------------------------------------------------------------------------------------
function srcset(publicId, widths, stepFor, build) {
  return widths
    .map((w) => `${deliveryUrl(config, publicId, { ...build, transformation: stepFor(w) })} ${w}w`)
    .join(', ');
}
const srcsets = [
  {
    name: 'inline options scale height',
    publicId: 'products/shoe',
    options: { widths: [320, 640], width: 800, height: 600, crop: 'fill', format: 'webp' },
    expected: srcset('products/shoe', [320, 640], (w) => [{ width: w, height: Math.round((600 * w) / 800), crop: 'fill' }], { extension: 'webp' }),
  },
  {
    name: 'string transformation appends c_limit step',
    publicId: 'hero',
    options: { widths: [480, 960], transformation: 'e_grayscale', format: 'jpg' },
    expected: srcset('hero', [480, 960], (w) => 'e_grayscale/' + shared.serializeStep({ width: w, crop: 'limit' }), { extension: 'jpg' }),
  },
  {
    name: 'no transformation',
    publicId: 'hero',
    options: { widths: [400] },
    expected: srcset('hero', [400], (w) => [{ width: w, crop: 'limit' }], {}),
  },
  {
    name: 'transformation object without height',
    publicId: 'banner',
    options: { widths: [300, 600], transformation: { aspectRatio: '16:9', crop: 'fill', gravity: 'auto' } },
    expected: srcset('banner', [300, 600], (w) => [{ width: w, aspectRatio: 1.7778, crop: 'fill', gravity: 'auto' }], {}),
  },
  {
    name: 'half-up rounding of scaled height, unsorted widths',
    publicId: 'p',
    options: { widths: [500, 250], width: 1000, height: 333 },
    expected: srcset('p', [250, 500], (w) => [{ width: w, height: Math.floor((333 * w) / 1000 + 0.5) }], {}),
  },
];

const vectors = {
  $comment: 'Generated by sdks/scripts/generate-test-vectors.cjs from @cloudmedia/shared + node:crypto. Do not edit by hand.',
  config,
  transformations,
  transformationErrors,
  urls,
  signedUrls,
  uploadSignatures,
  webhooks: { secret: webhookSecret, defaultTolerance: 300, cases: webhooks },
  srcsets,
};

const out = join(__dirname, '..', 'test-vectors.json');
writeFileSync(out, JSON.stringify(vectors, null, 2) + '\n');
console.log(`wrote ${out}: ${transformations.length} transformations, ${urls.length} urls, ${signedUrls.length} signed urls, ${uploadSignatures.length} upload signatures, ${webhooks.length} webhooks, ${srcsets.length} srcsets`);
