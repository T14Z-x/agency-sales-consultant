import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminKnowledgePage from '@/app/admin/knowledge/page';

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

const DOCS_FIXTURE = [
  {
    id: 'kb-1',
    slug: 'discovery-process',
    title: 'Discovery Process Overview',
    category: 'process',
    audience: 'customer_facing',
    content: 'We begin every engagement with structured discovery and scope review.',
    approval_status: 'draft',
    approved_at: null,
    updated_at: '2026-11-25T09:00:00Z',
  },
  {
    id: 'kb-2',
    slug: 'internal-pricing-notes',
    title: 'Internal Commercial Guidelines',
    category: 'policy',
    audience: 'internal_only',
    content: 'Final pricing requires partner review before sending proposals.',
    approval_status: 'approved',
    approved_at: '2026-11-24T12:00:00Z',
    updated_at: '2026-11-24T12:00:00Z',
  },
];

describe('AdminKnowledgePage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('allows Operators to view knowledge docs while hiding Admin mutation controls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/admin/knowledge')) {
          return { ok: true, json: async () => DOCS_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => OPERATOR_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminKnowledgePage />);

    expect(
      await screen.findByText('Discovery Process Overview'),
    ).toBeInTheDocument();
    expect(screen.getByText('Internal Commercial Guidelines')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '+ Add Knowledge Doc' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
  });

  it('filters knowledge docs by category and approval status and renders empty state', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/admin/knowledge')) {
        return {
          ok: true,
          json: async () => (url.includes('archived') ? [] : DOCS_FIXTURE),
        };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminKnowledgePage />);
    expect(
      await screen.findByText('Discovery Process Overview'),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter by category'), 'policy');
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/knowledge?category=policy'),
        expect.anything(),
      );
    });

    await user.selectOptions(
      screen.getByLabelText('Filter by approval status'),
      'archived',
    );
    expect(
      await screen.findByText('No knowledge documents found.'),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        '/api/admin/knowledge?category=policy&approval_status=archived',
      ),
      expect.anything(),
    );
  });

  it('validates title/content, creates and edits docs with category/audience, and handles 409 slug conflict', async () => {
    const user = userEvent.setup();
    let docs = [...DOCS_FIXTURE];
    let conflictOnPost = true;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/knowledge') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => docs };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (url.endsWith('/api/admin/knowledge') && init?.method === 'POST') {
        if (conflictOnPost) {
          return {
            ok: false,
            status: 409,
            json: async () => ({ detail: 'Knowledge document slug already exists' }),
          };
        }
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        const created = {
          ...DOCS_FIXTURE[0],
          id: 'kb-3',
          slug: 'retainer-faq',
          title: body.title,
          category: body.category,
          audience: body.audience,
          content: body.content,
        };
        docs = [...docs, created];
        return { ok: true, json: async () => created };
      }
      if (url.endsWith('/api/admin/knowledge/kb-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        const updated = {
          ...DOCS_FIXTURE[0],
          title: body.title,
          category: body.category,
          audience: body.audience,
          content: body.content,
        };
        docs = [updated, ...docs.slice(1)];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminKnowledgePage />);
    await user.click(await screen.findByRole('button', { name: '+ Add Knowledge Doc' }));

    const titleInput = screen.getByLabelText('Title');
    const contentInput = screen.getByLabelText('Approved Content');
    expect(titleInput).toHaveAttribute('maxLength', '255');
    expect(contentInput).toHaveAttribute('maxLength', '8000');

    // Too-short title rejected without API call
    await user.type(titleInput, 'AB');
    await user.type(contentInput, 'Sufficiently long content text.');
    await user.click(screen.getByRole('button', { name: 'Save Document' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Title must be between 3 and 255 characters.',
    );

    // Too-short content rejected without API call
    await user.clear(titleInput);
    await user.type(titleInput, 'Retainer FAQ');
    await user.clear(contentInput);
    await user.type(contentInput, 'Too short');
    await user.click(screen.getByRole('button', { name: 'Save Document' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Content must be between 10 and 8000 characters.',
    );
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false);

    // 409 slug conflict shows alert and no success notice
    await user.clear(contentInput);
    await user.type(
      contentInput,
      'Monthly retainers are scoped after initial discovery review.',
    );
    await user.selectOptions(screen.getByLabelText('Category'), 'engagement_model');
    await user.selectOptions(screen.getByLabelText('Audience'), 'internal_only');
    await user.click(screen.getByRole('button', { name: 'Save Document' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Knowledge document slug already exists',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // Successful create
    conflictOnPost = false;
    await user.click(screen.getByRole('button', { name: 'Save Document' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Knowledge document created as draft.',
    );

    const postCall = fetchMock.mock.calls.findLast(
      ([url, init]) =>
        String(url).endsWith('/api/admin/knowledge') && init?.method === 'POST',
    );
    expect(JSON.parse(String(postCall![1]?.body))).toEqual({
      title: 'Retainer FAQ',
      category: 'engagement_model',
      audience: 'internal_only',
      content: 'Monthly retainers are scoped after initial discovery review.',
    });

    // Edit existing doc
    const row = (await screen.findByText('Discovery Process Overview')).closest('tr');
    expect(row).not.toBeNull();
    await user.click(within(row!).getByRole('button', { name: 'Edit' }));
    await user.selectOptions(screen.getByLabelText('Audience'), 'internal_only');
    await user.click(screen.getByRole('button', { name: 'Save Document' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Knowledge document updated and reset to draft for re-approval.',
    );
    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/knowledge/kb-1') && init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patchCall![1]?.body))).toMatchObject({
      title: 'Discovery Process Overview',
      audience: 'internal_only',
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
      if (url.endsWith('/api/admin/knowledge') && !init?.method) {
        return Promise.resolve({ ok: true, json: async () => DOCS_FIXTURE });
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return Promise.resolve({ ok: true, json: async () => ADMIN_ME });
      }
      if (url.endsWith('/api/admin/knowledge/kb-1/approve') && init?.method === 'POST') {
        return approvePromise;
      }
      if (url.endsWith('/api/admin/knowledge/kb-2/archive') && init?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ...DOCS_FIXTURE[1], approval_status: 'archived' }),
        });
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminKnowledgePage />);
    const draftRow = (await screen.findByText('Discovery Process Overview')).closest('tr');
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
        name: 'Approve document',
      }),
    );
    expect(approveBtn).toBeDisabled();
    expect(within(draftRow!).getByRole('button', { name: 'Archive' })).toBeDisabled();
    await user.click(approveBtn);

    const approveCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith('/api/admin/knowledge/kb-1/approve') &&
        init?.method === 'POST',
    );
    expect(approveCalls).toHaveLength(1);

    resolveApprove({
      ok: true,
      json: async () => ({ ...DOCS_FIXTURE[0], approval_status: 'approved' }),
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Knowledge document approved.',
    );

    // Archive confirmed
    const approvedRow = (
      await screen.findByText('Internal Commercial Guidelines')
    ).closest('tr');
    expect(approvedRow).not.toBeNull();
    await user.click(within(approvedRow!).getByRole('button', { name: 'Archive' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Archive document',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Knowledge document archived.',
    );
  });

  it('distinguishes 500 load error from empty state and redirects to /admin/login on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database error loading knowledge docs' }),
      }),
    );

    const { unmount } = render(<AdminKnowledgePage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database error loading knowledge docs',
    );
    expect(
      screen.getByText('Knowledge documents are unavailable.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No knowledge documents found.'),
    ).not.toBeInTheDocument();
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

    render(<AdminKnowledgePage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
