import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminLeadsPage from '@/app/admin/leads/page';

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

const LEADS_FIXTURE = {
  items: [
    {
      id: 'lead-1234567890',
      conversation_id: 'conv-1',
      contact_name: 'Nadia Islam',
      contact_email: 'nadia@acme.com',
      company_name: 'Acme Fashion',
      business_type: 'E-commerce',
      stage: 'qualified',
      fit_level: 'high',
      intent_level: 'high',
      readiness_level: 'medium',
      recommended_service_slug: 'ecommerce-website',
      recommended_services: ['ecommerce-website', 'performance-marketing'],
      requires_technical_review: false,
      recommendation_confidence: 'high',
      fact_count: 5,
      updated_at: '2026-11-25T10:00:00Z',
    },
    {
      id: 'lead-abcdef1234',
      conversation_id: 'conv-2',
      contact_name: null,
      contact_email: null,
      company_name: null,
      business_type: 'SaaS Startup',
      stage: 'discovery',
      fit_level: 'medium',
      intent_level: 'low',
      readiness_level: 'low',
      recommended_service_slug: 'web-app-mvp',
      recommended_services: [],
      requires_technical_review: true,
      recommendation_confidence: 'medium',
      fact_count: 2,
      updated_at: '2026-11-24T10:00:00Z',
    },
    {
      id: 'lead-9999888877',
      conversation_id: null,
      contact_name: null,
      contact_email: null,
      company_name: null,
      business_type: null,
      stage: 'new',
      fit_level: 'unknown',
      intent_level: 'unknown',
      readiness_level: 'unknown',
      recommended_service_slug: null,
      recommended_services: [],
      requires_technical_review: false,
      recommendation_confidence: 'low',
      fact_count: 0,
      updated_at: '2026-11-23T10:00:00Z',
    },
  ],
  total: 3,
};

describe('AdminLeadsPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('transitions from loading state to populated leads table with fallbacks, badges, and links', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pendingFetch = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => pendingFetch));

    render(<AdminLeadsPage />);
    expect(screen.getByText('Loading leads…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();

    resolveFetch({ ok: true, json: async () => LEADS_FIXTURE });

    // Row 1: company_name, contact_email, multiple recommended_services, fact_count
    const acmeLink = await screen.findByRole('link', { name: 'Acme Fashion' });
    expect(acmeLink).toHaveAttribute('href', '/admin/leads/lead-1234567890');
    expect(screen.getByText('nadia@acme.com')).toBeInTheDocument();
    expect(screen.getByText('Fit: high')).toBeInTheDocument();
    expect(screen.getByText('Intent: high')).toBeInTheDocument();
    expect(screen.getByText('Ready: medium')).toBeInTheDocument();
    expect(screen.getByText('ecommerce-website')).toBeInTheDocument();
    expect(screen.getByText('performance-marketing')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();

    // Row 2: business_type fallback + single recommended_service_slug (confidence)
    const saasLink = screen.getByRole('link', { name: 'SaaS Startup' });
    expect(saasLink).toHaveAttribute('href', '/admin/leads/lead-abcdef1234');
    expect(screen.getByText('web-app-mvp (medium)')).toBeInTheDocument();

    // Row 3: Lead #ID fallback + Needs discovery
    const idFallbackLink = screen.getByRole('link', { name: 'Lead #lead-999' });
    expect(idFallbackLink).toHaveAttribute('href', '/admin/leads/lead-9999888877');
    expect(screen.getByText('lead-99998')).toBeInTheDocument();
    expect(screen.getByText('Needs discovery')).toBeInTheDocument();

    expect(screen.getByLabelText('Search leads')).toHaveAttribute('maxLength', '100');
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled();
  });

  it('renders empty state when API returns no leads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [], total: 0 }),
      }),
    );

    render(<AdminLeadsPage />);

    expect(
      await screen.findByText(
        /No leads yet\. Start a conversation on the chat page to extract facts automatically\./,
      ),
    ).toBeInTheDocument();
  });

  it('preserves active search query when stage filter changes', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => LEADS_FIXTURE,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminLeadsPage />);
    expect(await screen.findByText('Acme Fashion')).toBeInTheDocument();

    const searchInput = screen.getByLabelText('Search leads');
    await user.type(searchInput, 'acme');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/api/admin/leads?q=acme'),
        expect.anything(),
      );
    });

    await user.selectOptions(screen.getByLabelText('Filter by stage'), 'qualified');

    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('/api/admin/leads?q=acme&stage=qualified'),
        expect.anything(),
      );
    });
    expect(searchInput).toHaveValue('acme');
  });

  it('displays API error alert without showing misleading empty state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: 'Database error loading leads' }),
      }),
    );

    render(<AdminLeadsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Database error loading leads',
    );
    expect(screen.getByText('Leads are unavailable.')).toBeInTheDocument();
    expect(screen.queryByText(/No leads yet\./)).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('redirects to /admin/login on HTTP 401 without showing an error alert', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Invalid or expired session' }),
      }),
    );

    render(<AdminLeadsPage />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/admin/login');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
