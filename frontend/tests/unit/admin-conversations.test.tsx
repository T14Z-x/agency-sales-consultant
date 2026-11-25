import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminConversationsPage from '@/app/admin/conversations/page';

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

const CONVERSATIONS_FIXTURE = {
  items: [
    {
      id: 'conv-1234567890ab',
      title: 'E-commerce Redesign Inquiry',
      status: 'active',
      preferred_language: 'en',
      created_at: '2026-11-25T09:00:00Z',
      message_count: 6,
      attachment_count: 2,
      last_message_preview: 'Here is our homepage mockup.',
    },
    {
      id: 'conv-abcdef123456',
      title: 'Brand Identity Question',
      status: 'active',
      preferred_language: 'bn',
      created_at: '2026-11-24T12:00:00Z',
      message_count: 2,
      attachment_count: 0,
      last_message_preview: null,
    },
  ],
  total: 2,
  limit: 25,
  offset: 0,
};

describe('AdminConversationsPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    window.history.replaceState({}, '', '/admin/conversations');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('transitions from loading state to populated conversation list and disables Search while loading', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pendingFetch = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => pendingFetch));

    render(<AdminConversationsPage />);
    expect(screen.getByText('Loading conversations…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();

    resolveFetch({ ok: true, json: async () => CONVERSATIONS_FIXTURE });

    const link = await screen.findByRole('link', {
      name: 'E-commerce Redesign Inquiry',
    });
    expect(link).toHaveAttribute('href', '/admin/conversations/conv-1234567890ab');
    expect(screen.getByText('conv-1234567')).toBeInTheDocument();
    expect(screen.getByText('Here is our homepage mockup.')).toBeInTheDocument();
    expect(screen.getByText('Brand Identity Question')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled();
    expect(
      screen.getByLabelText('Search by title or conversation ID'),
    ).toHaveAttribute('maxLength', '100');
  });

  it('renders empty state when no conversations match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [], total: 0, limit: 25, offset: 0 }),
      }),
    );

    render(<AdminConversationsPage />);

    expect(
      await screen.findByText('No matching conversations found.'),
    ).toBeInTheDocument();
  });

  it('initializes from URL ?q= parameter and preserves user search query when filters change', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/admin/conversations?q=initial');

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => CONVERSATIONS_FIXTURE,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminConversationsPage />);

    const searchInput = await screen.findByLabelText(
      'Search by title or conversation ID',
    );
    expect(searchInput).toHaveValue('initial');
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/conversations?q=initial'),
        expect.anything(),
      );
    });

    // User edits search and submits
    await user.clear(searchInput);
    await user.type(searchInput, 'redesign');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/api/admin/conversations?q=redesign'),
        expect.anything(),
      );
    });

    // Changing language and image filters preserves 'redesign' (does not revert to 'initial')
    await user.selectOptions(screen.getByLabelText('Filter by language'), 'en');
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining(
          '/api/admin/conversations?q=redesign&preferred_language=en',
        ),
        expect.anything(),
      );
    });

    await user.click(screen.getByLabelText('With images only'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining(
          '/api/admin/conversations?q=redesign&preferred_language=en&has_attachments=true',
        ),
        expect.anything(),
      );
    });
    expect(searchInput).toHaveValue('redesign');
  });

  it('displays API error alert on 500 and redirects to /admin/login on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database error loading conversations' }),
      }),
    );

    const { unmount } = render(<AdminConversationsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database error loading conversations',
    );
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

    render(<AdminConversationsPage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
