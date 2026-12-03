import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

describe('Vitest + React Testing Library setup', () => {
  it('renders a React element with jest-dom matchers', () => {
    render(<button type="button">Unit Test Ready</button>);
    expect(screen.getByRole('button', { name: 'Unit Test Ready' })).toBeInTheDocument();
  });
});
