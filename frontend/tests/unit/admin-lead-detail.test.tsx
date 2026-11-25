import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminLeadDetailPage from '@/app/admin/leads/[id]/page';

const replaceMock = vi.fn();
const routerMock = { replace: replaceMock };

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'lead-1' }),
  useRouter: () => routerMock,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
  }: {
    children: ReactNode;
    href: string;
    className?: string;
  }) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));

const LEAD_FIXTURE = {
  id: 'lead-1',
  conversation_id: 'conv-1',
  contact_name: 'Nadia Islam',
  contact_email: 'nadia@acme.com',
  contact_phone: '+8801700000000',
  company_name: 'Acme Fashion',
  stage: 'discovery',
  fit_level: 'high',
  intent_level: 'high',
  readiness_level: 'medium',
  recommended_service_slug: 'ecommerce-website',
  recommended_services: ['ecommerce-website', 'performance-marketing'],
  requires_technical_review: true,
  recommendation_confidence: 'high',
  recommendation_reason: 'Matched e-commerce & growth signals.',
  missing_info: ['target_launch_date'],
  facts: [
    {
      id: 'fact-1',
      field_name: 'business_type',
      value_text: 'Online clothing store',
      evidence_message_id: 'msg-1',
      evidence_quote: 'We run an online clothing store',
      source: 'ai',
      confidence: 0.9,
      confirmation_status: 'unconfirmed',
      updated_at: '2026-11-25T09:00:00Z',
    },
  ],
  notes: [
    {
      id: 'note-1',
      body: 'Strong fit for Q1 launch.',
      author_name: 'Sales Lead',
      created_at: '2026-11-25T09:30:00Z',
    },
  ],
  created_at: '2026-11-25T08:00:00Z',
  updated_at: '2026-11-25T09:30:00Z',
};

describe('AdminLeadDetailPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('transitions from loading state to populated lead profile with badges, links, and maxLength attributes', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pendingFetch = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => pendingFetch));

    render(<AdminLeadDetailPage />);
    expect(screen.getByText('Loading lead profile…')).toBeInTheDocument();

    resolveFetch({ ok: true, json: async () => LEAD_FIXTURE });

    expect(
      await screen.findByRole('heading', { name: 'Acme Fashion' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View Chat Transcript →' }),
    ).toHaveAttribute('href', '/admin/conversations/conv-1');
    expect(
      screen.getByText('ecommerce-website · performance-marketing'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Discovery required ·/)).toBeInTheDocument();
    expect(screen.getByText('Online clothing store')).toBeInTheDocument();
    expect(screen.getByText(/We run an online clothing store/)).toBeInTheDocument();
    expect(screen.getByText('Strong fit for Q1 launch.')).toBeInTheDocument();

    expect(screen.getByLabelText('Company')).toHaveAttribute('maxLength', '255');
    expect(screen.getByLabelText('Contact Name')).toHaveAttribute('maxLength', '255');
    expect(screen.getByLabelText('Email')).toHaveAttribute('maxLength', '255');
    expect(screen.getByLabelText('Phone')).toHaveAttribute('maxLength', '64');
    expect(screen.getByLabelText('Internal sales note')).toHaveAttribute(
      'maxLength',
      '2000',
    );
  });

  it('updates contact details and pipeline stage with expected PATCH payload and success notice', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/leads/lead-1') && !init?.method) {
        return { ok: true, json: async () => LEAD_FIXTURE };
      }
      if (url.endsWith('/api/admin/leads/lead-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        return {
          ok: true,
          json: async () => ({
            ...LEAD_FIXTURE,
            ...body,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminLeadDetailPage />);
    const companyInput = await screen.findByLabelText('Company');
    await user.clear(companyInput);
    await user.type(companyInput, 'Acme Retail Group');
    await user.selectOptions(screen.getByLabelText('Stage'), 'qualified');
    await user.click(screen.getByRole('button', { name: 'Save Details' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Lead details saved.',
    );
    expect(
      screen.getByRole('heading', { name: 'Acme Retail Group' }),
    ).toBeInTheDocument();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/leads/lead-1') && init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body))).toEqual({
      contact_name: 'Nadia Islam',
      contact_email: 'nadia@acme.com',
      contact_phone: '+8801700000000',
      company_name: 'Acme Retail Group',
      stage: 'qualified',
    });
  });

  it('handles confirm, reject, corrected fact edits, blank validation, and duplicate-click prevention', async () => {
    const user = userEvent.setup();
    let resolveConfirm!: (value: unknown) => void;
    const confirmPromise = new Promise((resolve) => {
      resolveConfirm = resolve;
    });
    let currentLead = { ...LEAD_FIXTURE };

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/leads/lead-1') && !init?.method) {
        return Promise.resolve({ ok: true, json: async () => currentLead });
      }
      if (
        url.endsWith('/api/admin/leads/lead-1/facts/fact-1') &&
        init?.method === 'PATCH'
      ) {
        const body = JSON.parse(String(init.body)) as {
          confirmation_status: 'confirmed' | 'corrected' | 'rejected';
          value_text?: string;
        };
        currentLead = {
          ...currentLead,
          facts: [
            {
              ...currentLead.facts[0],
              confirmation_status: body.confirmation_status,
              value_text: body.value_text ?? currentLead.facts[0].value_text,
            },
          ],
        };
        if (body.confirmation_status === 'confirmed') {
          return confirmPromise;
        }
        return Promise.resolve({ ok: true, json: async () => currentLead });
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminLeadDetailPage />);
    const factRow = (await screen.findByText('business_type')).closest('tr');
    expect(factRow).not.toBeNull();

    // 1. Blank/whitespace fact edit rejected without API call
    await user.click(within(factRow!).getByRole('button', { name: 'Edit' }));
    const editInput = within(factRow!).getByLabelText('Edit value for business_type');
    expect(editInput).toHaveAttribute('maxLength', '1000');
    await user.clear(editInput);
    await user.type(editInput, '   ');
    await user.click(within(factRow!).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Fact value cannot be blank.',
    );
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);

    // 2. Valid trimmed correction
    await user.clear(editInput);
    await user.type(editInput, '  D2C apparel brand  ');
    await user.click(within(factRow!).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Fact updated.');
    expect(screen.getByText('D2C apparel brand')).toBeInTheDocument();

    // 3. Reject action
    await user.click(within(factRow!).getByRole('button', { name: 'Reject' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Fact rejected.');

    // 4. Confirm action with duplicate-click prevention while pending
    const confirmBtn = within(factRow!).getByRole('button', { name: 'Confirm' });
    await user.click(confirmBtn);
    expect(confirmBtn).toBeDisabled();
    await user.click(confirmBtn);

    const confirmCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/api/admin/leads/lead-1/facts/fact-1') &&
        init?.method === 'PATCH' &&
        JSON.parse(String(init.body)).confirmation_status === 'confirmed',
    );
    expect(confirmCalls).toHaveLength(1);

    resolveConfirm({ ok: true, json: async () => currentLead });
    expect(await screen.findByRole('status')).toHaveTextContent('Fact confirmed.');
    await waitFor(() => {
      expect(confirmBtn).toBeEnabled();
    });

    // Verify trimmed corrected payload
    const correctedCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/leads/lead-1/facts/fact-1') &&
        init?.method === 'PATCH' &&
        JSON.parse(String(init.body)).confirmation_status === 'corrected',
    );
    expect(JSON.parse(String(correctedCall![1]?.body))).toEqual({
      confirmation_status: 'corrected',
      value_text: 'D2C apparel brand',
    });
  });

  it('adds internal notes, ignores blank notes, clears input, and prevents duplicate submission', async () => {
    const user = userEvent.setup();
    let resolveNote!: (value: unknown) => void;
    const notePromise = new Promise((resolve) => {
      resolveNote = resolve;
    });
    let updatedLead = { ...LEAD_FIXTURE };

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/leads/lead-1') && !init?.method) {
        return Promise.resolve({ ok: true, json: async () => LEAD_FIXTURE });
      }
      if (url.endsWith('/api/admin/leads/lead-1/notes') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { body: string };
        updatedLead = {
          ...LEAD_FIXTURE,
          notes: [
            ...LEAD_FIXTURE.notes,
            {
              id: 'note-2',
              body: body.body,
              author_name: 'Primary Admin',
              created_at: '2026-11-25T10:00:00Z',
            },
          ],
        };
        return notePromise;
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminLeadDetailPage />);
    const noteInput = await screen.findByLabelText('Internal sales note');
    const addBtn = screen.getByRole('button', { name: 'Add Note' });

    // Blank note ignored
    await user.type(noteInput, '   ');
    await user.click(addBtn);
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false);

    // Valid note with duplicate-submit prevention
    await user.clear(noteInput);
    await user.type(noteInput, '  Follow up Friday  ');
    await user.click(addBtn);

    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Adding…' }));

    const postCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/api/admin/leads/lead-1/notes') &&
        init?.method === 'POST',
    );
    expect(postCalls).toHaveLength(1);
    expect(JSON.parse(String(postCalls[0][1]?.body))).toEqual({
      body: 'Follow up Friday',
    });

    resolveNote({ ok: true, json: async () => updatedLead });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Internal note added.',
    );
    expect(screen.getByText('Follow up Friday')).toBeInTheDocument();
    expect(noteInput).toHaveValue('');
  });

  it('displays 404 initial load error and preserves loaded profile on 500 mutation error', async () => {
    // 1. 404 initial load
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({ detail: 'Lead not found' }),
      }),
    );

    const { unmount } = render(<AdminLeadDetailPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Lead not found');
    expect(screen.queryByText('Loading lead profile…')).not.toBeInTheDocument();
    unmount();

    // 2. 500 mutation preserves loaded profile and shows no success notice
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/admin/leads/lead-1') && !init?.method) {
          return { ok: true, json: async () => LEAD_FIXTURE };
        }
        if (url.endsWith('/api/admin/leads/lead-1') && init?.method === 'PATCH') {
          return {
            ok: false,
            status: 500,
            json: async () => ({ detail: 'Failed to save lead' }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminLeadDetailPage />);
    await user.click(await screen.findByRole('button', { name: 'Save Details' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to save lead',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Acme Fashion' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Details' })).toBeEnabled();
  });

  it('redirects to /admin/login on HTTP 401 during load or mutation', async () => {
    // 1. 401 on initial load
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid or expired session' }),
      }),
    );

    const { unmount } = render(<AdminLeadDetailPage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unmount();

    // 2. 401 on note creation
    replaceMock.mockReset();
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/admin/leads/lead-1') && !init?.method) {
          return { ok: true, json: async () => LEAD_FIXTURE };
        }
        if (url.endsWith('/api/admin/leads/lead-1/notes') && init?.method === 'POST') {
          return {
            ok: false,
            status: 401,
            json: async () => ({ detail: 'Invalid or expired session' }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminLeadDetailPage />);
    await user.type(
      await screen.findByLabelText('Internal sales note'),
      'Check status',
    );
    await user.click(screen.getByRole('button', { name: 'Add Note' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
