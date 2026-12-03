import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ChatComposer,
  type ChatComposerProps,
} from '@/components/visitor-chat/ChatComposer';

function buildProps(
  overrides: Partial<ChatComposerProps> = {},
): ChatComposerProps {
  return {
    input: '',
    onInputChange: vi.fn(),
    selectedImage: null,
    onClearImage: vi.fn(),
    onFileInputChange: vi.fn(),
    onPaste: vi.fn(),
    onKeyDown: vi.fn(),
    onSubmit: vi.fn((e) => e.preventDefault()),
    sending: false,
    canSend: false,
    error: null,
    infoText: null,
    interfaceLanguage: 'en',
    attachImageLabel: 'Attach image',
    removeImageLabel: 'Remove image',
    placeholder: 'Tell us about your project...',
    sendLabel: 'Send message',
    composerHint: 'Press Enter to send',
    composerHintImage: 'Add a message to send with your image',
    onOpenPrivacy: vi.fn(),
    ...overrides,
  };
}

describe('ChatComposer', () => {
  it('renders controlled textarea and updates value via onInputChange', () => {
    const props = buildProps({ input: 'Hello' });
    render(<ChatComposer {...props} />);

    const textarea = screen.getByRole('textbox', {
      name: 'Tell us about your project...',
    });
    expect(textarea).toHaveValue('Hello');

    fireEvent.change(textarea, { target: { value: 'New brief' } });
    expect(props.onInputChange).toHaveBeenCalledWith('New brief');
  });

  it('disables send when canSend is false and submits when enabled', () => {
    const { rerender } = render(<ChatComposer {...buildProps({ canSend: false })} />);
    expect(
      screen.getByRole('button', { name: 'Send message' }),
    ).toBeDisabled();

    const onSubmit = vi.fn((e) => e.preventDefault());
    rerender(
      <ChatComposer
        {...buildProps({ input: 'Ready', canSend: true, onSubmit })}
      />,
    );

    const sendButton = screen.getByRole('button', { name: 'Send message' });
    expect(sendButton).toBeEnabled();
    fireEvent.click(sendButton);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('triggers file input selection and renders attachment preview with remove action', () => {
    const file = new File(['abc'], 'wireframe.png', { type: 'image/png' });
    const props = buildProps({
      selectedImage: { file, previewUrl: 'blob:wireframe' },
    });
    const { container } = render(<ChatComposer {...props} />);

    const fileInput = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
    expect(fileInput).toHaveAttribute('tabIndex', '-1');
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(props.onFileInputChange).toHaveBeenCalledTimes(1);

    expect(screen.getByAltText('wireframe.png')).toHaveAttribute(
      'src',
      'blob:wireframe',
    );
    expect(screen.getByText('wireframe.png')).toBeInTheDocument();
    expect(screen.getByText('3 B')).toBeInTheDocument();
    expect(
      screen.getByText(/Add a message to send with your image/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    expect(props.onClearImage).toHaveBeenCalledTimes(1);
  });

  it('forwards keyboard and paste events on textarea', () => {
    const props = buildProps({ input: 'Draft' });
    render(<ChatComposer {...props} />);

    const textarea = screen.getByRole('textbox', {
      name: 'Tell us about your project...',
    });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    fireEvent.paste(textarea);

    expect(props.onKeyDown).toHaveBeenCalledTimes(1);
    expect(props.onPaste).toHaveBeenCalledTimes(1);
  });

  it('renders error alert, info status, and bilingual privacy link callback', () => {
    const onOpenPrivacy = vi.fn();
    const { rerender } = render(
      <ChatComposer
        {...buildProps({
          error: 'Rate limit reached',
          infoText: 'Uploading image...',
          onOpenPrivacy,
        })}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Rate limit reached');
    expect(screen.getByRole('status')).toHaveTextContent('Uploading image...');

    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);

    rerender(
      <ChatComposer
        {...buildProps({
          interfaceLanguage: 'bn',
          onOpenPrivacy,
        })}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'গোপনীয়তা নীতি' }),
    ).toBeInTheDocument();
  });
});
