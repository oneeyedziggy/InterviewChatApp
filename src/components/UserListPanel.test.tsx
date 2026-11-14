import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UserListPanel } from './UserListPanel';
import { storeIdentityDirectories, getUserDisplayLabel } from '../utils/identityMap';

describe('UserListPanel actions', () => {
  it('keeps entries borderless with rounded corners and a separate menu outline', () => {
    render(
      <UserListPanel
        currentUsername="alice"
        loggedInUsers={['bob']}
        activeUsers={[]}
        userLastSeen={{}}
        blockedUsers={[]}
        onMessageUser={vi.fn()}
        onSendPublicKey={vi.fn()}
        onBlockUser={vi.fn()}
        onUnblockUser={vi.fn()}
      />,
    );
    const actions = screen.getByRole('button', { name: 'Actions for bob' });
    const row = actions.parentElement!;
    expect(getComputedStyle(row).borderTopStyle).toBe('none');
    expect(getComputedStyle(row).borderRadius).toBe('5px');
    expect(getComputedStyle(actions).borderTopStyle).not.toBe('none');
  });

  it('keeps the titled menu control and message/unblock actions accessible', () => {
    const onMessageUser = vi.fn();
    const onUnblockUser = vi.fn();
    render(
      <UserListPanel
        currentUsername="alice"
        loggedInUsers={['alice', 'bob']}
        activeUsers={[]}
        userLastSeen={{}}
        blockedUsers={['bob']}
        onMessageUser={onMessageUser}
        onSendPublicKey={vi.fn()}
        onBlockUser={vi.fn()}
        onUnblockUser={onUnblockUser}
      />,
    );
    const actions = screen.getByRole('button', { name: 'Actions for bob' });
    expect(actions).toHaveAttribute('title', 'Actions for bob [bob]');
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole('button', { name: 'Message' }));
    expect(onMessageUser).toHaveBeenCalledWith('bob');
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole('button', { name: 'Unblock' }));
    expect(onUnblockUser).toHaveBeenCalledWith('bob');
  });

  it('keeps duplicate names independently actionable by UUID', () => {
    const first = '12345678-0000-4000-8000-000000000001';
    const second = '12345678-0000-4000-8000-000000000002';
    storeIdentityDirectories({ userDirectory: { [first]: 'Alice', [second]: 'ALICE' } });
    const onMessageUser = vi.fn();
    render(<UserListPanel currentUsername="owner" loggedInUsers={[first, second]} activeUsers={[]} userLastSeen={{}} blockedUsers={[]} onMessageUser={onMessageUser} onSendPublicKey={vi.fn()} onBlockUser={vi.fn()} onUnblockUser={vi.fn()} />);
    for (const userId of [first, second]) {
      fireEvent.click(screen.getByRole('button', { name: `Actions for ${getUserDisplayLabel(userId)}` }));
      fireEvent.click(screen.getByRole('button', { name: 'Message' }));
      expect(onMessageUser).toHaveBeenLastCalledWith(userId);
    }
  });
});
