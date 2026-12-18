import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RoomActions } from './RoomActions';

it('opens room ownership from the shortened menu label', () => {
  render(
    <RoomActions
      room="general"
      roomId="room-id"
      socket={undefined}
      label="general"
      rooms={['general']}
      canManage
      renameRoom={vi.fn()}
      deleteRoom={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByLabelText('Actions for room general'));
  fireEvent.click(screen.getByRole('button', { name: 'Ownership' }));
  expect(screen.getByRole('dialog', { name: 'Room ownership: general' })).toBeVisible();
});
