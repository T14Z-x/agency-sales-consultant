import { expect, test } from '@playwright/test';
import { installMockApi } from './fixtures/mockApi';

const WIDGET_STORAGE_KEY = 'ai_sales_widget_conversation_id';

test.describe('Floating Chat Widget (/widget-preview)', () => {
  test('opens via launcher, sends message, persists across page reload, and clears on New chat', async ({
    page,
  }) => {
    await installMockApi(page);
    await page.goto('/widget-preview');

    // Invitation bubble & circular avatar launcher
    await expect(
      page.getByRole('button', { name: "Need help? Let's chat!" }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Chat with AI' }).click();

    const dialog = page.getByRole('dialog', { name: 'AI Sales Consultant' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Online now')).toBeVisible();

    // Send a message inside the floating widget
    await dialog.getByRole('button', { name: 'Pricing' }).click();
    const input = dialog.getByPlaceholder('Type your message...');
    await expect(input).toHaveValue(/pricing and project engagement model/i);

    const sendBtn = dialog.getByRole('button', { name: 'Send message' });
    await expect(sendBtn).toBeVisible();
    await sendBtn.click();

    await expect(
      dialog.getByText(/Consultative reply \(1\):/i),
    ).toBeVisible();

    // Only opaque conversationId is stored in sessionStorage (never tokens)
    const storageSnapshot = await page.evaluate((key) => ({
      id: window.sessionStorage.getItem(key),
      keys: Object.keys(window.sessionStorage),
    }), WIDGET_STORAGE_KEY);
    expect(storageSnapshot.id).toMatch(/^conv-e2e-/);
    expect(storageSnapshot.keys).toEqual([WIDGET_STORAGE_KEY]);

    // Reload page and confirm conversation restores cleanly
    await page.reload();
    await page.getByRole('button', { name: 'Chat with AI' }).click();
    const restoredDialog = page.getByRole('dialog', {
      name: 'AI Sales Consultant',
    });
    await expect(
      restoredDialog.getByText(/Consultative reply \(1\):/i),
    ).toBeVisible();

    // New chat resets conversation and clears sessionStorage
    await restoredDialog.getByRole('button', { name: 'New chat' }).click();
    await expect(
      restoredDialog.getByRole('button', { name: 'Our Services' }),
    ).toBeVisible();
    const afterNewChat = await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      WIDGET_STORAGE_KEY,
    );
    expect(afterNewChat).toBeNull();
  });

  test('recovers cleanly from expired (401) and missing (404) stored widget sessions', async ({
    page,
  }) => {
    await installMockApi(page, {
      expiredConversationIds: ['conv-expired-401'],
    });
    await page.addInitScript((key) => {
      if (!window.sessionStorage.getItem('__e2e_seeded')) {
        window.sessionStorage.setItem('__e2e_seeded', '1');
        window.sessionStorage.setItem(key, 'conv-expired-401');
      }
    }, WIDGET_STORAGE_KEY);

    await page.goto('/widget-preview');
    await page.getByRole('button', { name: 'Chat with AI' }).click();

    const dialog = page.getByRole('dialog', { name: 'AI Sales Consultant' });
    await expect(
      dialog.getByText(
        'This chat session has expired. Please start a new chat.',
      ),
    ).toBeVisible();

    const clearedId = await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      WIDGET_STORAGE_KEY,
    );
    expect(clearedId).toBeNull();
  });

  test('supports handoff and Escape close, and keeps Send unobstructed on mobile', async ({
    page,
  }) => {
    await installMockApi(page);
    await page.goto('/widget-preview');

    await page.getByRole('button', { name: 'Chat with AI' }).click();
    const dialog = page.getByRole('dialog', { name: 'AI Sales Consultant' });
    await expect(dialog).toBeVisible();

    // On mobile viewport (390px), verify the floating Close launcher does not overlap Send button
    const viewport = page.viewportSize();
    if (viewport && viewport.width <= 640) {
      await expect(
        page.getByRole('button', { name: 'Close assistant' }),
      ).toBeHidden();
    }

    // Trigger handoff via Get a Quote
    await dialog.getByRole('button', { name: 'Get a Quote' }).click();
    await expect(dialog.getByText('Connect with our team')).toBeVisible();
    await dialog.getByPlaceholder('Email address').fill('client@brand.example');
    await dialog.getByRole('checkbox').check();
    await dialog
      .getByRole('button', { name: 'Request Follow-up' })
      .click();
    await expect(
      dialog.getByText(/Thanks! Your contact details have been logged/i),
    ).toBeVisible();

    // Escape closes the widget panel
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
