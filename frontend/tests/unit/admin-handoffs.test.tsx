import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminHandoffsPage from '@/app/admin/handoffs/page';

const replaceMock = vi.fn();
const routerMock = { replace: replaceMock };

vi.mock('next/navigation', () => ({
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

const HANDOFFS_FIXTURE = [
  {
    id: 'ho-1',
    conversation_id: 'conv-1',
    lead_id: 'lead-1',
    reason: 'quote_requested',
    status: 'open',
    contact_name: 'Amina Rahman',
    contact_email: 'amina@example.com',
    contact_phone: '+8801700000000',
    notes: 'Needs e-commerce redesign quote.',
    resolution_note: null,
    created_at: '2026-11-24T09:00:00Z',
    resolved_at: null,
  },
  {
    id: 'ho-2',
    conversation_id: 'conv-2',
    lead_id: null,
    reason: 'human_requested',
    status: 'in_progress',
    contact_name: null,
    contact_email: null,
    contact_phone: null,
    notes: null,
    resolution_note: 'Assigned to sales lead',
    created_at: '2026-11-24T08:00:00Z',
    resolved_at: null,
  },
];

describe('AdminHandoffsPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('transitions from loading state to populated handoffs table with fallbacks and links', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pendingFetch = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => pendingFetch));

    render(<AdminHandoffsPage />);
    expect(screen.getByText('Loading handoffs…')).toBeInTheDocument();

    resolveFetch({ ok: true, json: async () => HANDOFFS_FIXTURE });

    expect(await screen.findByText('Amina Rahman')).toBeInTheDocument();
    expect(screen.queryByText('Loading handoffs…')).not.toBeInTheDocument();
    expect(screen.getByText('Quote / Retainer')).toBeInTheDocument();
    expect(screen.getByText('amina@example.com')).toBeInTheDocument();
    expect(screen.getByText('+8801700000000')).toBeInTheDocument();
    expect(screen.getByText('Needs e-commerce redesign quote.')).toBeInTheDocument();

    const firstRow = screen.getByText('Amina Rahman').closest('tr');
    expect(firstRow).not.toBeNull();
    expect(within(firstRow!).getByRole('link', { name: 'Chat' })).toHaveAttribute(
      'href',
      '/admin/conversations/conv-1',
    );
    expect(
      within(firstRow!).getByRole('link', { name: 'Lead Profile' }),
    ).toHaveAttribute('href', '/admin/leads/lead-1');

    // Fallbacks on second row
    expect(screen.getByText('Human Requested')).toBeInTheDocument();
    expect(screen.getByText('No name yet')).toBeInTheDocument();
    expect(screen.getByText('No contact shared')).toBeInTheDocument();
    const secondRow = screen.getByText('No name yet').closest('tr');
    expect(secondRow).not.toBeNull();
    expect(
      within(secondRow!).queryByRole('link', { name: 'Lead Profile' }),
    ).not.toBeInTheDocument();
  });

  it('renders empty state when no handoff requests exist', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );

    render(<AdminHandoffsPage />);

    expect(await screen.findByText('No handoff requests yet.')).toBeInTheDocument();
  });

  it('filters handoffs by status via query parameter', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => HANDOFFS_FIXTURE,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminHandoffsPage />);
    expect(await screen.findByText('Amina Rahman')).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText('Filter by status'),
      'in_progress',
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/api/admin/handoffs?status=in_progress'),
        expect.anything(),
      );
    });
  });

  it('updates status with resolution_note, prevents duplicate clicks while pending, and shows role="status" notice', async () => {
    const user = userEvent.setup();
    let handoffs = [...HANDOFFS_FIXTURE];
    let resolvePatch!: (value: unknown) => void;
    const patchPromise = new Promise((resolve) => {
      resolvePatch = resolve;
    });

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/handoffs') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve({ ok: true, json: async () => handoffs });
      }
      if (url.endsWith('/api/admin/handoffs/ho-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          status: 'open' | 'in_progress' | 'resolved';
          resolution_note?: string;
        };
        handoffs = [
          {
            ...HANDOFFS_FIXTURE[0],
            status: body.status,
            resolution_note: body.resolution_note ?? null,
          },
          HANDOFFS_FIXTURE[1],
        ];
        return patchPromise;
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminHandoffsPage />);
    const firstRow = (await screen.findByText('Amina Rahman')).closest('tr');
    expect(firstRow).not.toBeNull();

    const noteInput = within(firstRow!).getByLabelText(
      'Resolution note for Amina Rahman',
    );
    expect(noteInput).toHaveAttribute('maxLength', '2000');
    await user.type(noteInput, 'Scheduled discovery call');

    const resolveBtn = within(firstRow!).getByRole('button', {
      name: 'Mark Resolved',
    });
    await user.click(resolveBtn);

    // Controls disabled while PATCH is pending; duplicate click sends no second PATCH
    expect(noteInput).toBeDisabled();
    expect(resolveBtn).toBeDisabled();
    expect(
      within(firstRow!).getByRole('button', { name: 'In Progress' }),
    ).toBeDisabled();
    await user.click(resolveBtn);

    const patchCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/api/admin/handoffs/ho-1') && init?.method === 'PATCH',
    );
    expect(patchCalls).toHaveLength(1);
    expect(JSON.parse(String(patchCalls[0][1]?.body))).toEqual({
      status: 'resolved',
      resolution_note: 'Scheduled discovery call',
    });

    resolvePatch({ ok: true, json: async () => handoffs[0] });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Handoff marked resolved.',
    );
    const refreshedRow = (await screen.findByText('Amina Rahman')).closest('tr');
    expect(refreshedRow).not.toBeNull();
    expect(within(refreshedRow!).getByText('resolved')).toBeInTheDocument();
    expect(
      within(refreshedRow!).getByLabelText('Resolution note for Amina Rahman'),
    ).toBeEnabled();
  });

  it('displays 404/500 error alert without success notice and re-enables controls after PATCH failure', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/handoffs')) {
        return { ok: true, json: async () => HANDOFFS_FIXTURE };
      }
      if (url.endsWith('/api/admin/handoffs/ho-1') && init?.method === 'PATCH') {
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: 'Handoff request not found' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminHandoffsPage />);
    const firstRow = (await screen.findByText('Amina Rahman')).closest('tr');
    expect(firstRow).not.toBeNull();

    const inProgressBtn = within(firstRow!).getByRole('button', {
      name: 'In Progress',
    });
    await user.click(inProgressBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Handoff request not found',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(inProgressBtn).toBeEnabled();
    });
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('redirects to /admin/login on 401 from list load or status update', async () => {
    // 1. 401 on initial list load
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid or expired session' }),
      }),
    );

    const { unmount } = render(<AdminHandoffsPage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unmount();

    // 2. 401 on PATCH status update
    replaceMock.mockReset();
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/admin/handoffs')) {
          return { ok: true, json: async () => HANDOFFS_FIXTURE };
        }
        if (url.endsWith('/api/admin/handoffs/ho-1') && init?.method === 'PATCH') {
          return {
            ok: false,
            status: 401,
            json: async () => ({ detail: 'Invalid or expired session' }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminHandoffsPage />);
    const firstRow = (await screen.findByText('Amina Rahman')).closest('tr');
    expect(firstRow).not.toBeNull();
    await user.click(within(firstRow!).getByRole('button', { name: 'In Progress' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
