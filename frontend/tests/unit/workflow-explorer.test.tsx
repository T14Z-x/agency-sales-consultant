import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import WorkflowExplorerPage from '@/app/workflow-explorer/page';

describe('WorkflowExplorerPage', () => {
  it('renders all 6 workflows and switches graphs on selection', () => {
    render(<WorkflowExplorerPage />);

    expect(
      screen.getByRole('heading', {
        name: 'AI Sales Consultant — Workflow Explorer',
      }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole('button', { name: /1\. Visitor Message Processing/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /2\. AI Context and Response/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /3\. Lead Qualification/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /4\. Human Handoff/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /5\. Privacy and Consent/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /6\. Attachment Processing/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /2\. AI Context and Response/i }),
    );
    expect(
      screen.getByRole('button', { name: /build_sales_context_prompt/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Pricing & Portfolio/i }),
    ).toBeInTheDocument();
  });

  it('updates node inspector details and renders branch & status badges', () => {
    render(<WorkflowExplorerPage />);

    // Branch labels from Visitor Message Processing
    expect(screen.getByText('401')).toBeInTheDocument();
    expect(screen.getByText('NEW TURN')).toBeInTheDocument();

    // Select a node and verify inspector
    fireEvent.click(
      screen.getByRole('button', { name: /Origin Check/i }),
    );
    const inspector = screen.getByRole('complementary', {
      name: 'Node inspector',
    });
    expect(inspector).toHaveTextContent('Origin Check');
    expect(inspector).toHaveTextContent('backend/app/visitor_auth.py');
    expect(inspector).toHaveTextContent('require_visitor_origin_check');
  });

  it('supports simulated walkthrough Next, Previous, and Reset controls', () => {
    render(<WorkflowExplorerPage />);

    expect(screen.getByText('Simulated walkthrough')).toBeInTheDocument();
    expect(screen.getByText(/Step 1 \/ 17:/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next Step' }));
    expect(screen.getByText(/Step 2 \/ 17:/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Previous Step' }));
    expect(screen.getByText(/Step 1 \/ 17:/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next Step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByText(/Step 1 \/ 17:/)).toBeInTheDocument();
  });
});
