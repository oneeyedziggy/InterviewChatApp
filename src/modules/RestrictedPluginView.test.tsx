import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RestrictedPluginView } from './RestrictedPluginView';

describe('trusted plugin rendering', () => {
  it('renders markup-looking content as text without creating resource nodes', () => {
    const text =
      '<img src="https://attacker.invalid/secret"><script>alert(1)</script>';
    const { container } = render(
      <RestrictedPluginView
        output={{ type: 'text', text }}
        onRequestOpenLink={vi.fn()}
      />,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(
      container.querySelector('img,script,iframe,video,audio,form,object'),
    ).toBeNull();
  });

  it('renders links without automatic resource or navigation attributes', () => {
    const open = vi.fn();
    render(
      <RestrictedPluginView
        output={{ type: 'link', text: 'Example', url: 'https://example.com/' }}
        onRequestOpenLink={open}
      />,
    );
    const link = screen.getByRole('link', { name: 'Example' });
    expect(link).not.toHaveAttribute('href');
    expect(link).not.toHaveAttribute('ping');
    expect(link).toHaveAttribute('title', 'https://example.com/');
    fireEvent.click(link);
    fireEvent.keyDown(link, { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
  });

  it('rejects resource properties before creating any elements', () => {
    const { container } = render(
      <RestrictedPluginView
        output={{
          type: 'text',
          text: 'secret',
          style: { backgroundImage: 'url(https://attacker.invalid)' },
        }}
        onRequestOpenLink={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Plugin display rejected',
    );
    expect(container.querySelector('[style]')).toBeNull();
  });
});
