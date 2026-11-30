import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  HandoffCard,
  type HandoffCardProps,
} from '@/components/visitor-chat/HandoffCard';

function buildProps(overrides: Partial<HandoffCardProps> = {}): HandoffCardProps {
  return {
    showForm: true,
    submitted: false,
    hasConversation: true,
    interfaceLanguage: 'en',
    title: 'Connect with our team',
    subtitle: 'Share your contact details for a follow-up.',
    name: '',
    email: '',
    phone: '',
    consent: false,
    saving: false,
    onNameChange: vi.fn(),
    onEmailChange: vi.fn(),
    onPhoneChange: vi.fn(),
    onConsentChange: vi.fn(),
    onSubmit: vi.fn((e) => e.preventDefault()),
    onDismiss: vi.fn(),
    ...overrides,
  };
}

describe('HandoffCard', () => {
  it('renders the English handoff form and enforces consent + contact validation', () => {
    const props = buildProps();
    render(<HandoffCard {...props} />);

    expect(screen.getByText('Connect with our team')).toBeInTheDocument();
    expect(
      screen.getByText('Share your contact details for a follow-up.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Phone / WhatsApp')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Your name')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Email address')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Phone / WhatsApp')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Request Follow-up' }),
    ).toBeDisabled();
  });

  it('renders Bangla labels when interfaceLanguage is bn', () => {
    render(<HandoffCard {...buildProps({ interfaceLanguage: 'bn' })} />);

    expect(screen.getByLabelText('আপনার নাম')).toBeInTheDocument();
    expect(screen.getByLabelText('ইমেইল')).toBeInTheDocument();
    expect(screen.getByLabelText('ফোন / WhatsApp')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('আপনার নাম')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('ইমেইল')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('ফোন / WhatsApp')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'রিকোয়েস্ট পাঠান' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'এখন নয়' })).toBeInTheDocument();
  });

  it('calls controlled input, consent, submit, and dismiss callbacks', () => {
    const props = buildProps({
      email: 'lead@example.com',
      consent: true,
    });
    render(<HandoffCard {...props} />);

    fireEvent.change(screen.getByPlaceholderText('Your name'), {
      target: { value: 'Alice' },
    });
    fireEvent.change(screen.getByPlaceholderText('Email address'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('Phone / WhatsApp'), {
      target: { value: '+8801700000000' },
    });
    fireEvent.click(screen.getByRole('checkbox'));

    expect(props.onNameChange).toHaveBeenCalledWith('Alice');
    expect(props.onEmailChange).toHaveBeenCalledWith('alice@example.com');
    expect(props.onPhoneChange).toHaveBeenCalledWith('+8801700000000');
    expect(props.onConsentChange).toHaveBeenCalledWith(false);

    const submitButton = screen.getByRole('button', {
      name: 'Request Follow-up',
    });
    expect(submitButton).toBeEnabled();
    fireEvent.click(submitButton);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('shows saving indicator and disables submit while saving', () => {
    render(
      <HandoffCard
        {...buildProps({
          email: 'lead@example.com',
          consent: true,
          saving: true,
        })}
      />,
    );

    const submitButton = screen.getByRole('button', { name: '...' });
    expect(submitButton).toBeDisabled();
  });

  it('renders success banner with check icon when submitted', () => {
    const { container } = render(
      <HandoffCard {...buildProps({ submitted: true, showForm: false })} />,
    );

    const status = screen.getByRole('status');
    expect(status).toHaveClass('handoff-success');
    expect(
      screen.getByText(
        'Thanks! Your contact details have been logged for our team to follow up.',
      ),
    ).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Your name')).not.toBeInTheDocument();
  });

  it('renders nothing when showForm is false and not submitted', () => {
    const { container } = render(
      <HandoffCard {...buildProps({ showForm: false, submitted: false })} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
