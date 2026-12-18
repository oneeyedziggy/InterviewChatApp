import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomePageState } from '../../contexts/home/homePageTypes';
import { SOCKET_EVENTS } from '../../constants';
import { useHomePageActions } from './useHomePageActions';
import { createRoomCategory, renameRoomCategory } from '../../utils/homeSocket/categoryOrganization';
import { renameRegularRoom } from '../../utils/homeSocket/roomManagement';
import { setOwnershipSnapshot } from '../../utils/ownership';
import * as inPageDialog from '../../utils/inPageDialog';

const mocks = vi.hoisted(() => ({
  loadKeysAsync: vi.fn(),
  loadUserPublicKeyEntries: vi.fn(),
  filterPubKeysForEncryption: vi.fn(),
  encryptForAllUsers: vi.fn(),
  getUserIdByUsername: vi.fn(),
  requireUserIdByUsername: vi.fn(),
  emitSignedMutation: vi.fn(),
}));

vi.mock('../../utils/gpg', () => ({
  ...mocks,
  decryptSharedAccountPackageForRecipient: vi.fn(),
  encryptSharedAccountPackageForRecipient: vi.fn(),
  importSharedAccountPackage: vi.fn(),
  loadStoredKeyMetadataForUser: vi.fn(),
  redirectToLogout: vi.fn(),
  unlockStoredPrivateKeyForUser: vi.fn(),
}));
vi.mock('../../utils/identityMap', () => ({
  getUserIdByUsername: mocks.getUserIdByUsername,
  requireUserIdByUsername: mocks.requireUserIdByUsername,
  getUsernameByUserId: vi.fn(),
  getRoomIdByName: vi.fn(() => 'room-id'),
  getRoomNameByRoomId: vi.fn(),
  requireRoomIdByName: vi.fn(),
  getCurrentUserId: () => localStorage.getItem('gpg_user_id') || undefined,
  requireCurrentUserId: () => {
    const id = localStorage.getItem('gpg_user_id');
    if (!id) throw new Error('Missing authoritative account userId');
    return id;
  },
}));
vi.mock('../../utils/socketAuth', () => ({
  emitSignedMutation: mocks.emitSignedMutation,
}));
vi.mock('../../utils/homeActions', () => ({
  doSendAction: vi.fn(),
  grantAccessAction: vi.fn(),
  requestAccessAction: vi.fn(),
  selectVersionAction: vi.fn(),
}));

describe('useHomePageActions makeNewRoom', () => {
  const keys = {
    userId: 'authoritative-user',
    sessionId: 'stored-session',
    privateKey: 'private-key',
    publicKey: 'public-key',
  };
  let state: HomePageState;
  let socket: { connected: boolean; emit: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn> };
  let alertMock: ReturnType<typeof vi.fn>;
  let digestMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    socket = { connected: true, emit: vi.fn(), request: vi.fn().mockResolvedValue({
      outcome: { success: true }, result: { action: 'newRoom', success: true },
    }) };
    state = {
      username: 'alice',
      authToken: 'active-session',
      newRoomName: '  New Room  ',
      roomList: ['general'],
      blockedUsers: ['blocked-user'],
      setBlockedUsersState: vi.fn(),
      getSocket: vi.fn(() => socket),
      setNewRoomName: vi.fn(),
    } as unknown as HomePageState;
    alertMock = vi.fn();
    digestMock = vi.fn().mockResolvedValue(new Uint8Array([1, 2]).buffer);
    vi.stubGlobal('alert', alertMock);
    vi.stubGlobal('crypto', { subtle: { digest: digestMock } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.loadKeysAsync.mockResolvedValue({ ...keys });
    mocks.getUserIdByUsername.mockReturnValue('mapped-user');
    mocks.loadUserPublicKeyEntries.mockReturnValue({});
    mocks.filterPubKeysForEncryption.mockReturnValue({});
    mocks.encryptForAllUsers.mockResolvedValue('encrypted-room-name');
    mocks.emitSignedMutation.mockResolvedValue(undefined);
  });

  afterEach(() => {
    setOwnershipSnapshot({ serverOwners: [], roomOwners: {} });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('rejects a protected owner block at the action boundary', () => {
    state.currentRoom = 'general';
    mocks.getUserIdByUsername.mockReturnValue('owner');
    setOwnershipSnapshot({ serverOwners: ['owner'], roomOwners: {} });
    const show = vi.spyOn(inPageDialog, 'showInPageAlert').mockImplementation(() => {});
    useHomePageActions(state).handleBlockUser('owner');
    expect(show).toHaveBeenCalledWith(
      'This owner is protected from blocking in this scope.',
    );
    expect(localStorage.getItem('gpg_user_public_keys')).toBeNull();
    expect(state.setBlockedUsersState).not.toHaveBeenCalled();
  });

  const expectFailure = () => {
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(alertMock.mock.calls[0][0]).toMatch(/please/i);
    expect(alertMock.mock.calls[0][0]).not.toMatch(
      /private|public|key|identity|encrypt|sign|socket|internal/i,
    );
    expect(state.setNewRoomName).not.toHaveBeenCalled();
    expect(mocks.requireUserIdByUsername).not.toHaveBeenCalled();
  };

  it('rejects overlong room/category changes even when their forms are bypassed', async () => {
    const label = '😀'.repeat(101);
    state.newRoomName = label;
    await expect(useHomePageActions(state).makeNewRoom(undefined, {
      categoryId: 'default', revision: 0,
    })).rejects.toThrow('100 characters');
    const connection = state.getSocket()!;
    await expect(renameRegularRoom(connection, 'general', label)).rejects.toThrow('100 characters');
    await expect(createRoomCategory(connection, label, 0)).rejects.toThrow('100 characters');
    await expect(renameRoomCategory(connection, {
      id: 'default', label: 'Rooms', directoryUpdatedAt: 0, roomIds: [],
    }, label, 0)).rejects.toThrow('100 characters');
    expect(mocks.loadKeysAsync).not.toHaveBeenCalled();
    expect(socket.request).not.toHaveBeenCalled();
    expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
  });

  it.each(['absent', 'disconnected'])(
    'reports an %s connection',
    async (kind) => {
      if (kind === 'absent') {
        state.getSocket = () => undefined;
      } else {
        socket.connected = false;
      }
      await useHomePageActions(state).makeNewRoom();
      expectFailure();
      expect(alertMock).toHaveBeenCalledWith(
        expect.stringMatching(/reconnect/i),
      );
      expect(mocks.loadKeysAsync).not.toHaveBeenCalled();
      expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
    },
  );

  it.each(['empty name', 'duplicate name', 'missing username'])(
    'reports %s without submitting',
    async (kind) => {
      if (kind === 'empty name') state.newRoomName = '   ';
      if (kind === 'duplicate name') state.newRoomName = '  GENERAL  ';
      if (kind === 'missing username') state.username = '';
      await useHomePageActions(state).makeNewRoom();
      expectFailure();
      expect(mocks.loadKeysAsync).not.toHaveBeenCalled();
      expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
    },
  );

  it.each(['keys', 'session', 'privateKey', 'publicKey', 'identity'])(
    'reports missing %s and preserves the draft',
    async (missing) => {
      const incompleteKeys = { ...keys };
      if (missing === 'session') {
        state.authToken = '';
        incompleteKeys.sessionId = '';
      } else if (missing === 'identity') {
        incompleteKeys.userId = '';
        mocks.getUserIdByUsername.mockReturnValue(undefined);
      } else if (missing === 'privateKey' || missing === 'publicKey') {
        incompleteKeys[missing] = '';
      }
      mocks.loadKeysAsync.mockResolvedValue(
        missing === 'keys' ? null : incompleteKeys,
      );
      await useHomePageActions(state).makeNewRoom();
      expectFailure();
      expect(mocks.encryptForAllUsers).not.toHaveBeenCalled();
      expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
    },
  );

  it.each([
    'key loading',
    'identity lookup',
    'public key loading',
    'filtering',
    'encryption',
    'hashing',
    'signing',
  ])('catches thrown %s errors with generic feedback', async (stage) => {
    const actions = useHomePageActions(state);
    const error = new Error('internal security details');
    if (stage === 'key loading') mocks.loadKeysAsync.mockRejectedValue(error);
    if (stage === 'identity lookup') {
      mocks.loadKeysAsync.mockResolvedValue({ ...keys, userId: '' });
      mocks.getUserIdByUsername.mockImplementation(() => {
        throw error;
      });
    }
    if (stage === 'public key loading') {
      mocks.loadUserPublicKeyEntries.mockImplementation(() => {
        throw error;
      });
    }
    if (stage === 'filtering') {
      mocks.filterPubKeysForEncryption.mockImplementation(() => {
        throw error;
      });
    }
    if (stage === 'encryption')
      mocks.encryptForAllUsers.mockRejectedValue(error);
    if (stage === 'hashing') digestMock.mockRejectedValue(error);
    if (stage === 'signing') mocks.emitSignedMutation.mockRejectedValue(error);
    await expect(actions.makeNewRoom()).resolves.toBeUndefined();
    expectFailure();
    if (stage !== 'signing')
      expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
  });

  it('preserves the draft if the connection drops during preparation', async () => {
    mocks.encryptForAllUsers.mockImplementation(async () => {
      socket.connected = false;
      return 'encrypted-room-name';
    });
    await useHomePageActions(state).makeNewRoom();
    expectFailure();
    expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
  });

  it('binds the selected category and revision to the room creation', async () => {
    await useHomePageActions(state).makeNewRoom({
      moduleId: 'text@1',
      moduleDigest: 'a'.repeat(64),
    }, {
      categoryId: 'server-category',
      revision: 4,
    });
    expect(socket.request).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_NEW_ROOM,
      expect.objectContaining({
        categoryId: 'server-category',
        categoryRevision: 4,
        moduleId: 'text@1',
        moduleDigest: 'a'.repeat(64),
      }),
    );
    expect(state.setNewRoomName).toHaveBeenCalledWith('');
  });

  it('keeps the room draft when the server rejects category selection', async () => {
    socket.request.mockResolvedValue({ outcome: { success: false, message: 'Room organization changed; refresh and retry' } });
    await expect(useHomePageActions(state).makeNewRoom(undefined, {
      categoryId: 'server-category', revision: 4,
    })).rejects.toThrow('Room organization changed');
    expect(state.setNewRoomName).not.toHaveBeenCalled();
  });

  it('rejects Unicode-equivalent duplicate names even when bypassing the dialog', async () => {
    state.roomList = ['Café'];
    state.newRoomName = '  CAFE\u0301  ';
    await expect(useHomePageActions(state).makeNewRoom(undefined, {
      categoryId: 'server-category', revision: 4,
    })).rejects.toThrow('already exists');
    expect(socket.request).not.toHaveBeenCalled();
    expect(state.setNewRoomName).not.toHaveBeenCalled();
  });

  it('keeps the room draft when the verified creation result is missing', async () => {
    socket.request.mockResolvedValue({ outcome: { success: true } });
    await expect(useHomePageActions(state).makeNewRoom(undefined, {
      categoryId: 'server-category', revision: 4,
    })).rejects.toThrow('Missing verified room creation result');
    expect(state.setNewRoomName).not.toHaveBeenCalled();
  });

  it.each(['authoritative', 'existing mapping'])(
    'submits using the %s identity and clears only after submission',
    async (identity) => {
      state.authToken = '';
      if (identity === 'existing mapping') {
        mocks.loadKeysAsync.mockResolvedValue({ ...keys, userId: '' });
      }
      const actions = useHomePageActions(state);
      mocks.getUserIdByUsername.mockClear();
      mocks.emitSignedMutation.mockImplementation(async () => {
        expect(state.setNewRoomName).not.toHaveBeenCalled();
      });
      await actions.makeNewRoom();
      const userId = identity === 'authoritative' ? keys.userId : 'mapped-user';
      expect(mocks.emitSignedMutation).toHaveBeenCalledWith(socket, {
        event: SOCKET_EVENTS.CLIENT_NEW_ROOM,
        payload: {
          roomNameCiphertext: 'encrypted-room-name',
          nameLength: 8,
          roomNameHash: '0102',
          roomDirectoryUpdatedAt: expect.any(Number),
          userId,
          sessionId: keys.sessionId,
        },
        userId,
        sessionId: keys.sessionId,
        claims: {
          roomNameCiphertext: 'encrypted-room-name',
          nameLength: '8',
          roomNameHash: '0102',
          roomDirectoryUpdatedAt: expect.any(String),
        },
      });
      expect(mocks.encryptForAllUsers).toHaveBeenCalledWith(
        'New Room',
        {},
        keys.publicKey,
      );
      expect(mocks.filterPubKeysForEncryption).toHaveBeenCalledWith(
        {},
        {
          blockedUsers: state.blockedUsers,
        },
      );
      if (identity === 'authoritative') {
        expect(mocks.getUserIdByUsername).not.toHaveBeenCalled();
      }
      expect(mocks.requireUserIdByUsername).not.toHaveBeenCalled();
      expect(state.setNewRoomName).toHaveBeenCalledExactlyOnceWith('');
      expect(alertMock).not.toHaveBeenCalled();
    },
  );

  it('unblocks locally without sending block metadata to the server', () => {
    localStorage.setItem('gpg_username', 'alice');
    localStorage.setItem(
      'gpg_user_public_keys',
      JSON.stringify({
        bob: {
          publicKey: 'bob-public-key',
          blocked: true,
          blockedBy: ['alice'],
          blockedAt: 123,
        },
      }),
    );
    state.blockedUsers = ['bob'];

    useHomePageActions(state).handleUnblockUser('bob');

    expect(state.setBlockedUsersState).toHaveBeenCalledWith([]);
    expect(mocks.loadKeysAsync).not.toHaveBeenCalled();
    expect(mocks.emitSignedMutation).not.toHaveBeenCalled();
    expect(socket.emit).not.toHaveBeenCalled();
  });
});
