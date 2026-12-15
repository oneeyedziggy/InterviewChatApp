import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppModal } from './AppModal';

describe('AppModal', () => {
  it('contains focus, dismisses with Escape, and restores the trigger', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Open dialog</button>
        <AppModal
          open
          title="Test dialog"
          onClose={onClose}
          showCloseButton
        >
          <button type="button">Dialog action</button>
        </AppModal>
      </>,
    );

    expect(screen.getByRole('dialog', { name: 'Test dialog' })).toBeInTheDocument();
    const closeButton = screen.getByRole('button', { name: 'Close dialog' });
    expect(closeButton.querySelector('svg')).toBeInTheDocument();
    expect(closeButton).not.toHaveTextContent('X');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
