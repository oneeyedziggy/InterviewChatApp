import { SOCKET_EVENTS } from '../../constants';
import { MESSAGE_LIMITS } from '../../constants';
import {
  doSendAction,
  grantAccessAction,
  requestAccessAction,
  selectVersionAction,
} from '../../utils/homeActions';
import {
  type HomePageState,
  type RoomCategorySelection,
} from '../../contexts/home/homePageTypes';
import { getDmRoomId, isDmRoom } from '../../utils/dmRooms';
import {
  decryptSharedAccountPackageForRecipient,
  encryptForAllUsers,
  encryptSharedAccountPackageForRecipient,
  filterPubKeysForEncryption,
  importSharedAccountPackage,
  loadKeysAsync,
  loadStoredKeyMetadataForUser,
  loadUserPublicKeyEntries,
  redirectToLogout,
  unlockStoredPrivateKeyForUser,
} from '../../utils/gpg';
import {
  blockUser,
  getBlockedUserExportsForCurrentUser,
  getBlockedUsers,
  unblockUser,
} from '../../utils/userSettings';
import { getUtf8ByteLength } from '../../utils/messages';
import { countUnicodeCodePoints, normalizeRoomName } from '../../utils/unicode';
import { requireValidNameLength } from '../../utils/nameValidation';
import {
  getUserIdByUsername,
  getRoomIdByName,
  requireRoomIdByName,
  requireCurrentUserId as requireUserIdByUsername,
  getCurrentUserId,
  captureIdentityScope,
} from '../../utils/identityMap';
import { emitSignedMutation } from '../../utils/socketAuth';
import {
  canManageRooms,
  renameRegularRoom,
  deleteRegularRoom,
} from '../../utils/homeSocket/roomManagement';
import { showInPageAlert, showInPageConfirm } from '../../utils/inPageDialog';
import { getOwnershipSnapshot, isProtectedOwner } from '../../utils/ownership';
import { getMlsRoomParticipantIds } from '../../utils/mls/roomParticipants';
import type { RoomDisplayChoice } from '../../modules/contract';
import {
  createRoomCategory,
  moveRoomToCategory,
  renameRoomCategory,
  deleteRoomCategory,
  reorderRoomCategory,
  reorderCategoryRoom as reorderSharedRoom,
} from '../../utils/homeSocket/categoryOrganization';

async function roomNameHash(roomName: string): Promise<string> {
  const normalized = normalizeRoomName(roomName);
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function focusDraftInput() {
  const input = document.getElementById('userDraftMessageInput') as
    | HTMLInputElement
    | HTMLTextAreaElement
    | null;
  if (input) {
    input.focus();
  }
}

export function useHomePageActions(state: HomePageState) {
  const currentUserId = getCurrentUserId() || '';

  const roomNameExists = (roomName: string) =>
    state.roomList.some(
      (room) => normalizeRoomName(room) === normalizeRoomName(roomName),
    );

  const doSend = async () => {
    if (
      getUtf8ByteLength(state.userDraftMessage) > MESSAGE_LIMITS.MAX_TEXT_BYTES
    ) {
      return;
    }

    let roomId = state.currentRoom;
    try {
      roomId = requireRoomIdByName(state.currentRoom);
    } catch {
      // Canonical DM room IDs are not stored in the shared-room directory.
    }
    // Shared trust gate input for legacy sends, not an MLS membership decision.
    const roomMemberIds = getMlsRoomParticipantIds({
      room: state.currentRoom,
      roomId,
      currentUserId,
      roomMembers: state.roomMembers,
      messages: state.chatValues[state.currentRoom] || [],
    });

    await doSendAction({
      socket: state.getSocket(),
      userDraftMessage: state.userDraftMessage,
      currentRoom: state.currentRoom,
      serverAudience: captureIdentityScope().serverId,
      roomMemberIds,
      editingMessageTimestamp: state.editingMessageTimestamp,
      editingMessageId: state.editingMessageId,
      blockedUsers: state.blockedUsers,
      username: state.username,
      replyingTo: state.replyingTo,
      setEditingMessageTimestamp: state.setEditingMessageTimestampState,
      setEditingMessageId: state.setEditingMessageIdState,
      setUserDraftMessage: state.setUserDraftMessageState,
      setReplyingTo: state.setReplyingToState,
    });
  };

  const onDraftKeyDownHandler = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const isDraftOverLimit =
      getUtf8ByteLength(state.userDraftMessage) > MESSAGE_LIMITS.MAX_TEXT_BYTES;

    if (
      e.key === 'ArrowUp' &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey
    ) {
      const target = e.currentTarget;
      const caretAtStart =
        target.selectionStart === 0 && target.selectionEnd === 0;
      const draftIsEmpty = state.userDraftMessage.trim() === '';

      if (
        caretAtStart &&
        draftIsEmpty &&
        state.editingMessageTimestamp === undefined
      ) {
        const roomMessages = state.chatValues[state.currentRoom] || [];
        const latestOwnMessage = [...roomMessages]
          .reverse()
          .find(
            (message) =>
              message.userId === currentUserId &&
              message.userId !== 'system' &&
              !message.deleted &&
              message.content !== 'Message deleted',
          );

        if (latestOwnMessage) {
          e.preventDefault();
          state.setEditingMessageTimestampState(latestOwnMessage.timestamp);
          state.setEditingMessageIdState(latestOwnMessage.id);
          state.setReplyingToState(undefined);
          state.setUserDraftMessageState(latestOwnMessage.content);
          focusDraftInput();
        }
      }
      return;
    }

    if (
      e.key === 'Escape' &&
      (state.replyingTo !== undefined ||
        state.editingMessageTimestamp !== undefined)
    ) {
      e.preventDefault();
      handleCancelReplyOrEdit();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (isDraftOverLimit) {
        return;
      }
      void doSend();
    }
  };

  const makeNewRoom = async (
    display?: RoomDisplayChoice,
    category?: RoomCategorySelection,
  ) => {
    try {
      const socket = state.getSocket();
      const roomName = state.newRoomName.trim();
      requireValidNameLength(roomName, 'Room name');
      if (!socket?.connected) {
        if (category)
          throw new Error(
            'Unable to create room. Please reconnect and try again.',
          );
        alert('Unable to create room. Please reconnect and try again.');
        return;
      }
      if (!roomName) {
        if (category)
          throw new Error('Please enter a room name and try again.');
        alert('Please enter a room name and try again.');
        return;
      }
      if (roomNameExists(roomName)) {
        if (category)
          throw new Error(
            'A room with that name already exists. Please choose another name.',
          );
        alert(
          'A room with that name already exists. Please choose another name.',
        );
        return;
      }
      if (!state.username) {
        if (category)
          throw new Error(
            'Unable to create room. Please log in again and retry.',
          );
        alert('Unable to create room. Please log in again and retry.');
        return;
      }

      const keys = await loadKeysAsync();
      const sessionId = state.authToken || keys?.sessionId;
      if (!keys?.privateKey || !keys.publicKey || !sessionId) {
        if (category)
          throw new Error(
            'Unable to create room. Please log in again and retry.',
          );
        alert('Unable to create room. Please log in again and retry.');
        return;
      }
      // Prefer the authoritative keys.userId; fall back to an existing local
      // mapping (never mint a new one) for legacy accounts.
      const userId = keys.userId || getUserIdByUsername(state.username);
      if (!userId) {
        if (category)
          throw new Error(
            'Unable to create room. Please log in again and retry.',
          );
        alert('Unable to create room. Please log in again and retry.');
        return;
      }

      const userPubKeys = loadUserPublicKeyEntries() || {};
      const filteredPubKeys = filterPubKeysForEncryption(userPubKeys, {
        blockedUsers: state.blockedUsers,
      });
      const roomDirectoryUpdatedAt = Date.now();
      const roomNameCiphertext = await encryptForAllUsers(
        roomName,
        filteredPubKeys,
        keys.publicKey,
      );
      const normalizedRoomNameHash = await roomNameHash(roomName);
      const displayFields = display
        ? {
            moduleId: display.moduleId,
            moduleDigest: display.moduleDigest,
            moduleParamsCiphertext: display.params
              ? await encryptForAllUsers(
                  JSON.stringify(display.params),
                  filteredPubKeys,
                  keys.publicKey,
                )
              : '',
          }
        : {};
      if (!socket.connected) {
        if (category)
          throw new Error(
            'Unable to create room. Please reconnect and try again.',
          );
        alert('Unable to create room. Please reconnect and try again.');
        return;
      }

      if (category) {
        if (!socket.request)
          throw new Error(
            'Room creation is unavailable. Please reconnect and try again.',
          );
        const response = await socket.request(SOCKET_EVENTS.CLIENT_NEW_ROOM, {
          roomNameCiphertext,
          roomNameHash: normalizedRoomNameHash,
          nameLength: countUnicodeCodePoints(roomName),
          roomDirectoryUpdatedAt,
          categoryId: category.categoryId,
          categoryRevision: category.revision,
          ...displayFields,
        });
        if (!response.outcome.success) {
          throw new Error(response.outcome.message || 'Room creation failed.');
        }
        if (
          response.result?.action !== 'newRoom' ||
          response.result.success !== true
        ) {
          throw new Error('Missing verified room creation result.');
        }
      } else {
        await emitSignedMutation(socket, {
          event: SOCKET_EVENTS.CLIENT_NEW_ROOM,
          payload: {
            roomNameCiphertext,
            roomNameHash: normalizedRoomNameHash,
            nameLength: countUnicodeCodePoints(roomName),
            roomDirectoryUpdatedAt,
            ...displayFields,
            userId,
            sessionId,
          },
          userId,
          sessionId,
          claims: {
            roomNameCiphertext,
            roomNameHash: normalizedRoomNameHash,
            nameLength: String(countUnicodeCodePoints(roomName)),
            roomDirectoryUpdatedAt: String(roomDirectoryUpdatedAt),
            ...displayFields,
          },
        });
      }
      state.setNewRoomName('');
    } catch (error) {
      console.error('[RoomCreate] Failed to submit room creation', error);
      if (category) throw error;
      alert(
        'Unable to create room. Please try again. If the problem continues, log in again.',
      );
    }
  };

  const organizationContext = () => {
    const socket = state.getSocket();
    if (!socket?.connected || !state.roomOrganization) {
      throw new Error(
        'Room organization is not synchronized. Please reconnect and retry.',
      );
    }
    return { socket, organization: state.roomOrganization };
  };
  const createCategory = async (label: string) => {
    const { socket, organization } = organizationContext();
    return createRoomCategory(socket, label, organization.revision);
  };
  const roomManagementContext = (room: string) => {
    if (!canManageRooms(state.username, state.authToken) || isDmRoom(room)) {
      throw new Error('Room management permission is required.');
    }
    return organizationContext();
  };
  const renameRoom = async (room: string, label: string) => {
    const { socket } = roomManagementContext(room);
    if (
      state.roomList.some(
        (value) =>
          value !== room &&
          normalizeRoomName(value) === normalizeRoomName(label),
      )
    ) {
      throw new Error('A room with that name already exists.');
    }
    await renameRegularRoom(socket, room, label);
  };
  const deleteRoom = async (room: string) => {
    const { socket, organization } = roomManagementContext(room);
    await deleteRegularRoom(socket, room, organization.revision);
  };
  const moveRoomCategory = async (room: string, categoryId: string) => {
    const { socket, organization } = organizationContext();
    await moveRoomToCategory(
      socket,
      requireRoomIdByName(room),
      categoryId,
      organization.revision,
    );
  };
  const renameCategory = async (categoryId: string, label: string) => {
    const { socket, organization } = organizationContext();
    const category = organization.categories.find(
      (item) => item.id === categoryId,
    );
    if (!category) throw new Error('Category is no longer available.');
    if (
      organization.categories.some(
        (item) =>
          item.id !== categoryId &&
          item.label &&
          normalizeRoomName(item.label) === normalizeRoomName(label),
      )
    ) {
      throw new Error('A category with that name already exists.');
    }
    await renameRoomCategory(socket, category, label, organization.revision);
  };
  const deleteCategory = async (categoryId: string, destinationId: string) => {
    const { socket, organization } = organizationContext();
    await deleteRoomCategory(
      socket,
      categoryId,
      destinationId,
      organization.revision,
    );
  };
  const reorderCategory = async (categoryId: string, beforeId?: string) => {
    const { socket, organization } = organizationContext();
    await reorderRoomCategory(
      socket,
      categoryId,
      beforeId,
      organization.revision,
    );
  };
  const reorderCategoryRoom = async (
    categoryId: string,
    roomId: string,
    beforeId?: string,
  ) => {
    const { socket, organization } = organizationContext();
    await reorderSharedRoom(
      socket,
      categoryId,
      roomId,
      beforeId,
      organization.revision,
    );
  };

  const hideRoom = (room: string) => {
    if (!room) return;

    if (isDmRoom(room)) {
      const unreadAtHide = Math.max(0, state.roomNotifications[room] || 0);
      state.setHiddenDmUnreadBaselineState((prev) => ({
        ...prev,
        [room]: unreadAtHide,
      }));
    }

    state.setLeftRoomsState((prev) => {
      const next = new Set(prev);
      next.add(room);
      return next;
    });

    if (state.currentRoom === room) {
      const availableRooms = state.roomList.filter(
        (r) => !state.leftRooms.has(r) && r !== room,
      );
      if (availableRooms.length > 0) {
        state.setCurrentRoom(availableRooms[0]);
      }
    }
  };

  const showRoom = (room: string) => {
    if (!room) return;

    state.setLeftRoomsState((prev) => {
      const next = new Set(prev);
      next.delete(room);
      return next;
    });

    if (isDmRoom(room)) {
      state.setHiddenDmUnreadBaselineState((prev) => {
        if (!(room in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[room];
        return next;
      });
    }

    state.setCurrentRoom(room);
  };

  const handleMessageUser = (targetUser: string) => {
    if (!currentUserId || !targetUser) return;
    const dmRoomId = getDmRoomId(currentUserId, targetUser);
    state.setLeftRoomsState((prev) => {
      const next = new Set(prev);
      next.delete(dmRoomId);
      return next;
    });
    state.setHiddenDmUnreadBaselineState((prev) => {
      if (!(dmRoomId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[dmRoomId];
      return next;
    });
    state.setCurrentRoom(dmRoomId);
  };

  const handleImportTransferredAccount = async (
    fromUser: string,
    encryptedPackage: string,
  ): Promise<{ success: boolean; message: string }> => {
    const keys = await loadKeysAsync();
    if (!keys?.privateKey) {
      return {
        success: false,
        message: 'Unable to import account: missing local private key.',
      };
    }

    try {
      const accountPackage = await decryptSharedAccountPackageForRecipient(
        encryptedPackage,
        keys.privateKey,
      );
      importSharedAccountPackage(fromUser, accountPackage);
      console.log(
        '[KeyTransfer] ✓ Imported shared account package from',
        fromUser,
      );
      return {
        success: true,
        message: `Imported account from ${fromUser}. It is now available in your local login list.`,
      };
    } catch (error) {
      console.error(
        '[KeyTransfer] ✗ Failed to import shared account package:',
        error,
      );
      return {
        success: false,
        message: 'Failed to import account bundle from this message.',
      };
    }
  };

  const handleSendPublicKeyToUser = async (
    targetUser: string,
    password: string,
  ): Promise<boolean> => {
    const keys = await loadKeysAsync();
    const activeSocket = (window as any).__socket || state.getSocket();
    if (!keys?.publicKey || !activeSocket || !state.username) return false;

    const storedMetadata = loadStoredKeyMetadataForUser(keys.username);
    if (!storedMetadata?.privateKeyEncrypted) {
      alert('Missing encrypted private key for this account.');
      return false;
    }

    const passwordIsValid = await unlockStoredPrivateKeyForUser(
      keys.username,
      password,
    );
    if (!passwordIsValid) {
      alert('Incorrect password.');
      return false;
    }

    try {
      const targetUserId = targetUser;

      const userPubKeys = loadUserPublicKeyEntries() || {};
      const targetPublicKey = userPubKeys[targetUserId]?.publicKey;
      if (!targetPublicKey) {
        alert(
          `Missing public key for ${targetUser}. Ask them to reconnect first.`,
        );
        return false;
      }

      const blockedUsers = getBlockedUserExportsForCurrentUser();
      const accountPackage = {
        username: keys.username,
        privateKey: storedMetadata.privateKeyEncrypted,
        publicKey: keys.publicKey,
        serverPublicKey: keys.serverPublicKey,
        userPubKeys,
        blockedUsers,
      };

      const encryptedAccountPackage =
        await encryptSharedAccountPackageForRecipient(
          accountPackage,
          targetPublicKey,
        );

      if (!keys.sessionId) {
        alert('Session expired. Please log in again.');
        return false;
      }

      const fromUserId = keys.userId;
      if (!fromUserId) return false;
      void emitSignedMutation(activeSocket, {
        event: SOCKET_EVENTS.CLIENT_SEND_PUBLIC_KEY,
        payload: {
          targetUserId,
          fromUserId,
          publicKey: keys.publicKey,
          encryptedAccountPackage,
          sessionId: keys.sessionId,
        },
        userId: fromUserId,
        sessionId: keys.sessionId,
        claims: {
          fromUserId,
          targetUserId,
          publicKey: keys.publicKey,
        },
      });
      console.log('[UserList] Sent encrypted account package to', targetUserId);
      return true;
    } catch (error) {
      console.error(
        '[UserList] Failed to send encrypted account package:',
        error,
      );
      alert('Failed to encrypt account bundle for recipient.');
      return false;
    }
  };

  const handleBlockUser = (targetUser: string) => {
    const userId = getUserIdByUsername(targetUser) || targetUser;
    if (isProtectedOwner(
      getOwnershipSnapshot(),
      userId,
      getRoomIdByName(state.currentRoom),
      state.currentRoom,
    )) {
      showInPageAlert('This owner is protected from blocking in this scope.');
      return;
    }
    blockUser(targetUser);
    state.setBlockedUsersState(getBlockedUsers());
    console.log('[UserList] Blocked user', targetUser);
  };

  const handleUnblockUser = (targetUser: string) => {
    unblockUser(targetUser);
    state.setBlockedUsersState(getBlockedUsers());
    console.log('[UserList] Unblocked user', targetUser);
  };

  const handleRequestAccess = (
    messageUserId: string,
    room: string,
    messageTimestamp: number,
  ) => {
    requestAccessAction({
      socket: state.getSocket(),
      username: state.username,
      chatValues: state.chatValues,
      messageUserId,
      room,
      messageTimestamp,
    });
  };

  const handleGrantAccess = async (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => {
    await grantAccessAction({
      socket: state.getSocket(),
      username: state.username,
      chatValues: state.chatValues,
      blockedUsers: state.blockedUsers,
      setChatValues: state.setChatValuesState,
      requestingUserId,
      originalRoom,
      messageTimestamp,
    });
  };

  const handleSelectVersion = async (
    room: string,
    messageTimestamp: number,
    versionIndex: number,
  ) => {
    await selectVersionAction({
      socket: state.getSocket(),
      username: state.username,
      chatValues: state.chatValues,
      setChatValues: state.setChatValuesState,
      room,
      messageTimestamp,
      versionIndex,
    });
  };

  const handleReply = (timestamp: number) => {
    console.log(
      '[onReply] Reply button clicked, setting replyingTo to:',
      timestamp,
    );
    state.setReplyingToState(timestamp);
    state.setEditingMessageTimestampState(undefined);
    focusDraftInput();
  };

  const handleEdit = (
    messageTimestamp: number,
    content: string,
    messageId?: string,
  ) => {
    console.log(
      '[onEdit] Edit button clicked, setting editingMessageTimestamp to:',
      messageTimestamp,
    );
    state.setEditingMessageTimestampState(messageTimestamp);
    state.setEditingMessageIdState(messageId);
    state.setReplyingToState(undefined);
    state.setUserDraftMessageState(content);
    focusDraftInput();
  };

  const handleDeleteMessage = async (
    messageTimestamp: number,
    messageId?: string,
  ) => {
    const socket = state.getSocket();
    const keys = await loadKeysAsync();

    if (!socket || !state.username || !keys?.sessionId || !state.currentRoom) {
      alert('Unable to delete message: missing active session.');
      return;
    }

    const confirmed = await showInPageConfirm(
      'Delete this message? It will be replaced with a deleted placeholder and replies will remain.',
      'Delete Message?',
    );
    if (!confirmed) {
      return;
    }

    const userId = keys.userId;
    if (!userId) return;
    const roomId = requireRoomIdByName(state.currentRoom);
    void emitSignedMutation(socket, {
      event: SOCKET_EVENTS.CLIENT_DELETE_MESSAGE,
      payload: {
        room: state.currentRoom,
        roomId,
        ...(messageId ? { messageId } : {}),
        messageTimestamp,
        userId,
        sessionId: keys.sessionId,
      },
      userId,
      sessionId: keys.sessionId,
      claims: {
        userId,
        roomId,
        messageTimestamp,
      },
    });

    if (state.editingMessageTimestamp === messageTimestamp) {
      state.setEditingMessageTimestampState(undefined);
      state.setEditingMessageIdState(undefined);
      state.setUserDraftMessageState('');
    }
    if (state.replyingTo === messageTimestamp) {
      state.setReplyingToState(undefined);
    }
  };

  const handleVote = (
    room: string,
    messageTimestamp: number,
    voteType: 'up' | 'down',
  ) => {
    void (async () => {
      const socket = state.getSocket();
      const keys = await loadKeysAsync();
      if (!(socket && state.username && keys?.sessionId)) {
        return;
      }
      console.log(
        '[onVote] Voting',
        voteType,
        'on message',
        messageTimestamp,
        'in room',
        room,
      );
      const userId = requireUserIdByUsername(state.username);
      const roomId = requireRoomIdByName(room);
      void emitSignedMutation(socket, {
        event: SOCKET_EVENTS.CLIENT_VOTE_MESSAGE,
        payload: {
          room,
          roomId,
          messageTimestamp,
          userId,
          voteType,
          sessionId: keys.sessionId,
        },
        userId,
        sessionId: keys.sessionId,
        claims: {
          roomId,
          messageTimestamp,
          voteType,
        },
      });
    })();
  };

  const handleCancelReplyOrEdit = () => {
    if (state.editingMessageTimestamp !== undefined) {
      state.setUserDraftMessageState('');
    }
    state.setReplyingToState(undefined);
    state.setEditingMessageTimestampState(undefined);
    state.setEditingMessageIdState(undefined);
  };

  const handleVoteJoin = (
    requestingUserId: string,
    requestingUser: string,
    roomId: string,
    room: string,
    vote: boolean,
  ) => {
    void (async () => {
      const socket = state.getSocket();
      const keys = await loadKeysAsync();
      if (!(socket && state.username && keys?.sessionId)) {
        return;
      }
      const voterUserId = requireUserIdByUsername(state.username);
      void emitSignedMutation(socket, {
        event: SOCKET_EVENTS.CLIENT_VOTE_JOIN,
        payload: {
          room,
          roomId,
          requestingUserId,
          vote,
          voterUserId,
          sessionId: keys.sessionId,
        },
        userId: voterUserId,
        sessionId: keys.sessionId,
        claims: {
          roomId,
          requestingUserId,
          voterUserId,
          vote,
        },
      });
    })();
  };

  const handleLogout = async () => {
    const activeSocket = (window as any).__socket || state.getSocket();
    if (activeSocket && state.authToken) {
      try {
        activeSocket.emit(SOCKET_EVENTS.CLIENT_DISCONNECTING, state.authToken);
      } catch (error) {
        console.error('[Logout] Error emitting disconnect:', error);
      }
    }

    if (activeSocket) {
      activeSocket.disconnect();
    }
    if (state.getSocket()) {
      state.getSocket()?.disconnect();
    }

    state.setSocket(undefined);
    (window as any).__socket = undefined;

    state.setAuthTokenState('');
    state.setUsernameState('');

    redirectToLogout();
  };

  return {
    doSend,
    onDraftKeyDownHandler,
    makeNewRoom,
    canManageRooms: canManageRooms(state.username, state.authToken),
    renameRoom,
    deleteRoom,
    createCategory,
    moveRoomCategory,
    renameCategory,
    deleteCategory,
    reorderCategory,
    reorderCategoryRoom,
    hideRoom,
    showRoom,
    handleMessageUser,
    handleSendPublicKeyToUser,
    handleImportTransferredAccount,
    handleBlockUser,
    handleUnblockUser,
    handleRequestAccess,
    handleGrantAccess,
    handleSelectVersion,
    handleReply,
    handleEdit,
    handleDeleteMessage,
    handleVote,
    handleCancelReplyOrEdit,
    handleVoteJoin,
    handleLogout,
  };
}
