import { expect, test, type Page } from '@playwright/test';
import { installMockApi } from './fixtures/mockApi';

async function openSidebarIfMobile(page: Page) {
  const openMenu = page.getByRole('button', { name: 'Open navigation' });
  if (await openMenu.isVisible()) {
    await openMenu.click();
  }
}

test.describe('Admin Console (/admin)', () => {
  test('redirects unauthenticated visitors, rejects bad credentials, logs in as Admin, and logs out', async ({
    page,
  }) => {
    await installMockApi(page, { initialAdminRole: null });

    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(
      page.getByRole('heading', { name: 'Sales Console' }),
    ).toBeVisible();

    // Invalid credentials show error alert
    await page.getByLabel('Email').fill('admin@agency.local');
    await page.getByLabel('Password').fill('WrongPassword!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(
      page.getByRole('region', { name: 'Sales Console' }).getByRole('alert'),
    ).toContainText(/Invalid email or password/i);

    // Valid Admin login
    await page.getByLabel('Password').fill('AdminPass123!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(
      page.getByText('E-commerce website redesign').first(),
    ).toBeVisible();

    // Admin sees Admin-only navigation items
    await openSidebarIfMobile(page);
    await expect(page.getByRole('link', { name: 'Users' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Audit Log' })).toBeVisible();

    // Sign out redirects to /admin/login
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/admin\/login$/);
  });

  test('manages conversations, inspects detail, and confirms isolated mocked delete', async ({
    page,
  }) => {
    const api = await installMockApi(page, { initialAdminRole: 'admin' });
    await page.goto('/admin/conversations');

    await expect(
      page.getByText('E-commerce website redesign'),
    ).toBeVisible();

    // Search filter
    const searchInput = page.getByLabel('Search by title or conversation ID');
    await searchInput.fill('storefront');
    await page.getByRole('main').getByRole('button', { name: 'Search' }).click();
    await expect(
      page.getByText('E-commerce website redesign'),
    ).toBeVisible();

    // Open detail page
    await page
      .getByRole('link', { name: /E-commerce website redesign|View/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/admin\/conversations\/conv-seed-001$/);
    await expect(
      page.getByText(
        'We need a modern e-commerce storefront with AI product guidance.',
      ),
    ).toBeVisible();

    // Delete only affects isolated mock state and requires confirmation
    await page.getByRole('button', { name: /Delete/i }).click();
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: /Delete/i }).click();

    await expect(page).toHaveURL(/\/admin\/conversations$/);
    expect(api.getDeletedConversationIds()).toEqual(['conv-seed-001']);
  });

  test('navigates Leads and Handoffs and verifies Operator RBAC restrictions', async ({
    page,
  }) => {
    await installMockApi(page, { initialAdminRole: 'operator' });
    await page.goto('/admin');

    // Operator cannot see Admin-only Users or Audit Log links
    await openSidebarIfMobile(page);
    await expect(page.getByRole('link', { name: 'Leads' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Handoffs' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Users' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Audit Log' })).toHaveCount(0);

    // Inspect Leads list and open Lead Detail
    await page.getByRole('link', { name: 'Leads' }).click();
    await expect(page).toHaveURL(/\/admin\/leads$/);
    await expect(page.getByText('Northstar Commerce')).toBeVisible();

    await page
      .getByRole('link', { name: 'Northstar Commerce' })
      .first()
      .click();
    await expect(page).toHaveURL(/\/admin\/leads\/lead-seed-001$/);
    await expect(page.getByText('D2C Retail').first()).toBeVisible();

    // Navigate to Handoffs
    await openSidebarIfMobile(page);
    await page.getByRole('link', { name: 'Handoffs' }).click();
    await expect(page).toHaveURL(/\/admin\/handoffs$/);
    await expect(page.getByText('Rafi Ahmed')).toBeVisible();

    // Operator cannot delete conversations on conversation detail
    await page.goto('/admin/conversations/conv-seed-001');
    await expect(
      page.getByText(
        'We need a modern e-commerce storefront with AI product guidance.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Delete/i }),
    ).toHaveCount(0);
  });
});
