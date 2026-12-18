import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { UserListPanel } from './UserListPanel';
import { storeIdentityDirectories, getUserDisplayLabel } from '../utils/identityMap';
import { setOwnershipSnapshot } from '../utils/ownership';
import * as inPageDialog from '../utils/inPageDialog';

describe('UserListPanel actions', () => {
  it('orders owners, moderators and members, and supports alphabetical, activity and join order', () => {
    const users = ['member-z', 'owner-z', 'mod-a', '9member', 'member-a'];
    storeIdentityDirectories({
      userDirectory: {
        'member-z': 'Zed',
        'owner-z': 'Zoe',
        'mod-a': 'Amy',
        '9member': '9 Lives',
        'member-a': 'Alice',
      },
    });
    setOwnershipSnapshot({ serverOwners: ['owner-z'], roomOwners: {} });
    render(
      <UserListPanel
        currentUsername="viewer"
        loggedInUsers={users}
        activeUsers={[]}
        userLastSeen={{ 'member-z': 5, 'owner-z': 1, 'mod-a': 4, '9member': 3, 'member-a': 2 }}
        userJoinOrder={['member-a', 'mod-a', 'owner-z', 'member-z']}
        moderatorIds={['mod-a']}
        blockedUsers={[]}
        onMessageUser={vi.fn()}
        onSendPublicKey={vi.fn()}
        onBlockUser={vi.fn()}
        onUnblockUser={vi.fn()}
      />,
    );
    const order = () => screen.getAllByRole('button', { name: /^Actions for / })
      .map((button) => button.getAttribute('aria-label'));
    expect(screen.getByText('Owners (1):')).toBeVisible();
    expect(screen.getByText('Moderators (1):')).toBeVisible();
    expect(screen.getByText('Members (3):')).toBeVisible();
    expect(order()).toEqual(['Actions for Zoe', 'Actions for Amy', 'Actions for 9 Lives', 'Actions for Alice', 'Actions for Zed']);
    fireEvent.click(screen.getByRole('radio', { name: 'Alphabetical' }));
    expect(order()).toEqual(['Actions for 9 Lives', 'Actions for Alice', 'Actions for Amy', 'Actions for Zed', 'Actions for Zoe']);
    fireEvent.click(screen.getByRole('radio', { name: 'Activity' }));
    expect(order()).toEqual(['Actions for Zed', 'Actions for Amy', 'Actions for 9 Lives', 'Actions for Alice', 'Actions for Zoe']);
    fireEvent.click(screen.getByRole('radio', { name: 'Join date' }));
    expect(order()).toEqual(['Actions for Alice', 'Actions for Amy', 'Actions for Zoe', 'Actions for Zed', 'Actions for 9 Lives']);
    setOwnershipSnapshot({ serverOwners: [], roomOwners: {} });
  });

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
    expect(actions).toHaveAttribute('title', 'Actions for bob');
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Message' }));
    expect(onMessageUser).toHaveBeenCalledWith('bob');
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unblock' }));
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
      fireEvent.click(screen.getByRole('menuitem', { name: 'Message' }));
      expect(onMessageUser).toHaveBeenLastCalledWith(userId);
    }
  });

  it('shows ownership in the people list and exposes scoped owner actions', () => {
    const ownerId = 'owner-id';
    const targetId = 'target-id';
    const previousUserId = localStorage.getItem('gpg_user_id');
    localStorage.setItem('gpg_user_id', ownerId);
    storeIdentityDirectories({
      userDirectory: { [ownerId]: 'Owner', [targetId]: 'Target' },
    });
    setOwnershipSnapshot({
      serverOwners: [ownerId],
      roomOwners: {
        'room-1': {
          explicit: [ownerId],
          effective: [ownerId],
          inherited: false,
        },
      },
    });

    render(
      <UserListPanel
        currentUsername="Owner"
        loggedInUsers={[ownerId, targetId]}
        activeUsers={[]}
        userLastSeen={{}}
        blockedUsers={[]}
        currentRoomId="room-1"
        currentRoomLabel="general"
        onMessageUser={vi.fn()}
        onSendPublicKey={vi.fn()}
        onBlockUser={vi.fn()}
        onUnblockUser={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Server owner')).toBeInTheDocument();
    expect(screen.getByLabelText('Room owner')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Owner' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ownership' }));
    expect(
      screen.getByRole('menuitem', { name: 'Manage server ownership' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Manage room ownership' }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Manage server ownership' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Target' }));
    const trigger = screen.getByRole('menuitem', { name: 'Ownership' });
    fireEvent.keyDown(trigger, { key: 'ArrowRight' });
    const submenu = screen.getByRole('menu', { name: 'Ownership' });
    expect(within(submenu).getByRole('menuitem', { name: 'Transfer room ownership' })).toBeVisible();
    fireEvent.keyDown(submenu, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Add as room co-owner' }),
    );
    expect(screen.getByLabelText('Target member')).toHaveValue(targetId);
    expect(screen.getByText('Room ownership: general')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add co-owner' })).toHaveClass('app-primary-button');
    expect(screen.queryByRole('button', { name: 'Transfer room ownership' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Target' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ownership' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Transfer server ownership' }));
    expect(screen.getByRole('button', { name: 'Transfer server ownership' })).toHaveClass('app-primary-button');
    expect(screen.queryByRole('button', { name: 'Add co-owner' })).not.toBeInTheDocument();

    setOwnershipSnapshot({ serverOwners: [], roomOwners: {} });
    if (previousUserId === null) localStorage.removeItem('gpg_user_id');
    else localStorage.setItem('gpg_user_id', previousUserId);
  });

  it('does not offer blocking for scoped owners or moderators but permits unblocking', () => {
    setOwnershipSnapshot({
      serverOwners: ['server-owner'],
      roomOwners: { room: { explicit: ['room-owner'], effective: ['room-owner'], inherited: false } },
    });

    const block = vi.fn();
    const unblock = vi.fn();
    render(
      <UserListPanel currentUsername="viewer"
        loggedInUsers={['server-owner', 'room-owner', 'moderator', 'member']}
        activeUsers={[]} userLastSeen={{}} moderatorIds={['moderator']}
        blockedUsers={['server-owner']} currentRoomId="room" currentRoomLabel="general"
        onMessageUser={vi.fn()} onSendPublicKey={vi.fn()}
        onBlockUser={block} onUnblockUser={unblock} />,
    );
    for (const user of ['room-owner', 'moderator']) {
      fireEvent.click(screen.getByRole('button', { name: `Actions for ${user}` }));
      expect(screen.queryByRole('menuitem', { name: 'Block' })).not.toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Actions for server-owner' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unblock' }));
    expect(unblock).toHaveBeenCalledWith('server-owner');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for member' }));
    expect(screen.getByRole('menuitem', { name: 'Block' })).toBeVisible();
    expect(block).not.toHaveBeenCalled();
    setOwnershipSnapshot({ serverOwners: [], roomOwners: {} });
  });

  it('rechecks protection if ownership changes while block confirmation is open', () => {
    const block = vi.fn();
    const alert = vi.spyOn(inPageDialog, 'showInPageAlert').mockImplementation(() => {});
    setOwnershipSnapshot({ serverOwners: [], roomOwners: {} });
    render(
      <UserListPanel currentUsername="viewer" loggedInUsers={['new-owner']}
        activeUsers={[]} userLastSeen={{}} blockedUsers={[]} onMessageUser={vi.fn()}
        onSendPublicKey={vi.fn()} onBlockUser={block} onUnblockUser={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Alphabetical' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for new-owner' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Block' }));
    act(() => setOwnershipSnapshot({ serverOwners: ['new-owner'], roomOwners: {} }));
    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    expect(block).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith('This user is protected from blocking in this scope.');
    act(() => setOwnershipSnapshot({ serverOwners: [], roomOwners: {} }));
    alert.mockRestore();
  });

  it('omits the account ID from the tooltip when it duplicates the display label', () => {
    const userId = 'firstUser';
    storeIdentityDirectories({ userDirectory: { [userId]: userId } });
    render(
      <UserListPanel
        currentUsername={userId}
        loggedInUsers={[userId]}
        activeUsers={[]}
        userLastSeen={{}}
        blockedUsers={[]}
        onMessageUser={vi.fn()}
        onSendPublicKey={vi.fn()}
        onBlockUser={vi.fn()}
        onUnblockUser={vi.fn()}
      />,
    );

    expect(screen.getByTitle('firstUser')).toBeInTheDocument();
  });

  it('matches legacy blocked names to presence IDs without losing the unblock key', () => {
    const userId = 'legacy-blocked-id';
    storeIdentityDirectories({ userDirectory: { [userId]: 'Legacy Blocked' } });
    const onUnblockUser = vi.fn();
    render(
      <UserListPanel
        currentUsername="owner"
        loggedInUsers={[userId]}
        activeUsers={[]}
        userLastSeen={{}}
        blockedUsers={['Legacy Blocked']}
        onMessageUser={vi.fn()}
        onSendPublicKey={vi.fn()}
        onBlockUser={vi.fn()}
        onUnblockUser={onUnblockUser}
      />,
    );
    expect(screen.getByText('Blocked (1):')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Legacy Blocked' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unblock' }));
    expect(onUnblockUser).toHaveBeenCalledWith('Legacy Blocked');
  });
});
