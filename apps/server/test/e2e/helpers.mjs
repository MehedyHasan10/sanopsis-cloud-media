// Shared helpers for the e2e suites.
const API = (process.env.TEST_API_URL ?? 'http://localhost:4000') + '/api/v1';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'root-e2e@example.test';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Root-Admin-Password-2026!';

async function adminToken() {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) });
  if (!res.ok) throw new Error(`Super admin login failed (${res.status}); run the seed with SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD`);
  return (await res.json()).accessToken;
}

/**
 * Raises the per-IP auth/registration limit while a suite runs (all requests come from one IP)
 * and returns a function restoring the previous value. Uses the real admin settings API.
 */
export async function relaxAuthLimits() {
  const token = await adminToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const current = (await (await fetch(`${API}/admin/settings/defaults`, { headers })).json()).value;
  const put = (value) => fetch(`${API}/admin/settings/defaults`, { method: 'PUT', headers, body: JSON.stringify({ value }) });
  await put({ ...current, authRateLimitPerMinute: 1000 });
  return async () => {
    await put(current);
  };
}
