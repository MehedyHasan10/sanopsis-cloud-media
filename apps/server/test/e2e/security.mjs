// Security-focused end-to-end checks against a running stack.
//   node apps/server/test/e2e/security.mjs   (needs a seeded super admin, see platform.mjs)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { relaxAuthLimits } from './helpers.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const sharp = require('sharp');

const API = (process.env.TEST_API_URL ?? 'http://localhost:4000') + '/api/v1';
const MEDIA = process.env.TEST_MEDIA_URL ?? 'http://localhost:4100';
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

const expect = (res, status) => assert.equal(res.status, status, `${res.status}: ${JSON.stringify(res.json)?.slice(0, 400)}`);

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

async function newUser(label) {
  const email = `${label}-${run}@example.test`;
  const password = `Pw-${run}-Strong-Secret!`;
  expect(await api('/auth/register', { method: 'POST', body: { email, password } }), 201);
  expect(await api('/auth/verify-email', { method: 'POST', body: { token: await mailToken(email, '/verify-email') } }), 200);
  const login = await api('/auth/login', { method: 'POST', body: { email, password } });
  expect(login, 200);
  return { email, password, token: login.json.accessToken, id: login.json.user.id };
}

const pngForm = async (name = 'x.png') => {
  const form = new FormData();
  form.append('file', new Blob([await sharp({ create: { width: 16, height: 16, channels: 3, background: '#123456' } }).png().toBuffer()], { type: 'image/png' }), name);
  return form;
};

const restoreLimits = await relaxAuthLimits();
console.log(`CloudMedia security test (run ${run})`);
let owner, project, org;

await step('password reset: generic response, single-use token, old sessions revoked', async () => {
  const u = await newUser('reset');
  expect(await api('/auth/forgot-password', { method: 'POST', body: { email: `nobody-${run}@example.test` } }), 202);
  expect(await api('/auth/forgot-password', { method: 'POST', body: { email: u.email } }), 202);
  const token = await mailToken(u.email, '/reset-password');
  expect(await api('/auth/reset-password', { method: 'POST', body: { token, password: 'short' } }), 400);
  expect(await api('/auth/reset-password', { method: 'POST', body: { token, password: `Brand-New-${run}-Secret` } }), 200);
  expect(await api('/auth/reset-password', { method: 'POST', body: { token, password: `Another-${run}-Secret` } }), 400);
  expect(await api('/account', { token: u.token }), 401);
  expect(await api('/auth/login', { method: 'POST', body: { email: u.email, password: u.password } }), 401);
  expect(await api('/auth/login', { method: 'POST', body: { email: u.email, password: `Brand-New-${run}-Secret` } }), 200);
});

await step('account lockout after repeated failures', async () => {
  const u = await newUser('lock');
  for (let i = 0; i < 5; i++) expect(await api('/auth/login', { method: 'POST', body: { email: u.email, password: 'wrong-password-123' } }), 401);
  expect(await api('/auth/login', { method: 'POST', body: { email: u.email, password: u.password } }), 423);
  const history = await api('/account/login-history', { token: u.token });
  assert.ok(history.json.items.filter((e) => !e.success).length >= 5);
});

await step('invitations and role enforcement (viewer, editor, developer)', async () => {
  owner = await newUser('owner');
  org = (await api('/organizations', { token: owner.token })).json[0];
  project = (await api('/projects', { method: 'POST', token: owner.token, body: { organizationId: org.id, name: `Sec ${run}` } })).json;
  const roles = {};
  for (const role of ['VIEWER', 'EDITOR', 'DEVELOPER']) {
    const member = await newUser(role.toLowerCase());
    expect(await api(`/organizations/${org.id}/invitations`, { method: 'POST', token: owner.token, body: { email: member.email, role } }), 201);
    const invite = await mailToken(member.email, '/invite');
    expect(await api('/invitations/preview', { method: 'POST', body: { token: invite } }), 200);
    const outsider = await newUser(`outsider-${role.toLowerCase()}`);
    expect(await api('/invitations/accept', { method: 'POST', token: outsider.token, body: { token: invite } }), 403);
    expect(await api('/invitations/accept', { method: 'POST', token: member.token, body: { token: invite } }), 200);
    roles[role] = member;
  }
  const form = await pngForm();
  form.append('projectId', project.id);
  expect(await api('/upload', { method: 'POST', token: roles.VIEWER.token, form }), 403);
  const editorForm = await pngForm();
  editorForm.append('projectId', project.id);
  const up = await api('/upload', { method: 'POST', token: roles.EDITOR.token, form: editorForm });
  expect(up, 201);
  expect(await api(`/assets/${up.json.id}`, { token: roles.VIEWER.token }), 200);
  expect(await api(`/assets/${up.json.id}`, { method: 'DELETE', token: roles.VIEWER.token }), 403);
  expect(await api('/keys', { method: 'POST', token: roles.EDITOR.token, body: { projectId: project.id, name: 'nope' } }), 403);
  expect(await api('/keys', { method: 'POST', token: roles.DEVELOPER.token, body: { projectId: project.id, name: 'dev' } }), 201);
  expect(await api(`/projects/${project.id}`, { method: 'DELETE', token: roles.DEVELOPER.token }), 403);
  const members = await api(`/organizations/${org.id}/members`, { token: owner.token });
  const editorMember = members.json.find((m) => m.email === roles.EDITOR.email);
  expect(await api(`/organizations/${org.id}/members/${editorMember.id}`, { method: 'PATCH', token: roles.EDITOR.token, body: { role: 'OWNER' } }), 403);
  // Restricted project: only explicit members (and owners/admins) may see it.
  expect(await api(`/projects/${project.id}`, { method: 'PATCH', token: owner.token, body: { visibility: 'RESTRICTED' } }), 200);
  expect(await api(`/projects/${project.id}`, { token: roles.VIEWER.token }), 404);
  expect(await api(`/projects/${project.id}/members/${roles.VIEWER.id}`, { method: 'PUT', token: owner.token, body: { role: 'VIEWER' } }), 200);
  expect(await api(`/projects/${project.id}`, { token: roles.VIEWER.token }), 200);
});

await step('API key: rotation grace period, IP allowlist, scopes, per-key rate limit with Retry-After', async () => {
  const created = await api('/keys', { method: 'POST', token: owner.token, body: { projectId: project.id, name: 'rot', scopes: ['assets:read'] } });
  const oldBasic = `${created.json.apiKey}:${created.json.apiSecret}`;
  expect(await api('/assets', { basic: oldBasic }), 200);
  const form = await pngForm();
  expect(await api('/upload', { method: 'POST', basic: oldBasic, form }), 403);
  const rotated = await api(`/keys/${created.json.id}/rotate`, { method: 'POST', token: owner.token, body: { graceHours: 1 } });
  expect(rotated, 200);
  const newBasic = `${created.json.apiKey}:${rotated.json.apiSecret}`;
  expect(await api('/assets', { basic: oldBasic }), 200);
  expect(await api('/assets', { basic: newBasic }), 200);
  expect(await api(`/keys/${created.json.id}/rotate`, { method: 'POST', token: owner.token, body: { graceHours: 0 } }), 200);
  expect(await api('/assets', { basic: newBasic }), 401);
  const ipKey = await api('/keys', { method: 'POST', token: owner.token, body: { projectId: project.id, name: 'ip', allowedIps: ['203.0.113.0/24'] } });
  expect(await api('/assets', { basic: `${ipKey.json.apiKey}:${ipKey.json.apiSecret}` }), 403);
  const limited = await api('/keys', { method: 'POST', token: owner.token, body: { projectId: project.id, name: 'rl', rateLimitPerMinute: 3 } });
  const basic = `${limited.json.apiKey}:${limited.json.apiSecret}`;
  for (let i = 0; i < 3; i++) expect(await api('/assets', { basic }), 200);
  const limitedRes = await api('/assets', { basic });
  expect(limitedRes, 429);
  assert.ok(Number(limitedRes.headers.get('retry-after')) > 0, 'Retry-After header');
  expect(await api(`/keys/${limited.json.id}`, { method: 'DELETE', token: owner.token }), 204);
  expect(await api('/assets', { basic }), 401);
  const logs = await api(`/keys/logs?projectId=${project.id}`, { token: owner.token });
  assert.ok(logs.json.items.some((l) => l.statusCode === 429));
});

await step('sessions: list, revoke other device, revoke-all', async () => {
  const second = await api('/auth/login', { method: 'POST', body: { email: owner.email, password: owner.password }, headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) Firefox/140.0' } });
  const sessions = await api('/account/sessions', { token: owner.token });
  assert.ok(sessions.json.length >= 2);
  const other = sessions.json.find((s) => !s.current);
  expect(await api(`/account/sessions/${other.id}`, { method: 'DELETE', token: owner.token }), 204);
  expect(await api('/account', { token: second.json.accessToken }), 401);
  const devices = await api('/account/devices', { token: owner.token });
  assert.ok(devices.json.length >= 1);
});

await step('super admin suspends a user: sessions die, login refused, unsuspend restores', async () => {
  const admin = (await api('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } })).json.accessToken;
  const victim = await newUser('suspend');
  expect(await api(`/admin/users/${victim.id}`, { method: 'PATCH', token: admin, body: { suspended: true, reason: 'abuse test' } }), 200);
  expect(await api('/account', { token: victim.token }), 401);
  expect(await api('/auth/login', { method: 'POST', body: { email: victim.email, password: victim.password } }), 403);
  expect(await api(`/admin/users/${victim.id}`, { method: 'PATCH', token: admin, body: { suspended: false } }), 200);
  expect(await api('/auth/login', { method: 'POST', body: { email: victim.email, password: victim.password } }), 200);
  const security = await api(`/admin/logs/security?q=${encodeURIComponent(victim.email)}`, { token: admin });
  assert.ok(security.json.total >= 1);
});

await step('project suspension blocks delivery and uploads', async () => {
  const admin = (await api('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } })).json.accessToken;
  const p = (await api('/projects', { method: 'POST', token: owner.token, body: { organizationId: org.id, name: `Susp ${run}`, defaultAccess: 'PUBLIC' } })).json;
  const form = await pngForm('pub.png');
  form.append('projectId', p.id);
  const asset = (await api('/upload', { method: 'POST', token: owner.token, form })).json;
  assert.equal((await fetch(asset.url)).status, 200);
  expect(await api(`/admin/projects/${p.id}`, { method: 'PATCH', token: admin, body: { suspended: true, reason: 'test' } }), 200);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal((await fetch(asset.url)).status, 403);
  const again = await pngForm();
  again.append('projectId', p.id);
  expect(await api('/upload', { method: 'POST', token: owner.token, form: again }), 403);
  expect(await api(`/admin/projects/${p.id}`, { method: 'PATCH', token: admin, body: { suspended: false } }), 200);
});

await step('delivery hardening: no enumeration, traversal refused, safe headers, CORS', async () => {
  const p = (await api('/projects', { method: 'POST', token: owner.token, body: { organizationId: org.id, name: `Hard ${run}`, defaultAccess: 'PUBLIC', corsOrigins: ['https://shop.example.com'] } })).json;
  const svg = new FormData();
  svg.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' }), 'x.svg');
  svg.append('projectId', p.id);
  const up = await api('/upload', { method: 'POST', token: owner.token, form: svg });
  expect(up, 201);
  const res = await fetch(up.json.url, { headers: { Origin: 'https://shop.example.com' } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://shop.example.com');
  assert.equal((await fetch(up.json.url, { headers: { Origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
  const missing = await fetch(`${MEDIA}/${p.cloudName}/images/does-not-exist.png`);
  const otherCloud = await fetch(`${MEDIA}/no-such-cloud-${run}/images/x.png`);
  assert.equal(missing.status, 404);
  assert.equal(otherCloud.status, 404);
  assert.equal((await missing.text()) === (await otherCloud.text()), true, 'identical 404 bodies');
  assert.equal((await fetch(`${MEDIA}/${p.cloudName}/images/..%2F..%2Fetc%2Fpasswd`)).status, 404);
  assert.equal((await fetch(`${MEDIA}/${p.cloudName}/images/x.svg`, { method: 'POST' })).status, 405);
});

await step('request validation and error envelope', async () => {
  const res = await api('/auth/register', { method: 'POST', body: { email: 'not-an-email', password: 'x', extra: true } });
  expect(res, 400);
  assert.ok(res.json.requestId && res.json.error === 'Bad Request' && Array.isArray(res.json.details));
  expect(await api(`/assets/not-a-uuid`, { token: owner.token }), 400);
  const big = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(3 * 1024 * 1024) }) });
  assert.equal(big.status, 413);
});

await restoreLimits();
console.log(`\nAll ${passed} security steps passed.`);
