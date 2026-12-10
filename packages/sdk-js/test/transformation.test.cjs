'use strict';
// Cross-checks the SDK's copied helpers against the platform's own @cloudmedia/shared package.
const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../dist/cjs/index.js');
const shared = require('@cloudmedia/shared');

// Canonical strings parsed by the server, then rebuilt by the SDK from equivalent options.
const cases = [
  ['w_500,h_300,c_fill,g_auto,q_auto,f_webp', { quality: 'auto', format: 'webp', gravity: 'auto', crop: 'fill', height: 300, width: 500 }],
  ['ar_16:9,c_fill,w_1200', { width: 1200, aspectRatio: '16:9', crop: 'fill' }],
  ['e_blur,bg_white,c_pad,w_300', { width: 300, crop: 'pad', background: 'white', effect: 'blur' }],
  ['e_grayscale.contrast:-30,r_max', { radius: 'max', effects: ['grayscale', 'contrast:-30'] }],
  ['bo_3_rgb:FFF,a_-45', { angle: -45, border: { width: 3, color: 'rgb:FFF' } }],
  ['wm_brand:logo,wmo_50,wmg_south_east,w_800', { width: 800, watermark: { publicId: 'brand/logo', opacity: 50, gravity: 'south_east' } }],
  ['l_badge,lw_100,lx_-5,ly_5,lg_north_east,lo_80', { overlay: { publicId: 'badge', width: 100, x: -5, y: 5, gravity: 'north_east', opacity: 80 } }],
  ['tx_Hello%20%C3%A9t%C3%A9,txs_40,txc_red,txf_serif,txg_center', { text: { text: 'Hello été', size: 40, color: 'red', font: 'serif', gravity: 'center' } }],
  ['so_1.5,eo_4,vc_vp9,ac_opus,br_1200k,fps_24,f_webm,w_640', { width: 640, startOffset: 1.5, endOffset: 4, videoCodec: 'vp9', audioCodec: 'opus', bitrate: '1200k', fps: 24, format: 'webm' }],
  ['pg_2,dpr_1.5,f_jpg,w_0.75', { width: 0.75, page: 2, dpr: 1.5, format: 'jpeg' }],
  ['fl_progressive.attachment,q_60', { quality: 60, flags: ['progressive', 'attachment'] }],
  ['c_crop,x_10,y_20,w_100,h_100', { crop: 'crop', x: 10, y: 20, width: 100, height: 100 }],
  ['sp_hd,f_m3u8', { streamingProfile: 'hd', format: 'm3u8' }],
  ['t_thumbnail', { named: 'thumbnail' }],
];

test('SDK options produce the same string as the server canonicaliser', () => {
  for (const [raw, options] of cases) {
    const canonical = shared.canonicalTransformation(raw);
    assert.equal(sdk.buildTransformation(options), canonical, raw);
  }
});

test('SDK output is already canonical for the server parser', () => {
  for (const [, options] of cases) {
    const out = sdk.buildTransformation(options);
    assert.equal(shared.canonicalTransformation(out), out);
  }
});

test('copied serializeStep is identical to the shared serializeStep', () => {
  const steps = [
    { width: 100.123456, height: 0.33333, aspectRatio: 1.77777777, quality: 'auto' },
    { effects: [{ name: 'blur', value: 300 }, { name: 'grayscale' }], background: '#00000000', border: { width: 2, color: '#abcdef' } },
    { text: { text: "a,b/c d%e'(f)*~!", font: 'Courier', color: '#fff000', x: -3 }, dpr: 'auto', format: 'auto', flags: ['lossless', 'animated'] },
    { overlay: { publicId: 'x/y/z', opacity: 1 }, watermark: { publicId: 'w', scale: 100 } },
    { bitrate: 2500000 }, { bitrate: 123456 }, { bitrate: 3000 },
    { startOffset: 0, endOffset: 0.1, duration: 86400, fps: 29.97 },
    { named: 'promo', width: 5 },
    {},
  ];
  for (const step of steps) assert.equal(sdk.serializeStep(step), shared.serializeStep(step), JSON.stringify(step));
});

test('generated combinations match shared serializer (fuzz)', () => {
  let seed = 42;
  const rand = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const pick = (arr) => arr[rand(arr.length)];
  for (let i = 0; i < 500; i++) {
    const options = {};
    const step = {};
    if (rand(2)) (options.width = rand(4000) + 1), (step.width = options.width);
    if (rand(2)) (options.height = (rand(9999) + 1) / 10000), (step.height = options.height);
    if (rand(3) === 0) (options.crop = pick(sdk.CROP_MODES)), (step.crop = options.crop);
    if (rand(3) === 0) (options.gravity = pick(sdk.GRAVITIES)), (step.gravity = options.gravity);
    if (rand(3) === 0) (options.quality = rand(2) ? 'auto' : rand(100) + 1), (step.quality = options.quality);
    if (rand(3) === 0) (options.format = pick(['webp', 'avif', 'png', 'jpg', 'auto'])), (step.format = options.format);
    if (rand(4) === 0) (options.angle = rand(721) - 360), (step.angle = options.angle);
    if (rand(4) === 0) (options.dpr = (rand(300) + 100) / 100), (step.dpr = options.dpr);
    if (rand(4) === 0) {
      const name = pick(['blur', 'sharpen', 'pixelate', 'brightness']);
      const value = rand(50) + 1;
      options.effect = `${name}:${value}`;
      step.effects = [{ name, value }];
    }
    const out = sdk.buildTransformation(options);
    assert.equal(out, shared.serializeStep(step), JSON.stringify(options));
    if (out) assert.equal(shared.canonicalTransformation(out), out, out);
  }
});

test('buildDeliveryPath matches shared and parses back', () => {
  const inputs = [
    { cloudName: 'acme', category: 'IMAGE', publicId: 'folder/sub/file', extension: 'webp', transformation: 'w_300,c_fill', version: 7 },
    { cloudName: 'acme', category: 'VIDEO', publicId: 'clip', extension: 'm3u8' },
    { publicId: 'x', transformation: 'w_10/e_grayscale' },
    { cloudName: 'acme', category: 'ARCHIVE', publicId: 'bundle', extension: 'zip', includeType: false },
  ];
  for (const input of inputs) {
    const path = sdk.buildDeliveryPath(input);
    assert.equal(path, shared.buildDeliveryPath(input));
    const parsed = shared.parseDeliveryPath(path, Boolean(input.cloudName));
    assert.equal(parsed.publicId, input.publicId);
    assert.equal(parsed.transformation, input.transformation || '');
  }
});

test('signed URL verifies with the server signing formula', () => {
  const { createHmac } = require('node:crypto');
  const config = { mediaUrl: 'https://media.example.com', cloudName: 'acme', apiKey: 'k', apiSecret: 's' };
  const url = new URL(sdk.buildUrl(config, 'secret/doc', { category: 'document', format: 'pdf', signed: true, expiresIn: 60 }));
  const exp = Number(url.searchParams.get('exp'));
  assert.ok(exp > Date.now() / 1000 && exp <= Date.now() / 1000 + 61);
  assert.equal(url.searchParams.get('key'), 'k');
  const expected = createHmac('sha256', 's').update(shared.deliverySignaturePayload(url.pathname, exp, 'k')).digest('base64url');
  assert.equal(url.searchParams.get('sig'), expected);
});

test('upload signature payload matches shared uploadSignaturePayload', () => {
  const params = { timestamp: 1700000000, folder: 'a/b', overwrite: true, tags: 'x,y', file: 'no', empty: '' };
  assert.equal(sdk.uploadSignaturePayload(params), shared.uploadSignaturePayload(params));
});

test('url() rejects unknown options and requires mediaUrl', () => {
  assert.throws(() => sdk.buildUrl({ mediaUrl: 'https://m.example.com' }, 'x', { widht: 3 }), sdk.TransformationError);
  assert.throws(() => sdk.buildUrl({}, 'x'), sdk.ConfigurationError);
  assert.throws(() => sdk.buildUrl({ mediaUrl: 'https://m.example.com' }, 'x', { signed: true }), sdk.ConfigurationError);
});
