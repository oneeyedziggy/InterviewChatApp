import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from './websocketClient';
import type { Messages } from '../types/types';
import { SOCKET_EVENTS } from '../constants';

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

import { doSendAction, grantAccessAction } from './homeActions';
import {
  decryptMessageForUser,
  encryptForAllUsers,
  filterPubKeysForEncryption,
  loadKeysAsync,
  loadUserPublicKeyEntries,
} from './gpg';
import { storeIdentityDirectories } from './identityMap';
import { emitSignedMutation } from './socketAuth';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('doSendAction identity trust gate', () => {
  beforeEach(() => {
    mocks.isSendBlocked.mockReset();
    vi.stubGlobal('alert', vi.fn());
  });

  describe('doSendAction editing', () => {
    it('emits the existing encrypted edit claims and clears the edit draft', async () => {
      vi.resetAllMocks();
      vi.stubGlobal('__socket', undefined);
      vi.stubGlobal('alert', vi.fn());
      vi.spyOn(console, 'log').mockImplementation(() => {});
      storeIdentityDirectories({ roomDirectory: { 'room-id': 'room' } });
      vi.mocked(loadKeysAsync).mockResolvedValue({
        username: 'alice',
        userId: 'alice-id',
        privateKey: 'alice-private',
        publicKey: 'alice-public',
        serverPublicKey: 'server-public',
        sessionId: 'alice-session',
      });
      vi.mocked(loadUserPublicKeyEntries).mockReturnValue({
        bob: { publicKey: 'bob-public' },
      });
      vi.mocked(filterPubKeysForEncryption).mockReturnValue({ bob: 'bob-public' });
      vi.mocked(encryptForAllUsers).mockResolvedValue('edit-ciphertext');
      vi.mocked(emitSignedMutation).mockResolvedValue();
      const socket: Socket = {
        connected: true,
        disconnected: false,
        emit: vi.fn(),
        on: vi.fn(() => socket),
        off: vi.fn(() => socket),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      const setEditingMessageTimestamp = vi.fn();
      const setEditingMessageId = vi.fn();
      const setUserDraftMessage = vi.fn();
      const setReplyingTo = vi.fn();
      await doSendAction({
        socket,
        userDraftMessage: 'edited plaintext',
        currentRoom: 'room',
        serverAudience: 'server',
        roomMemberIds: ['alice-id', 'bob-id'],
        editingMessageTimestamp: 123,
        editingMessageId: 'message-id',
        blockedUsers: ['blocked-id'],
        username: 'alice',
        replyingTo: undefined,
        setEditingMessageTimestamp,
        setEditingMessageId,
        setUserDraftMessage,
        setReplyingTo,
      });
      expect(filterPubKeysForEncryption).toHaveBeenCalledWith(
        { bob: { publicKey: 'bob-public' } },
        { room: 'room', blockedUsers: ['blocked-id'] },
      );
      expect(emitSignedMutation).toHaveBeenCalledWith(socket, {
        event: SOCKET_EVENTS.CLIENT_EDIT_MESSAGE,
        payload: {
          room: 'room',
          roomId: 'room-id',
          messageId: 'message-id',
          messageTimestamp: 123,
          userId: 'alice-id',
          sessionId: 'alice-session',
          encryptedMessage: 'edit-ciphertext',
        },
        userId: 'alice-id',
        sessionId: 'alice-session',
        claims: {
          userId: 'alice-id',
          roomId: 'room-id',
          messageTimestamp: 123,
          encryptedMessage: 'edit-ciphertext',
        },
      });
      expect(setEditingMessageTimestamp).toHaveBeenCalledWith(undefined);
      expect(setEditingMessageId).toHaveBeenCalledWith(undefined);
      expect(setUserDraftMessage).toHaveBeenCalledWith('');
      expect(setReplyingTo).not.toHaveBeenCalled();
    });
  });

  describe('grantAccessAction', () => {
    const keys = {
      username: 'alice',
      userId: 'alice-id',
      privateKey: 'alice-private',
      publicKey: 'alice-public',
      serverPublicKey: 'server-public',
      sessionId: 'alice-session',
    };
    let socket: Socket;

    beforeEach(() => {
      vi.resetAllMocks();
      vi.useFakeTimers();
      vi.stubGlobal('__socket', undefined);
      vi.stubGlobal('alert', vi.fn());
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      localStorage.clear();
      storeIdentityDirectories({
        currentUserId: keys.userId,
        userDirectory: { 'alice-id': 'alice', 'bob-id': 'bob' },
        roomDirectory: { 'room-id': 'room' },
      });
      vi.mocked(loadKeysAsync).mockResolvedValue(keys);
      vi.mocked(loadUserPublicKeyEntries).mockReturnValue({
        alice: { publicKey: 'alice-public' },
        bob: { publicKey: 'bob-public' },
      });
      vi.mocked(filterPubKeysForEncryption).mockReturnValue({
        bob: 'bob-public',
      });
      vi.mocked(encryptForAllUsers).mockResolvedValue('grant-ciphertext');
      vi.mocked(emitSignedMutation).mockResolvedValue();
      socket = {
        connected: true,
        disconnected: false,
        emit: vi.fn(),
        on: vi.fn(() => socket),
        off: vi.fn(() => socket),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    });

    const params = () => {
      const chatValues: Messages = {
        room: [{
          timestamp: 123,
          userId: 'alice-id',
          roomId: 'room-id',
          content: 'original plaintext',
        }],
      };
      return {
        username: 'alice',
        chatValues,
        blockedUsers: ['blocked-id'],
        setChatValues: vi.fn(),
        requestingUserId: 'bob-id',
        originalRoom: 'room',
        messageTimestamp: 123,
      };
    };

    it('only grants access to the current author’s message', async () => {
      const args = params();
      args.chatValues.room[0].userId = 'another-author';
      await grantAccessAction({ ...args, socket });
      expect(encryptForAllUsers).not.toHaveBeenCalled();
      expect(emitSignedMutation).not.toHaveBeenCalled();
    });

    it('reconnects before emitting the filtered, encrypted grant', async () => {
      socket.connected = false;
      socket.disconnected = true;
      vi.mocked(socket.connect).mockImplementation(() => {
        socket.connected = true;
        socket.disconnected = false;
      });
      const pending = grantAccessAction({ ...params(), socket });
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      await vi.advanceTimersByTimeAsync(100);

      expect(socket.connect).toHaveBeenCalledOnce();
      expect(filterPubKeysForEncryption).toHaveBeenCalledWith(
        expect.any(Object),
        { room: 'room', blockedUsers: ['blocked-id'] },
      );
      expect(encryptForAllUsers).toHaveBeenCalledWith(
        'original plaintext',
        { bob: 'bob-public' },
        'alice-public',
      );
      expect(emitSignedMutation).toHaveBeenCalledWith(socket, {
        event: SOCKET_EVENTS.CLIENT_GRANT_ACCESS,
        payload: {
          requestingUserId: 'bob-id',
          originalRoom: 'room',
          originalRoomId: 'room-id',
          messageTimestamp: 123,
          encryptedMessage: 'grant-ciphertext',
          sessionId: 'alice-session',
        },
        userId: 'alice-id',
        sessionId: 'alice-session',
        claims: {
          requestingUserId: 'bob-id',
          originalRoomId: 'room-id',
          messageTimestamp: 123,
          encryptedMessage: 'grant-ciphertext',
        },
      });
    });

    it('waits for the connection listener when the socket drops during encryption', async () => {
      let onConnect: (() => void) | undefined;
      const socketWithOnce = Object.assign(socket, {
        once: vi.fn((_event: string, handler: () => void) => {
          onConnect = handler;
        }),
      });
      vi.mocked(encryptForAllUsers).mockImplementation(async () => {
        socket.connected = false;
        return 'grant-ciphertext';
      });
      const pending = grantAccessAction({ ...params(), socket: socketWithOnce });
      await vi.advanceTimersByTimeAsync(0);
      expect(socketWithOnce.once).toHaveBeenCalledWith(
        'connect',
        expect.any(Function),
      );
      expect(emitSignedMutation).not.toHaveBeenCalled();
      socket.connected = true;
      onConnect?.();
      await pending;
      await vi.advanceTimersByTimeAsync(100);
      expect(emitSignedMutation).toHaveBeenCalledOnce();
    });

    it('reports a timeout if the connection does not return after encryption', async () => {
      const socketWithOnce = Object.assign(socket, { once: vi.fn() });
      vi.mocked(encryptForAllUsers).mockImplementation(async () => {
        socket.connected = false;
        return 'grant-ciphertext';
      });
      const pending = grantAccessAction({ ...params(), socket: socketWithOnce });
      const rejection = expect(pending).rejects.toThrow('Socket connection timeout');
      await vi.advanceTimersByTimeAsync(5000);
      await rejection;
      expect(window.alert).toHaveBeenCalledWith(
        'Socket is not connected. Please refresh the page.',
      );
      expect(emitSignedMutation).not.toHaveBeenCalled();
    });

    it('falls back to the newest version when the sender ciphertext fails', async () => {
      const args = params();
      args.chatValues.room[0] = {
        ...args.chatValues.room[0],
        content: '[Encrypted message]',
        encryptedFor: { 'alice-id': 'unreadable' },
        versions: [{
          version: 1,
          timestamp: 123,
          encryptedFor: { 'alice-id': 'version-ciphertext' },
        }],
      };
      vi.mocked(decryptMessageForUser)
        .mockRejectedValueOnce(new Error('unreadable'))
        .mockResolvedValueOnce('version plaintext');

      await grantAccessAction({ ...args, socket });
      await vi.advanceTimersByTimeAsync(100);
      expect(decryptMessageForUser).toHaveBeenNthCalledWith(
        2,
        'version-ciphertext',
        'alice-private',
      );
      expect(encryptForAllUsers).toHaveBeenCalledWith(
        'version plaintext',
        { bob: 'bob-public' },
        'alice-public',
      );
    });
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
