import { type Dispatch, type SetStateAction } from 'react';
import { type Socket } from './websocketClient';
import { MESSAGE_LIMITS, SOCKET_EVENTS } from '../constants';
import { type Message, type Messages } from '../types/types';
import { getUtf8ByteLength } from './messages';
import {
  encryptForAllUsers,
  filterPubKeysForEncryption,
  decryptMessageForUser,
  loadKeysAsync,
  loadUserPublicKeyEntries,
} from '../utils/gpg';
import { emitSignedMutation } from '../utils/socketAuth';
import {
  requireRoomIdByName,
  requireCurrentUserId,
} from '../utils/identityMap';
import { isSendBlocked } from './mls/trustState';

type SetMessages = Dispatch<SetStateAction<Messages>>;

export const doSendAction = async ({
  socket,
  userDraftMessage,
  currentRoom,
  serverAudience,
  roomMemberIds,
  editingMessageTimestamp,
  editingMessageId,
  blockedUsers,
  username,
  replyingTo,
  setEditingMessageTimestamp,
  setEditingMessageId,
  setUserDraftMessage,
  setReplyingTo,
}: {
  socket: Socket | undefined;
  userDraftMessage: string;
  currentRoom: string;
  serverAudience: string;
  roomMemberIds: string[];
  editingMessageTimestamp: number | undefined;
  editingMessageId: string | undefined;
  blockedUsers: string[];
  username: string;
  replyingTo: number | undefined;
  setEditingMessageTimestamp: Dispatch<SetStateAction<number | undefined>>;
  setEditingMessageId: Dispatch<SetStateAction<string | undefined>>;
  setUserDraftMessage: Dispatch<SetStateAction<string>>;
  setReplyingTo: Dispatch<SetStateAction<number | undefined>>;
}) => {
  console.log('[doSend] ===== SENDING MESSAGE =====');
  console.log('[doSend] Socket exists:', !!socket);
  console.log('[doSend] Socket connected:', socket?.connected);
  console.log('[doSend] Socket ID:', socket?.id);
  console.log('[doSend] Username:', username);
  console.log('[doSend] Current room:', currentRoom);

  // Reuse manifest trust warnings, but still encrypt and send via msg-v2 below.
  if (isSendBlocked(serverAudience, roomMemberIds)) {
    window.alert(
      "Sending is paused until the room's identity warning is resolved.",
    );
    return;
  }

  // Try to get socket from window if not available
  const activeSocket = socket || (window as any).__socket;
  console.log(
    '[doSend] Active socket from window:',
    !!(window as any).__socket,
  );

  if (!activeSocket) {
    console.error('[doSend] ✗ Socket is not initialized!');
    alert('Socket not connected. Please refresh the page.');
    return;
  }

  if (!activeSocket.connected) {
    console.error(
      '[doSend] ✗ Socket is not connected! Connected:',
      activeSocket.connected,
    );
    alert('Socket not connected. Please refresh the page.');
    return;
  }

  if (!currentRoom) {
    console.error('[doSend] ✗ No current room selected!');
    alert('Please select a room first.');
    return;
  }

  if (!userDraftMessage.trim()) {
    console.log('[doSend] ✗ Empty message, not sending');
    return;
  }

  const draftByteLength = getUtf8ByteLength(userDraftMessage);
  if (draftByteLength > MESSAGE_LIMITS.MAX_TEXT_BYTES) {
    console.warn(
      '[doSend] ✗ Message exceeds max allowed size:',
      draftByteLength,
      'bytes',
    );
    return;
  }

  // Encrypt message with all user public keys (including sender's own key)
  const userPubKeys = loadUserPublicKeyEntries();
  const keys = await loadKeysAsync();
  let userId: string;
  let roomId: string;
  try {
    if (!keys?.userId) throw new Error('Missing authoritative account userId');
    userId = keys.userId;
    roomId = requireRoomIdByName(currentRoom);
  } catch (error) {
    console.error('[doSend] ✗ Missing identity mapping:', error);
    alert('Identity mapping is unavailable. Please refresh and retry.');
    return;
  }
  let encryptedMessage: string | undefined;

  if (!userPubKeys || Object.keys(userPubKeys).length === 0) {
    console.error(
      '[doSend] ✗ No user public keys available, cannot send encrypted message',
    );
    alert('No user public keys available. Please refresh the page.');
    return;
  }

  if (!keys || !keys.publicKey) {
    console.error('[doSend] ✗ No sender public key available');
    alert('No sender public key available. Please log in again.');
    return;
  }

  // Check if we're editing a message
  if (
    editingMessageTimestamp !== undefined &&
    editingMessageTimestamp !== null
  ) {
    // Edit existing message
    console.log(
      '[doSend] Editing message with timestamp:',
      editingMessageTimestamp,
    );

    try {
      const filteredKeys = filterPubKeysForEncryption(userPubKeys, {
        room: currentRoom,
        blockedUsers,
      });
      encryptedMessage = await encryptForAllUsers(
        userDraftMessage,
        filteredKeys,
        keys.publicKey,
      );
      console.log('[doSend] ✓ Edit message encrypted for all users');
    } catch (error) {
      console.error('[doSend] ✗ Failed to encrypt edit message:', error);
      alert('Failed to encrypt message. Please try again.');
      return;
    }

    const editData = {
      room: currentRoom,
      roomId,
      ...(editingMessageId ? { messageId: editingMessageId } : {}),
      messageTimestamp: editingMessageTimestamp,
      userId,
      sessionId: keys.sessionId,
      encryptedMessage,
    };
    if (!keys.sessionId) {
      alert('Session expired. Please log in again.');
      return;
    }
    await emitSignedMutation(activeSocket, {
      event: SOCKET_EVENTS.CLIENT_EDIT_MESSAGE,
      payload: editData,
      userId,
      sessionId: keys.sessionId,
      claims: {
        userId,
        roomId,
        messageTimestamp: editingMessageTimestamp,
        encryptedMessage,
      },
    });
    console.log('[doSend] ✓ Edit message emitted');
    setEditingMessageTimestamp(undefined);
    setEditingMessageId(undefined);
    setUserDraftMessage('');
    return;
  }

  console.log(
    '[doSend] Encrypting message for',
    Object.keys(userPubKeys).length,
    'users (including self)',
  );
  try {
    const filteredKeys = filterPubKeysForEncryption(userPubKeys, {
      room: currentRoom,
      blockedUsers,
    });
    encryptedMessage = await encryptForAllUsers(
      userDraftMessage,
      filteredKeys,
      keys.publicKey,
    );
    console.log('[doSend] ✓ Message encrypted for all users');
  } catch (error) {
    console.error('[doSend] ✗ Failed to encrypt message:', error);
    alert('Failed to encrypt message. Please try again.');
    return;
  }

  // Only send encryptedMessage - no plaintext for user messages
  // System messages are now sent by the server automatically
  // Include replyTo if replying to a message (check explicitly for undefined/null, not just truthiness)
  const shouldIncludeReplyTo = replyingTo !== undefined && replyingTo !== null;
  const currentReplyTo = replyingTo;

  const messageData = {
    userId,
    room: currentRoom,
    roomId,
    encryptedMessage,
    ...(shouldIncludeReplyTo ? { replyTo: replyingTo } : {}), // Include replyTo if replying to a message
  };

  // Clear replyingTo after sending
  if (shouldIncludeReplyTo) {
    setReplyingTo(undefined);
  }

  console.log('[doSend] ===== MESSAGE DATA =====');
  console.log('[doSend] replyingTo state:', currentReplyTo);
  console.log('[doSend] shouldIncludeReplyTo:', shouldIncludeReplyTo);
  console.log('[doSend] messageData.replyTo:', messageData.replyTo);
  console.log('[doSend] messageData keys:', Object.keys(messageData));
  console.log('[doSend] Emitting CLIENT_MESSAGE with data:', {
    ...messageData,
    encryptedMessage: encryptedMessage
      ? `${encryptedMessage.length} bytes`
      : 'none',
    replyTo: currentReplyTo || 'none',
  });
  console.log('[doSend] Event name:', SOCKET_EVENTS.CLIENT_MESSAGE);
  if (!keys.sessionId) {
    alert('Session expired. Please log in again.');
    return;
  }
  await emitSignedMutation(activeSocket, {
    event: SOCKET_EVENTS.CLIENT_MESSAGE,
    payload: {
      ...messageData,
      sessionId: keys.sessionId,
    },
    userId,
    sessionId: keys.sessionId,
    claims: {
      roomId,
      encryptedMessage,
      ...(shouldIncludeReplyTo ? { replyTo: replyingTo } : {}),
    },
  });
  console.log(
    '[doSend] ✓ Message emitted with replyTo:',
    messageData.replyTo || 'none',
  );
  setUserDraftMessage('');
};

export const requestAccessAction = async ({
  socket,
  username,
  chatValues,
  messageUserId,
  room,
  messageTimestamp,
}: {
  socket: Socket | undefined;
  username: string;
  chatValues: Messages;
  messageUserId: string;
  room: string;
  messageTimestamp: number;
}) => {
  if (!socket || !username) return;

  console.log('[RequestAccess] ===== REQUESTING ACCESS TO MESSAGE =====');
  console.log('[RequestAccess] Message userId:', messageUserId);
  console.log('[RequestAccess] Room:', room);
  console.log('[RequestAccess] Message timestamp:', messageTimestamp);

  let requestingUserId: string;
  let originalRoomId: string;
  let originalSenderId: string;
  try {
    requestingUserId = (await loadKeysAsync())?.userId || '';
    if (!requestingUserId)
      throw new Error('Missing authoritative account userId');
    originalRoomId = requireRoomIdByName(room);
    originalSenderId = messageUserId;
  } catch (error) {
    console.error('[RequestAccess] ✗ Missing identity mapping:', error);
    alert('Identity mapping is unavailable. Please refresh and retry.');
    return;
  }

  // Find the message to get its current state
  const roomMessages = chatValues[room];
  if (roomMessages) {
    const targetMessage = roomMessages.find(
      (msg) => msg.timestamp === messageTimestamp,
    );
    if (targetMessage) {
      console.log('[RequestAccess] Target message found:');
      console.log(
        '[RequestAccess]   - Current content:',
        targetMessage.content || '(no content)',
      );
      console.log(
        '[RequestAccess]   - Content length:',
        targetMessage.content?.length || 0,
      );
      console.log(
        '[RequestAccess]   - Has encryptedFor:',
        !!targetMessage.encryptedFor,
      );
      console.log(
        '[RequestAccess]   - encryptedFor keys:',
        targetMessage.encryptedFor
          ? Object.keys(targetMessage.encryptedFor)
          : [],
      );
      console.log(
        '[RequestAccess]   - Has versions:',
        !!targetMessage.versions,
      );
      console.log(
        '[RequestAccess]   - Versions count:',
        targetMessage.versions?.length || 0,
      );
      if (
        targetMessage.encryptedFor &&
        targetMessage.encryptedFor[requestingUserId]
      ) {
        console.log(
          '[RequestAccess]   - Has encrypted version for requesting user:',
          !!targetMessage.encryptedFor[requestingUserId],
        );
        console.log(
          '[RequestAccess]   - Encrypted data length:',
          targetMessage.encryptedFor[requestingUserId]?.length || 0,
        );
      }
      if (targetMessage.versions && targetMessage.versions.length > 0) {
        const newestVersion = targetMessage.versions[0];
        console.log(
          '[RequestAccess]   - Newest version encryptedFor keys:',
          newestVersion.encryptedFor
            ? Object.keys(newestVersion.encryptedFor)
            : [],
        );
        if (
          newestVersion.encryptedFor &&
          newestVersion.encryptedFor[requestingUserId]
        ) {
          console.log(
            '[RequestAccess]   - Has encrypted version in newest version for requesting user:',
            !!newestVersion.encryptedFor[requestingUserId],
          );
        }
      }
    } else {
      console.warn(
        '[RequestAccess] ⚠ Target message not found in room messages',
      );
    }
  } else {
    console.warn('[RequestAccess] ⚠ Room messages not found');
  }

  const requestMessage = {
    userId: requestingUserId,
    requestAccess: {
      requestingUserId,
      originalRoomId,
      messageTimestamp,
      originalSenderId,
    },
  };

  console.log('[RequestAccess] Sending access request to server:', {
    ...requestMessage,
    requestAccess: requestMessage.requestAccess,
  });
  const keys = await loadKeysAsync();
  if (!keys?.sessionId) {
    alert('Session expired. Please log in again.');
    return;
  }
  void emitSignedMutation(socket, {
    event: SOCKET_EVENTS.CLIENT_REQUEST_ACCESS,
    payload: {
      ...requestMessage,
      sessionId: keys.sessionId,
    },
    userId: requestingUserId,
    sessionId: keys.sessionId,
    claims: {
      userId: requestingUserId,
      'requestAccess.originalSenderId': originalSenderId,
      'requestAccess.originalRoomId': originalRoomId,
      'requestAccess.messageTimestamp': messageTimestamp,
    },
  });
  console.log('[RequestAccess] ✓ Access request sent');
};

export { grantAccessAction } from './homeActions/grantAccess';

export const selectVersionAction = async ({
  socket,
  username,
  chatValues,
  setChatValues,
  room,
  messageTimestamp,
  versionIndex,
}: {
  socket: Socket | undefined;
  username: string;
  chatValues: Messages;
  setChatValues: SetMessages;
  room: string;
  messageTimestamp: number;
  versionIndex: number;
}) => {
  if (!socket || !username) return;
  const viewerUserId = requireCurrentUserId();

  // Find the message in local state
  const roomMessages = chatValues[room];
  if (!roomMessages) return;

  const message = roomMessages.find(
    (msg) => msg.timestamp === messageTimestamp,
  );
  if (!message || !message.versions || versionIndex >= message.versions.length)
    return;

  const selectedVersion = message.versions[versionIndex];
  const selectedVersionEncrypted =
    selectedVersion.encryptedMessage ||
    selectedVersion.encryptedFor?.[viewerUserId];

  // Update local state to show the selected version
  setChatValues((prev) => {
    const updated = { ...prev };
    if (updated[room]) {
      updated[room] = updated[room].map((msg) => {
        if (msg.timestamp === messageTimestamp) {
          return {
            ...msg,
            encryptedMessage: selectedVersion.encryptedMessage,
            encryptedFor: selectedVersion.encryptedFor,
            currentVersion: versionIndex,
            // Try to decrypt if we have access
            content: selectedVersionEncrypted
              ? msg.content // Keep existing content, will be decrypted below
              : msg.content,
          };
        }
        return msg;
      });
    }
    return updated;
  });

  // If we have access to this version, decrypt it
  if (selectedVersionEncrypted) {
    const keys = await loadKeysAsync();
    if (keys) {
      try {
        const decrypted = await decryptMessageForUser(
          selectedVersionEncrypted,
          keys.privateKey,
        );
        setChatValues((prev) => {
          const updated = { ...prev };
          if (updated[room]) {
            updated[room] = updated[room].map((msg) => {
              if (msg.timestamp === messageTimestamp) {
                return { ...msg, content: decrypted };
              }
              return msg;
            });
          }
          return updated;
        });
      } catch (error) {
        console.error('[SelectVersion] Failed to decrypt version:', error);
      }
    }
  }

  console.log(
    '[SelectVersion] Selected version',
    versionIndex,
    'for message',
    messageTimestamp,
  );
};
