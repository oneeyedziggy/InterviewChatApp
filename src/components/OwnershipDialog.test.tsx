import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { OwnershipDialog } from './OwnershipDialog';

const mocks = vi.hoisted(() => ({
  mutateServerOwner: vi.fn(),
  mutateRoomOwner: vi.fn(),
  useOwnershipSnapshot: vi.fn(),
  getLatestOwnershipEvent: vi.fn(),
  getCurrentUserId: vi.fn(),
  getUserDirectorySnapshot: vi.fn(),
  getUserDisplayLabel: vi.fn(),
  getUsernameByUserId: vi.fn(),
  hasKnownBlockReport: vi.fn(),
}));

vi.mock('../utils/ownership', () => ({
  mutateServerOwner: mocks.mutateServerOwner,
  mutateRoomOwner: mocks.mutateRoomOwner,
  useOwnershipSnapshot: mocks.useOwnershipSnapshot,
  getLatestOwnershipEvent: mocks.getLatestOwnershipEvent,
}));

vi.mock('../utils/identityMap', () => ({
  getCurrentUserId: mocks.getCurrentUserId,
  getUserDirectorySnapshot: mocks.getUserDirectorySnapshot,
  getUserDisplayLabel: mocks.getUserDisplayLabel,
  getUsernameByUserId: mocks.getUsernameByUserId,
}));

vi.mock('../utils/userSettings', () => ({
  hasKnownBlockReport: mocks.hasKnownBlockReport,
}));

describe('OwnershipDialog', () => {
  beforeEach(() => {
    mocks.mutateServerOwner.mockReset().mockResolvedValue(undefined);
    mocks.mutateRoomOwner.mockReset().mockResolvedValue(undefined);
    mocks.getLatestOwnershipEvent.mockReturnValue(null);
    mocks.getCurrentUserId.mockReturnValue('owner-a');
    mocks.getUserDirectorySnapshot.mockReturnValue({
      'owner-a': 'Alice',
      'owner-b': 'Bob',
    });
    mocks.getUserDisplayLabel.mockImplementation((id: string) =>
      id === 'owner-a' ? 'Alice' : id === 'owner-b' ? 'Bob' : id,
    );
    mocks.getUsernameByUserId.mockImplementation((id: string) =>
      id === 'owner-a' ? 'alice' : id === 'owner-b' ? 'bob' : undefined,
    );
    mocks.hasKnownBlockReport.mockReset().mockReturnValue(false);
  });

  it('shows the report placeholder and asks for acknowledgment only after selecting a reported target', () => {
    mocks.hasKnownBlockReport.mockReturnValue(true);
    mocks.useOwnershipSnapshot.mockReturnValue({
      serverOwners: ['owner-a'],
      roomOwners: {},
    });
    render(
      <OwnershipDialog
        open
        scope="server"
        socket={{ emit: vi.fn() } as never}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Owners' })).toBeTruthy();
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(
      screen.queryByText(/Encrypted block note unavailable/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add co-owner' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Transfer server ownership' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Close dialog' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Close' }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Target member'), {
      target: { value: 'owner-b' },
    });
    expect(
      screen.getByText(/Encrypted block note unavailable/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add co-owner' })).toBeDisabled();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /block information may be incomplete/i,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add co-owner' }));

    expect(mocks.mutateServerOwner).toHaveBeenCalledWith(
      expect.anything(),
      'add',
      'owner-b',
    );
  });

  it('does not require or show acknowledgment when the selected target has no available report', () => {
    mocks.useOwnershipSnapshot.mockReturnValue({
      serverOwners: ['owner-a'],
      roomOwners: {},
    });
    render(
      <OwnershipDialog
        open
        scope="server"
        socket={{ emit: vi.fn() } as never}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Target member'), {
      target: { value: 'owner-b' },
    });
    expect(
      screen.queryByText(/Encrypted block note unavailable/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add co-owner' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Add co-owner' }));
    expect(mocks.mutateServerOwner).toHaveBeenCalledWith(
      expect.anything(),
      'add',
      'owner-b',
    );
  });

  it('distinguishes inherited room ownership', () => {
    mocks.useOwnershipSnapshot.mockReturnValue({
      serverOwners: ['owner-a'],
      roomOwners: {
        'room-a': {
          explicit: [],
          effective: ['owner-a'],
          inherited: true,
        },
      },
    });
    render(
      <OwnershipDialog
        open
        scope="room"
        roomId="room-a"
        roomLabel="General"
        socket={{ emit: vi.fn() } as never}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Inherited from server owners')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Target member'), {
      target: { value: 'owner-b' },
    });
    expect(
      screen.getByRole('button', { name: 'Transfer room ownership' }),
    ).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: 'Relinquish' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('You').previousSibling?.textContent).toBe(' ');
  });

  it('shows relinquish when another owner and another user exist', () => {
    mocks.getUserDirectorySnapshot.mockReturnValue({
      'owner-a': 'Alice',
      'owner-b': 'Bob',
    });

    mocks.useOwnershipSnapshot.mockReturnValue({
      serverOwners: ['owner-a', 'owner-b'],
      roomOwners: {},
    });
    render(
      <OwnershipDialog
        open
        scope="server"
        socket={{ emit: vi.fn() } as never}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Relinquish' })).toBeEnabled();
  });

  it.each([
    ['add', 'Add co-owner'],
    ['transfer', 'Transfer server ownership'],
  ] as const)('uses the selected %s action as the sole primary action', (action, label) => {
    mocks.useOwnershipSnapshot.mockReturnValue({ serverOwners: ['owner-a'], roomOwners: {} });
    render(
      <OwnershipDialog open scope="server" action={action} initialTargetUserId="owner-b"
        socket={{ emit: vi.fn() } as never} onClose={vi.fn()} />,
    );
    const button = screen.getByRole('button', { name: label });
    expect(button).toHaveClass('app-primary-button');
    fireEvent.click(button);
    expect(mocks.mutateServerOwner).toHaveBeenCalledWith(expect.anything(), action, 'owner-b');
    expect(screen.queryByRole('button', {
      name: action === 'add' ? 'Transfer server ownership' : 'Add co-owner',
    })).not.toBeInTheDocument();
  });

  it('allows transfer to an existing co-owner without offering an invalid add', () => {
    mocks.getUserDirectorySnapshot.mockReturnValue({ 'owner-a': 'Alice', 'owner-b': 'Bob' });
    mocks.useOwnershipSnapshot.mockReturnValue({
      serverOwners: ['owner-a', 'owner-b'], roomOwners: {},
    });
    render(
      <OwnershipDialog open scope="server" initialTargetUserId="owner-b"
        socket={{ emit: vi.fn() } as never} onClose={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Add co-owner' })).toBeDisabled();
    const transfer = screen.getByRole('button', { name: 'Transfer server ownership' });
    expect(transfer).toBeEnabled();
    fireEvent.click(transfer);
    expect(mocks.mutateServerOwner).toHaveBeenCalledWith(expect.anything(), 'transfer', 'owner-b');
  });
});
