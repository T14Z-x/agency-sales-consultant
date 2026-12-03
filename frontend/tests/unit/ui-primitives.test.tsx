import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  AlertBanner,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '@/components/ui';

describe('Shared UI primitives', () => {
  it('renders Button variants, sizes, disabled and loading states safely', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button onClick={onClick} size="sm" variant="primary">
        Save changes
      </Button>,
    );

    const btn = screen.getByRole('button', { name: 'Save changes' });
    expect(btn).toHaveAttribute('type', 'button');
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button loading onClick={onClick} variant="danger">
        Deleting
      </Button>,
    );
    const loadingBtn = screen.getByRole('button', { name: 'Deleting' });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute('aria-busy', 'true');
  });

  it('renders Badge tones and optional dot', () => {
    render(
      <div>
        <Badge dot tone="success">
          Approved
        </Badge>
        <Badge tone="warning">Draft</Badge>
      </div>,
    );
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('uses role="alert" for error/warning and role="status" for info/success AlertBanner', () => {
    render(
      <div>
        <AlertBanner title="Action failed" tone="error">
          Could not save record.
        </AlertBanner>
        <AlertBanner tone="success">Saved successfully.</AlertBanner>
      </div>,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Action failed');
    expect(alert).toHaveTextContent('Could not save record.');

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Saved successfully.');
  });

  it('renders PageHeader and EmptyState with optional actions', () => {
    render(
      <div>
        <PageHeader
          actions={<Button variant="primary">New Item</Button>}
          description="Manage approved services."
          title="Services"
        />
        <EmptyState
          action={<Button variant="secondary">Reset filters</Button>}
          description="No matching records were found."
          title="No results"
        />
      </div>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Services' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Manage approved services.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New Item' })).toBeInTheDocument();

    expect(
      screen.getByRole('heading', { level: 2, name: 'No results' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reset filters' }),
    ).toBeInTheDocument();
  });

  it('renders accessible ConfirmDialog with Escape dismiss, cancel, and confirm callbacks', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <ConfirmDialog
        confirmLabel="Delete permanently"
        consequence="This action cannot be undone."
        description="Delete this item?"
        onCancel={onCancel}
        onConfirm={onConfirm}
        open={false}
        title="Delete item"
        tone="danger"
      />,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    rerender(
      <ConfirmDialog
        confirmLabel="Delete permanently"
        consequence="This action cannot be undone."
        description="Delete this item?"
        onCancel={onCancel}
        onConfirm={onConfirm}
        open={true}
        title="Delete item"
        tone="danger"
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('This action cannot be undone.')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
