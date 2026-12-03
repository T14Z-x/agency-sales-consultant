import { expect, test } from '@playwright/test';
import { ONE_BY_ONE_PNG, installMockApi } from './fixtures/mockApi';

test.describe('Visitor Full-Page Chat (/)', () => {
  test('renders welcome card, creates conversation, sends multi-turn messages, and restores after reload', async ({
    page,
  }) => {
    await installMockApi(page);
    await page.goto('/');

    // Design #2 welcome card & quick actions
    await expect(page.getByText('Online now')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Our Services' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pricing' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Get a Quote' }),
    ).toBeVisible();

    // Quick-action prefill & first message
    await page.getByRole('button', { name: 'Our Services' }).click();
    const composer = page.getByPlaceholder(
      'Tell me about your business, goals, or project…',
    );
    await expect(composer).toHaveValue(
      /What services does your agency offer/i,
    );

    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(
      page.getByText(/Consultative reply \(1\):/i),
    ).toBeVisible();

    // Second turn
    await composer.fill('We need a SaaS marketing website in 6 weeks.');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(
      page.getByText(/Consultative reply \(2\):/i),
    ).toBeVisible();

    // Reload and restore from recent chats sidebar
    await page.reload();
    await expect(page.getByText('Online now')).toBeVisible();

    // Open mobile menu if sidebar is collapsed on narrow viewport
    const menuBtn = page.getByRole('button', { name: 'Open menu' });
    if (await menuBtn.isVisible()) {
      await menuBtn.click();
    }

    const recentBtn = page
      .locator('.recent-chat-item')
      .filter({ hasText: /What services does your agency offer/i })
      .first();
    await expect(recentBtn).toBeVisible();
    await recentBtn.click();

    await expect(
      page.getByText('We need a SaaS marketing website in 6 weeks.'),
    ).toBeVisible();
    await expect(
      page.getByText(/Consultative reply \(2\):/i),
    ).toBeVisible();
  });

  test('uploads PNG image, inspects lightbox with Escape, and handles network failure + retry', async ({
    page,
  }) => {
    const api = await installMockApi(page);
    await page.goto('/');

    // Attach valid PNG via file input
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'uploaded-brief.png',
      mimeType: 'image/png',
      buffer: ONE_BY_ONE_PNG,
    });
    await expect(page.getByText('uploaded-brief.png')).toBeVisible();

    // Simulate network drop on first send attempt
    api.failNextMessageWithNetworkError();
    const composer = page.getByPlaceholder(
      'Tell me about your business, goals, or project…',
    );
    await composer.fill('Please review our landing page mockup.');
    await page.getByRole('button', { name: 'Send message' }).click();

    // Friendly localized error (never raw "Failed to fetch") + input preserved
    await expect(
      page.getByText(
        'Unable to reach our server right now. Please check your connection and try again.',
      ),
    ).toBeVisible();
    await expect(composer).toHaveValue('Please review our landing page mockup.');

    // Retry succeeds cleanly and renders uploaded attachment
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(
      page.getByText(/Consultative reply \(1\):/i),
    ).toBeVisible();

    const inspectBtn = page.getByRole('button', {
      name: 'Inspect uploaded-brief.png',
    });
    await expect(inspectBtn).toBeVisible();
    await inspectBtn.click();

    const lightbox = page.getByRole('dialog', { name: 'uploaded-brief.png' });
    await expect(lightbox).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
  });

  test('completes consented handoff and continues conversation without reopening handoff form', async ({
    page,
  }) => {
    const api = await installMockApi(page);
    api.setNextReplySuggestsHandoff(true);
    await page.goto('/');

    // Trigger handoff via Get a Quote quick-action card
    await page.getByRole('button', { name: 'Get a Quote' }).click();
    await expect(page.getByText('Connect with our team')).toBeVisible();

    const submitHandoffBtn = page.getByRole('button', {
      name: 'Request Follow-up',
    });
    await expect(submitHandoffBtn).toBeDisabled();

    await page.getByPlaceholder('Your name').fill('Nadia Karim');
    await page.getByPlaceholder('Email address').fill('nadia@example.com');
    await page.getByRole('checkbox').check();
    await expect(submitHandoffBtn).toBeEnabled();
    await submitHandoffBtn.click();

    await expect(
      page.getByText(/Thanks! Your contact details have been logged/i),
    ).toBeVisible();

    // Continue chatting after handoff — form must stay closed even if backend suggests handoff
    const composer = page.getByPlaceholder(
      'Tell me about your business, goals, or project…',
    );
    await composer.fill('Do you also support ongoing SEO retainers?');
    await page.getByRole('button', { name: 'Send message' }).click();

    await expect(
      page.getByText(/Consultative reply \(1\):/i),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Request Follow-up' }),
    ).toBeHidden();
  });
});
