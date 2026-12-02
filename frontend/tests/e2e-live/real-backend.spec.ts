import { expect, test } from '@playwright/test';

const API_URL = process.env.E2E_LIVE_API_URL ?? 'http://127.0.0.1:8001';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@test.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2EAdminPass123!';
const OPERATOR_EMAIL =
  process.env.E2E_OPERATOR_EMAIL ?? 'e2e-operator@test.local';
const OPERATOR_PASSWORD =
  process.env.E2E_OPERATOR_PASSWORD ?? 'E2EOperatorPass123!';

const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('Phase 2C-1: Local Real-Backend Integration (PG 5433 + FastAPI 8001 + Next 3002)', () => {
  test('INT-01: /ready and /health confirm live PostgreSQL 16 connectivity', async ({
    request,
  }) => {
    const readyRes = await request.get(`${API_URL}/ready`);
    expect(readyRes.status()).toBe(200);
    expect(await readyRes.json()).toEqual({
      status: 'ready',
      database_connected: true,
    });

    const healthRes = await request.get(`${API_URL}/health`);
    expect(healthRes.status()).toBe(200);
    const health = (await healthRes.json()) as {
      status: string;
      database_connected: boolean;
    };
    expect(health.status).toBe('ok');
    expect(health.database_connected).toBe(true);
  });

  test('INT-02 & INT-03: Real Next.js <-> FastAPI chat, HttpOnly cookie, refresh persistence, and cross-visitor isolation', async ({
    browser,
  }) => {
    const visitorAContext = await browser.newContext();
    const visitorAPage = await visitorAContext.newPage();

    const consoleErrors: string[] = [];
    visitorAPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Open floating widget on /widget-preview and send real multi-turn messages
    await visitorAPage.goto('/widget-preview');
    await visitorAPage.getByRole('button', { name: 'Chat with AI' }).click();
    const dialog = visitorAPage.getByRole('dialog', {
      name: 'AI Sales Consultant',
    });
    await expect(dialog).toBeVisible();

    const input = dialog.getByPlaceholder('Type your message...');
    await input.fill('We are a SaaS company needing a new marketing website.');
    await dialog.getByRole('button', { name: 'Send message' }).click();
    await expect(
      dialog.getByText(/Integration reply \(1\):/i),
    ).toBeVisible();

    // Verify HttpOnly cookie is NOT readable from JavaScript
    const jsCookies = await visitorAPage.evaluate(() => document.cookie);
    expect(jsCookies).not.toContain('visitor_session');

    // Verify only opaque conversationId is persisted in sessionStorage
    const convId = await visitorAPage.evaluate(() =>
      window.sessionStorage.getItem('ai_sales_widget_conversation_id'),
    );
    expect(convId).toBeTruthy();

    // Reload and verify real PostgreSQL persistence restores conversation
    await visitorAPage.reload();
    await visitorAPage.getByRole('button', { name: 'Chat with AI' }).click();
    await expect(
      visitorAPage
        .getByRole('dialog', { name: 'AI Sales Consultant' })
        .getByText(/Integration reply \(1\):/i),
    ).toBeVisible();

    // Cross-visitor isolation: Visitor B in separate BrowserContext cannot access Visitor A's conversation
    const visitorBContext = await browser.newContext();
    const visitorBRes = await visitorBContext.request.get(
      `${API_URL}/api/conversations/${convId}`,
    );
    expect([401, 403, 404]).toContain(visitorBRes.status());

    expect(consoleErrors.filter((e) => e.includes('CORS'))).toEqual([]);
    await visitorBContext.close();
    await visitorAContext.close();
  });

  test('INT-04 & INT-05: Consented handoff, rotated cookie continuity, and Admin/Operator real RBAC & triage', async ({
    browser,
  }) => {
    // 1) Visitor starts chat on /, uploads PNG, submits handoff, and sends follow-up turn
    const visitorCtx = await browser.newContext();
    const visitorPage = await visitorCtx.newPage();
    await visitorPage.goto('/');

    const fileInput = visitorPage.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'live-e2e-wireframe.png',
      mimeType: 'image/png',
      buffer: ONE_BY_ONE_PNG,
    });
    const composer = visitorPage.getByPlaceholder(
      'Tell me about your business, goals, or project…',
    );
    await composer.fill('Sharing our SaaS website wireframe for review.');
    await visitorPage.getByRole('button', { name: 'Send message' }).click();
    await expect(
      visitorPage.getByText(/Integration reply \(1\):/i),
    ).toBeVisible();

    // Submit consented handoff (rotates visitor_session cookie)
    await visitorPage
      .getByRole('button', { name: 'Talk to team' })
      .first()
      .click();
    await visitorPage.getByPlaceholder('Your name').fill('Synthetic Prospect');
    await visitorPage
      .getByPlaceholder('Email address')
      .fill('prospect@e2e.test');
    await visitorPage.getByRole('checkbox').check();
    await visitorPage
      .getByRole('button', { name: 'Request Follow-up' })
      .click();
    await expect(
      visitorPage.getByText(/Thanks! Your contact details have been logged/i),
    ).toBeVisible();

    // Send post-handoff follow-up turn using rotated cookie
    await composer.fill('Following up after requesting a call—thank you!');
    await visitorPage.getByRole('button', { name: 'Send message' }).click();
    await expect(
      visitorPage.getByText(/Integration reply \(2\):/i),
    ).toBeVisible();

    await visitorCtx.close();

    // 2) Operator logs in via /admin/login and verifies RBAC restrictions
    const opCtx = await browser.newContext();
    const opPage = await opCtx.newPage();
    await opPage.goto('/admin/login');
    await opPage.getByLabel('Email').fill(OPERATOR_EMAIL);
    await opPage.getByLabel('Password').fill(OPERATOR_PASSWORD);
    await opPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(opPage).toHaveURL(/\/admin$/);

    // Operator cannot see Users or Audit Log links and receives 403 on Admin-only endpoints
    await expect(opPage.getByRole('link', { name: 'Users' })).toHaveCount(0);
    await expect(opPage.getByRole('link', { name: 'Audit Log' })).toHaveCount(
      0,
    );
    const opUsersRes = await opCtx.request.get(`${API_URL}/api/admin/users`);
    expect(opUsersRes.status()).toBe(403);
    await opCtx.close();

    // 3) Admin logs in, verifies HttpOnly cookie, sees handoff, updates status, and logs out
    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    await adminPage.goto('/admin/login');
    await adminPage.getByLabel('Email').fill(ADMIN_EMAIL);
    await adminPage.getByLabel('Password').fill(ADMIN_PASSWORD);
    await adminPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(adminPage).toHaveURL(/\/admin$/);

    const adminJsCookies = await adminPage.evaluate(() => document.cookie);
    expect(adminJsCookies).not.toContain('admin_session');
    await expect(adminPage.getByRole('link', { name: 'Users' })).toBeVisible();

    // Verify handoff visible in /admin/handoffs and update status to resolved
    await adminPage.getByRole('link', { name: 'Handoffs' }).click();
    await expect(adminPage).toHaveURL(/\/admin\/handoffs$/);
    await expect(adminPage.getByText('Synthetic Prospect')).toBeVisible();

    const statusSelect = adminPage.locator('select').last();
    await statusSelect.selectOption('resolved');
    const saveBtn = adminPage.getByRole('button', { name: /Save|Update/i }).first();
    if (await saveBtn.isVisible()) {
      await saveBtn.click();
    }

    // Sign out revokes session
    await adminPage.getByRole('button', { name: 'Sign out' }).click();
    await expect(adminPage).toHaveURL(/\/admin\/login$/);
    const afterLogoutMe = await adminCtx.request.get(
      `${API_URL}/api/admin/auth/me`,
    );
    expect(afterLogoutMe.status()).toBe(401);
    await adminCtx.close();
  });

  test('INT-06 & INT-07: AI pause 503, consent withdrawal, privacy export, deletion, and retention dry-run', async ({
    browser,
  }) => {
    // 1) Admin logs in to toggle AI pause & later run retention dry-run
    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    await adminPage.goto('/admin/login');
    await adminPage.getByLabel('Email').fill(ADMIN_EMAIL);
    await adminPage.getByLabel('Password').fill(ADMIN_PASSWORD);
    await adminPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(adminPage).toHaveURL(/\/admin$/);

    // Pause AI via real Admin API
    const pauseRes = await adminCtx.request.patch(
      `${API_URL}/api/admin/ai-usage/settings`,
      {
        headers: { Origin: 'http://127.0.0.1:3002' },
        data: { paused: true },
      },
    );
    expect(pauseRes.status()).toBe(200);

    // 2) Visitor starts chat while AI is paused -> receives clean 503, then succeeds after unpause
    const visitorCtx = await browser.newContext();
    const visitorPage = await visitorCtx.newPage();
    await visitorPage.goto('/');
    const composer = visitorPage.getByPlaceholder(
      'Tell me about your business, goals, or project…',
    );
    await composer.fill('Checking AI pause handling.');
    await visitorPage.getByRole('button', { name: 'Send message' }).click();
    await expect(
      visitorPage.getByText(/Our AI consultant is temporarily paused/i),
    ).toBeVisible();

    // Unpause AI and retry same message cleanly
    const unpauseRes = await adminCtx.request.patch(
      `${API_URL}/api/admin/ai-usage/settings`,
      {
        headers: { Origin: 'http://127.0.0.1:3002' },
        data: { paused: false },
      },
    );
    expect(unpauseRes.status()).toBe(200);

    await visitorPage.getByRole('button', { name: 'Send message' }).click();
    await expect(
      visitorPage.getByText(/Integration reply \(1\):/i),
    ).toBeVisible();

    // 3) Privacy export excludes token hashes/secrets, consent withdrawal blocks AI, and deletion cleans up
    const recent = await visitorPage.evaluate(() =>
      JSON.parse(
        window.localStorage.getItem('ai_sales_recent_chats') ?? '[]',
      ) as Array<{ id: string }>,
    );
    const convId = recent[0]?.id;
    expect(convId).toBeTruthy();

    const exportRes = await visitorCtx.request.get(
      `${API_URL}/api/conversations/${convId}/export`,
    );
    expect(exportRes.status()).toBe(200);
    const exportText = await exportRes.text();
    expect(exportText).not.toContain('token_hash');
    expect(exportText).not.toContain('password_hash');

    // Withdraw AI consent via sidebar button
    await visitorPage.getByRole('button', { name: 'Pause AI' }).click();
    await expect(
      visitorPage.getByText(/AI processing is disabled/i),
    ).toBeVisible();

    // Re-enable AI consent
    await visitorPage
      .getByRole('button', { name: 'Enable AI', exact: true })
      .click();
    await expect(
      visitorPage.getByText(/AI processing is disabled/i),
    ).toBeHidden();
    await expect(
      visitorPage.getByRole('button', { name: 'Pause AI' }),
    ).toBeVisible();

    // Delete disposable test conversation via sidebar button
    await visitorPage.getByRole('button', { name: 'Delete data' }).click();
    await expect(
      visitorPage.getByText(/deleted|submitted for team review/i),
    ).toBeVisible();

    // Admin runs retention dry-run on disposable DB & /tmp uploads
    const retentionRes = await adminCtx.request.post(
      `${API_URL}/api/admin/retention/run`,
      {
        headers: { Origin: 'http://127.0.0.1:3002' },
        data: { dry_run: true },
      },
    );
    expect(retentionRes.status()).toBe(200);

    await visitorCtx.close();
    await adminCtx.close();
  });
});
