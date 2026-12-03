import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminAuditPage from '@/app/admin/audit/page';

const replaceMock = vi.fn();
const routerMock = { replace: replaceMock };

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
}));

const AUDIT_FIXTURE = {
  items: [
    {
      id: 'audit-1',
      actor_user_id: 'admin-1',
      actor_email: 'admin@agency.local',
      actor_name: 'Primary Admin',
      action: 'user.create',
      entity_type: 'admin_user',
      entity_id: '1234567890abcdef',
      metadata: { role: 'operator' },
      created_at: '2026-11-24T10:00:00Z',
    },
    {
      id: 'audit-2',
      actor_user_id: null,
      actor_email: null,
      actor_name: null,
      action: 'retention.run',
      entity_type: 'retention',
      entity_id: 'policy',
      metadata: null,
      created_at: '2026-11-24T09:00:00Z',
    },
  ],
  total: 2,
  limit: 50,
  offset: 0,
};

describe('AdminAuditPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('transitions from loading state to populated audit table with actor and metadata fallbacks', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pendingFetch = new Promise((resolve) => {
      resolveFetch = resolve;
    });

    vi.stubGlobal('fetch', vi.fn(() => pendingFetch));

    render(<AdminAuditPage />);
    expect(screen.getByText('Loading audit logs…')).toBeInTheDocument();

    resolveFetch({ ok: true, json: async () => AUDIT_FIXTURE });

    expect(await screen.findByText('Primary Admin')).toBeInTheDocument();
    expect(screen.queryByText('Loading audit logs…')).not.toBeInTheDocument();
    expect(screen.getByText('admin@agency.local')).toBeInTheDocument();
    expect(screen.getByText('user.create')).toBeInTheDocument();
    expect(screen.getByText('admin_user:1234567890')).toBeInTheDocument();
    expect(screen.getByText('{"role":"operator"}')).toBeInTheDocument();

    // Fallbacks for system actor and null metadata
    expect(screen.getByText('System')).toBeInTheDocument();
    expect(screen.getByText('retention.run')).toBeInTheDocument();
    expect(screen.getByText('retention:policy')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('renders empty state when no audit events are returned', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [], total: 0, limit: 50, offset: 0 }),
      }),
    );

    render(<AdminAuditPage />);

    expect(
      await screen.findByText('No audit events recorded yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading audit logs…')).not.toBeInTheDocument();
  });

  it('displays 403/500 error alert without leaving loading placeholder visible', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({ detail: 'Admin role required.' }),
      }),
    );

    render(<AdminAuditPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Admin role required.',
    );
    expect(screen.queryByText('Loading audit logs…')).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('redirects to /admin/login on 401 session expiry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid or expired session' }),
      }),
    );

    render(<AdminAuditPage />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
