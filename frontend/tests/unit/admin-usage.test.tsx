import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminUsagePage from '@/app/admin/usage/page';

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

const BASE_SUMMARY = {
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
    pending: 0,
    unknown_usage_calls: 0,
    input_tokens: 10000,
    output_tokens: 5000,
    total_tokens: 15000,
    estimated_cost_usd: 12.5,
    reserved_cost_usd: 0,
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
    daily_cap_usd: 5,
    monthly_cap_usd: 50,
    pricing_configured: true,
    pricing_reason: null,
    input_cost_per_1m_tokens: 0.1,
    output_cost_per_1m_tokens: 0.4,
    spending_protection_enabled: true,
  },
};

describe('AdminUsagePage', () => {
  beforeEach(() => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders read-only view for Operators with inputs disabled and Admin controls hidden', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/ai-usage/summary')) {
          return { ok: true, json: async () => BASE_SUMMARY };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => OPERATOR_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminUsagePage />);

    expect(await screen.findByText('AI Active')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Read-only view. Only administrators can modify spending caps or token pricing.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Daily Spend Cap (USD)')).toBeDisabled();
    expect(screen.getByLabelText('Monthly Spend Cap (USD)')).toBeDisabled();
    expect(screen.getByLabelText('Input Cost / 1M Tokens (USD)')).toBeDisabled();
    expect(screen.getByLabelText('Output Cost / 1M Tokens (USD)')).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Emergency Pause AI' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save Thresholds & Pricing' }),
    ).not.toBeInTheDocument();
  });

  it('renders Admin summary, alerts, spending-protection warning, and empty/populated breakdown', async () => {
    const alertSummary = {
      ...BASE_SUMMARY,
      month: { ...BASE_SUMMARY.month, unknown_usage_calls: 2 },
      breakdown: [],
      settings: {
        ...BASE_SUMMARY.settings,
        paused: true,
        pricing_configured: false,
        pricing_reason: 'Missing Gemini pricing rates.',
        input_cost_per_1m_tokens: null,
        output_cost_per_1m_tokens: null,
        spending_protection_enabled: false,
      },
    };

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => ({ ok: true, json: async () => alertSummary }))
      .mockImplementationOnce(async () => ({ ok: true, json: async () => ADMIN_ME }))
      .mockImplementationOnce(async () => ({ ok: true, json: async () => BASE_SUMMARY }))
      .mockImplementationOnce(async () => ({ ok: true, json: async () => ADMIN_ME }));
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<AdminUsagePage />);

    expect(await screen.findByText('AI Paused')).toBeInTheDocument();
    expect(screen.getByText(/Spending protection is disabled:/)).toBeInTheDocument();
    expect(screen.getByText(/Token pricing not configured:/)).toBeInTheDocument();
    expect(screen.getByText(/Emergency AI Pause is ACTIVE:/)).toBeInTheDocument();
    expect(
      screen.getByText(/2 completed provider call\(s\) this month returned without token usage metadata/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No provider calls recorded this month.'),
    ).toBeInTheDocument();

    // Refresh to populated breakdown
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('gemini-2.5-flash')).toBeInTheDocument();
    expect(screen.getByText('chat')).toBeInTheDocument();
    expect(screen.getByText('$12.50000')).toBeInTheDocument();
  });

  it('requires confirmation for Emergency Pause AI and Resume AI Responses and aborts on cancel', async () => {
    const user = userEvent.setup();
    let currentSummary = { ...BASE_SUMMARY };
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => currentSummary };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { paused: boolean };
        currentSummary = {
          ...currentSummary,
          settings: { ...currentSummary.settings, paused: body.paused },
        };
        return { ok: true, json: async () => currentSummary.settings };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);

    // Cancel Emergency Pause
    await user.click(await screen.findByRole('button', { name: 'Emergency Pause AI' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);

    // Confirm Emergency Pause
    await user.click(screen.getByRole('button', { name: 'Emergency Pause AI' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Enable Emergency Pause',
      }),
    );
    expect(
      await screen.findByText('Emergency AI pause enabled. New provider calls are blocked.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Resume AI Responses' }),
    ).toBeInTheDocument();

    // Cancel Resume
    await user.click(screen.getByRole('button', { name: 'Resume AI Responses' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
    ).toHaveLength(1);

    // Confirm Resume
    await user.click(screen.getByRole('button', { name: 'Resume AI Responses' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Resume AI Responses',
      }),
    );
    expect(await screen.findByText('Emergency AI pause disabled.')).toBeInTheDocument();

    const patchBodies = fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'PATCH')
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(patchBodies).toEqual([{ paused: true }, { paused: false }]);
  });

  it('submits valid numeric spending thresholds and token pricing via PATCH', async () => {
    const user = userEvent.setup();
    let currentSummary = { ...BASE_SUMMARY };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => currentSummary };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, number>;
        currentSummary = {
          ...currentSummary,
          settings: { ...currentSummary.settings, ...body },
        };
        return { ok: true, json: async () => currentSummary.settings };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);
    const dailyInput = await screen.findByLabelText('Daily Spend Cap (USD)');
    const monthlyInput = screen.getByLabelText('Monthly Spend Cap (USD)');
    const inCostInput = screen.getByLabelText('Input Cost / 1M Tokens (USD)');
    const outCostInput = screen.getByLabelText('Output Cost / 1M Tokens (USD)');

    await user.clear(dailyInput);
    await user.type(dailyInput, '10');
    await user.clear(monthlyInput);
    await user.type(monthlyInput, '100');
    await user.clear(inCostInput);
    await user.type(inCostInput, '0.15');
    await user.clear(outCostInput);
    await user.type(outCostInput, '0.6');
    await user.click(screen.getByRole('button', { name: 'Save Thresholds & Pricing' }));

    expect(
      await screen.findByText('Spending limits and token pricing saved.'),
    ).toBeInTheDocument();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body))).toEqual({
      daily_cap_usd: 10,
      monthly_cap_usd: 100,
      input_cost_per_1m_tokens: 0.15,
      output_cost_per_1m_tokens: 0.6,
    });
  });

  it('rejects invalid numeric values, rejects empty submissions, and requires confirmation for $0 caps', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => BASE_SUMMARY };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/ai-usage/settings') && init?.method === 'PATCH') {
        return { ok: true, json: async () => BASE_SUMMARY.settings };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsagePage />);
    const dailyInput = await screen.findByLabelText('Daily Spend Cap (USD)');
    const monthlyInput = screen.getByLabelText('Monthly Spend Cap (USD)');
    const inCostInput = screen.getByLabelText('Input Cost / 1M Tokens (USD)');
    const outCostInput = screen.getByLabelText('Output Cost / 1M Tokens (USD)');

    // Empty submission rejected
    await user.clear(dailyInput);
    await user.clear(monthlyInput);
    await user.clear(inCostInput);
    await user.clear(outCostInput);
    await user.click(screen.getByRole('button', { name: 'Save Thresholds & Pricing' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter at least one spending cap or token pricing value before saving.',
    );

    // Negative daily cap rejected
    await user.type(dailyInput, '-1');
    await user.click(screen.getByRole('button', { name: 'Save Thresholds & Pricing' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Daily spend cap must be a finite non-negative number.',
    );

    // Non-positive input token cost rejected
    await user.clear(dailyInput);
    await user.type(dailyInput, '5');
    await user.type(inCostInput, '0');
    await user.click(screen.getByRole('button', { name: 'Save Thresholds & Pricing' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Input token cost must be a finite number greater than zero.',
    );

    // Zero cap requires confirmation and aborts when cancelled
    await user.clear(inCostInput);
    await user.clear(dailyInput);
    await user.type(dailyInput, '0');
    await user.click(screen.getByRole('button', { name: 'Save Thresholds & Pricing' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);

    // Zero cap saves when confirmed
    await user.click(screen.getByRole('button', { name: 'Save Thresholds & Pricing' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Save $0.00 cap',
      }),
    );
    expect(
      await screen.findByText('Spending limits and token pricing saved.'),
    ).toBeInTheDocument();
  });

  it('displays PATCH failure error and resets saving state', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/ai-usage/summary')) {
        return { ok: true, json: async () => BASE_SUMMARY };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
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
    const saveBtn = await screen.findByRole('button', {
      name: 'Save Thresholds & Pricing',
    });
    await user.click(saveBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to persist AI usage settings.',
    );
    await waitFor(() => {
      expect(saveBtn).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Emergency Pause AI' })).toBeEnabled();
    });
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
    expect(screen.queryByText('Loading AI usage summary…')).not.toBeInTheDocument();
    expect(screen.getByText('AI usage summary is unavailable.')).toBeInTheDocument();
  });

  it('shows spending-protection warning only to Admins when explicitly false, never to Operators or when missing/null', async () => {
    const disabledSummary = {
      ...BASE_SUMMARY,
      settings: {
        ...BASE_SUMMARY.settings,
        spending_protection_enabled: false,
      },
    };
    const missingSummary = {
      ...BASE_SUMMARY,
      settings: {
        ...BASE_SUMMARY.settings,
        spending_protection_enabled: null,
      },
    };

    // 1. Operator does NOT see warning when spending_protection_enabled === false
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
    expect(await screen.findByText('AI Active')).toBeInTheDocument();
    expect(
      screen.queryByText(/Spending protection is disabled:/),
    ).not.toBeInTheDocument();
    unmount();

    // 2. Admin does NOT see warning when spending_protection_enabled is null/missing
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/ai-usage/summary')) {
          return { ok: true, json: async () => missingSummary };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const { unmount: unmountAdminNull } = render(<AdminUsagePage />);
    expect(await screen.findByText('AI Active')).toBeInTheDocument();
    expect(
      screen.queryByText(/Spending protection is disabled:/),
    ).not.toBeInTheDocument();
    unmountAdminNull();

    // 3. Admin DOES see warning when spending_protection_enabled === false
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
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminUsagePage />);
    expect(
      await screen.findByText(/Spending protection is disabled:/),
    ).toBeInTheDocument();
  });
});
