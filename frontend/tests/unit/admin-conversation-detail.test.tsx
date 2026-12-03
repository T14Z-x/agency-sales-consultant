import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminConversationDetailPage from '@/app/admin/conversations/[id]/page';

const replaceMock = vi.fn();
const routerMock = { replace: replaceMock };

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'conv-1' }),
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

const CONVERSATION_FIXTURE = {
  id: 'conv-1',
  title: 'E-commerce Redesign',
  status: 'active',
  preferred_language: 'en',
  created_at: '2026-11-25T09:00:00Z',
  messages: [
    {
      id: 'msg-1',
      sequence_no: 1,
      role: 'user',
      content: 'Here is our current homepage.',
      created_at: '2026-11-25T09:01:00Z',
      attachment: {
        id: 'att-1',
        mime_type: 'image/png',
        original_filename: 'homepage.png',
        size_bytes: 2048,
        url: '/api/admin/conversations/conv-1/attachments/att-1',
        visual_summary: 'Hero banner with cluttered navigation.',
      },
    },
    {
      id: 'msg-2',
      sequence_no: 2,
      role: 'assistant',
      content: 'Thanks for sharing. What is your primary conversion goal?',
      created_at: '2026-11-25T09:02:00Z',
      attachment: {
        id: 'att-2',
        mime_type: 'image/jpeg',
        original_filename: 'notes.jpg',
        size_bytes: 1024,
        url: '/api/admin/conversations/conv-1/attachments/att-2',
        visual_summary: null,
      },
    },
  ],
};

describe('AdminConversationDetailPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders transcript, attachment URLs, visual summary fallback, and hides Delete for Operators', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/conversations/conv-1')) {
          return { ok: true, json: async () => CONVERSATION_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => OPERATOR_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminConversationDetailPage />);

    expect(await screen.findByText('E-commerce Redesign')).toBeInTheDocument();
    expect(screen.getByText('Here is our current homepage.')).toBeInTheDocument();
    expect(
      screen.getByText('Thanks for sharing. What is your primary conversion goal?'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Hero banner with cluttered navigation.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No visual summary recorded for this image.'),
    ).toBeInTheDocument();
    expect(screen.getByAltText('homepage.png')).toHaveAttribute(
      'src',
      expect.stringContaining('/api/admin/conversations/conv-1/attachments/att-1'),
    );
    expect(
      screen.queryByRole('button', { name: 'Delete conversation' }),
    ).not.toBeInTheDocument();
  });

  it('supports keyboard-accessible lightbox open, Close button, and Escape key close', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/conversations/conv-1')) {
          return { ok: true, json: async () => CONVERSATION_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminConversationDetailPage />);
    const thumbBtn = await screen.findByRole('button', {
      name: 'Inspect homepage.png',
    });

    // Open via keyboard Enter and close via Escape
    thumbBtn.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'homepage.png' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('dialog', { name: 'homepage.png' }),
    ).not.toBeInTheDocument();

    // Reopen and close via visible Close button
    await user.click(thumbBtn);
    expect(screen.getByRole('dialog', { name: 'homepage.png' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close image preview' }));
    expect(
      screen.queryByRole('dialog', { name: 'homepage.png' }),
    ).not.toBeInTheDocument();
  });

  it('requires confirmation before deleting, cancels cleanly, and redirects after confirmed DELETE', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/conversations/conv-1') && !init?.method) {
        return { ok: true, json: async () => CONVERSATION_FIXTURE };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return { ok: true, json: async () => ADMIN_ME };
      }
      if (
        url.endsWith('/api/admin/conversations/conv-1') &&
        init?.method === 'DELETE'
      ) {
        return {
          ok: true,
          json: async () => ({ status: 'deleted', conversation_id: 'conv-1' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminConversationDetailPage />);
    const deleteBtn = await screen.findByRole('button', {
      name: 'Delete conversation',
    });

    // Cancel confirmation -> no DELETE call
    await user.click(deleteBtn);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE'),
    ).toBe(false);

    // Confirm -> DELETE sent and redirected
    await user.click(deleteBtn);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Delete permanently',
      }),
    );
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/conversations');
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/admin/conversations/conv-1'),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('shows inline error alert and preserves loaded transcript when DELETE fails', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/admin/conversations/conv-1') && !init?.method) {
          return { ok: true, json: async () => CONVERSATION_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        if (
          url.endsWith('/api/admin/conversations/conv-1') &&
          init?.method === 'DELETE'
        ) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ detail: 'Could not remove attachment files' }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminConversationDetailPage />);
    const deleteBtn = await screen.findByRole('button', {
      name: 'Delete conversation',
    });
    await user.click(deleteBtn);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Delete permanently',
      }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not remove attachment files',
    );
    // Transcript and Delete button remain visible
    expect(screen.getByText('Here is our current homepage.')).toBeInTheDocument();
    expect(deleteBtn).toBeEnabled();
  });

  it('redirects to /admin/login on 401 during load or DELETE', async () => {
    // 1. 401 on initial load
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid or expired session' }),
      }),
    );

    const { unmount } = render(<AdminConversationDetailPage />);
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    unmount();

    // 2. 401 on DELETE
    replaceMock.mockReset();
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/admin/conversations/conv-1') && !init?.method) {
          return { ok: true, json: async () => CONVERSATION_FIXTURE };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return { ok: true, json: async () => ADMIN_ME };
        }
        if (
          url.endsWith('/api/admin/conversations/conv-1') &&
          init?.method === 'DELETE'
        ) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ detail: 'Invalid or expired session' }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminConversationDetailPage />);
    await user.click(
      await screen.findByRole('button', { name: 'Delete conversation' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Delete permanently',
      }),
    );
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
  });
});
