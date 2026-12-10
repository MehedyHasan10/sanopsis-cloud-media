import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { parseTransformation } from '@cloudmedia/shared';
import { negotiateFormat, renderImage, decodeToSharpInput } from '../../src/modules/media/image-engine';
import { inspectFile, validateSvg } from '../../src/modules/media/inspect';
import { Semaphore } from '../../src/modules/media/process';
import { SigningService } from '../../src/modules/delivery/signing.service';

const LIMITS = { maxInputPixels: 100_000_000, maxOutputDimension: 8192, timeoutSeconds: 30 };
const solid = (w: number, h: number, color = '#4f46e5') => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();

async function render(source: Buffer, t: string, format: 'png' | 'jpg' | 'webp' | 'avif' = 'png', overlays = new Map<string, Buffer>()) {
  const out = await renderImage({ source, sourceFormat: 'png', steps: parseTransformation(t), format, dpr: 1, overlays, limits: LIMITS });
  return { ...out, meta: await sharp(out.buffer).metadata() };
}

describe('image engine', () => {
  it('fill crops to exact dimensions', async () => {
    const r = await render(await solid(800, 600), 'w_300,h_300,c_fill,g_auto');
    assert.equal(r.width, 300);
    assert.equal(r.height, 300);
  });
  it('fit/limit preserve aspect ratio and limit never enlarges', async () => {
    const fit = await render(await solid(800, 400), 'w_200,h_200,c_fit');
    assert.deepEqual([fit.width, fit.height], [200, 100]);
    const limit = await render(await solid(100, 50), 'w_400,c_limit');
    assert.deepEqual([limit.width, limit.height], [100, 50]);
    const scale = await render(await solid(100, 50), 'w_400');
    assert.deepEqual([scale.width, scale.height], [400, 200]);
  });
  it('pad adds background, ar derives height, crop extracts', async () => {
    const pad = await render(await solid(400, 200), 'w_300,h_300,c_pad,bg_rgb:ff0000', 'jpg');
    assert.deepEqual([pad.width, pad.height], [300, 300]);
    const corner = await sharp(pad.buffer).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    assert.ok(corner[0]! > 200 && corner[1]! < 60, 'padding is red');
    const ar = await render(await solid(800, 800), 'w_320,ar_16:9,c_fill');
    assert.deepEqual([ar.width, ar.height], [320, 180]);
    const crop = await render(await solid(800, 600), 'w_100,h_50,c_crop,x_10,y_20');
    assert.deepEqual([crop.width, crop.height], [100, 50]);
  });
  it('rotates, flips, rounds corners with alpha, adds borders', async () => {
    const rot = await render(await solid(200, 100), 'a_90');
    assert.deepEqual([rot.width, rot.height], [100, 200]);
    const round = await render(await solid(200, 200), 'r_max', 'png');
    assert.equal(round.meta.hasAlpha, true);
    const corner = await sharp(round.buffer).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    assert.equal(corner[3], 0, 'corner is transparent');
    const border = await render(await solid(100, 100), 'bo_5_rgb:000000');
    assert.deepEqual([border.width, border.height], [110, 110]);
  });
  it('applies effects, text and watermarks', async () => {
    const gray = await render(await solid(64, 64, '#ff0000'), 'e_grayscale');
    const px = await sharp(gray.buffer).raw().toBuffer();
    assert.equal(px[0], px[1]);
    for (const t of ['e_sepia', 'e_blur:200', 'e_sharpen', 'e_brightness:30', 'e_contrast:-20', 'e_saturation:50', 'e_negate', 'e_pixelate:8', 'e_hue:90']) {
      const r = await render(await solid(120, 80), t);
      assert.deepEqual([r.width, r.height], [120, 80], t);
    }
    const text = await render(await solid(300, 120), 'tx_Hello%20%3Cworld%3E,txs_32,txc_rgb:ffffff,txg_south');
    assert.equal(text.width, 300);
    const logo = await solid(100, 40, '#ffffff');
    const wm = await render(await solid(400, 300), 'wm_logo,wms_25,wmo_50,wmg_north_west', 'jpg', new Map([['logo', logo]]));
    assert.equal(wm.width, 400);
    await assert.rejects(render(await solid(100, 100), 'wm_missing'), /not found/);
  });
  it('encodes to every output format and honours dpr', async () => {
    for (const f of ['png', 'jpg', 'webp', 'avif'] as const) {
      const r = await render(await solid(120, 90), 'w_60', f);
      assert.equal(r.meta.format, f === 'jpg' ? 'jpeg' : f === 'avif' ? 'heif' : f);
    }
    const out = await renderImage({ source: await solid(800, 600), sourceFormat: 'png', steps: parseTransformation('w_100'), format: 'png', dpr: 2, overlays: new Map(), limits: LIMITS });
    assert.equal(out.width, 200);
  });
  it('refuses sources above the pixel limit', async () => {
    const big = await solid(2000, 2000);
    await assert.rejects(renderImage({ source: big, sourceFormat: 'png', steps: [], format: 'png', dpr: 1, overlays: new Map(), limits: { ...LIMITS, maxInputPixels: 1_000_000 } }));
  });
  it('negotiates f_auto from Accept and transparency', () => {
    assert.equal(negotiateFormat('auto', undefined, 'jpg', 'image/avif,image/webp,*/*', false), 'avif');
    assert.equal(negotiateFormat('auto', undefined, 'jpg', 'image/webp,*/*', false), 'webp');
    assert.equal(negotiateFormat('auto', undefined, 'png', '*/*', true), 'png');
    assert.equal(negotiateFormat('auto', undefined, 'jpg', '*/*', false), 'jpg');
    assert.equal(negotiateFormat(undefined, 'webp', 'jpg', '', false), 'webp');
    assert.equal(negotiateFormat('png', 'webp', 'jpg', '', false), 'png');
    assert.equal(negotiateFormat(undefined, undefined, 'heic', '', false), 'jpg');
  });
  it('decodes BMP sources', async () => {
    // 2x1 24-bit BMP: blue, red pixels (BGR, rows padded to 4 bytes).
    const header = Buffer.alloc(54);
    header.write('BM', 0);
    header.writeUInt32LE(62, 2);
    header.writeUInt32LE(54, 10);
    header.writeUInt32LE(40, 14);
    header.writeInt32LE(2, 18);
    header.writeInt32LE(1, 22);
    header.writeUInt16LE(1, 26);
    header.writeUInt16LE(24, 28);
    header.writeUInt32LE(8, 34);
    const bmp = Buffer.concat([header, Buffer.from([255, 0, 0, 0, 0, 255, 0, 0])]);
    const png = await decodeToSharpInput(bmp, 'bmp');
    const raw = await sharp(png).raw().toBuffer();
    assert.deepEqual([...raw.subarray(0, 6)], [0, 0, 255, 255, 0, 0]);
  });
});

describe('content inspection', () => {
  let dir: string;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cm-inspect-'));
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const file = async (name: string, data: Buffer | string) => {
    const path = join(dir, name);
    await writeFile(path, data);
    return path;
  };

  it('detects real formats regardless of extension within a category', async () => {
    const png = await solid(40, 30);
    const r = await inspectFile(await file('photo.jpg', png), 'photo.jpg', 100_000_000);
    assert.equal(r.format.format, 'png');
    assert.equal(r.width, 40);
  });
  it('rejects content that contradicts the extension category', async () => {
    const png = await solid(10, 10);
    await assert.rejects(inspectFile(await file('report.pdf', png), 'report.pdf', 100_000_000), /does not match/);
    await assert.rejects(inspectFile(await file('setup.jpg', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300)])), 'setup.jpg', 100_000_000), /Unsupported|unrecognised/);
  });
  it('validates text formats structurally', async () => {
    assert.equal((await inspectFile(await file('d.json', '{"a":[1,2]}'), 'd.json', 1e8)).format.format, 'json');
    await assert.rejects(inspectFile(await file('bad.json', '{"a":'), 'bad.json', 1e8), /JSON/);
    assert.equal((await inspectFile(await file('t.csv', 'a,b\n1,2\n'), 't.csv', 1e8)).metadata.rows, 2);
    await assert.rejects(inspectFile(await file('bad-utf8.txt', Buffer.from([0x68, 0x69, 0xc3, 0x28, 0x0a])), 'bad-utf8.txt', 1e8), /UTF-8/);
    await assert.rejects(inspectFile(await file('nul.txt', Buffer.from('hello world')), 'nul.txt', 1e8), /binary/);
    // Bytes that look like an MPEG frame are identified by content and rejected as a spoofed .txt.
    await assert.rejects(inspectFile(await file('fake.txt', Buffer.from([0xff, 0xfe, 0x00, 0x41])), 'fake.txt', 1e8), /does not match/);
    await assert.rejects(inspectFile(await file('empty.txt', ''), 'empty.txt', 1e8), /Empty/);
  });
  it('rejects SVG with DTDs and non-SVG XML', async () => {
    assert.doesNotThrow(() => validateSvg('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect/></svg>'));
    assert.throws(() => validateSvg('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>'), /DOCTYPE/);
    assert.throws(() => validateSvg('<html><body></body></html>'), /not a valid SVG/);
  });
  it('enforces the pixel limit (decompression bombs)', async () => {
    const big = await sharp({ create: { width: 3000, height: 3000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
    await assert.rejects(inspectFile(await file('bomb.png', big), 'bomb.png', 1_000_000), /pixel limit/);
  });
});

describe('delivery signing', () => {
  it('signs and verifies paths with expiry and project key versions', () => {
    const signing = new SigningService({ MASTER_KEY: 'c'.repeat(64) } as never);
    const sig = signing.signPlatform('p1', 1, '/acme/images/x.jpg', 2_000_000_000);
    assert.equal(signing.verifyPlatform('p1', 1, '/acme/images/x.jpg', 2_000_000_000, sig), true);
    assert.equal(signing.verifyPlatform('p1', 2, '/acme/images/x.jpg', 2_000_000_000, sig), false, 'rotated key version');
    assert.equal(signing.verifyPlatform('p1', 1, '/acme/images/w_100/x.jpg', 2_000_000_000, sig), false, 'path bound');
    assert.equal(signing.verifyPlatform('p1', 1, '/acme/images/x.jpg', 2_000_000_001, sig), false, 'expiry bound');
    const url = new URL(signing.signUrl('p1', 1, 'https://media.example.com/acme/images/x.jpg', 600));
    assert.ok(Number(url.searchParams.get('exp')) % 300 === 0);
  });
});

describe('semaphore', () => {
  it('bounds concurrency and times out waiters', async () => {
    const s = new Semaphore(2);
    const r1 = await s.acquire(100);
    const r2 = await s.acquire(100);
    assert.equal(s.inUse, 2);
    await assert.rejects(s.acquire(50), /timeout/);
    const pending = s.acquire(1000);
    r1();
    const r3 = await pending;
    assert.equal(s.inUse, 2);
    r2();
    r3();
    assert.equal(s.inUse, 0);
  });
});
