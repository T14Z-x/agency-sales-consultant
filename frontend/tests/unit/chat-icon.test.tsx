import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';

describe('ChatIcon', () => {
  it('renders a supported icon with default size and SVG accessibility attributes', () => {
    const { container } = render(<ChatIcon name="send" />);

    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '20');
    expect(svg).toHaveAttribute('height', '20');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg?.querySelector('path')).toBeInTheDocument();
  });

  it('applies custom size and className', () => {
    const { container } = render(
      <ChatIcon className="language-chevron" name="chevron" size={28} />,
    );

    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('width', '28');
    expect(svg).toHaveAttribute('height', '28');
    expect(svg).toHaveClass('language-chevron');
  });
});
