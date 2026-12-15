import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TrustedDisplayFrame } from './TrustedDisplayFrame';

describe('passive trusted display frame', () => {
  it('disables scripts, network resources and device delegation', () => {
    render(
      <TrustedDisplayFrame contextKey="room-a" title="Text display">
        <p>message</p>
      </TrustedDisplayFrame>,
    );
    const frame = screen.getByTitle('Text display');
    expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain("script-src 'none'");
    expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'");
    expect(frame.getAttribute('allow')).toContain("bluetooth 'none'");
  });

  it('replaces the browsing context on room, release or grant changes', () => {
    const { rerender } = render(
      <TrustedDisplayFrame contextKey="room-a" title="Text display">
        a
      </TrustedDisplayFrame>,
    );
    const first = screen.getByTitle('Text display');
    rerender(
      <TrustedDisplayFrame contextKey="room-b" title="Text display">
        b
      </TrustedDisplayFrame>,
    );
    const second = screen.getByTitle('Text display');
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    rerender(
      <TrustedDisplayFrame contextKey="room-b:new-grant" title="Text display">
        b
      </TrustedDisplayFrame>,
    );
    expect(screen.getByTitle('Text display')).not.toBe(second);
  });

  it('portals trusted React rendering without placing guest code in the document', () => {
    render(
      <TrustedDisplayFrame contextKey="room-a" title="Text display">
        <p>message</p>
      </TrustedDisplayFrame>,
    );
    const frame = screen.getByTitle('Text display') as HTMLIFrameElement;
    const root = frame.contentDocument!.createElement('main');
    root.id = 'plugin-root';
    frame.contentDocument!.body.append(root);
    fireEvent.load(frame);
    expect(root).toHaveTextContent('message');
    expect(frame.contentDocument!.querySelector('script')).toBeNull();
  });
});
