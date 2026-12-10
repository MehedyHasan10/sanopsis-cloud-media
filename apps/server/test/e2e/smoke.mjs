// End-to-end smoke test against a running stack (api + delivery + worker + infrastructure).
//   node apps/server/test/e2e/smoke.mjs
// Env: TEST_API_URL (default http://localhost:4000), TEST_MEDIA_URL (http://localhost:4100),
//      TEST_MAILPIT_URL (http://127.0.0.1:58025). Uses only public HTTP interfaces.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { relaxAuthLimits } from './helpers.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const sharp = require('sharp');

const API = (process.env.TEST_API_URL ?? 'http://localhost:4000') + '/api/v1';
const MEDIA = process.env.TEST_MEDIA_URL ?? 'http://localhost:4100';
const MAILPIT = process.env.TEST_MAILPIT_URL ?? 'http://127.0.0.1:58025';
const ORIGIN = process.env.TEST_WEB_ORIGIN ?? 'http://localhost:3000';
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

async function api(path, { method = 'GET', token, basic, body, form, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (basic) h.Authorization = `Basic ${Buffer.from(basic).toString('base64')}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }
  const res = await fetch(API + path, { method, headers: h, body: payload });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

async function mailToken(email, pathFragment) {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const list = await res.json();
    for (const m of list.messages ?? []) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const match = new RegExp(`${pathFragment}\\?token=([A-Za-z0-9_-]+)`).exec(msg.Text ?? '');
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No ${pathFragment} email for ${email}`);
}

async function createVerifiedUser(label) {
  const email = `${label}-${run}@example.test`;
  const password = `Correct-Horse-${run}-Battery`;
  const reg = await api('/auth/register', { method: 'POST', body: { email, password, name: label } });
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  assert.equal(reg.json.requiresEmailVerification, true);
  const token = await mailToken(email, '/verify-email');
  const verified = await api('/auth/verify-email', { method: 'POST', body: { token } });
  assert.equal(verified.status, 200, JSON.stringify(verified.json));
  const login = await api('/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  assert.ok(login.json.accessToken);
  return { email, password, token: login.json.accessToken, cookie: login.headers.get('set-cookie') };
}

function png(width, height, color) {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

const restoreLimits = await relaxAuthLimits();
console.log(`CloudMedia smoke test (run ${run})`);
let alice, bob, project, key, asset;

await step('register + verify email via SMTP + login (user A)', async () => {
  alice = await createVerifiedUser('alice');
});
await step('register + verify + login (user B)', async () => {
  bob = await createVerifiedUser('bob');
});
await step('refresh rotation, Origin check, and reuse detection revokes the session', async () => {
  // A separate session so user A's main session stays valid.
  const login = await api('/auth/login', { method: 'POST', body: { email: alice.email, password: alice.password } });
  const cookie = login.headers.get('set-cookie').split(',').map((c) => c.split(';')[0]).join('; ');
  const noOrigin = await fetch(API + '/auth/refresh', { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(noOrigin.status, 403);
  const ok = await fetch(API + '/auth/refresh', { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN } });
  assert.equal(ok.status, 200);
  const rotated = (await ok.json()).accessToken;
  assert.equal((await api('/account', { token: rotated })).status, 200);
  const reuse = await fetch(API + '/auth/refresh', { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN } });
  assert.equal(reuse.status, 401, 'reusing a rotated refresh token must fail');
  assert.equal((await api('/account', { token: rotated })).status, 401, 'token reuse must revoke the whole session');
  assert.equal((await api('/account', { token: alice.token })).status, 200, 'other sessions are unaffected');
});
await step('personal organization exists; create project with staging environment', async () => {
  const orgs = await api('/organizations', { token: alice.token });
  assert.equal(orgs.status, 200);
  assert.equal(orgs.json.length, 1);
  assert.equal(orgs.json[0].role, 'OWNER');
  const created = await api('/projects', { method: 'POST', token: alice.token, body: { organizationId: orgs.json[0].id, name: `Smoke ${run}`, environments: ['STAGING'] } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  project = created.json;
  assert.equal(project.environments.length, 2);
  assert.equal(project.defaultAccess, 'PRIVATE');
});
await step('create API key (secret shown once)', async () => {
  const res = await api('/keys', { method: 'POST', token: alice.token, body: { projectId: project.id, name: 'smoke' } });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.ok(res.json.apiSecret);
  key = res.json;
  const list = await api(`/keys?projectId=${project.id}`, { token: alice.token });
  assert.ok(!JSON.stringify(list.json).includes(key.apiSecret), 'secret must not be listed');
});
await step('upload PNG with API key → scanned → READY with public URL', async () => {
  const form = new FormData();
  form.append('file', new Blob([await png(640, 480, '#4f46e5')], { type: 'image/png' }), 'Hero Banner.png');
  form.append('access', 'PUBLIC');
  form.append('folder', 'marketing/2026');
  form.append('tags', 'hero,brand');
  const res = await api('/upload', { method: 'POST', basic: `${key.apiKey}:${key.apiSecret}`, form });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  asset = res.json;
  assert.equal(asset.status, 'READY');
  assert.equal(asset.format, 'png');
  assert.equal(asset.width, 640);
  assert.match(asset.publicId, /^marketing\/2026\/Hero_Banner-[0-9a-f]{6}$/);
  assert.ok(asset.url?.startsWith(MEDIA), asset.url);
});
await step('public URL works without authentication (+ ETag, Range)', async () => {
  const res = await fetch(asset.url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(Number(res.headers.get('content-length')), asset.size);
  const etag = res.headers.get('etag');
  assert.ok(etag);
  const cached = await fetch(asset.url, { headers: { 'If-None-Match': etag } });
  assert.equal(cached.status, 304);
  const range = await fetch(asset.url, { headers: { Range: 'bytes=0-9' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes 0-9/${asset.size}`);
  assert.equal((await range.arrayBuffer()).byteLength, 10);
});
await step('URL transformation renders, caches and negotiates f_auto', async () => {
  const base = asset.url.replace(`/images/`, `/images/w_200,h_100,c_fill,q_80,f_webp/`);
  const first = await fetch(base);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-type'), 'image/webp');
  const meta = await sharp(Buffer.from(await first.arrayBuffer())).metadata();
  assert.equal(meta.width, 200);
  assert.equal(meta.height, 100);
  const second = await fetch(base);
  assert.equal(second.headers.get('x-cache'), 'HIT');
  const avif = await fetch(asset.url.replace(`/images/`, `/images/w_120,f_auto/`), { headers: { Accept: 'image/avif,image/webp,*/*' } });
  assert.equal(avif.headers.get('content-type'), 'image/avif');
  const ext = await fetch(asset.url.replace(/\.png$/, '.jpg'));
  assert.equal(ext.headers.get('content-type'), 'image/jpeg');
  const bad = await fetch(asset.url.replace(`/images/`, `/images/w_99999/`));
  assert.equal(bad.status, 400);
});
await step('effects, radius, text overlay and watermark render', async () => {
  const t = 'w_300,h_300,c_fill,r_max,e_grayscale.contrast:20,tx_Hello%20World,txs_24,txc_rgb:ffffff,f_png';
  const res = await fetch(asset.url.replace('/images/', `/images/${t}/`));
  assert.equal(res.status, 200, await res.clone().text());
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  assert.equal(meta.hasAlpha, true);
  const wm = await fetch(asset.url.replace('/images/', `/images/w_400,wm_${asset.publicId.replace(/\//g, ':')},wms_25,wmo_50,f_jpg/`));
  assert.equal(wm.status, 200, await wm.clone().text());
});
await step('cross-tenant isolation: user B cannot see user A assets/projects', async () => {
  assert.equal((await api(`/assets/${asset.id}`, { token: bob.token })).status, 404);
  assert.equal((await api(`/projects/${project.id}`, { token: bob.token })).status, 404);
  assert.equal((await api(`/assets?projectId=${project.id}`, { token: bob.token })).status, 404);
  assert.equal((await api(`/keys?projectId=${project.id}`, { token: bob.token })).status, 404);
});
await step('API key cannot reach another project or dashboard-only routes', async () => {
  const other = project.environments.find((e) => e.id !== project.id);
  assert.equal((await api(`/assets?projectId=${other.id}`, { basic: `${key.apiKey}:${key.apiSecret}` })).status, 404);
  assert.equal((await api('/organizations', { basic: `${key.apiKey}:${key.apiSecret}` })).status, 403);
  assert.equal((await api('/assets', { basic: `${key.apiKey}:wrong-secret-wrong-secret` })).status, 401);
});
await step('unpublish revokes public access; signed URL still works', async () => {
  const res = await api(`/assets/${asset.id}/unpublish`, { method: 'POST', token: alice.token });
  assert.equal(res.status, 200);
  assert.equal(res.json.url, null);
  assert.equal((await fetch(asset.url)).status, 404);
  const signed = await api(`/assets/${asset.id}/signed-url`, { method: 'POST', token: alice.token, body: { expiresIn: 600 } });
  assert.equal(signed.status, 200);
  assert.equal((await fetch(signed.json.url)).status, 200);
  const tampered = signed.json.url.replace(/sig=[^&]+/, 'sig=AAAA');
  assert.equal((await fetch(tampered)).status, 404);
});
await step('share link with download limit', async () => {
  const share = await api(`/assets/${asset.id}/share`, { method: 'POST', token: alice.token, body: { maxDownloads: 1 } });
  assert.equal(share.status, 201, JSON.stringify(share.json));
  assert.equal((await fetch(share.json.url)).status, 200);
  assert.equal((await fetch(share.json.url)).status, 410);
});
await step('EICAR test file is quarantined and never delivered', async () => {
  const eicar = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
  const form = new FormData();
  form.append('file', new Blob([eicar], { type: 'text/plain' }), 'eicar.txt');
  form.append('access', 'PUBLIC');
  const res = await api('/upload', { method: 'POST', basic: `${key.apiKey}:${key.apiSecret}`, form });
  assert.ok([201, 202].includes(res.status), JSON.stringify(res.json));
  let status = res.json.status;
  for (let i = 0; i < 40 && status === 'SCANNING'; i++) {
    await new Promise((r) => setTimeout(r, 500));
    status = (await api(`/assets/${res.json.id}`, { basic: `${key.apiKey}:${key.apiSecret}` })).json.status;
  }
  assert.equal(status, 'QUARANTINED');
  assert.equal((await fetch(`${MEDIA}/${project.cloudName}/documents/${res.json.publicId}.txt`)).status, 404);
});
await step('content validation rejects spoofed extensions and unsupported types', async () => {
  const form = new FormData();
  form.append('file', new Blob([Buffer.from('MZ' + 'x'.repeat(200))]), 'innocent.jpg');
  const res = await api('/upload', { method: 'POST', basic: `${key.apiKey}:${key.apiSecret}`, form });
  assert.equal(res.status, 415, JSON.stringify(res.json));
});
await step('trash → restore → permanent delete releases quota', async () => {
  const before = (await api(`/projects/${project.id}`, { token: alice.token })).json.storageUsedBytes;
  assert.equal((await api(`/assets/${asset.id}`, { method: 'DELETE', token: alice.token })).status, 200);
  const trash = await api(`/assets?projectId=${project.id}&trash=true`, { token: alice.token });
  assert.ok(trash.json.items.some((a) => a.id === asset.id));
  assert.equal((await api(`/assets/${asset.id}/restore`, { method: 'POST', token: alice.token })).status, 200);
  assert.equal((await api(`/assets/${asset.id}?permanent=true`, { method: 'DELETE', token: alice.token })).status, 204);
  const after = (await api(`/projects/${project.id}`, { token: alice.token })).json.storageUsedBytes;
  assert.equal(before - after, asset.size);
});

await restoreLimits();
console.log(`\nAll ${passed} smoke steps passed.`);
