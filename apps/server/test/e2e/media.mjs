// Video, audio and document processing end-to-end (needs ffmpeg/poppler/ghostscript in the
// worker and delivery processes, i.e. the server Docker image).
//   TEST_FIXTURES=<dir with clip.mp4, tone.mp3, catalog.pdf> node apps/server/test/e2e/media.mjs
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { relaxAuthLimits } from './helpers.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const sharp = require('sharp');

const API = (process.env.TEST_API_URL ?? 'http://localhost:4000') + '/api/v1';
const MAILPIT = process.env.TEST_MAILPIT_URL ?? 'http://127.0.0.1:58025';
const FIXTURES = process.env.TEST_FIXTURES;
if (!FIXTURES) throw new Error('Set TEST_FIXTURES to a directory containing clip.mp4, tone.mp3 and catalog.pdf');
const run = Date.now().toString(36);
let passed = 0;
const restoreLimits = await relaxAuthLimits();

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name} (${Date.now() - started} ms)`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.stack ?? err}`);
    await restoreLimits().catch(() => undefined);
    process.exit(1);
  }
}

async function api(path, { method = 'GET', token, basic, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (basic) headers.Authorization = `Basic ${Buffer.from(basic).toString('base64')}`;
  let payload = form;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(API + path, { method, headers, body: payload });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

async function mailToken(email) {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    for (const m of list.messages ?? []) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const match = /verify-email\?token=([A-Za-z0-9_-]+)/.exec(msg.Text ?? '');
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('verification email not received');
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls a delivery URL that answers 202 while a rendition is generated. */
async function poll(url, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  let first;
  while (Date.now() < deadline) {
    const res = await fetch(url);
    first ??= res.status;
    if (res.status !== 202) return { res, first };
    await res.arrayBuffer();
    await wait(2000);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitJob(id, basic, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = await api(`/jobs/${id}`, { basic });
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.json.status)) return job.json;
    await wait(1000);
  }
  throw new Error(`Job ${id} did not finish`);
}

async function waitAsset(id, basic, predicate, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const a = (await api(`/assets/${id}`, { basic })).json;
    if (predicate(a)) return a;
    await wait(1000);
  }
  throw new Error(`Asset ${id} did not reach the expected state`);
}

console.log(`CloudMedia media processing test (run ${run})`);
let key, video, audio, pdf;
const basic = () => `${key.apiKey}:${key.apiSecret}`;

async function upload(file, type) {
  const form = new FormData();
  form.append('file', new Blob([await readFile(join(FIXTURES, file))], { type }), file);
  const res = await api('/upload', { method: 'POST', basic: basic(), form });
  assert.ok([201, 202].includes(res.status), JSON.stringify(res.json));
  return res.json;
}

await step('setup: user, project, API key', async () => {
  const email = `media-${run}@example.test`;
  const password = `Pw-${run}-Strong-Secret!`;
  assert.equal((await api('/auth/register', { method: 'POST', body: { email, password } })).status, 201);
  assert.equal((await api('/auth/verify-email', { method: 'POST', body: { token: await mailToken(email) } })).status, 200);
  const token = (await api('/auth/login', { method: 'POST', body: { email, password } })).json.accessToken;
  const org = (await api('/organizations', { token })).json[0];
  const project = (await api('/projects', { method: 'POST', token, body: { organizationId: org.id, name: `Media ${run}`, defaultAccess: 'PUBLIC' } })).json;
  key = (await api('/keys', { method: 'POST', token, body: { projectId: project.id, name: 'media' } })).json;
});

await step('video upload → ffprobe metadata (duration, size, codecs)', async () => {
  video = await upload('clip.mp4', 'video/mp4');
  assert.equal(video.category, 'VIDEO');
  video = await waitAsset(video.id, basic(), (a) => a.duration !== null);
  assert.ok(Math.abs(video.duration - 6) < 0.3, `duration ${video.duration}`);
  assert.deepEqual([video.width, video.height], [1280, 720]);
  assert.equal(video.videoCodec, 'h264');
  assert.equal(video.hasAudio, true);
});

await step('video frame thumbnail via URL (so_2,w_320,f_jpg)', async () => {
  const url = video.url.replace('/videos/', '/videos/so_2,w_320,f_jpg/').replace(/\.mp4$/, '.jpg');
  const res = await fetch(url);
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [320, 180]);
});

await step('adaptive HLS: 202 while encoding, then master + variant playlists + segments', async () => {
  const masterUrl = video.url.replace(/\.mp4$/, '.m3u8');
  const { res, first } = await poll(masterUrl);
  assert.equal(first, 202);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/vnd.apple.mpegurl');
  const master = await res.text();
  for (const r of ['360p', '480p', '720p']) assert.ok(master.includes(`/${r}/index.m3u8`), `missing ${r}:\n${master}`);
  assert.ok(!master.includes('1080p'), 'never upscales beyond the 720p source');
  const variantPath = master.split('\n').find((l) => l.includes('/720p/index.m3u8'));
  const origin = new URL(video.url).origin;
  const variant = await fetch(origin + variantPath);
  assert.equal(variant.status, 200);
  const segment = (await variant.text()).split('\n').find((l) => l.endsWith('.ts'));
  const seg = await fetch(origin + variantPath.replace('index.m3u8', segment));
  assert.equal(seg.status, 200);
  assert.equal(seg.headers.get('content-type'), 'video/mp2t');
  assert.ok((await seg.arrayBuffer()).byteLength > 10_000);
});

await step('URL transcode to WebM (w_320,f_webm) with range support', async () => {
  const url = video.url.replace('/videos/', '/videos/w_320,f_webm/').replace(/\.mp4$/, '.webm');
  const { res, first } = await poll(url);
  assert.equal(first, 202);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'video/webm');
  const range = await fetch(url, { headers: { Range: 'bytes=0-99' } });
  assert.equal(range.status, 206);
});

await step('audio extraction from video (API job + /videos/<id>.mp3 URL)', async () => {
  const job = await api(`/assets/${video.id}/video`, { method: 'POST', basic: basic(), body: { operation: 'extract_audio', audioFormat: 'mp3' } });
  assert.equal(job.status, 201, JSON.stringify(job.json));
  const done = await waitJob(job.json.id, basic());
  assert.equal(done.status, 'COMPLETED', done.error);
  const res = await fetch(video.url.replace(/\.mp4$/, '.mp3'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
});

await step('API transcode with trim + resize (so_1,eo_3 at 360p) and thumbnails job', async () => {
  const job = await api(`/assets/${video.id}/video`, { method: 'POST', basic: basic(), body: { operation: 'transcode', format: 'mp4', height: 360, transformation: 'so_1,eo_3' } });
  const done = await waitJob(job.json.id, basic());
  assert.equal(done.status, 'COMPLETED', done.error);
  assert.ok(Math.abs(done.result.duration - 2) < 0.3, `trimmed duration ${done.result.duration}`);
  assert.equal(done.result.height, 360);
  const thumbs = await waitJob((await api(`/assets/${video.id}/video`, { method: 'POST', basic: basic(), body: { operation: 'thumbnails', count: 4 } })).json.id, basic());
  assert.equal(thumbs.status, 'COMPLETED', thumbs.error);
  assert.equal(thumbs.result.transformations.length, 4);
  const derivatives = await api(`/assets/${video.id}/derivatives`, { basic: basic() });
  const kinds = new Set(derivatives.json.map((d) => d.kind));
  for (const k of ['HLS', 'VIDEO', 'AUDIO', 'TRANSFORM']) assert.ok(kinds.has(k), `missing ${k} derivative`);
});

await step('audio upload → metadata; URL conversion MP3 → OGG', async () => {
  audio = await upload('tone.mp3', 'audio/mpeg');
  assert.equal(audio.category, 'AUDIO');
  audio = await waitAsset(audio.id, basic(), (a) => a.duration !== null);
  assert.ok(Math.abs(audio.duration - 5) < 0.3);
  const { res, first } = await poll(audio.url.replace(/\.mp3$/, '.ogg'));
  assert.equal(first, 202);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/ogg');
});

await step('PDF: page count, thumbnail, page-to-image via URL, pages job, compression', async () => {
  pdf = await upload('catalog.pdf', 'application/pdf');
  pdf = await waitAsset(pdf.id, basic(), (a) => a.pages !== null);
  assert.equal(pdf.pages, 3);
  assert.equal(pdf.title, 'CloudMedia Catalog');
  assert.equal((await fetch(pdf.thumbnailUrl)).status, 200);
  const page2 = await fetch(pdf.url.replace('/documents/', '/documents/pg_2,w_400,f_png/').replace(/\.pdf$/, '.png'));
  assert.equal(page2.status, 200, await page2.clone().text());
  const img = sharp(Buffer.from(await page2.arrayBuffer()));
  const meta = await img.metadata();
  assert.equal(meta.width, 400);
  const center = await img.extract({ left: 200, top: Math.round(meta.height * 0.45), width: 1, height: 1 }).raw().toBuffer();
  assert.ok(center[0] > 180 && center[1] < 80, `page 2 should be red at the centre, got ${[...center]}`);
  assert.equal((await fetch(pdf.url.replace('/documents/', '/documents/pg_9,f_png/').replace(/\.pdf$/, '.png'))).status, 400);
  const pages = await waitJob((await api(`/assets/${pdf.id}/document`, { method: 'POST', basic: basic(), body: { operation: 'pages', pages: [1, 2, 3], format: 'jpg', width: 300 } })).json.id, basic());
  assert.equal(pages.status, 'COMPLETED', pages.error);
  assert.equal(pages.result.pages.length, 3);
  const compress = await waitJob((await api(`/assets/${pdf.id}/document`, { method: 'POST', basic: basic(), body: { operation: 'compress', quality: 'screen' } })).json.id, basic());
  assert.equal(compress.status, 'COMPLETED', compress.error);
  assert.ok(typeof compress.result.compressed === 'boolean');
});

await restoreLimits();
console.log(`\nAll ${passed} media steps passed.`);
