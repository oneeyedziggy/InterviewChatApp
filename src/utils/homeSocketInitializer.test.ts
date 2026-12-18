import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCKET_EVENTS } from '../constants';
import { storeIdentityDirectories, getUserIdByUsername, getRoomNameByRoomId } from './identityMap';
import { renameRegularRoom, deleteRegularRoom } from './homeSocket/roomManagement';
import { initializeHomeSocket } from './homeSocketInitializer';
import { type Messages } from '../types/types';
import {
  createRoomCategory,
  moveRoomToCategory,
  refreshCategoryDirectories,
  renameRoomCategory,
} from './homeSocket/categoryOrganization';
import { createHomeSocketContext } from './homeSocket/handlers/context';
import { sha256Hex } from './crypto/sha256';
import { goJsonStringify } from './homeSocket/serverSignature';
import { verifyDetachedTextSignature } from './gpg';
import { mergeRoomsIntoList } from './homeSocket/roomKeys';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  loadKeysAsync: vi.fn(),
  storeUserPublicKeys: vi.fn(),
  loadUserPublicKeyEntries: vi.fn(),
  encryptForAllUsers: vi.fn(),
  updateEncryptedDirectoryEntry: vi.fn(),
  emitSignedMutation: vi.fn(),
  decryptMessageForUser: vi.fn(),
}));

vi.mock('./websocketClient', () => ({ default: mocks.connect }));
vi.mock('./gpg', () => ({
  ...mocks,
  filterPubKeysForEncryption: vi.fn((keys: Record<string, string>) => keys),
  decryptJsonForCurrentUser: vi.fn(),
  verifyDetachedTextSignature: vi.fn(),
}));
vi.mock('./socketAuth', () => ({
  emitSignedMutation: mocks.emitSignedMutation,
}));
vi.mock('./userSettings', () => ({ getBlockedUsers: () => [] }));

describe('home socket bootstrap', () => {
  const roomId = '204506a5-3504-49fc-b0c1-c2d8ea66cfbc';
  let listeners: Map<string, (...args: any[]) => any>;
  let socket: any;
  let args: Parameters<typeof initializeHomeSocket>[0];
  let peerKeys: Record<string, { publicKey: string }>;

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    localStorage.setItem('chat_server_signature_strict', '0');
    listeners = new Map();
    socket = {
      connected: true,
      id: 'socket-a',
      disconnect: vi.fn(),
      emit: vi.fn(),
      request: vi.fn(),
      on: vi.fn((event, handler) => listeners.set(event, handler)),
      off: vi.fn(),
    };
    peerKeys = {
      'user-a': { publicKey: 'alice-key' },
      'user-b': { publicKey: 'bob-key' },
    };
    mocks.connect.mockReturnValue(socket);
    mocks.loadKeysAsync.mockResolvedValue({
      username: 'alice',
      userId: 'user-a',
      publicKey: 'alice-key',
      privateKey: 'alice-private',
      sessionId: 'session-a',
    });
    mocks.loadUserPublicKeyEntries.mockImplementation(() => peerKeys);
    mocks.storeUserPublicKeys.mockImplementation((next) => {
      peerKeys = next;
    });
    mocks.encryptForAllUsers.mockResolvedValue('encrypted-name');
    mocks.updateEncryptedDirectoryEntry.mockResolvedValue('refreshed-name');
    mocks.emitSignedMutation.mockResolvedValue(undefined);
    storeIdentityDirectories({
      userDirectory: { 'user-a': 'alice' },
      currentUserId: 'user-a',
      roomDirectory: { [roomId]: 'general' },
    });
    const noop = vi.fn();
    args = {
      authToken: 'session-a',
      username: 'alice',
      setAuthToken: noop,
      setChatValues: noop,
      setUserList: noop,
      setLoggedInUsers: noop,
      setActiveUsers: noop,
      setRoomList: noop,
      setLeftRooms: noop,
      setCurrentRoom: noop,
      setRoomNotifications: noop,
      setUserLastSeen: noop,
      setUserJoinOrder: noop,
      setRoomMembers: noop,
      setActiveJoinRequests: noop,
      getSocket: () => undefined,
      getLeftRooms: () => new Set(),
      getChatValues: () => ({ general: [] }),
      getRoomNotifications: () => ({}),
      getHiddenDmUnreadBaseline: () => ({}),
      getCurrentRoom: () => 'general',
      getRoomList: () => ['general'],
      setHiddenDmUnreadBaseline: noop,
      setSocket: noop,
    };
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete (window as any).__socket;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('bootstraps using the stored user id rather than a stale local mapping', async () => {
    storeIdentityDirectories({ userDirectory: { 'stale-id': 'alice' } });
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.CONNECT)!();

    expect(mocks.emitSignedMutation).toHaveBeenCalledWith(
      socket,
      expect.objectContaining({
        event: SOCKET_EVENTS.CLIENT_SEND_PUBLIC_KEY,
        userId: 'user-a',
        payload: expect.objectContaining({ fromUserId: 'user-a' }),
      }),
    );
    expect(socket.emit).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_REQUEST_INITIAL_DATA,
      expect.objectContaining({ userId: 'user-a', sessionId: 'session-a' }),
    );
    // The scoped identity directory is ambiguity-safe: two userIds mapping to
    // the same display name ('stale-id' seeded above and 'user-a' written by
    // the connect handler) intentionally resolves to undefined rather than
    // guessing. The bootstrap must rely on the authoritative stored userId.
    expect(getUserIdByUsername('alice')).toBeUndefined();
    dispose();
  });

  it('shares encrypted names when an already-known peer reconnects', async () => {
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.SERVER_PUBLIC_KEY_RECEIVED)!({
      fromUserId: 'user-b',
      publicKey: 'bob-key',
    });

    expect(mocks.emitSignedMutation).toHaveBeenCalledWith(
      socket,
      expect.objectContaining({
        event: SOCKET_EVENTS.CLIENT_IDENTITY_DIRECTORY_REFRESH,
        payload: expect.objectContaining({
          refreshedForUserIds: ['user-b'],
          roomNameCiphertexts: { [roomId]: 'encrypted-name' },
        }),
      }),
    );
    dispose();
  });

  it('stores incoming peer keys before submitting the initial name refresh', async () => {
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
      currentUserId: 'user-a',
      userPubKeys: peerKeys,
      rooms: [roomId],
      users: ['user-a', 'user-b'],
      loggedInUsers: ['user-a', 'user-b'],
      activeUsers: [],
    });

    expect(mocks.storeUserPublicKeys).toHaveBeenCalled();
    expect(mocks.emitSignedMutation).toHaveBeenCalled();
    expect(mocks.storeUserPublicKeys.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.emitSignedMutation.mock.invocationCallOrder[0],
    );
    dispose();
  });

  it('keeps presence identities when names are resolved or refreshed', async () => {
    storeIdentityDirectories({
      userDirectory: { 'user-a': 'alice', 'user-b': 'bob' },
    });
    args.setLoggedInUsers = vi.fn();
    args.setActiveUsers = vi.fn();
    const ctx = createHomeSocketContext(args, socket);

    ctx.applyPresence(['user-a', 'user-b'], []);
    ctx.refreshDisplayedUserLists();

    expect(args.setLoggedInUsers).toHaveBeenCalledOnce();
    expect(args.setLoggedInUsers).toHaveBeenCalledWith(['user-a', 'user-b']);
    expect(args.setActiveUsers).toHaveBeenCalledOnce();
    expect(args.setActiveUsers).toHaveBeenCalledWith([]);
  });

  it('keeps an empty server unselected until NEW_ROOM confirms its default room', async () => {
    const newRoomId = 'bootstrap-confirmed-room';
    let currentRoom = 'general';
    let roomList = ['general'];
    let chatValues: Messages = {};
    args.getCurrentRoom = () => currentRoom;
    args.getRoomList = () => roomList;
    args.getChatValues = () => chatValues;
    args.setCurrentRoom = vi.fn((next) => {
      currentRoom = typeof next === 'function' ? next(currentRoom) : next;
    });
    args.setRoomList = vi.fn((next) => {
      roomList = typeof next === 'function' ? next(roomList) : next;
    });
    args.setChatValues = vi.fn((next) => {
      chatValues = typeof next === 'function' ? next(chatValues) : next;
    });
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
      currentUserId: 'user-a',
      rooms: [],
      messages: {},
      organization: {
        defaultCategoryId: 'default',
        revision: 2,
        categories: [{ id: 'default', roomIds: [], directoryUpdatedAt: 0 }],
      },
    });

    expect(currentRoom).toBe('');
    expect(roomList).toEqual([]);
    expect(
      mocks.emitSignedMutation.mock.calls.filter(
        ([, mutation]) => mutation.event === SOCKET_EVENTS.CLIENT_NEW_ROOM,
      ),
    ).toHaveLength(1);
    const bootstrap = mocks.emitSignedMutation.mock.calls.find(
      ([, mutation]) => mutation.event === SOCKET_EVENTS.CLIENT_NEW_ROOM,
    )![1];
    expect(bootstrap.payload).not.toHaveProperty('categoryRevision');
    expect(socket.emit).not.toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_REQUEST_ROOM_DATA,
      expect.anything(),
    );

    mocks.decryptMessageForUser.mockResolvedValue('general');
    await listeners.get(SOCKET_EVENTS.SERVER_NEW_ROOM)!({
      rooms: [newRoomId],
      roomNameCiphertexts: { [newRoomId]: 'encrypted-general' },
      messages: { [newRoomId]: [] },
    });

    expect(currentRoom).toBe('general');
    expect(roomList).toEqual(['general']);
    expect(chatValues).toEqual({ general: [] });
    expect(socket.emit).not.toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_REQUEST_ROOM_DATA,
      expect.anything(),
    );
    dispose();
  });

  it('reconciles organization events without changing room, messages, or unread state', async () => {
    args.setCurrentRoom = vi.fn();
    args.setChatValues = vi.fn();
    args.setRoomNotifications = vi.fn();
    const updates = vi.fn();
    args.setRoomOrganization = updates;
    mocks.decryptMessageForUser.mockResolvedValue('Team');
    const dispose = await initializeHomeSocket(args);
    const organization = {
      defaultCategoryId: 'default',
      revision: 2,
      categories: [
        { id: 'default', roomIds: [], directoryUpdatedAt: 0 },
        { id: 'custom', roomIds: [roomId], labelCiphertext: 'ciphertext', directoryUpdatedAt: 1 },
      ],
    };
    const handler = listeners.get(SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION)!;
    await handler({ organization });
    expect(updates).toHaveBeenCalledOnce();
    expect(updates.mock.calls[0][0].categories[1].label).toBe('Team');
    expect(mocks.decryptMessageForUser).toHaveBeenCalledWith(
      'ciphertext', 'alice-private', { suppressErrorLog: true },
    );
    await handler({ organization: { ...organization, revision: 1 } });
    expect(updates).toHaveBeenCalledOnce();
    expect(args.setCurrentRoom).not.toHaveBeenCalled();
    expect(args.setChatValues).not.toHaveBeenCalled();
    expect(args.setRoomNotifications).not.toHaveBeenCalled();
    dispose();
  });

  it('does not recreate general after it has been renamed to another regular room', async () => {
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
      currentUserId: 'user-a',
      rooms: ['renamed-room'],
      messages: {},
    });
    expect(mocks.emitSignedMutation.mock.calls.filter(
      ([, mutation]) => mutation.event === SOCKET_EVENTS.CLIENT_NEW_ROOM,
    )).toHaveLength(0);
    dispose();
  });

  it('resolves opaque room entries when names become available and avoids duplicates on access grants', async () => {
    expect(mergeRoomsIntoList([roomId], [])).toEqual(['general']);
    args.getRoomList = () => [roomId];
    args.setRoomList = vi.fn();
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.SERVER_MESSAGE)!({
      accessGrant: { originalRoom: 'general', messageTimestamp: 1 },
      messages: { [roomId]: [] },
    });

    const update = vi.mocked(args.setRoomList).mock.calls[0][0];
    expect(typeof update).toBe('function');
    if (typeof update === 'function') expect(update([roomId])).toEqual(['general']);
    dispose();
  });

  it('preserves room state when decrypted names replace opaque IDs', () => {
    args.getCurrentRoom = () => roomId;
    args.setCurrentRoom = vi.fn();
    args.setChatValues = vi.fn();
    args.setRoomNotifications = vi.fn();
    args.setHiddenDmUnreadBaseline = vi.fn();
    args.setLeftRooms = vi.fn();
    args.setRoomMembers = vi.fn();
    const ctx = createHomeSocketContext(args, socket);
    ctx.reconcileRoomsWithResolvedNames('test');
    expect(args.setCurrentRoom).toHaveBeenCalledWith('general');
    const message = { id: 'm', timestamp: 1, userId: 'user-a', roomId, content: 'hello' };
    const chatUpdate = vi.mocked(args.setChatValues).mock.calls[0][0];
    if (typeof chatUpdate !== 'function') throw new Error('Expected chat state updater');
    expect(chatUpdate({ [roomId]: [message], general: [message] })).toEqual({ general: [message] });
    const unreadUpdate = vi.mocked(args.setRoomNotifications).mock.calls[0][0];
    if (typeof unreadUpdate !== 'function') throw new Error('Expected unread state updater');
    expect(unreadUpdate({ [roomId]: 2, general: 1 })).toEqual({ general: 2 });
    const hiddenUpdate = vi.mocked(args.setLeftRooms).mock.calls[0][0];
    if (typeof hiddenUpdate !== 'function') throw new Error('Expected hidden room updater');
    expect(hiddenUpdate(new Set([roomId]))).toEqual(new Set(['general']));
    const membersUpdate = vi.mocked(args.setRoomMembers).mock.calls[0][0];
    if (typeof membersUpdate !== 'function') throw new Error('Expected member state updater');
    expect(membersUpdate({ [roomId]: new Set(['alice']), general: new Set(['bob']) }))
      .toEqual({ general: new Set(['alice', 'bob']) });
  });

  it('does not switch rooms while a resolved current-room update is pending', async () => {
    args.getCurrentRoom = () => roomId;
    args.getRoomList = () => [roomId];
    args.setCurrentRoom = vi.fn();
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.SERVER_NEW_ROOM)!({ rooms: [roomId] });
    await listeners.get(SOCKET_EVENTS.SERVER_MESSAGE)!({ messages: { [roomId]: [] } });
    expect(args.setCurrentRoom).not.toHaveBeenCalled();
    dispose();
  });

  it('rejects unsigned and tampered organization updates in strict mode', async () => {
    localStorage.removeItem('chat_server_signature_strict');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.loadKeysAsync.mockResolvedValue({
      username: 'alice', userId: 'user-a', publicKey: 'alice-key',
      privateKey: 'alice-private', sessionId: 'session-a', serverPublicKey: 'server-key',
    });
    vi.mocked(verifyDetachedTextSignature).mockResolvedValue(true);
    args.setRoomOrganization = vi.fn();
    const dispose = await initializeHomeSocket(args);
    const organization = {
      defaultCategoryId: 'default', revision: 1,
      categories: [{ id: 'default', roomIds: [], directoryUpdatedAt: 0 }],
    };
    const handler = listeners.get(SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION)!;
    await handler({ organization });
    expect(args.setRoomOrganization).not.toHaveBeenCalled();
    const serverAuth = {
      version: 'v1', event: SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION,
      timestamp: 123, nonce: 'n', signature: 'sig',
      payloadHash: await sha256Hex(goJsonStringify({ organization })),
    };
    await handler({ organization: { ...organization, revision: 2 }, serverAuth });
    expect(args.setRoomOrganization).not.toHaveBeenCalled();
    await handler({ organization, serverAuth });
    expect(args.setRoomOrganization).toHaveBeenCalledOnce();
    dispose();
  });

  it('waits for verified category results and surfaces rejected requests', async () => {
    socket.request.mockResolvedValueOnce({
        outcome: { success: true },
        result: { action: SOCKET_EVENTS.CLIENT_CATEGORY_CREATE, success: true, categoryId: 'assigned' },
    }).mockResolvedValueOnce({
      outcome: { success: false, code: 'stale_revision', message: 'Changed' },
    });

    await expect(createRoomCategory(socket, 'Team', 3)).resolves.toBe('assigned');
    expect(socket.request).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_CATEGORY_CREATE,
      expect.objectContaining({ labelCiphertext: 'encrypted-name', revision: 3 }),
    );
    await expect(moveRoomToCategory(socket, roomId, 'assigned', 3))
      .rejects.toMatchObject({ message: 'Changed', code: 'stale_revision' });
  });

  it('does not publish an old socket organization after disposal', async () => {
    let finish!: (label: string) => void;
    mocks.decryptMessageForUser.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    args.setRoomOrganization = vi.fn();
    const dispose = await initializeHomeSocket(args);
    const pending = listeners.get(SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION)!({
      organization: {
        defaultCategoryId: 'default', revision: 1,
        categories: [
          { id: 'default', roomIds: [], directoryUpdatedAt: 0 },
          { id: 'custom', roomIds: [], labelCiphertext: 'ciphertext', directoryUpdatedAt: 1 },
        ],
      },
    });
    await vi.waitFor(() => expect(mocks.decryptMessageForUser).toHaveBeenCalledOnce());
    dispose();
    finish('Team');
    await pending;
    expect(args.setRoomOrganization).not.toHaveBeenCalled();
  });

  it('refreshes encrypted labels for a new recipient and retries a stale revision', async () => {
    const ctx = createHomeSocketContext(args, socket);
    ctx.session.organization = {
      defaultCategoryId: 'default',
      revision: 4,
      categories: [
        { id: 'default', roomIds: [], directoryUpdatedAt: 0 },
        { id: 'custom', roomIds: [roomId], label: 'Team', labelCiphertext: 'old', directoryUpdatedAt: 5 },
      ],
    };
    socket.request.mockImplementationOnce(async () => {
      ctx.session.organization!.revision = 5;
      return { outcome: { success: false, code: 'stale_revision' } };
    }).mockResolvedValueOnce({
      outcome: { success: true },
      result: { action: SOCKET_EVENTS.CLIENT_CATEGORY_REFRESH, success: true },
    });
    await refreshCategoryDirectories(ctx, peerKeys);
    expect(mocks.updateEncryptedDirectoryEntry).toHaveBeenCalledWith(
      'old', 'alice-private', { 'user-a': 'alice-key', 'user-b': 'bob-key' },
    );
    expect(socket.request).toHaveBeenNthCalledWith(
      1, SOCKET_EVENTS.CLIENT_CATEGORY_REFRESH,
      expect.objectContaining({ categoryId: 'custom', revision: 4, directoryUpdatedAt: 5 }),
    );
    expect(socket.request).toHaveBeenNthCalledWith(
      2, SOCKET_EVENTS.CLIENT_CATEGORY_REFRESH,
      expect.objectContaining({ categoryId: 'custom', revision: 5 }),
    );
  });

  it('does not publish an unchanged category envelope', async () => {
    const ctx = createHomeSocketContext(args, socket);
    ctx.session.organization = {
      defaultCategoryId: 'default', revision: 1,
      categories: [{ id: 'default', roomIds: [], label: 'Team', labelCiphertext: 'old', directoryUpdatedAt: 1 }],
    };
    mocks.updateEncryptedDirectoryEntry.mockResolvedValue('old');
    await refreshCategoryDirectories(ctx, peerKeys);
    expect(socket.request).not.toHaveBeenCalled();
  });

  it('preserves the existing encrypted entry when renaming a category', async () => {
    socket.request.mockResolvedValue({
      outcome: { success: true },
      result: { action: SOCKET_EVENTS.CLIENT_CATEGORY_RENAME, success: true },
    });
    await renameRoomCategory(socket, {
      id: 'custom', roomIds: [], label: 'Team', labelCiphertext: 'old', directoryUpdatedAt: 5,
    }, 'Renamed', 4);
    expect(mocks.updateEncryptedDirectoryEntry).toHaveBeenCalledWith(
      'old', 'alice-private', { 'user-a': 'alice-key', 'user-b': 'bob-key' }, 'Renamed',
    );
    expect(socket.request).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_CATEGORY_RENAME,
      expect.objectContaining({ categoryId: 'custom', labelCiphertext: 'refreshed-name', revision: 4 }),
    );
  });

  it.each([
    { label: 'normal named room', incomingId: roomId, selectedRoom: 'general' },
    {
      label: 'opaque room before metadata resolves',
      incomingId: 'opaque-server-room',
      selectedRoom: 'opaque-server-room',
    },
  ])(
    'requests the selected $label without waiting for React refs',
    async ({ incomingId, selectedRoom }) => {
      args.getCurrentRoom = () => 'previous-tenant-room';
      args.setCurrentRoom = vi.fn();
      const dispose = await initializeHomeSocket(args);
      await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
        currentUserId: 'user-a',
        rooms: [incomingId],
        messages: {},
      });

      expect(args.setCurrentRoom).toHaveBeenCalledWith(selectedRoom);
      expect(socket.emit).toHaveBeenCalledWith(
        SOCKET_EVENTS.CLIENT_REQUEST_ROOM_DATA,
        {
          username: 'alice',
          userId: 'user-a',
          sessionId: 'session-a',
          room: selectedRoom,
          roomId: incomingId,
        },
      );
      dispose();
    },
  );

  it('preserves the current non-default named room from the incoming server list', async () => {
    const selectedRoomId = 'current-server-project-room';
    storeIdentityDirectories({
      roomDirectory: { [selectedRoomId]: 'project' },
    });
    args.getCurrentRoom = () => 'project';
    args.setCurrentRoom = vi.fn();
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
      currentUserId: 'user-a',
      rooms: [roomId, selectedRoomId],
      messages: {},
    });

    expect(args.setCurrentRoom).not.toHaveBeenCalled();
    expect(socket.emit).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_REQUEST_ROOM_DATA,
      expect.objectContaining({ room: 'project', roomId: selectedRoomId }),
    );
    dispose();
  });

  it('matches a selected name against incoming IDs despite a stale reverse mapping', async () => {
    storeIdentityDirectories({
      roomDirectory: { 'other-tenant-general': 'general' },
    });
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
      currentUserId: 'user-a',
      rooms: [roomId],
      messages: {},
    });

    expect(socket.emit).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_REQUEST_ROOM_DATA,
      expect.objectContaining({ room: 'general', roomId }),
    );
    expect(socket.emit).not.toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_REQUEST_ROOM_DATA,
      expect.objectContaining({ roomId: 'other-tenant-general' }),
    );
    dispose();
  });

  it('registers every server event handler and disposes its listeners', async () => {
    const dispose = await initializeHomeSocket(args);
    const requiredEvents = [
      SOCKET_EVENTS.SERVER_ACTION_RESULT,
      SOCKET_EVENTS.INITIAL_DATA,
      SOCKET_EVENTS.SERVER_MESSAGE,
      SOCKET_EVENTS.SERVER_NEW_ROOM,
      SOCKET_EVENTS.SERVER_ROOM_UPDATED,
      SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION,
      SOCKET_EVENTS.SERVER_IDENTITY_DIRECTORY_REFRESH,
      SOCKET_EVENTS.SERVER_USER_LIST_UPDATE,
      SOCKET_EVENTS.SERVER_JOIN_REQUEST,
      SOCKET_EVENTS.SERVER_JOIN_APPROVED,
      SOCKET_EVENTS.SERVER_JOIN_DENIED,
      SOCKET_EVENTS.SERVER_ACCESS_REQUEST,
      SOCKET_EVENTS.SERVER_ACCESS_DENIED,
      SOCKET_EVENTS.SERVER_VOTE_UPDATE,
      SOCKET_EVENTS.SERVER_PUBLIC_KEY_RECEIVED,
    ];
    expect(Array.from(listeners.keys())).toEqual(
      expect.arrayContaining(requiredEvents),
    );

    const registeredCount = listeners.size;
    dispose();
    expect(socket.off).toHaveBeenCalledTimes(registeredCount);
    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect((window as any).__socket).toBeUndefined();
  });

  it('applies join ordering from initial data and subsequent presence updates', async () => {
    args.setUserJoinOrder = vi.fn();
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.INITIAL_DATA)!({
      currentUserId: 'user-a',
      rooms: [roomId],
      messages: {},
      userJoinOrder: ['user-b', 'user-a'],
    });
    expect(args.setUserJoinOrder).toHaveBeenLastCalledWith(['user-b', 'user-a']);
    await listeners.get(SOCKET_EVENTS.SERVER_USER_LIST_UPDATE)!({
      loggedInUsers: ['user-a', 'user-b'],
      activeUsers: [],
      userJoinOrder: ['user-b', 'user-a', 'user-c'],
    });
    expect(args.setUserJoinOrder).toHaveBeenLastCalledWith(['user-b', 'user-a', 'user-c']);
    dispose();
  });

  it('requests encrypted room renames and refuses unconfirmed or DM deletion', async () => {
    socket.request.mockResolvedValue({
      outcome: { success: true },
      result: { action: SOCKET_EVENTS.CLIENT_ROOM_RENAME, success: true },
    });
    await renameRegularRoom(socket, 'general', '新しい部屋');
    expect(socket.request).toHaveBeenCalledWith(SOCKET_EVENTS.CLIENT_ROOM_RENAME,
      expect.objectContaining({ roomId, roomNameCiphertext: 'encrypted-name', roomNameHash: await sha256Hex('新しい部屋') }));
    socket.request.mockResolvedValue({ outcome: { success: true } });
    await expect(deleteRegularRoom(socket, 'general', 1)).rejects.toThrow('confirm');
    await expect(deleteRegularRoom(socket, '@dmid:a|b', 1)).rejects.toThrow('Direct messages');
  });

  it('moves room state on rename and removes it on shared deletion without changing message IDs', async () => {
    let rooms = ['general', 'other'];
    let messages: Messages = { general: [{ id: 'stable', roomId, userId: 'user-a', timestamp: 1, content: 'history' }] };
    let current = 'general';
    let hidden = new Set(['general']);
    args.getRoomList = () => rooms;
    args.getCurrentRoom = () => current;
    args.getLeftRooms = () => hidden;
    args.setRoomList = vi.fn(update => { rooms = typeof update === 'function' ? update(rooms) : update; });
    args.setChatValues = vi.fn(update => { messages = typeof update === 'function' ? update(messages) : update; });
    args.setCurrentRoom = vi.fn(update => { current = typeof update === 'function' ? update(current) : update; });
    args.setLeftRooms = vi.fn(update => { hidden = typeof update === 'function' ? update(hidden) : update; });
    mocks.decryptMessageForUser.mockResolvedValue('Renamed');
    const dispose = await initializeHomeSocket(args);
    await listeners.get(SOCKET_EVENTS.SERVER_ROOM_UPDATED)!({
      roomId, deleted: false, roomNameCiphertexts: { [roomId]: 'encrypted' }, roomDirectoryUpdatedAt: { [roomId]: 2 },
    });
    expect(rooms).toEqual(['Renamed', 'other']);
    expect(messages.Renamed[0].id).toBe('stable');
    expect(messages.general).toBeUndefined();
    expect(current).toBe('Renamed');
    expect(hidden.has('Renamed')).toBe(true);
    await listeners.get(SOCKET_EVENTS.SERVER_ROOM_UPDATED)!({ roomId, deleted: true });
    expect(rooms).toEqual(['other']);
    expect(messages.Renamed).toBeUndefined();
    expect(current).toBe('other');
    expect(hidden.size).toBe(0);
    expect(getRoomNameByRoomId(roomId)).toBeUndefined();
    dispose();
  });
});
