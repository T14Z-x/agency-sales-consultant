import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminServicesPage from '@/app/admin/services/page';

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
  last_login_at: '2026-11-25T10:00:00Z',
};

const OPERATOR_ME = {
  id: 'op-1',
  email: 'sales@agency.local',
  full_name: 'Sales Operator',
  role: 'operator',
  must_change_password: false,
  last_login_at: null,
};

const SERVICES_FIXTURE = [
  {
    id: 'svc-1',
    slug: 'ecommerce-website',
    division: 'tech-products',
    name: 'E-commerce Website',
    description: 'Custom online storefront with checkout and inventory.',
    capabilities: ['cart', 'checkout'],
    exclusions: ['native mobile apps'],
    deliverables: [],
    engagement_models: ['project'],
    requires_discovery: false,
    approval_status: 'draft',
    version: 1,
    approved_at: null,
    updated_at: '2026-11-25T09:00:00Z',
  },
  {
    id: 'svc-2',
    slug: 'ai-workflow-automation',
    division: 'ai-automation',
    name: 'AI Workflow Automation',
    description: 'Custom AI workflow integrations for operations.',
    capabilities: ['lead triage'],
    exclusions: [],
    deliverables: [],
    engagement_models: ['retainer'],
    requires_discovery: true,
    approval_status: 'approved',
    version: 2,
    approved_at: '2026-11-24T12:00:00Z',
    updated_at: '2026-11-24T12:00:00Z',
  },
];

describe('AdminServicesPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('allows Operators to view and filter services while hiding Admin mutation controls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/admin/services')) {
          return { ok: true, json: async () => SERVICES_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => OPERATOR_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminServicesPage />);

    expect(await screen.findByText('E-commerce Website')).toBeInTheDocument();
    expect(screen.getByText('AI Workflow Automation')).toBeInTheDocument();
    expect(screen.getByText('Discovery required')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '+ Add Service' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
  });

  it('filters services by division and approval status and renders empty state', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/admin/services')) {
        return {
          ok: true,
          json: async () => (url.includes('archived') ? [] : SERVICES_FIXTURE),
        };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminServicesPage />);
    expect(await screen.findByText('E-commerce Website')).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText('Filter by division'),
      'ai-automation',
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/services?division=ai-automation'),
        expect.anything(),
      );
    });

    await user.selectOptions(
      screen.getByLabelText('Filter by approval status'),
      'archived',
    );
    expect(await screen.findByText('No services found.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        '/api/admin/services?approval_status=archived&division=ai-automation',
      ),
      expect.anything(),
    );
  });

  it('validates name/description, creates and edits services with requires_discovery, and handles 409 slug conflict', async () => {
    const user = userEvent.setup();
    let services = [...SERVICES_FIXTURE];
    let conflictOnPost = true;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/services') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => services };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/services') && init?.method === 'POST') {
        if (conflictOnPost) {
          return {
            ok: false,
            status: 409,
            json: async () => ({ detail: 'Service slug already exists' }),
          };
        }
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        const created = {
          ...SERVICES_FIXTURE[0],
          id: 'svc-3',
          slug: 'crm-implementation',
          name: String(body.name),
          description: String(body.description),
          requires_discovery: Boolean(body.requires_discovery),
        };
        services = [...services, created];
        return { ok: true, json: async () => created };
      }
      if (url.endsWith('/api/admin/services/svc-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        const updated = {
          ...SERVICES_FIXTURE[0],
          name: String(body.name),
          description: String(body.description),
          requires_discovery: Boolean(body.requires_discovery),
          version: 2,
        };
        services = [updated, ...services.slice(1)];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminServicesPage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Service' }));

    const nameInput = screen.getByLabelText('Service Name');
    const descInput = screen.getByLabelText('Description');
    expect(nameInput).toHaveAttribute('maxLength', '160');
    expect(descInput).toHaveAttribute('maxLength', '2000');

    // Too-short name rejected without API call
    await user.type(nameInput, 'A');
    await user.type(descInput, 'Valid description text');
    await user.click(screen.getByRole('button', { name: 'Save Service' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Service name must be between 2 and 160 characters.',
    );

    // Too-short description rejected without API call
    await user.clear(nameInput);
    await user.type(nameInput, 'CRM Implementation');
    await user.clear(descInput);
    await user.type(descInput, '1234');
    await user.click(screen.getByRole('button', { name: 'Save Service' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Description must be between 5 and 2000 characters.',
    );
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false);

    // 409 duplicate slug error shows alert and no success notice
    await user.clear(descInput);
    await user.type(descInput, 'End-to-end CRM architecture and migration.');
    await user.click(screen.getByLabelText('Requires discovery'));
    await user.click(screen.getByRole('button', { name: 'Save Service' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Service slug already exists',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // Successful create with requires_discovery: true
    conflictOnPost = false;
    await user.click(screen.getByRole('button', { name: 'Save Service' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Service created as draft.',
    );

    const postCall = fetchMock.mock.calls.findLast(
      ([url, init]) =>
        String(url).endsWith('/api/admin/services') && init?.method === 'POST',
    );
    expect(JSON.parse(String(postCall![1]?.body))).toMatchObject({
      name: 'CRM Implementation',
      description: 'End-to-end CRM architecture and migration.',
      requires_discovery: true,
    });

    // Edit existing service -> PATCH with requires_discovery toggled
    const row = (await screen.findByText('E-commerce Website')).closest('tr');
    expect(row).not.toBeNull();
    await user.click(within(row!).getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByLabelText('Requires discovery'));
    await user.click(screen.getByRole('button', { name: 'Save Service' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Service updated and reset to draft for re-approval.',
    );
    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/services/svc-1') && init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patchCall![1]?.body))).toMatchObject({
      name: 'E-commerce Website',
      requires_discovery: true,
    });
  });

  it('requires confirmation for Approve/Archive, prevents duplicate clicks, and displays success notices', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    let resolveApprove!: (value: unknown) => void;
    const approvePromise = new Promise((resolve) => {
      resolveApprove = resolve;
    });

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/services') && !init?.method) {
        return Promise.resolve({ ok: true, json: async () => SERVICES_FIXTURE });
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return Promise.resolve({ ok: true, json: async () => ADMIN_ME });
      }
      if (url.endsWith('/api/admin/services/svc-1/approve') && init?.method === 'POST') {
        return approvePromise;
      }
      if (url.endsWith('/api/admin/services/svc-2/archive') && init?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ...SERVICES_FIXTURE[1], approval_status: 'archived' }),
        });
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminServicesPage />);
    const draftRow = (await screen.findByText('E-commerce Website')).closest('tr');
    expect(draftRow).not.toBeNull();

    // Cancel confirmation -> no POST
    await user.click(within(draftRow!).getByRole('button', { name: 'Approve' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false);

    // Confirm Approve -> disabled while pending, duplicate click sends no second POST
    const approveBtn = within(draftRow!).getByRole('button', { name: 'Approve' });
    await user.click(approveBtn);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Approve service',
      }),
    );
    expect(approveBtn).toBeDisabled();
    expect(within(draftRow!).getByRole('button', { name: 'Archive' })).toBeDisabled();
    await user.click(approveBtn);

    const approveCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/api/admin/services/svc-1/approve') &&
        init?.method === 'POST',
    );
    expect(approveCalls).toHaveLength(1);

    resolveApprove({
      ok: true,
      json: async () => ({ ...SERVICES_FIXTURE[0], approval_status: 'approved' }),
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Service approved.');

    // Archive confirmed
    const approvedRow = (await screen.findByText('AI Workflow Automation')).closest('tr');
    expect(approvedRow).not.toBeNull();
    await user.click(within(approvedRow!).getByRole('button', { name: 'Archive' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Archive service',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Service archived.');
  });

  it('distinguishes 500 load error from empty state and redirects to /admin/login on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database error loading services' }),
      }),
    );

    const { unmount } = render(<AdminServicesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database error loading services',
    );
    expect(screen.getByText('Services are unavailable.')).toBeInTheDocument();
    expect(screen.queryByText('No services found.')).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid or expired session' }),
      }),
    );

    render(<AdminServicesPage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
