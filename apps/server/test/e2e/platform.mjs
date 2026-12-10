// Platform-wide end-to-end test against a running stack (api + delivery + worker + infrastructure).
//   SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD must match a seeded super administrator.
//   node apps/server/test/e2e/platform.mjs
import { createRequire } from 'node:module';
import { createHmac, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { relaxAuthLimits } from './helpers.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const sharp = require('sharp');

const API = (process.env.TEST_API_URL ?? 'http://localhost:4000') + '/api/v1';
const MAILPIT = process.env.TEST_MAILPIT_URL ?? 'http://127.0.0.1:58025';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'root-e2e@example.test';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Root-Admin-Password-2026!';
const run = Date.now().toString(36);
let passed = 0;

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

async function api(path, { method = 'GET', token, basic, body, form, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (basic) h.Authorization = `Basic ${Buffer.from(basic).toString('base64')}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    if (!h['Content-Type']) h['Content-Type'] = 'application/json';
  }
  const res = await fetch(API + path, { method, headers: h, body: payload });
  if (raw) return res;
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

const ok = (res, status = 200) => assert.equal(res.status, status, `${res.status}: ${JSON.stringify(res.json)?.slice(0, 500)}`);

async function mailToken(email, path) {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    for (const m of list.messages ?? []) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(msg.Text ?? '');
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No ${path} email for ${email}`);
}

function totp(secret, offset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const c of secret) {
    value = (value << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}

const png = (w, h, color) => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
const blob = (buf, type) => new Blob([buf], { type });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const restoreLimits = await relaxAuthLimits();
console.log(`CloudMedia platform test (run ${run})`);
let admin, user, project, key, asset, watermark, presetAsset;
const basicKey = () => `${key.apiKey}:${key.apiSecret}`;

// Local webhook receiver.
const received = [];
let webhookSecret;
const receiver = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    received.push({ headers: req.headers, body });
    res.writeHead(204).end();
  });
});
await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
const receiverUrl = `http://127.0.0.1:${receiver.address().port}/hooks`;

await step('super admin signs in; user registers, verifies and signs in', async () => {
  const a = await api('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  ok(a);
  assert.equal(a.json.user.platformRole, 'SUPER_ADMIN');
  admin = { token: a.json.accessToken };
  const email = `pat-${run}@example.test`;
  const password = `Platform-Test-${run}-Pass`;
  ok(await api('/auth/register', { method: 'POST', body: { email, password, name: 'Pat' } }), 201);
  ok(await api('/auth/verify-email', { method: 'POST', body: { token: await mailToken(email, '/verify-email') } }));
  const login = await api('/auth/login', { method: 'POST', body: { email, password } });
  ok(login);
  user = { email, password, token: login.json.accessToken };
});

await step('project + API key; upload image and watermark', async () => {
  const orgs = await api('/organizations', { token: user.token });
  const created = await api('/projects', { method: 'POST', token: user.token, body: { organizationId: orgs.json[0].id, name: `Platform ${run}`, defaultAccess: 'PUBLIC', duplicatePolicy: 'ALLOW' } });
  ok(created, 201);
  project = created.json;
  const k = await api('/keys', { method: 'POST', token: user.token, body: { projectId: project.id, name: 'platform', scopes: ['assets:read', 'assets:write', 'assets:delete', 'assets:publish', 'upload', 'transform', 'analytics:read', 'jobs:read', 'presets:manage', 'webhooks:manage'] } });
  ok(k, 201);
  key = k.json;
  for (const [name, buf] of [['product.png', await png(800, 600, '#16a34a')], ['logo.png', await png(200, 80, '#ffffff')]]) {
    const form = new FormData();
    form.append('file', blob(buf, 'image/png'), name);
    form.append('publicId', name.replace('.png', ''));
    const res = await api('/upload', { method: 'POST', basic: basicKey(), form });
    ok(res, 201);
    if (name === 'product.png') asset = res.json;
    else watermark = res.json;
  }
  assert.equal(asset.access, 'PUBLIC');
  assert.equal(watermark.publicId, 'logo');
});

await step('POST /assets/:id/transform renders via gRPC and returns a working URL', async () => {
  const res = await api(`/assets/${asset.id}/transform`, { method: 'POST', basic: basicKey(), body: { transformation: 'w_320,h_320,c_fill,g_auto,f_auto' } });
  ok(res);
  assert.equal(res.json.width, 320);
  assert.ok(['avif', 'webp'].includes(res.json.format));
  const img = await fetch(res.json.url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('x-cache'), 'HIT');
  const again = await api(`/assets/${asset.id}/transform`, { method: 'POST', basic: basicKey(), body: { transformation: 'w_320,h_320,c_fill,g_auto,f_auto' } });
  assert.equal(again.json.cached, true);
});

await step('named transformations (t_name) and strict transformation mode', async () => {
  ok(await api('/transformations', { method: 'POST', basic: basicKey(), body: { name: 'card', transformation: `w_240,h_160,c_fill,wm_logo,wms_30,f_webp` } }), 201);
  const named = asset.url.replace('/images/', '/images/t_card/');
  const res = await fetch(named);
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(res.headers.get('content-type'), 'image/webp');
  ok(await api(`/projects/${project.id}`, { method: 'PATCH', token: user.token, body: { strictTransformations: true } }));
  await wait(16_000); // delivery caches project settings for 15 s
  assert.equal((await fetch(asset.url.replace('/images/', '/images/w_123/'))).status, 403);
  assert.equal((await fetch(named)).status, 200);
  ok(await api(`/projects/${project.id}`, { method: 'PATCH', token: user.token, body: { strictTransformations: false } }));
});

await step('upload presets: signed preset applies folder/tags; unsigned preset allows anonymous upload', async () => {
  ok(await api('/upload-presets', { method: 'POST', basic: basicKey(), body: { name: 'catalog', folder: 'catalog/items', tags: ['catalog'], allowedFormats: ['png', 'jpg'] } }), 201);
  ok(await api('/upload-presets', { method: 'POST', basic: basicKey(), body: { name: 'public-drop', unsigned: true, folder: 'drops', maxFileSizeBytes: 5_000_000 } }), 201);
  const form = new FormData();
  form.append('file', blob(await png(64, 64, '#f59e0b'), 'image/png'), 'item.png');
  form.append('uploadPreset', 'catalog');
  const res = await api('/upload', { method: 'POST', basic: basicKey(), form });
  ok(res, 201);
  presetAsset = res.json;
  assert.ok(res.json.publicId.startsWith('catalog/items/'), res.json.publicId);
  assert.deepEqual(res.json.tags, ['catalog']);
  const anon = new FormData();
  anon.append('file', blob(await png(32, 32, '#0ea5e9'), 'image/png'), 'anon.png');
  anon.append('upload_preset', 'public-drop');
  anon.append('cloud_name', project.cloudName);
  const anonRes = await api('/upload', { method: 'POST', form: anon });
  ok(anonRes, 201);
  assert.ok(anonRes.json.publicId.startsWith('drops/'));
  const denied = new FormData();
  denied.append('file', blob(await png(8, 8, '#000'), 'image/png'), 'x.png');
  denied.append('upload_preset', 'catalog');
  denied.append('cloud_name', project.cloudName);
  assert.equal((await api('/upload', { method: 'POST', form: denied })).status, 403);
});

await step('presigned upload token constrains the browser upload', async () => {
  const token = await api('/upload/presigned', { method: 'POST', basic: basicKey(), body: { folder: 'user-avatars', maxBytes: 100_000, allowedFormats: ['png'], expiresIn: 120 } });
  ok(token, 201);
  const form = new FormData();
  form.append('file', blob(await png(48, 48, '#e11d48'), 'image/png'), 'avatar.png');
  form.append('folder', 'somewhere-else');
  const res = await api('/upload', { method: 'POST', form, headers: { 'X-Upload-Token': token.json.token } });
  ok(res, 201);
  assert.ok(res.json.publicId.startsWith('user-avatars/'), 'token folder must win');
});

await step('Cloudinary-style signed upload (HMAC-SHA256 over sorted params)', async () => {
  const params = { folder: 'signed', timestamp: String(Math.floor(Date.now() / 1000)) };
  const payload = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  const signature = createHmac('sha256', key.apiSecret).update(payload).digest('hex');
  const form = new FormData();
  form.append('file', blob(await png(16, 16, '#22c55e'), 'image/png'), 's.png');
  for (const [k, v] of Object.entries(params)) form.append(k, v);
  form.append('api_key', key.apiKey);
  form.append('signature', signature);
  const res = await api('/upload', { method: 'POST', form });
  ok(res, 201);
  assert.ok(res.json.publicId.startsWith('signed/'));
  form.set('signature', '0'.repeat(64));
  assert.equal((await api('/upload', { method: 'POST', form })).status, 401);
});

await step('webhooks: signed deliveries, test event, delivery log', async () => {
  const hook = await api('/webhooks', { method: 'POST', basic: basicKey(), body: { url: receiverUrl, events: ['asset.uploaded', 'asset.deleted'] } });
  ok(hook, 201);
  webhookSecret = hook.json.secret;
  const form = new FormData();
  form.append('file', blob(await png(20, 20, '#a855f7'), 'image/png'), 'hooked.png');
  ok(await api('/upload', { method: 'POST', basic: basicKey(), form }), 201);
  ok(await api(`/webhooks/${hook.json.id}/test`, { method: 'POST', basic: basicKey() }), 202);
  for (let i = 0; i < 40 && received.length < 2; i++) await wait(500);
  assert.ok(received.length >= 2, `expected 2 deliveries, got ${received.length}`);
  for (const d of received) {
    const [t, v1] = d.headers['x-cloudmedia-signature'].split(',').map((p) => p.split('=')[1]);
    assert.equal(createHmac('sha256', webhookSecret).update(`${t}.${d.body}`).digest('hex'), v1, 'signature must verify');
  }
  const events = received.map((d) => JSON.parse(d.body).event);
  assert.ok(events.includes('asset.uploaded') && events.includes('webhook.test'), events.join());
  const log = await api(`/webhooks/${hook.json.id}/deliveries`, { basic: basicKey() });
  ok(log);
  assert.ok(log.json.items.length >= 2 && log.json.items.every((d) => d.success));
});

await step('folders: create path, rename moves public ids, delete trashes contents', async () => {
  const folder = await api('/folders', { method: 'POST', basic: basicKey(), body: { path: 'archive/2025/q4' } });
  ok(folder, 201);
  const moved = await api(`/assets/${presetAsset.id}`, { method: 'PATCH', basic: basicKey(), body: { folderId: folder.json.id } });
  ok(moved);
  assert.ok(moved.json.publicId.startsWith('archive/2025/q4/'));
  const root = (await api('/folders?parentId=root', { basic: basicKey() })).json.find((f) => f.path === 'archive');
  ok(await api(`/folders/${root.id}`, { method: 'PATCH', basic: basicKey(), body: { name: 'history' } }));
  const after = await api(`/assets/${presetAsset.id}`, { basic: basicKey() });
  assert.ok(after.json.publicId.startsWith('history/2025/q4/'), after.json.publicId);
  assert.equal((await fetch(after.json.url)).status, 200);
  const del = await api(`/folders/${root.id}`, { method: 'DELETE', basic: basicKey() });
  ok(del);
  assert.equal(del.json.trashedAssets, 1);
  ok(await api(`/assets/${presetAsset.id}/restore`, { method: 'POST', basic: basicKey() }));
});

await step('versions: replace keeps the URL, history, restore old version', async () => {
  const form = new FormData();
  form.append('file', blob(await png(400, 300, '#dc2626'), 'image/png'), 'product-v2.png');
  form.append('comment', 'red variant');
  const replaced = await api(`/assets/${asset.id}/file`, { method: 'PUT', basic: basicKey(), form });
  ok(replaced);
  assert.equal(replaced.json.version, 2);
  assert.equal(replaced.json.width, 400);
  assert.equal(replaced.json.url, asset.url);
  const versions = await api(`/assets/${asset.id}/versions`, { basic: basicKey() });
  assert.equal(versions.json.length, 2);
  const restored = await api(`/assets/${asset.id}/versions/1/restore`, { method: 'POST', basic: basicKey() });
  ok(restored);
  assert.equal(restored.json.version, 3);
  assert.equal(restored.json.width, 800);
  const meta = await sharp(Buffer.from(await (await fetch(asset.url)).arrayBuffer())).metadata();
  assert.equal(meta.width, 800, 'delivery serves the restored version');
});

await step('copy, favorites, tags, duplicates, embed and QR', async () => {
  const copy = await api(`/assets/${asset.id}/copy`, { method: 'POST', basic: basicKey(), body: {} });
  ok(copy, 201);
  assert.notEqual(copy.json.id, asset.id);
  assert.ok(copy.json.publicId.includes('copy'));
  const fav = await api(`/assets/${asset.id}/favorite`, { method: 'POST', token: user.token });
  ok(fav);
  assert.equal(fav.json.favorite, true);
  const favs = await api(`/assets?projectId=${project.id}&favorite=true`, { token: user.token });
  assert.equal(favs.json.total, 1);
  ok(await api(`/assets/${asset.id}`, { method: 'PATCH', basic: basicKey(), body: { tags: ['hero', 'summer'] } }));
  const tags = await api('/tags', { basic: basicKey() });
  assert.ok(tags.json.some((t) => t.tag === 'summer'));
  const dups = await api('/assets/duplicates', { basic: basicKey() });
  assert.ok(dups.json.some((g) => g.assets.some((a) => a.id === asset.id) && g.count >= 2), 'copy shares the hash');
  const embed = await api(`/assets/${asset.id}/embed`, { basic: basicKey() });
  assert.ok(embed.json.html.startsWith('<img') && embed.json.srcset.includes('w_320'));
  const qr = await api(`/assets/${asset.id}/qr?format=png&size=256`, { basic: basicKey(), raw: true });
  assert.equal(qr.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await qr.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
});

await step('bulk publish/unpublish and ZIP download', async () => {
  const list = await api('/assets?pageSize=50', { basic: basicKey() });
  const ids = list.json.items.slice(0, 3).map((a) => a.id);
  const bulk = await api('/assets/bulk', { method: 'POST', basic: basicKey(), body: { action: 'unpublish', ids } });
  ok(bulk);
  assert.equal(bulk.json.succeeded.length, 3);
  ok(await api('/assets/bulk', { method: 'POST', basic: basicKey(), body: { action: 'publish', ids } }));
  const zip = await api('/assets/bulk/download', { method: 'POST', basic: basicKey(), body: { ids }, raw: true });
  assert.equal(zip.status, 200);
  assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK');
});

await step('resumable multipart upload (3 parts, out of order, resume query)', async () => {
  const tiff = await sharp({ create: { width: 2000, height: 1800, channels: 3, background: '#334155' } }).tiff({ compression: 'none' }).toBuffer();
  const partSize = 5 * 1024 * 1024;
  const session = await api('/upload/sessions', { method: 'POST', basic: basicKey(), body: { filename: 'large-scan.tif', size: tiff.length, partSize, folder: 'scans' } });
  ok(session, 201);
  assert.equal(session.json.totalParts, Math.ceil(tiff.length / partSize));
  const order = [...Array(session.json.totalParts).keys()].reverse();
  for (const i of order.slice(0, -1)) {
    const chunk = tiff.subarray(i * partSize, Math.min(tiff.length, (i + 1) * partSize));
    const part = await api(`/upload/sessions/${session.json.id}/parts/${i + 1}`, { method: 'PUT', basic: basicKey(), body: chunk, headers: { 'Content-Type': 'application/octet-stream', 'X-Part-Sha256': createHash('sha256').update(chunk).digest('hex') } });
    ok(part);
  }
  const resume = await api(`/upload/sessions/${session.json.id}`, { basic: basicKey() });
  assert.equal(resume.json.uploadedParts.length, session.json.totalParts - 1);
  const incomplete = await api(`/upload/sessions/${session.json.id}/complete`, { method: 'POST', basic: basicKey() });
  assert.equal(incomplete.status, 400);
  const first = tiff.subarray(0, partSize);
  ok(await api(`/upload/sessions/${session.json.id}/parts/1`, { method: 'PUT', basic: basicKey(), body: first, headers: { 'Content-Type': 'application/octet-stream' } }));
  const done = await api(`/upload/sessions/${session.json.id}/complete`, { method: 'POST', basic: basicKey() });
  assert.ok([201, 202].includes(done.status), JSON.stringify(done.json));
  assert.equal(done.json.size, tiff.length);
  assert.equal(done.json.sha256, createHash('sha256').update(tiff).digest('hex'));
  assert.ok(done.json.publicId.startsWith('scans/'));
});

await step('jobs API lists processing jobs; analytics, usage, exports', async () => {
  const jobs = await api('/jobs?pageSize=100', { basic: basicKey() });
  ok(jobs);
  assert.ok(jobs.json.items.some((j) => j.type === 'scan' && j.status === 'COMPLETED'));
  const one = await api(`/jobs/${jobs.json.items[0].id}`, { basic: basicKey() });
  ok(one);
  const usage = await api('/usage', { basic: basicKey() });
  ok(usage);
  assert.ok(usage.json.storage.usedBytes > 0);
  assert.ok(usage.json.assets.total >= 8);
  const overview = await api(`/dashboard/overview?projectId=${project.id}`, { token: user.token });
  ok(overview);
  assert.ok(overview.json.uploads.successful >= 8, JSON.stringify(overview.json.uploads));
  assert.ok(overview.json.totals.images >= 8);
  assert.ok(overview.json.series.length === 30);
  const series = await api(`/analytics/timeseries?projectId=${project.id}&interval=week`, { token: user.token });
  ok(series);
  assert.ok(series.json.totals.requests > 0);
  const formats = await api(`/analytics/formats?projectId=${project.id}`, { token: user.token });
  assert.ok(formats.json.some((f) => f.format === 'png'));
  for (const [format, magic] of [['csv', 'Date'], ['xlsx', 'PK'], ['pdf', '%PDF']]) {
    const file = await api(`/analytics/export?projectId=${project.id}&format=${format}`, { token: user.token, raw: true });
    assert.equal(file.status, 200, format);
    const head = Buffer.from(await file.arrayBuffer()).subarray(0, 8).toString('utf8').replace('﻿', '');
    assert.ok(head.startsWith(magic), `${format}: ${head}`);
  }
});

await step('system status (public), metrics, search, notifications, audit log', async () => {
  const status = await api('/system/status');
  ok(status);
  assert.ok(['operational', 'degraded'].includes(status.json.status), JSON.stringify(status.json.components));
  const metrics = await api('/system/metrics', { token: user.token });
  ok(metrics);
  assert.ok(metrics.json.host.cpu.cores > 0 && metrics.json.host.memory.totalBytes > 0);
  assert.ok(metrics.json.processes.some((p) => p.role === 'worker' && p.status === 'up'));
  const search = await api(`/search?q=product`, { token: user.token });
  assert.ok(search.json.assets.some((a) => a.id === asset.id));
  const notes = await api('/notifications', { token: user.token });
  ok(notes);
  assert.ok(notes.json.items.length >= 1);
  ok(await api('/notifications/read', { method: 'POST', token: user.token, body: { all: true } }));
  const audit = await api(`/audit-logs?projectId=${project.id}`, { token: user.token });
  ok(audit);
  assert.ok(audit.json.items.some((a) => a.action === 'asset.uploaded'));
});

await step('two-factor authentication: enable, MFA login, recovery code', async () => {
  const setup = await api('/account/2fa/setup', { method: 'POST', token: user.token });
  ok(setup);
  const enabled = await api('/account/2fa/enable', { method: 'POST', token: user.token, body: { code: totp(setup.json.secret) } });
  ok(enabled);
  assert.equal(enabled.json.recoveryCodes.length, 10);
  const login = await api('/auth/login', { method: 'POST', body: { email: user.email, password: user.password } });
  assert.equal(login.json.mfaRequired, true);
  assert.equal((await api('/auth/2fa/verify', { method: 'POST', body: { mfaToken: login.json.mfaToken, code: '000000' } })).status, 401);
  const verified = await api('/auth/2fa/verify', { method: 'POST', body: { mfaToken: login.json.mfaToken, recoveryCode: enabled.json.recoveryCodes[0] } });
  ok(verified);
  const reused = await api('/auth/login', { method: 'POST', body: { email: user.email, password: user.password } });
  assert.equal((await api('/auth/2fa/verify', { method: 'POST', body: { mfaToken: reused.json.mfaToken, recoveryCode: enabled.json.recoveryCodes[0] } })).status, 401, 'recovery codes are single use');
});

await step('super admin: users, organizations, queues, workers, logs, storage, settings, maintenance', async () => {
  const users = await api(`/admin/users?q=${encodeURIComponent(user.email)}`, { token: admin.token });
  ok(users);
  assert.equal(users.json.items[0].email, user.email);
  assert.equal((await api('/admin/users', { token: user.token })).status, 403);
  ok(await api('/admin/organizations', { token: admin.token }));
  const queues = await api('/admin/queues', { token: admin.token });
  ok(queues);
  assert.equal(queues.json.length, 10);
  const workers = await api('/admin/workers', { token: admin.token });
  assert.ok(workers.json.some((w) => w.status === 'online'));
  ok(await api('/admin/logs/security', { token: admin.token }));
  ok(await api('/admin/logs/system?limit=20', { token: admin.token }));
  const storage = await api('/admin/storage', { token: admin.token });
  ok(storage);
  assert.ok(storage.json.disks[0].totalBytes > 0);
  ok(await api('/admin/plans', { token: admin.token }));
  ok(await api('/admin/settings/maintenance', { method: 'PUT', token: admin.token, body: { value: { enabled: true, message: 'Testing maintenance' } } }));
  await wait(11_000); // settings cache TTL
  const blocked = await api('/assets', { token: user.token, headers: { 'X-Project-Id': project.id } });
  assert.equal(blocked.status, 503);
  ok(await api(`/admin/projects`, { token: admin.token }));
  ok(await api('/admin/settings/maintenance', { method: 'PUT', token: admin.token, body: { value: { enabled: false } } }));
  await wait(11_000);
  ok(await api('/assets', { token: user.token, headers: { 'X-Project-Id': project.id } }));
});

receiver.close();
await restoreLimits();
console.log(`\nAll ${passed} platform steps passed.`);
