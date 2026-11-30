import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPrivacyPage from '@/app/admin/privacy/page';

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

const REQUESTS_FIXTURE = [
  {
    id: 'req-open-1',
    conversation_id: 'conv-open-1',
    request_type: 'delete',
    status: 'open',
    contact_email: 'visitor@example.com',
    notes: null,
    handled_by: null,
    created_at: '2026-11-24T09:00:00Z',
    completed_at: null,
  },
  {
    id: 'req-done-2',
    conversation_id: null,
    request_type: 'delete',
    status: 'completed',
    contact_email: null,
    notes: null,
    handled_by: 'admin-1',
    created_at: '2026-11-23T09:00:00Z',
    completed_at: '2026-11-23T10:00:00Z',
  },
];

describe('AdminPrivacyPage', () => {
  beforeEach(() => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('allows Operators to view requests while hiding Admin-only controls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/privacy-requests')) {
          return { ok: true, json: async () => REQUESTS_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => OPERATOR_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminPrivacyPage />);

    expect(await screen.findByText('conv-open-1')).toBeInTheDocument();
    expect(screen.getByText('visitor@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retention Dry Run' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Execute Retention Cleanup' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve & Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('renders retention and request-resolution controls for Admins', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/privacy-requests')) {
          return { ok: true, json: async () => REQUESTS_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminPrivacyPage />);

    expect(await screen.findByRole('button', { name: 'Retention Dry Run' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Execute Retention Cleanup' })).toBeEnabled();

    const openRow = screen.getByText('conv-open-1').closest('tr');
    expect(openRow).not.toBeNull();
    expect(within(openRow!).getByRole('button', { name: 'Approve & Delete' })).toBeEnabled();
    expect(within(openRow!).getByRole('button', { name: 'Reject' })).toBeEnabled();

    const doneRow = screen.getByText('deleted').closest('tr');
    expect(doneRow).not.toBeNull();
    expect(within(doneRow!).queryByRole('button')).not.toBeInTheDocument();
  });

  it('prevents PATCH when Approve & Delete confirmation is cancelled', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => REQUESTS_FIXTURE };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);
    const openRow = (await screen.findByText('conv-open-1')).closest('tr');
    expect(openRow).not.toBeNull();

    await user.click(within(openRow!).getByRole('button', { name: 'Approve & Delete' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);
  });

  it('sends PATCH completed payload when Approve & Delete is confirmed', async () => {
    const user = userEvent.setup();
    let requests = [...REQUESTS_FIXTURE];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => requests };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (
        url.endsWith('/api/admin/privacy-requests/req-open-1') &&
        init?.method === 'PATCH'
      ) {
        const updated = {
          ...REQUESTS_FIXTURE[0],
          status: 'completed',
          conversation_id: null,
          cleanup_status: 'completed',
          pending_file_deletions: 0,
        };
        requests = [updated, REQUESTS_FIXTURE[1]];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);
    const openRow = (await screen.findByText('conv-open-1')).closest('tr');
    expect(openRow).not.toBeNull();

    await user.click(within(openRow!).getByRole('button', { name: 'Approve & Delete' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Approve & Delete',
      }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Privacy request marked completed.',
    );

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/privacy-requests/req-open-1') &&
        init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body))).toEqual({ status: 'completed' });
  });

  it('displays pending file deletion feedback from the PATCH response', async () => {
    const user = userEvent.setup();
    let requests = [...REQUESTS_FIXTURE];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => requests };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (
        url.endsWith('/api/admin/privacy-requests/req-open-1') &&
        init?.method === 'PATCH'
      ) {
        const updated = {
          ...REQUESTS_FIXTURE[0],
          status: 'completed',
          conversation_id: null,
          cleanup_status: 'pending_retry',
          pending_file_deletions: 2,
        };
        requests = [updated, REQUESTS_FIXTURE[1]];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);
    const openRow = (await screen.findByText('conv-open-1')).closest('tr');
    expect(openRow).not.toBeNull();

    await user.click(within(openRow!).getByRole('button', { name: 'Approve & Delete' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Approve & Delete',
      }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Privacy request marked completed, but 2 file deletion(s) remain pending retry.',
    );
  });

  it('rejects a privacy request without confirmation dialog', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    let requests = [...REQUESTS_FIXTURE];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => requests };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (
        url.endsWith('/api/admin/privacy-requests/req-open-1') &&
        init?.method === 'PATCH'
      ) {
        const updated = { ...REQUESTS_FIXTURE[0], status: 'rejected' };
        requests = [updated, REQUESTS_FIXTURE[1]];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);
    const openRow = (await screen.findByText('conv-open-1')).closest('tr');
    expect(openRow).not.toBeNull();

    await user.click(within(openRow!).getByRole('button', { name: 'Reject' }));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Privacy request marked rejected.',
    );
    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/privacy-requests/req-open-1') &&
        init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patchCall![1]?.body))).toEqual({ status: 'rejected' });
  });

  it('prevents POST when Execute Retention Cleanup confirmation is cancelled', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => REQUESTS_FIXTURE };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);
    await user.click(
      await screen.findByRole('button', { name: 'Execute Retention Cleanup' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false);
  });

  it('executes retention dry run and live cleanup with expected payloads', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => REQUESTS_FIXTURE };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/retention/run') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { dry_run: boolean };
        return {
          ok: true,
          json: async () => ({
            dry_run: body.dry_run,
            orphan_uploads_deleted: 3,
            expired_visitor_sessions_deleted: 4,
            expired_admin_sessions_deleted: 1,
            inactive_conversations_deleted: 2,
            pending_storage_deletions: body.dry_run ? 0 : 1,
            storage_deletions_completed: body.dry_run ? 0 : 2,
            storage_deletions_failed: body.dry_run ? 0 : 1,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);

    // Dry run (no confirmation required)
    await user.click(await screen.findByRole('button', { name: 'Retention Dry Run' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Retention dry run completed (no records deleted).',
    );
    expect(
      screen.getByRole('heading', { name: 'Retention Dry-Run Preview' }),
    ).toBeInTheDocument();

    // Execute cleanup (confirmation required)
    await user.click(screen.getByRole('button', { name: 'Execute Retention Cleanup' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Execute Cleanup',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Retention cleanup executed.',
    );
    expect(
      screen.getByRole('heading', { name: 'Retention Execution Summary' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/File deletion jobs: 2 completed · 1 failed/)).toBeInTheDocument();
    expect(
      screen.getByText('1 file deletion job(s) remain pending retry.'),
    ).toBeInTheDocument();

    const postPayloads = fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith('/api/admin/retention/run') && init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(postPayloads).toEqual([{ dry_run: true }, { dry_run: false }]);
  });

  it('renders loading state and empty request list', async () => {
    let resolveRequests!: (value: unknown) => void;
    const requestsPromise = new Promise((resolve) => {
      resolveRequests = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/privacy-requests')) {
          return requestsPromise;
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return Promise.resolve({ ok: true, json: async () => ADMIN_ME });
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      }),
    );

    render(<AdminPrivacyPage />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();

    resolveRequests({ ok: true, json: async () => [] });

    expect(
      await screen.findByText('No privacy requests recorded.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('displays API errors with role="alert" and resets busy state', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/privacy-requests')) {
        return { ok: true, json: async () => REQUESTS_FIXTURE };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (
        url.endsWith('/api/admin/privacy-requests/req-open-1') &&
        init?.method === 'PATCH'
      ) {
        return {
          ok: false,
          status: 409,
          json: async () => ({
            detail: 'Privacy request is already completed and cannot be modified.',
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPrivacyPage />);
    const openRow = (await screen.findByText('conv-open-1')).closest('tr');
    expect(openRow).not.toBeNull();

    const approveBtn = within(openRow!).getByRole('button', {
      name: 'Approve & Delete',
    });
    await user.click(approveBtn);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Approve & Delete',
      }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Privacy request is already completed and cannot be modified.',
    );
    await waitFor(() => {
      expect(approveBtn).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Retention Dry Run' })).toBeEnabled();
    });
  });
});
