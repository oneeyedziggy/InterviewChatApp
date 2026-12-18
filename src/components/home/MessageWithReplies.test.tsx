import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, MessageSecurityInfo } from '../../types/types';
import { MessageWithReplies } from './MessageWithReplies';
import { setOwnershipSnapshot } from '../../utils/ownership';

vi.mock('../../utils/identityMap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/identityMap')>()),
  getCurrentUserId: () => 'viewer',
  getUsernameByUserId: (userId: string) => userId,
  getUserDisplayLabel: (userId: string) => userId,
}));

const message = (id: string, timestamp: number, replyTo?: number): Message => ({
  id,
  timestamp,
  replyTo,
  userId: 'other',
  roomId: 'room',
  content: id,
});

describe('MessageWithReplies', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the compact timestamp beside the message action and allows replies', () => {
    const compact = message('compact', 2);
    const onReply = vi.fn();
    const { container } = render(
      <MessageWithReplies
        message={compact}
        allMessages={[compact]}
        childrenByParent={new Map()}
        room="room"
        username="viewer"
        onReply={onReply}
        collapseIntoPrevious
        expandedMessageIds={new Set()}
        onToggleExpanded={vi.fn()}
      />,
    );

    const content = container.querySelector('.app-message-content')!;
    const timestamp = content.querySelector('.app-message-timestamp')!;
    fireEvent.mouseEnter(content.parentElement!.parentElement!);
    expect(timestamp).toHaveStyle({ opacity: '1' });
    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));
    expect(onReply).toHaveBeenCalledWith(2);
  });

  it('does not offer blocking from an owner message menu', () => {
    const root = message('owner-message', 1);
    setOwnershipSnapshot({ serverOwners: ['other'], roomOwners: {} });
    render(
      <MessageWithReplies message={root} allMessages={[root]} childrenByParent={new Map()}
        room="room" username="viewer" onMessageUser={vi.fn()}
        onSendPublicKeyToUser={vi.fn()} onBlockUser={vi.fn()} onUnblockUser={vi.fn()}
        expandedMessageIds={new Set()} onToggleExpanded={vi.fn()} />,
    );
    fireEvent.contextMenu(screen.getByText('other'));
    expect(screen.getByRole('menuitem', { name: 'Message' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Block' })).not.toBeInTheDocument();
    setOwnershipSnapshot({ serverOwners: [], roomOwners: {} });
  });

  it('expands nested replies and routes the selected reply action', () => {
    const root = message('root', 1);
    const child = message('child', 2, 1);
    const grandchild = message('grandchild', 3, 2);
    const onReply = vi.fn();
    const markRead = vi.fn();

    function Thread() {
      const [expanded, setExpanded] = useState(new Set<string>());
      return (
        <MessageWithReplies
          message={root}
          allMessages={[root, child, grandchild]}
          childrenByParent={new Map([[1, [child]], [2, [grandchild]]])}
          room="room"
          username="viewer"
          onVote={vi.fn()}
          onReply={onReply}
          markDirectRepliesRead={markRead}
          expandedMessageIds={expanded}
          onToggleExpanded={(selected) =>
            setExpanded((previous) => {
              const next = new Set(previous);
              if (next.has(selected.id!)) next.delete(selected.id!);
              else next.add(selected.id!);
              return next;
            })
          }
        />
      );
    }

    render(<Thread />);
    expect(screen.getByText('child')).not.toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'Expand replies' })[0]);
    expect(screen.getByText('child')).toBeVisible();
    expect(markRead).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Expand replies' }));
    expect(screen.getByText('grandchild')).toBeVisible();
    expect(markRead).toHaveBeenCalledWith(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(onReply).toHaveBeenCalledWith(3);
  });

  it('coordinates the author menu and confirms the password before sending a transfer', async () => {
    const root = message('root', 1);
    const send = vi.fn().mockResolvedValue(true);
    render(
      <MessageWithReplies
        message={root}
        allMessages={[root]}
        childrenByParent={new Map()}
        room="room"
        username="viewer"
        onReply={vi.fn()}
        onMessageUser={vi.fn()}
        onSendPublicKeyToUser={send}
        onBlockUser={vi.fn()}
        onUnblockUser={vi.fn()}
        expandedMessageIds={new Set()}
        onToggleExpanded={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    expect(screen.getByRole('button', { name: 'Reply' })).toBeVisible();
    fireEvent.contextMenu(screen.getByText('other'));
    expect(screen.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send private key' }));
    expect(screen.getByText('Send your private key bundle to other?')).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('dialog', { name: 'Verify your password' })).toBeVisible();
    fireEvent.change(screen.getByLabelText('AES password'), {
      target: { value: 'password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and send' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('other', 'password'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('persists a successfully imported account marker across remounts', async () => {
    const transfer: Message = {
      ...message('transfer', 4),
      userId: 'system',
      keyTransferFromUserId: 'other',
      keyTransferEncryptedPackage: 'encrypted-package',
    };
    const onImport = vi.fn().mockResolvedValue({
      success: true,
      message: 'Import complete',
    });
    const row = (
      <MessageWithReplies
        message={transfer}
        allMessages={[transfer]}
        childrenByParent={new Map()}
        room="room"
        username="viewer"
        onImportTransferredAccount={onImport}
        expandedMessageIds={new Set()}
        onToggleExpanded={vi.fn()}
      />
    );
    const { unmount } = render(row);
    fireEvent.click(screen.getByRole('button', { name: 'Add key locally' }));
    await waitFor(() =>
      expect(onImport).toHaveBeenCalledWith('other', 'encrypted-package'),
    );
    expect(await screen.findByText(/Imported on this device/)).toBeVisible();
    unmount();
    render(row);
    expect(screen.getByText(/Imported on this device/)).toBeVisible();
  });

  it('passes access denial details to the thread callback', () => {
    const request = {
      ...message('request', 4),
      content: 'User other requests access to your message in room (timestamp: 42)',
    };
    const onDenyAccess = vi.fn();
    render(
      <MessageWithReplies
        message={request}
        allMessages={[request]}
        childrenByParent={new Map()}
        room="room"
        username="viewer"
        onGrantAccess={vi.fn()}
        onDenyAccess={onDenyAccess}
        expandedMessageIds={new Set()}
        onToggleExpanded={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'No - Deny Access' }));
    expect(onDenyAccess).toHaveBeenCalledWith('other', 'room', 42);
  });

  it('only offers nested security details supplied by local verification', () => {
    const root = message('root', 1);
    const child = message('child', 2, 1);
    const verified: MessageSecurityInfo = {
      protocol: 'MLS 1.0',
      cipherSuite: 'suite',
      verification: 'verified',
      senderUserId: 'other',
      senderDeviceId: 'device',
      identityTrust: 'trusted',
      openPgpFingerprint: 'fingerprint',
      mlsSignatureKeyFingerprint: 'signing-key',
      manifestSequence: 1,
      groupId: 'group',
      epoch: 1,
      memberDeviceCount: 2,
      messageId: 'child',
      serverSequence: 2,
      editVersionCount: 0,
      missingEarlierMessages: 0,
    };
    const lookup = vi.fn((candidate: Message) =>
      candidate.id === child.id ? verified : undefined,
    );
    render(
      <MessageWithReplies
        message={root}
        getLocallyVerifiedMessageSecurityInfo={lookup}
        allMessages={[root, child]}
        childrenByParent={new Map([[1, [child]]])}
        room="room"
        username="viewer"
        onReply={vi.fn()}
        expandedMessageIds={new Set(['root'])}
        onToggleExpanded={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[0]);
    expect(screen.queryByRole('button', { name: 'Security info' })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Message actions' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Security info' }));
    expect(lookup).toHaveBeenCalledWith(child);
    expect(screen.getByRole('dialog', { name: 'Message security info' })).toBeVisible();
    expect(screen.getByText(/Message signature verified/)).toBeVisible();
  });
});
