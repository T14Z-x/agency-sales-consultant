import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SystemOverviewPage from '@/app/system-overview/page';

describe('SystemOverviewPage', () => {
  it('renders header, architecture components, and updates detail panel on click', () => {
    render(<SystemOverviewPage />);

    expect(
      screen.getByRole('heading', {
        name: 'AI Sales Consultant — System Overview',
      }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Gemini AI/i }));
    const detailPanel = screen.getByRole('complementary', {
      name: 'Component details',
    });
    expect(detailPanel).toHaveTextContent('Gemini AI');
    expect(detailPanel).toHaveTextContent('backend/app/llm_adapter.py');
  });

  it('updates interactive customer journey step and toggles API groups', () => {
    render(<SystemOverviewPage />);

    fireEvent.click(
      screen.getByRole('button', { name: /Step 12.*Handoff suggested/i }),
    );
    const journeyDetail = screen.getByRole('region', {
      name: 'Journey step details',
    });
    expect(journeyDetail).toHaveTextContent(
      'Step 12: Handoff suggested or requested',
    );

    const attachmentGroup = screen.getByRole('button', {
      name: /Image Attachments/i,
    });
    expect(attachmentGroup).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(attachmentGroup);
    expect(attachmentGroup).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText('/api/conversations/{conversation_id}/attachments'),
    ).toBeInTheDocument();
  });

  it('filters system status cards by Implemented, Pending, and Proposed', () => {
    render(<SystemOverviewPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Proposed' }));
    expect(screen.getByText('Webhooks')).toBeInTheDocument();
    expect(screen.getByText('Production deployment')).toBeInTheDocument();
    expect(screen.queryByText('PostgreSQL')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Implemented' }));
    expect(screen.getByText('PostgreSQL')).toBeInTheDocument();
    expect(screen.queryByText('Webhooks')).not.toBeInTheDocument();
  });
});
