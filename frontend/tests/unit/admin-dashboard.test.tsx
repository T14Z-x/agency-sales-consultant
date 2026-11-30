import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminLayout from '@/app/admin/layout';
import AdminOverviewPage from '@/app/admin/page';
import { AdminOverview } from '@/app/admin/lib';

const replaceMock = vi.fn();
const pushMock = vi.fn();
const routerMock = { replace: replaceMock, push: pushMock };

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => '/admin',
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
    ...rest
  }: {
    children: ReactNode;
    href: string;
    className?: string;
    'aria-current'?: 'page' | undefined;
  }) => (
    <a className={className} href={href} {...rest}>
      {children}
    </a>
  ),
}));

const OVERVIEW_FIXTURE: AdminOverview = {
  total_conversations: 12,
  total_messages: 48,
  total_attachments: 5,
  languages: { auto: 6, en: 4, bn: 2 },
  daily_activity: [
    { date: '2026-11-24', label: 'Tue', conversations: 1, messages: 4 },
    { date: '2026-11-25', label: 'Wed', conversations: 2, messages: 8 },
    { date: '2026-11-26', label: 'Thu', conversations: 0, messages: 0 },
    { date: '2026-11-27', label: 'Fri', conversations: 3, messages: 12 },
    { date: '2026-11-28', label: 'Sat', conversations: 2, messages: 10 },
    { date: '2026-11-29', label: 'Sun', conversations: 2, messages: 6 },
    { date: '2026-11-30', label: 'Mon', conversations: 2, messages: 8 },
  ],
  recent_conversations: [
    {
      id: 'conv1234567',
      title: 'E-commerce Redesign',
      status: 'active',
      preferred_language: 'en',
      created_at: '2026-11-30T10:00:00Z',
      message_count: 8,
      attachment_count: 2,
      last_message_preview: 'Looking for Shopify migration quote.',
    },
  ],
};

describe('Phase 2 Admin Dashboard & Shell', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    pushMock.mockReset();
  });

  it('renders KPI metrics, semantic charts, and recent conversations without decorative dots', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => OVERVIEW_FIXTURE,
      }),
    );

    render(<AdminOverviewPage />);

    expect(await screen.findByText('E-commerce Redesign')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByText('•••')).not.toBeInTheDocument();
    expect(screen.getByText('48')).toBeInTheDocument();
    expect(screen.getByText('4.0')).toBeInTheDocument();
    expect(screen.getByText('2 img')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Language breakdown across 12 conversations' }),
    ).toBeInTheDocument();
  });

  it('renders EmptyState when no conversations exist and AlertBanner on load failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ...OVERVIEW_FIXTURE,
          total_conversations: 0,
          recent_conversations: [],
        }),
      }),
    );

    const { unmount } = render(<AdminOverviewPage />);
    expect(
      await screen.findByRole('heading', { name: 'No conversations recorded yet' }),
    ).toBeInTheDocument();
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database temporarily unavailable' }),
      }),
    );

    render(<AdminOverviewPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database temporarily unavailable',
    );
  });

  it('toggles mobile navigation drawer and exposes aria-current="page" on active link', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'a1',
          email: 'admin@agency.local',
          full_name: 'Agency Admin',
          role: 'admin',
          must_change_password: false,
          last_login_at: null,
        }),
      }),
    );

    render(
      <AdminLayout>
        <div>Dashboard Child</div>
      </AdminLayout>,
    );

    expect(await screen.findByText('Dashboard Child')).toBeInTheDocument();
    const dashboardLink = screen.getByRole('link', { name: 'Dashboard' });
    expect(dashboardLink).toHaveAttribute('aria-current', 'page');

    const menuBtn = screen.getByRole('button', { name: 'Open navigation' });
    expect(menuBtn).toHaveAttribute('aria-expanded', 'false');

    await user.click(menuBtn);
    await waitFor(() => {
      expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
    });

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    });
  });
});
