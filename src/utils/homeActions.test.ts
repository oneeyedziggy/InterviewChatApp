import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isSendBlocked: vi.fn(),
}));

vi.mock('./mls/trustState', () => mocks);
vi.mock('../utils/gpg', () => ({
  encryptForAllUsers: vi.fn(),
  filterPubKeysForEncryption: vi.fn(),
  decryptMessageForUser: vi.fn(),
  loadKeysAsync: vi.fn(),
  loadUserPublicKeyEntries: vi.fn(),
}));
vi.mock('../utils/socketAuth', () => ({
  emitSignedMutation: vi.fn(),
}));

import { doSendAction } from './homeActions';

describe('doSendAction identity trust gate', () => {
  beforeEach(() => {
    mocks.isSendBlocked.mockReset();
    vi.stubGlobal('alert', vi.fn());
  });

  it('does not send while a current room member has an unresolved identity issue', async () => {
    mocks.isSendBlocked.mockReturnValue(true);
    const socket = {
      connected: true,
      emit: vi.fn(),
    };

    await doSendAction({
      socket: socket as never,
      userDraftMessage: 'private draft',
      currentRoom: 'dm',
      serverAudience: 'server',
      roomMemberIds: ['alice', 'bob'],
      editingMessageTimestamp: undefined,
      editingMessageId: undefined,
      blockedUsers: [],
      username: 'alice',
      replyingTo: undefined,
      setEditingMessageTimestamp: vi.fn(),
      setEditingMessageId: vi.fn(),
      setUserDraftMessage: vi.fn(),
      setReplyingTo: vi.fn(),
    });

    expect(mocks.isSendBlocked).toHaveBeenCalledWith('server', ['alice', 'bob']);
    expect(window.alert).toHaveBeenCalledWith(
      "Sending is paused until the room's identity warning is resolved.",
    );
    expect(socket.emit).not.toHaveBeenCalled();
  });
});
