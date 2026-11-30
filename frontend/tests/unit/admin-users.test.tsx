import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminUsersPage from '@/app/admin/users/page';

const replaceMock = vi.fn();
const routerMock = { replace: replaceMock };

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
}));

const ADMIN_ME = {
  id: 'admin-1',
  email: 'admin@agency.local',
  full_name: 'Primary Admin',
  role: 'admin',
  must_change_password: false,
  last_login_at: '2026-11-22T10:00:00Z',
};

const USERS_FIXTURE = [
  {
    id: 'admin-1',
    email: 'admin@agency.local',
    full_name: 'Primary Admin',
    role: 'admin',
    is_active: true,
    must_change_password: false,
    created_at: '2026-11-20T10:00:00Z',
    last_login_at: '2026-11-22T10:00:00Z',
    active_session_count: 1,
  },
  {
    id: 'op-1',
    email: 'sales@agency.local',
    full_name: 'Sales Operator',
    role: 'operator',
    is_active: true,
    must_change_password: true,
    created_at: '2026-11-21T10:00:00Z',
    last_login_at: null,
    active_session_count: 2,
  },
];

describe('AdminUsersPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  it('blocks Operator from fetching user list and renders Admin Access Required', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'op-1',
        email: 'sales@agency.local',
        full_name: 'Sales Operator',
        role: 'operator',
        must_change_password: false,
        last_login_at: null,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Admin Access Required',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/admin/auth/me');
  });

  it('renders user list, self-account protections, and handles user creation', async () => {
    const user = userEvent.setup();
    let usersList = [...USERS_FIXTURE];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => usersList };
      }
      if (url.endsWith('/api/admin/users') && init?.method === 'POST') {
        const created = {
          id: 'op-2',
          email: 'new@agency.local',
          full_name: 'New Teammate',
          role: 'operator',
          is_active: true,
          must_change_password: true,
          created_at: '2026-11-22T12:00:00Z',
          last_login_at: null,
          active_session_count: 0,
        };
        usersList = [...usersList, created];
        return { ok: true, json: async () => created };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);

    expect(await screen.findByText('Primary Admin')).toBeInTheDocument();
    expect(screen.getByText('Sales Operator')).toBeInTheDocument();
    expect(screen.getByText('Temp Password')).toBeInTheDocument();

    // Self-account buttons (first row = Primary Admin) are disabled
    const resetButtons = screen.getAllByRole('button', { name: 'Reset Password' });
    const revokeButtons = screen.getAllByRole('button', { name: 'Revoke Sessions' });
    const deactivateButtons = screen.getAllByRole('button', { name: 'Deactivate' });
    expect(resetButtons[0]).toBeDisabled();
    expect(revokeButtons[0]).toBeDisabled();
    expect(deactivateButtons[0]).toBeDisabled();
    expect(resetButtons[1]).toBeEnabled();
    expect(revokeButtons[1]).toBeEnabled();
    expect(deactivateButtons[1]).toBeEnabled();

    // Create user flow + out-of-band temporary password message
    await user.click(screen.getByRole('button', { name: '+ New User' }));
    await user.type(screen.getByLabelText('Email'), 'new@agency.local');
    await user.type(screen.getByLabelText('Full Name'), 'New Teammate');
    await user.type(
      screen.getByLabelText('Temporary Password', { exact: true }),
      'TempPassword123!',
    );
    await user.type(
      screen.getByLabelText('Confirm Temporary Password', { exact: true }),
      'TempPassword123!',
    );
    await user.click(screen.getByRole('button', { name: 'Create Account' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'No email invitation was sent—share the temporary password securely out-of-band.',
    );
    expect(await screen.findByText('New Teammate')).toBeInTheDocument();
  });

  it('preserves 409 conflict error after refresh and redirects immediately on 401', async () => {
    const user = userEvent.setup();
    let mode: 'conflict' | 'expired' = 'conflict';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users')) {
        return { ok: true, json: async () => USERS_FIXTURE };
      }
      if (url.includes('/api/admin/users/op-1') && init?.method === 'PATCH') {
        if (mode === 'conflict') {
          return {
            ok: false,
            status: 409,
            json: async () => ({
              detail: 'Cannot deactivate or demote the last active admin.',
            }),
          };
        }
        return {
          ok: false,
          status: 401,
          json: async () => ({ detail: 'Invalid or expired session' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);
    expect(await screen.findByText('Sales Operator')).toBeInTheDocument();

    // Trigger 409 conflict on Deactivate -> error must remain visible after loadAll()
    const deactivateButtons = screen.getAllByRole('button', { name: 'Deactivate' });
    await user.click(deactivateButtons[1]);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Deactivate Account',
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading user accounts…')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Cannot deactivate or demote the last active admin.',
      );
    });

    // Trigger 401 mid-session -> must redirect to /admin/login
    mode = 'expired';
    const refreshedDeactivateButtons = screen.getAllByRole('button', { name: 'Deactivate' });
    await user.click(refreshedDeactivateButtons[1]);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Deactivate Account',
      }),
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
  });

  it('edits a user role and displays the session-revocation notice', async () => {
    const user = userEvent.setup();
    let usersList = [...USERS_FIXTURE];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => usersList };
      }
      if (url.endsWith('/api/admin/users/op-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          full_name: string;
          role: 'admin' | 'operator';
        };
        const updated = {
          ...USERS_FIXTURE[1],
          full_name: body.full_name,
          role: body.role,
          active_session_count: 0,
        };
        usersList = [USERS_FIXTURE[0], updated];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);
    const opRow = (await screen.findByText('sales@agency.local')).closest('tr');
    expect(opRow).not.toBeNull();

    await user.click(within(opRow!).getByRole('button', { name: 'Edit' }));
    expect(
      screen.getByRole('heading', { name: 'Edit Account: sales@agency.local' }),
    ).toBeInTheDocument();

    const fullNameInput = screen.getByLabelText('Full Name');
    await user.clear(fullNameInput);
    await user.type(fullNameInput, 'Lead Sales Admin');
    await user.selectOptions(screen.getByLabelText('Role'), 'admin');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Updated sales@agency.local (admin). Any active sessions were revoked if the role changed.',
    );
    expect(await screen.findByText('Lead Sales Admin')).toBeInTheDocument();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/users/op-1') && init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body))).toEqual({
      full_name: 'Lead Sales Admin',
      role: 'admin',
    });
  });

  it('validates and resets a user temporary password', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => USERS_FIXTURE };
      }
      if (
        url.endsWith('/api/admin/users/op-1/reset-password') &&
        init?.method === 'POST'
      ) {
        return {
          ok: true,
          json: async () => ({
            ...USERS_FIXTURE[1],
            must_change_password: true,
            active_session_count: 0,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);
    const opRow = (await screen.findByText('sales@agency.local')).closest('tr');
    expect(opRow).not.toBeNull();

    await user.click(within(opRow!).getByRole('button', { name: 'Reset Password' }));
    expect(
      screen.getByRole('heading', { name: 'Reset Password: sales@agency.local' }),
    ).toBeInTheDocument();

    const newPwInput = screen.getByLabelText('New Temporary Password', {
      exact: true,
    });
    const confirmPwInput = screen.getByLabelText('Confirm Temporary Password', {
      exact: true,
    });

    // Short password (< 10 chars)
    await user.type(newPwInput, 'short');
    await user.type(confirmPwInput, 'short');
    await user.click(screen.getByRole('button', { name: 'Set Temporary Password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Temporary password must be at least 10 characters.',
    );

    // Confirmation mismatch
    await user.clear(newPwInput);
    await user.clear(confirmPwInput);
    await user.type(newPwInput, 'ResetTempPass123!');
    await user.type(confirmPwInput, 'MismatchPass123!');
    await user.click(screen.getByRole('button', { name: 'Set Temporary Password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Temporary password and confirmation do not match.',
    );

    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/reset-password')),
    ).toBe(false);

    // Valid reset
    await user.clear(confirmPwInput);
    await user.type(confirmPwInput, 'ResetTempPass123!');
    await user.click(screen.getByRole('button', { name: 'Set Temporary Password' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Reset Password',
      }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Temporary password set for sales@agency.local and active sessions revoked. Share the temporary password securely out-of-band.',
    );

    const resetCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/users/op-1/reset-password') &&
        init?.method === 'POST',
    );
    expect(resetCall).toBeDefined();
    expect(JSON.parse(String(resetCall![1]?.body))).toEqual({
      temporary_password: 'ResetTempPass123!',
    });
  });

  it('revokes active sessions and shows confirmation notice', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => USERS_FIXTURE };
      }
      if (
        url.endsWith('/api/admin/users/op-1/revoke-sessions') &&
        init?.method === 'POST'
      ) {
        return {
          ok: true,
          json: async () => ({ user_id: 'op-1', revoked_sessions: 2 }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);
    const opRow = (await screen.findByText('sales@agency.local')).closest('tr');
    expect(opRow).not.toBeNull();

    await user.click(within(opRow!).getByRole('button', { name: 'Revoke Sessions' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Revoke Sessions',
      }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Revoked 2 active session(s) for sales@agency.local.',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/admin/users/op-1/revoke-sessions'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('validates temporary password length and mismatch before creating a user', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users')) {
        return { ok: true, json: async () => USERS_FIXTURE };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);
    expect(await screen.findByText('sales@agency.local')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ New User' }));
    await user.type(screen.getByLabelText('Email'), 'invalid@agency.local');
    await user.type(screen.getByLabelText('Full Name'), 'Invalid Candidate');

    const tempPwInput = screen.getByLabelText('Temporary Password', { exact: true });
    const confirmPwInput = screen.getByLabelText('Confirm Temporary Password', {
      exact: true,
    });

    // Shorter than 10 characters
    await user.type(tempPwInput, 'short');
    await user.type(confirmPwInput, 'short');
    await user.click(screen.getByRole('button', { name: 'Create Account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Temporary password must be at least 10 characters.',
    );

    // Password mismatch
    await user.clear(tempPwInput);
    await user.clear(confirmPwInput);
    await user.type(tempPwInput, 'ValidTempPass123!');
    await user.type(confirmPwInput, 'DifferentPass123!');
    await user.click(screen.getByRole('button', { name: 'Create Account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Temporary password and confirmation do not match.',
    );

    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/api/admin/users') && init?.method === 'POST',
      ),
    ).toBe(false);
  });

  it('does not call destructive APIs when window.confirm is cancelled', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/users')) {
        return { ok: true, json: async () => USERS_FIXTURE };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);
    const opRow = (await screen.findByText('sales@agency.local')).closest('tr');
    expect(opRow).not.toBeNull();

    await user.click(within(opRow!).getByRole('button', { name: 'Deactivate' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    await user.click(within(opRow!).getByRole('button', { name: 'Revoke Sessions' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method === 'PATCH' || init?.method === 'POST',
      ),
    ).toBe(false);
  });
});
