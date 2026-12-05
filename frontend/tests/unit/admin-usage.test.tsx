import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminUsagePage from '@/app/admin/usage/page';
import {
  AIUsageAuditHistoryResponse,
  AIUsageSummaryResponse,
} from '@/app/admin/lib';

vi.mock('@/app/admin/usage/AIProviderConfigSection', () => ({
  AIProviderConfigSection: () => (
    <section aria-label="AI Provider Configuration">
      <h2>AI Provider &amp; Model Configuration</h2>
      <label>Replace Gemini API Key</label>
    </section>
  ),
}));

const ADMIN_ME = {
  id: 'admin-1',
  email: 'admin@agency.local',
  full_name: 'Primary Admin',
  role: 'admin',
  must_change_password: false,
  last_login_at: '2026-11-24T10:00:00Z',
};

const OPERATOR_ME = {
  id: 'op-1',
  email: 'sales@agency.local',
  full_name: 'Sales Operator',
  role: 'operator',
  must_change_password: false,
  last_login_at: null,
};

const BASE_SUMMARY: AIUsageSummaryResponse = {
  today: {
    requests: 12,
    completed: 10,
    failed: 1,
    pending: 1,
    unknown_usage_calls: 0,
    input_tokens: 1500,
    output_tokens: 800,
    total_tokens: 2300,
    estimated_cost_usd: 1.25,
    reserved_cost_usd: 0.25,
    rate_limit_rejections: 2,
  },
  month: {
    requests: 40,
    completed: 38,
    failed: 2,
    pending: 1,
    unknown_usage_calls: 0,
    input_tokens: 10000,
    output_tokens: 5000,
    total_tokens: 15000,
    estimated_cost_usd: 12.5,
    reserved_cost_usd: 0.25,
    rate_limit_rejections: 3,
  },
  breakdown: [
    {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      operation: 'chat',
      requests: 40,
      failed: 2,
      total_tokens: 15000,
      estimated_cost_usd: 12.5,
    },
  ],
  settings: {
    paused: false,
    emergency_pause: false,
    daily_cap_usd: 5,
    monthly_cap_usd: 50,
    per_conversation_cap_usd: 1.5,
    warning_threshold_pct: 85,
    pricing_configured: true,
    pricing_reason: null,
    input_cost_per_1m_tokens: 0.1,
    output_cost_per_1m_tokens: 0.4,
    spending_protection_enabled: true,
  },
  limits: {
    daily: {
      used_usd: 1.5,
      cap_usd: 5,
      used_pct: 30,
      warning_threshold_pct: 85,
      warning_reached: false,
      limit_reached: false,
    },
    monthly: {
      used_usd: 12.75,
      cap_usd: 50,
      used_pct: 25.5,
      warning_threshold_pct: 85,
      warning_reached: false,
      limit_reached: false,
    },
    per_conversation: {
      cap_usd: 1.5,
      warning_threshold_pct: 85,
      max_conversation_spend_usd: 0.9,
      max_used_pct: 60,
      conversations_at_warning: 0,
      conversations_at_limit: 0,
      warning_reached: false,
      limit_reached: false,
    },
  },
};

const EMPTY_AUDIT_HISTORY: AIUsageAuditHistoryResponse = {
  items: [],
  total: 0,
  limit: 15,
  offset: 0,
};

const POPULATED_AUDIT_HISTORY: AIUsageAuditHistoryResponse = {
  items: [
    {
      id: 'audit-1',
      actor_user_id: 'admin-1',
      actor_email: 'admin@agency.local',
      actor_name: 'Primary Admin',
      action: 'ai_usage.settings_update',
      entity_type: 'app_settings',
      entity_id: 'ai_usage',
      metadata: {
        changes: {
          per_conversation_cap_usd: { previous: 1.5, new: null },
          spending_protection_enabled: { previous: true, new: false },
          warning_threshold_pct: { previous: 85, new: 75 },
        },
      },
      created_at: '2026-12-05T08:00:00Z',
    },
  ],
  total: 1,
  limit: 15,
  offset: 0,
};

describe('AdminUsagePage', () => {
  beforeEach(() => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders clean read-only summary for Operators without editable controls or audit-history fetches', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => BASE_SUMMARY };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => OPERATOR_ME };
      }
      throw new Error(`Unexpected fetch for Operator: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);

    expect(await screen.findByText('AI Active')).toBeInTheDocument();
    expect(screen.getByText('Protection On')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Read-only view. Only agency administrators can modify spending protection, caps, warning thresholds, or token pricing.',
      ),
    ).toBeInTheDocument();
    // Operators see no editable form inputs and no mutation buttons
    expect(
      screen.queryByLabelText('Daily Spend Cap (USD)'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Emergency Pause AI' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Disable Spending Protection' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save Spending Settings' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Configuration History'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', {
        name: 'AI Provider & Model Configuration',
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Replace Gemini API Key'),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/audit-history') ||
        String(url).includes('/api/admin/ai-config'),
      ),
    ).toBe(false);
  });

  it('renders backend-driven limits, warning/limit banners, audit history, and breakdown for Admins', async () => {
    const alertSummary: AIUsageSummaryResponse = {
      ...BASE_SUMMARY,
      month: { ...BASE_SUMMARY.month, unknown_usage_calls: 2 },
      breakdown: [],
      settings: {
        ...BASE_SUMMARY.settings,
        paused: true,
        emergency_pause: true,
        pricing_configured: false,
        pricing_reason: 'Missing Gemini pricing rates.',
        input_cost_per_1m_tokens: null,
        output_cost_per_1m_tokens: null,
        spending_protection_enabled: true,
      },
      limits: {
        ...BASE_SUMMARY.limits,
        daily: {
          ...BASE_SUMMARY.limits.daily,
          used_usd: 4.5,
          used_pct: 90,
          warning_reached: true,
          limit_reached: false,
        },
        per_conversation: {
          ...BASE_SUMMARY.limits.per_conversation,
          max_conversation_spend_usd: 1.5,
          max_used_pct: 100,
          conversations_at_warning: 1,
          conversations_at_limit: 1,
          warning_reached: true,
          limit_reached: true,
        },
      },
    };

    let summaryCall = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        summaryCall += 1;
        return {
          ok: true,
          json: async () => (summaryCall === 1 ? alertSummary : BASE_SUMMARY),
        };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.includes('/api/admin/ai-usage/audit-history')) {
        return { ok: true, json: async () => POPULATED_AUDIT_HISTORY };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<AdminUsagePage />);

    expect(await screen.findByText('AI Paused')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'AI Provider & Model Configuration',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Emergency AI Pause is ACTIVE:/)).toBeInTheDocument();
    expect(screen.getByText(/Token pricing not configured:/)).toBeInTheDocument();
    expect(screen.getByText(/Daily spending warning:/)).toBeInTheDocument();
    expect(
      screen.getByText(/Per-conversation limit reached:/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /2 completed provider call\(s\) this month returned without token usage metadata/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No provider calls recorded this month.'),
    ).toBeInTheDocument();

    // Configuration History displays formatted previous -> new values
    expect(await screen.findByText('Configuration History')).toBeInTheDocument();
    expect(screen.getByText('Primary Admin')).toBeInTheDocument();
    expect(screen.getByText('Unlimited')).toBeInTheDocument();
    expect(screen.getByText('Disabled')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();

    // Refresh loads populated breakdown
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('gemini-2.5-flash')).toBeInTheDocument();
    expect(screen.getByText('$12.50000')).toBeInTheDocument();
  });

  it('requires confirmation for Emergency Pause and Spending Protection toggles independently', async () => {
    const user = userEvent.setup();
    let currentSummary: AIUsageSummaryResponse = { ...BASE_SUMMARY };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => currentSummary };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.includes('/api/admin/ai-usage/audit-history')) {
        return { ok: true, json: async () => EMPTY_AUDIT_HISTORY };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        currentSummary = {
          ...currentSummary,
          settings: {
            ...currentSummary.settings,
            ...(typeof body.paused === 'boolean'
              ? { paused: body.paused, emergency_pause: body.paused }
              : {}),
            ...(typeof body.spending_protection_enabled === 'boolean'
              ? { spending_protection_enabled: body.spending_protection_enabled }
              : {}),
          },
        };
        return { ok: true, json: async () => currentSummary.settings };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);

    // Cancel Disable Spending Protection
    await user.click(
      await screen.findByRole('button', {
        name: 'Disable Spending Protection',
      }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);

    // Confirm Disable Spending Protection
    await user.click(
      screen.getByRole('button', { name: 'Disable Spending Protection' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Disable Spending Protection',
      }),
    );
    expect(
      await screen.findByText(
        /Automatic AI spending protection disabled/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Protection Off')).toBeInTheDocument();

    // Confirm Emergency Pause independently
    await user.click(
      screen.getByRole('button', { name: 'Emergency Pause AI' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Enable Emergency Pause',
      }),
    );
    expect(
      await screen.findByText(
        'Emergency AI pause enabled. New provider calls are blocked.',
      ),
    ).toBeInTheDocument();

    const patchBodies = fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'PATCH')
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(patchBodies).toEqual([
      { spending_protection_enabled: false },
      { paused: true },
    ]);
  });

  it('submits Unlimited conversation cap as explicit null, shows monthly < daily warning, and validates inputs', async () => {
    const user = userEvent.setup();
    let currentSummary: AIUsageSummaryResponse = { ...BASE_SUMMARY };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => currentSummary };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.includes('/api/admin/ai-usage/audit-history')) {
        return { ok: true, json: async () => EMPTY_AUDIT_HISTORY };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        currentSummary = {
          ...currentSummary,
          settings: {
            ...currentSummary.settings,
            ...body,
          },
        };
        return { ok: true, json: async () => currentSummary.settings };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);
    const dailyInput = await screen.findByLabelText('Daily Spend Cap (USD)');
    const monthlyInput = screen.getByLabelText('Monthly Spend Cap (USD)');
    const unlimitedToggle = screen.getByLabelText(
      'Unlimited per-conversation spend',
    );
    const warningInput = screen.getByLabelText('Warning Threshold (%)');

    // Live non-blocking warning when monthly < daily
    await user.clear(dailyInput);
    await user.type(dailyInput, '20');
    await user.clear(monthlyInput);
    await user.type(monthlyInput, '10');
    expect(
      screen.getByText(/Monthly cap is lower than daily cap:/),
    ).toBeInTheDocument();

    // Toggle Unlimited and set warning threshold to 70
    await user.click(unlimitedToggle);
    await user.clear(warningInput);
    await user.type(warningInput, '70');

    await user.click(
      screen.getByRole('button', { name: 'Save Spending Settings' }),
    );
    expect(
      await screen.findByText(
        'Spending limits, warning threshold, and token pricing saved.',
      ),
    ).toBeInTheDocument();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/ai-usage/settings') &&
        init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body))).toEqual({
      daily_cap_usd: 20,
      monthly_cap_usd: 10,
      per_conversation_cap_usd: null,
      warning_threshold_pct: 70,
      input_cost_per_1m_tokens: 0.1,
      output_cost_per_1m_tokens: 0.4,
    });
  });

  it('requires confirmation for $0 caps and parses FastAPI 422 validation errors cleanly', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => BASE_SUMMARY };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.includes('/api/admin/ai-usage/audit-history')) {
        return { ok: true, json: async () => EMPTY_AUDIT_HISTORY };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        return {
          ok: false,
          status: 422,
          json: async () => ({
            detail: [
              {
                loc: ['body', 'warning_threshold_pct'],
                msg: 'Input should be less than or equal to 100',
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);
    const dailyInput = await screen.findByLabelText('Daily Spend Cap (USD)');

    // $0 cap requires confirmation and aborts on cancel
    await user.clear(dailyInput);
    await user.type(dailyInput, '0');
    await user.click(
      screen.getByRole('button', { name: 'Save Spending Settings' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);

    // Confirm $0 cap -> backend 422 array detail is formatted cleanly
    await user.click(
      screen.getByRole('button', { name: 'Save Spending Settings' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Save $0.00 cap',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'warning_threshold_pct: Input should be less than or equal to 100',
    );
  });

  it('displays PATCH failure error, rejects invalid numeric inputs, and resets saving state', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => BASE_SUMMARY };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.includes('/api/admin/ai-usage/audit-history')) {
        return { ok: true, json: async () => EMPTY_AUDIT_HISTORY };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        return {
          ok: false,
          status: 500,
          json: async () => ({ detail: 'Failed to persist AI usage settings.' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);
    const dailyInput = await screen.findByLabelText('Daily Spend Cap (USD)');
    const warningInput = screen.getByLabelText('Warning Threshold (%)');
    const inCostInput = screen.getByLabelText('Input Cost / 1M Tokens (USD)');
    const saveBtn = screen.getByRole('button', {
      name: 'Save Spending Settings',
    });

    // Negative daily cap rejected client-side
    await user.clear(dailyInput);
    await user.type(dailyInput, '-1');
    await user.click(saveBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Daily spend cap must be a finite non-negative number.',
    );

    // Non-positive input token cost rejected client-side
    await user.clear(dailyInput);
    await user.type(dailyInput, '5');
    await user.clear(inCostInput);
    await user.type(inCostInput, '0');
    await user.click(saveBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Input token cost must be a finite number greater than zero.',
    );

    // Out-of-range warning threshold rejected client-side
    await user.clear(inCostInput);
    await user.type(inCostInput, '0.1');
    await user.clear(warningInput);
    await user.type(warningInput, '101');
    await user.click(saveBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Warning threshold must be an integer from 1 to 100.',
    );

    // Valid values hitting 500 PATCH failure display error and reset saving state
    await user.clear(warningInput);
    await user.type(warningInput, '85');
    await user.click(saveBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to persist AI usage settings.',
    );
    await waitFor(() => {
      expect(saveBtn).toBeEnabled();
      expect(
        screen.getByRole('button', { name: 'Emergency Pause AI' }),
      ).toBeEnabled();
    });
  });

  it('shows disabled spending-protection banner clearly to both Admins and Operators without hiding Emergency Pause independence', async () => {
    const disabledSummary: AIUsageSummaryResponse = {
      ...BASE_SUMMARY,
      settings: {
        ...BASE_SUMMARY.settings,
        spending_protection_enabled: false,
      },
    };

    // 1. Operator sees clear disabled-protection status banner and Protection Off badge
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/ai-usage/summary')) {
          return { ok: true, json: async () => disabledSummary };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => OPERATOR_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const { unmount } = render(<AdminUsagePage />);
    expect(await screen.findByText('Protection Off')).toBeInTheDocument();
    expect(
      screen.getByText(/Automatic spending protection is disabled:/),
    ).toBeInTheDocument();
    unmount();

    // 2. Admin sees disabled-protection banner and Enable Spending Protection action
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/ai-usage/summary')) {
          return { ok: true, json: async () => disabledSummary };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        if (url.includes('/api/admin/ai-usage/audit-history')) {
          return { ok: true, json: async () => EMPTY_AUDIT_HISTORY };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminUsagePage />);
    expect(
      await screen.findByText(/Automatic spending protection is disabled:/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Enable Spending Protection' }),
    ).toBeInTheDocument();
  });

  it('keeps main usage dashboard usable when audit-history fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/ai-usage/summary')) {
          return { ok: true, json: async () => BASE_SUMMARY };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        if (url.includes('/api/admin/ai-usage/audit-history')) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ detail: 'Audit history temporarily unavailable.' }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminUsagePage />);

    expect(await screen.findByText('$1.5000')).toBeInTheDocument();
    expect(
      await screen.findByText('Audit history temporarily unavailable.'),
    ).toBeInTheDocument();
  });

  it('clears the loading placeholder and shows an error on initial load failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database connection unavailable.' }),
      }),
    );

    render(<AdminUsagePage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database connection unavailable.',
    );
    expect(
      screen.queryByText('Loading AI usage summary…'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('AI usage summary is unavailable.'),
    ).toBeInTheDocument();
  });
});
