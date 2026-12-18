import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mdStringToReact } from './markdown';

describe('mdStringToReact', () => {
  it('renders formatted text, links, lists, and tables as React elements', () => {
    const { container } = render(
      <>
        {mdStringToReact(
          '# Heading\n\n**bold** and *italic* [safe](https://example.com)\n\n- one\n- two\n\n| A | B |\n| - | - |\n| x | y |',
        )}
      </>,
    );

    expect(screen.getByRole('heading', { name: 'Heading' })).toBeInTheDocument();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('italic').tagName).toBe('EM');
    expect(screen.getByRole('link', { name: 'safe' })).toHaveAttribute(
      'href',
      'https://example.com',
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(container.querySelectorAll('table th')).toHaveLength(2);
  });

  it('preserves URL sanitization for links and images', () => {
    const { container } = render(
      <>{mdStringToReact('[unsafe](javascript:alert(1)) ![image](data:text/html,x)')}</>,
    );

    expect(container.querySelector('a')).not.toHaveAttribute('href');
    expect(container.querySelector('img')).not.toHaveAttribute('src');
  });
});
