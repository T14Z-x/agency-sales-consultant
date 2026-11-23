import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminLayout from '@/app/admin/layout';
import AdminLoginPage from '@/app/admin/login/page';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerMock = { replace: replaceMock, push: pushMock };
let mockPathname = '/admin';

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => mockPathname,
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

describe('Admin authentication & forced password change flow', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    pushMock.mockReset();
    mockPathname = '/admin';
  });

  it('logs in and redirects to /admin, or displays invalid credential errors', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid email or password' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: 'a1',
          email: 'admin@agency.local',
          full_name: 'Agency Admin',
          role: 'admin',
          must_change_password: false,
          last_login_at: null,
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminLoginPage />);

    await user.type(screen.getByLabelText('Email'), 'admin@agency.local');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Invalid email or password',
    );
    expect(replaceMock).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'CorrectPassword123!');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin');
    });
  });

  it('redirects unauthenticated 401 users to /admin/login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Authentication required' }),
      }),
    );

    render(
      <AdminLayout>
        <div>Protected Dashboard Content</div>
      </AdminLayout>,
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByText('Protected Dashboard Content')).not.toBeInTheDocument();
  });

  it('enforces mandatory password change before rendering child routes and preserves session', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'a2',
            email: 'temp@agency.local',
            full_name: 'Temp Admin',
            role: 'admin',
            must_change_password: true,
            last_login_at: null,
          }),
        };
      }
      if (url.endsWith('/api/admin/auth/change-password')) {
        return {
          ok: true,
          json: async () => ({
            id: 'a2',
            email: 'temp@agency.local',
            full_name: 'Temp Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AdminLayout>
        <div>Secret Admin Child Route</div>
      </AdminLayout>,
    );

    expect(
      await screen.findByText('Password Change Required'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Secret Admin Child Route')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();

    // Validation mismatch
    await user.type(
      screen.getByLabelText('Current Temporary Password'),
      'TempPassword123!',
    );
    await user.type(screen.getByLabelText('New Password'), 'PermanentPass123!');
    await user.type(
      screen.getByLabelText('Confirm New Password'),
      'MismatchPass123!',
    );
    await user.click(screen.getByRole('button', { name: 'Update Password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'New password and confirmation do not match.',
    );

    // Valid password change unlocks dashboard without redirect loop
    await user.clear(screen.getByLabelText('Confirm New Password'));
    await user.type(
      screen.getByLabelText('Confirm New Password'),
      'PermanentPass123!',
    );
    await user.click(screen.getByRole('button', { name: 'Update Password' }));

    expect(
      await screen.findByText('Secret Admin Child Route'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
  });

  it('hides Admin-only Users and Audit Log links for Operators', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'op-1',
          email: 'sales@agency.local',
          full_name: 'Sales Operator',
          role: 'operator',
          must_change_password: false,
          last_login_at: null,
        }),
      }),
    );

    render(
      <AdminLayout>
        <div>Operator Workspace</div>
      </AdminLayout>,
    );

    expect(await screen.findByText('Operator Workspace')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Prompts & Tone' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Audit Log' })).not.toBeInTheDocument();
  });

  it('bypasses /auth/me check when on /admin/login and ignores empty login submit', async () => {
    const user = userEvent.setup();
    mockPathname = '/admin/login';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AdminLayout>
        <AdminLoginPage />
      </AdminLayout>,
    );

    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs out cleanly via POST /api/admin/auth/logout and redirects to /admin/login', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'a1',
            email: 'admin@agency.local',
            full_name: 'Agency Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      if (url.endsWith('/api/admin/auth/logout') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ status: 'ok' }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AdminLayout>
        <div>Dashboard Home</div>
      </AdminLayout>,
    );

    expect(await screen.findByText('Dashboard Home')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
  });

  it('validates >=10-char new password and surfaces 401 error on wrong current password', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'a2',
            email: 'temp@agency.local',
            full_name: 'Temp Admin',
            role: 'admin',
            must_change_password: true,
            last_login_at: null,
          }),
        };
      }
      if (url.endsWith('/api/admin/auth/change-password')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({ detail: 'Current password is incorrect.' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AdminLayout>
        <div>Secret Admin Child Route</div>
      </AdminLayout>,
    );

    expect(await screen.findByText('Password Change Required')).toBeInTheDocument();

    // Short password (< 10 chars)
    await user.type(
      screen.getByLabelText('Current Temporary Password'),
      'TempPassword123!',
    );
    await user.type(screen.getByLabelText('New Password'), 'short');
    await user.type(screen.getByLabelText('Confirm New Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Update Password' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'New password must be at least 10 characters.',
    );

    // Wrong current password -> 401 API error
    await user.clear(screen.getByLabelText('New Password'));
    await user.type(screen.getByLabelText('New Password'), 'ValidNewPassword123!');
    await user.clear(screen.getByLabelText('Confirm New Password'));
    await user.type(
      screen.getByLabelText('Confirm New Password'),
      'ValidNewPassword123!',
    );
    await user.click(screen.getByRole('button', { name: 'Update Password' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Current password is incorrect.',
    );
    expect(screen.queryByText('Secret Admin Child Route')).not.toBeInTheDocument();
  });

  it('enforces forced password change for Operators and keeps Admin links hidden after unlock', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'op-2',
            email: 'tempop@agency.local',
            full_name: 'Temp Operator',
            role: 'operator',
            must_change_password: true,
            last_login_at: null,
          }),
        };
      }
      if (url.endsWith('/api/admin/auth/change-password')) {
        return {
          ok: true,
          json: async () => ({
            id: 'op-2',
            email: 'tempop@agency.local',
            full_name: 'Temp Operator',
            role: 'operator',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AdminLayout>
        <div>Operator Child Content</div>
      </AdminLayout>,
    );

    expect(await screen.findByText('Password Change Required')).toBeInTheDocument();
    expect(screen.queryByText('Operator Child Content')).not.toBeInTheDocument();

    await user.type(
      screen.getByLabelText('Current Temporary Password'),
      'TempPassword123!',
    );
    await user.type(screen.getByLabelText('New Password'), 'OperatorPermPass123!');
    await user.type(
      screen.getByLabelText('Confirm New Password'),
      'OperatorPermPass123!',
    );
    await user.click(screen.getByRole('button', { name: 'Update Password' }));

    expect(await screen.findByText('Operator Child Content')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Audit Log' })).not.toBeInTheDocument();
  });
});
