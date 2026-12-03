import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FormattedMessage } from '@/components/visitor-chat/FormattedMessage';

describe('FormattedMessage', () => {
  it('renders plain text and multiple paragraphs inside .message-markdown', () => {
    const { container } = render(
      <FormattedMessage content={'First paragraph.\n\nSecond paragraph.'} />,
    );

    const wrapper = container.querySelector('.message-markdown');
    expect(wrapper).toBeInTheDocument();
    const paragraphs = container.querySelectorAll('p');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toHaveTextContent('First paragraph.');
    expect(paragraphs[1]).toHaveTextContent('Second paragraph.');
  });

  it('renders bold and italic inline formatting', () => {
    render(
      <FormattedMessage content="We offer **brand strategy** and *fast delivery*." />,
    );

    const bold = screen.getByText('brand strategy');
    expect(bold.tagName).toBe('STRONG');
    const italic = screen.getByText('fast delivery');
    expect(italic.tagName).toBe('EM');
  });

  it('renders inline code spans', () => {
    render(<FormattedMessage content="Call `GET /api/health` to verify." />);

    const code = screen.getByText('GET /api/health');
    expect(code.tagName).toBe('CODE');
  });

  it('renders external links with safe attributes', () => {
    render(
      <FormattedMessage content="Visit [our site](https://example.com/services) for details." />,
    );

    const link = screen.getByRole('link', { name: 'our site' });
    expect(link).toHaveAttribute('href', 'https://example.com/services');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('renders unordered and ordered lists', () => {
    const { container } = render(
      <FormattedMessage
        content={'- Brand design\n- Web build\n\n1. Discovery\n2. Proposal'}
      />,
    );

    const ul = container.querySelector('ul');
    const ol = container.querySelector('ol');
    expect(ul).toBeInTheDocument();
    expect(ol).toBeInTheDocument();
    expect(ul?.querySelectorAll('li')).toHaveLength(2);
    expect(ol?.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('Brand design')).toBeInTheDocument();
    expect(screen.getByText('Discovery')).toBeInTheDocument();
  });

  it('renders an empty .message-markdown container for empty content', () => {
    const { container } = render(<FormattedMessage content="" />);

    const wrapper = container.querySelector('.message-markdown');
    expect(wrapper).toBeInTheDocument();
    expect(wrapper).toBeEmptyDOMElement();
  });
});
