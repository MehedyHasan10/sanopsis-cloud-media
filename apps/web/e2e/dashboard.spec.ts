import { expect, test, type Page } from '@playwright/test';

/**
 * Browser end-to-end tests against a running stack (web + api + delivery + worker + Mailpit).
 * Env: PLAYWRIGHT_BASE_URL (web), E2E_API_URL, E2E_MAILPIT_URL,
 *      E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (a seeded super administrator).
 */
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:58025';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'root-e2e@example.test';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'Root-Admin-Password-2026!';
const run = Date.now().toString(36);

async function mailToken(email: string, path: string): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const list = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json()) as { messages?: { ID: string }[] };
    for (const m of list.messages ?? []) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as { Text?: string };
      const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(msg.Text ?? '');
      if (match) return match[1]!;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No ${path} email for ${email}`);
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/(overview|projects|media)/, { timeout: 30_000 });
}

test.describe.configure({ mode: 'serial' });

test.describe('public pages', () => {
  test('home page shows live status and an interactive, valid delivery URL', async ({ page }) => {
    // Reduced motion stops the demo from cycling presets, so the starting state is known.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('shaped by a URL');
    // The status pill comes from the server's public status endpoint.
    await expect(page.getByRole('link', { name: /operational|degraded|outage|maintenance/i }).first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: '1:1' }).click();
    await page.getByRole('button', { name: 'Grayscale' }).click();
    await page.getByRole('button', { name: 'WebP', exact: true }).click();
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: 'your-cloud' })).toContainText('/ar_1:1,c_fill,g_auto/e_grayscale/f_webp/samples/aurora.webp');
    await expect(page.getByText(/Valid URL, checked by the delivery engine/)).toBeVisible();
    await page.getByRole('link', { name: 'Get started' }).first().click();
    await page.waitForURL(/\/register/);
  });

  test('status page shows live component health without signing in', async ({ page }) => {
    await page.goto('/status');
    await expect(page.getByText(/Media delivery/i).first()).toBeVisible();
    await expect(page.getByText(/Database/i).first()).toBeVisible();
    await expect(page.getByText(/operational|degraded|outage|maintenance/i).first()).toBeVisible();
  });

  test('protected pages redirect to sign-in', async ({ page }) => {
    await page.goto('/overview');
    await page.waitForURL(/\/login/);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('developer documentation is public', async ({ page }) => {
    await page.goto('/docs');
    // The sidebar TOC is hidden on small screens, so match only what is rendered.
    await expect(page.getByText(/w_500|transformation/i).filter({ visible: true }).first()).toBeVisible();
  });
});

test.describe('user journey', () => {
  const email = `ui-${run}@example.test`;
  const password = `Pw-${run}-Strong-Secret!`;

  test('register, verify email from the inbox, sign in', async ({ page }) => {
    await page.goto('/register');
    const name = page.getByLabel(/^Name|Full name|Your name/i);
    if (await name.count()) await name.first().fill('UI Tester');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(/check your (email|inbox)|verify your email|verification/i).first()).toBeVisible({ timeout: 20_000 });
    const token = await mailToken(email, '/verify-email');
    await page.goto(`/verify-email?token=${token}`);
    await expect(page.getByText(/verified|confirmed/i).first()).toBeVisible({ timeout: 20_000 });
    await signIn(page, email, password);
  });

  test('create a project, upload an image, open it and see its public URL', async ({ page }) => {
    await signIn(page, email, password);
    await page.goto('/projects');
    await page.getByRole('button', { name: /new project|create project/i }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Name|Project name/i).first().fill(`UI Project ${run}`);
    await dialog.getByRole('button', { name: /create/i }).last().click();
    await expect(page.getByText(`UI Project ${run}`).first()).toBeVisible({ timeout: 20_000 });

    // Make uploads public by default via the API so the delivery URL is unauthenticated.
    await page.goto('/media');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHklEQVR4nGNkYPhfz0AEYBpVOKpwVOGowlGFgxICAPNYAf/0DP+bAAAAAElFTkSuQmCC',
      'base64',
    );
    // The library creates a transient <input type=file> when "Upload files" is clicked.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Upload files' }).first().click();
    await (await chooser).setFiles({ name: `ui-${run}.png`, mimeType: 'image/png', buffer: png });
    await expect(page.getByText(`ui-${run}.png`).first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/upload complete/i).first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('img', { name: `ui-${run}.png` }).first()).toBeVisible();
    // Open the asset detail page from the uploads panel.
    await page.getByRole('link', { name: `ui-${run}.png` }).first().click();
    await page.waitForURL(/\/media\/[0-9a-f-]{36}/);
    await expect(page.getByText(/public id|delivery|Copy URL|Copy signed URL/i).first()).toBeVisible({ timeout: 20_000 });
  });

  test('create an API key and see the secret exactly once', async ({ page }) => {
    await signIn(page, email, password);
    await page.goto('/api-keys');
    await page.getByRole('button', { name: /create (api )?key/i }).first().click();
    const dialog = page.getByRole('dialog');
    const nameField = dialog.getByLabel(/name/i).first();
    await nameField.fill(`ui key ${run}`);
    await dialog.getByRole('button', { name: /create (api )?key|create/i }).last().click();
    const created = page.getByRole('dialog', { name: 'API key created' });
    await expect(created).toBeVisible({ timeout: 20_000 });
    await expect(created.getByText(/not be shown again/i)).toBeVisible();
    // The secret can only be dismissed after acknowledging it was stored.
    const done = created.getByRole('button', { name: 'Done' });
    await expect(done).toBeDisabled();
    await created.getByRole('checkbox', { name: /stored this securely/i }).check();
    await expect(done).toBeEnabled();
    await done.click();
    await expect(created).toBeHidden();
    // Reloading the list never reveals the secret again.
    await page.reload();
    await expect(page.getByText(`ui key ${run}`).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/API secret/i)).toHaveCount(0);
  });

  test('dashboard overview renders real statistics', async ({ page }) => {
    await signIn(page, email, password);
    await page.goto('/overview');
    // Counters come from this user's own activity: one uploaded image, a few bytes of storage.
    await expect(page.getByRole('region', { name: 'Workspace' })).toContainText(/Images\s*1(?!\d)/, { timeout: 20_000 });
    await expect(page.getByRole('region', { name: 'Capacity' })).toContainText(/Storage used\s*[1-9]\d*(\.\d+)?\s*(B|KB|MB)/);
    await expect(page.getByRole('region', { name: 'Activity' })).toContainText(/Successful uploads\s*1\s*\d+(\.\d+)?\s*B uploaded/);
  });

  test('regular users cannot open the admin panel', async ({ page }) => {
    await signIn(page, email, password);
    await page.goto('/admin/users');
    await expect(page.getByText(ADMIN_EMAIL)).toHaveCount(0);
  });
});

test.describe('super admin', () => {
  test('admin panel lists users and queues', async ({ page }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto('/admin/users');
    await expect(page.getByRole('table')).toBeVisible({ timeout: 20_000 });
    // The list is newest-first and paginated; the server-side search finds the seeded admin.
    await page.getByRole('searchbox', { name: 'Search users' }).fill(ADMIN_EMAIL);
    await expect(page.getByText(ADMIN_EMAIL).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/ui-[a-z0-9]+@example\.test/)).toHaveCount(0);
    await page.goto('/admin/queues');
    await expect(page.getByText(/scan/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/video/i).first()).toBeVisible();
  });
});

test.describe('responsive layout', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('mobile layout hides the sidebar behind a menu button', async ({ page }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto('/overview');
    const menu = page.getByRole('button', { name: /menu|navigation|sidebar/i }).first();
    await expect(menu).toBeVisible();
    await menu.click();
    await expect(page.getByRole('link', { name: /media library/i }).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test('API health is reachable from the test runner', async ({ request }) => {
  const res = await request.get(`${API}/api/v1/health`);
  expect(res.ok()).toBeTruthy();
});
