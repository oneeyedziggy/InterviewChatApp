import { type Dispatch, type SetStateAction } from 'react';
import { type Socket } from '../websocketClient';
import { SOCKET_EVENTS } from '../../constants';
import { type Messages } from '../../types/types';
import {
  encryptForAllUsers,
  filterPubKeysForEncryption,
  decryptMessageForUser,
  loadKeysAsync,
  loadUserPublicKeyEntries,
} from '../gpg';
import { emitSignedMutation } from '../socketAuth';
import { getUsernameByUserId, requireRoomIdByName } from '../identityMap';

type SetMessages = Dispatch<SetStateAction<Messages>>;
// Grant access to a message (re-encrypt for requesting user)
// IMPORTANT: This function looks up the original message by timestamp in the original room
// and uses the original author's locally stored plaintext (which they already have decrypted)

export const grantAccessAction = async ({
  socket,
  username,
  chatValues,
  blockedUsers,
  setChatValues,
  requestingUserId,
  originalRoom,
  messageTimestamp,
}: {
  socket: Socket | undefined;
  username: string;
  chatValues: Messages;
  blockedUsers: string[];
  setChatValues: SetMessages;
  requestingUserId: string;
  originalRoom: string;
  messageTimestamp: number;
}) => {
  let actorUserId: string;
  try {
    actorUserId = (await loadKeysAsync())?.userId || '';
    if (!actorUserId) throw new Error('Missing authoritative account userId');
  } catch (error) {
    console.error('[GrantAccess] ✗ Missing actor userId mapping:', error);
    return;
  }

  const requestingUsername =
    getUsernameByUserId(requestingUserId) || requestingUserId;

  console.log('[GrantAccess] ===== STARTING GRANT ACCESS =====');
  console.log('[GrantAccess] requestingUserId:', requestingUserId);
  console.log('[GrantAccess] originalRoom:', originalRoom);
  console.log('[GrantAccess] messageTimestamp:', messageTimestamp);
  console.log('[GrantAccess] actorUserId (original author):', actorUserId);
  console.log(
    '[GrantAccess] NOTE: Looking up original message by timestamp in original room to get plaintext',
  );

  if (!username) {
    console.error('[GrantAccess] ✗ No username');
    alert('No username available. Please refresh the page.');
    return;
  }

  // Get socket from window or module-level variable - prefer window as it's always current
  // CRITICAL: Use the socket that has event handlers registered (the one from socketInitializer)
  const activeSocket = (window as any).__socket || socket;
  console.log('[GrantAccess] socket from window:', !!(window as any).__socket);
  console.log('[GrantAccess] socket from module:', !!socket);
  console.log('[GrantAccess] activeSocket:', activeSocket ? 'exists' : 'null');
  console.log('[GrantAccess] activeSocket type:', typeof activeSocket);
  if (activeSocket) {
    console.log(
      '[GrantAccess] activeSocket.connected:',
      activeSocket.connected,
    );
    console.log('[GrantAccess] activeSocket.id:', activeSocket.id);
    console.log(
      '[GrantAccess] activeSocket.emit type:',
      typeof activeSocket.emit,
    );
    console.log(
      '[GrantAccess] activeSocket.disconnected:',
      activeSocket.disconnected,
    );
    // Check internal socket state
    const io = (activeSocket as any).io;
    if (io) {
      console.log(
        '[GrantAccess] WebSocket engine state:',
        io.engine?.readyState,
      );
      console.log(
        '[GrantAccess] WebSocket transport:',
        io.engine?.transport?.name,
      );
    }
  }

  if (!activeSocket) {
    console.error('[GrantAccess] ✗ No socket connection available');
    alert('Socket connection not available. Please refresh the page.');
    return;
  }

  if (typeof activeSocket.emit !== 'function') {
    console.error(
      '[GrantAccess] ✗ activeSocket.emit is not a function!',
      activeSocket,
    );
    alert('Socket emit function not available. Please refresh the page.');
    return;
  }

  // If socket is not connected, try to reconnect
  if (!activeSocket.connected || activeSocket.disconnected) {
    console.warn(
      '[GrantAccess] Socket not connected, attempting to reconnect...',
    );
    if (activeSocket.disconnected) {
      activeSocket.connect();
    }
    // Wait a bit for connection
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!activeSocket.connected || activeSocket.disconnected) {
      console.error(
        '[GrantAccess] ✗ Socket still not connected after reconnect attempt',
      );
      console.error('[GrantAccess] Socket state:', {
        connected: activeSocket.connected,
        disconnected: activeSocket.disconnected,
        id: activeSocket.id,
      });
      alert('Socket is not connected. Please refresh the page.');
      return;
    }
    console.log('[GrantAccess] ✓ Socket reconnected successfully');
  }

  const keys = await loadKeysAsync();
  if (!keys) {
    console.error('[GrantAccess] ✗ No keys available');
    return;
  }

  // CRITICAL: Always look up the original message by timestamp in the original room.
  console.log('[GrantAccess] ===== LOOKING UP ORIGINAL MESSAGE =====');
  console.log('[GrantAccess] Looking in room:', originalRoom);
  console.log(
    '[GrantAccess] Looking for message with timestamp:',
    messageTimestamp,
  );
  console.log('[GrantAccess] Looking for message from userId:', actorUserId);

  const roomMessages = chatValues[originalRoom];
  if (!roomMessages) {
    console.error('[GrantAccess] ✗ Original room not found:', originalRoom);
    console.error('[GrantAccess] Available rooms:', Object.keys(chatValues));
    return;
  }

  const originalMessage = roomMessages.find(
    (msg) => msg.timestamp === messageTimestamp && msg.userId === actorUserId,
  );

  if (!originalMessage) {
    console.error('[GrantAccess] ✗ Original message not found');
    console.error(
      '[GrantAccess] Messages in room:',
      roomMessages.map((m) => ({
        timestamp: m.timestamp,
        userId: m.userId,
      })),
    );
    return;
  }

  console.log('[GrantAccess] ✓ Original message found');
  console.log(
    '[GrantAccess] Message content preview:',
    originalMessage.content
      ? originalMessage.content.substring(0, 100)
      : '(no content)',
  );
  console.log(
    '[GrantAccess] Message has encryptedFor:',
    !!originalMessage.encryptedFor,
  );
  console.log(
    '[GrantAccess] Message has versions:',
    !!originalMessage.versions,
  );

  let plaintext: string;

  // Try to get plaintext from already decrypted message (preferred - original author should have this)
  if (
    originalMessage.content &&
    originalMessage.content.trim() &&
    !originalMessage.content.includes('🔒') &&
    !originalMessage.content.includes('[Encrypted message]')
  ) {
    console.log(
      '[GrantAccess] ===== USING ALREADY DECRYPTED CONTENT FROM ORIGINAL MESSAGE =====',
    );
    console.log(
      '[GrantAccess] Content length:',
      originalMessage.content.length,
    );
    console.log(
      '[GrantAccess] Content (first 200 chars):',
      originalMessage.content.substring(0, 200),
    );
    console.log('[GrantAccess] Content (full):', originalMessage.content);
    plaintext = originalMessage.content;
  } else if (
    originalMessage.encryptedFor &&
    originalMessage.encryptedFor[actorUserId]
  ) {
    // Decrypt the sender's own encrypted version
    console.log('[GrantAccess] ===== DECRYPTING FROM encryptedFor =====');
    console.log(
      '[GrantAccess] Encrypted data length:',
      originalMessage.encryptedFor[actorUserId]?.length || 0,
    );
    console.log(
      '[GrantAccess] Encrypted data (first 200 chars):',
      originalMessage.encryptedFor[actorUserId]?.substring(0, 200) || 'N/A',
    );
    try {
      plaintext = await decryptMessageForUser(
        originalMessage.encryptedFor[actorUserId],
        keys.privateKey,
      );
      console.log(
        '[GrantAccess] ✓ Decrypted plaintext, length:',
        plaintext.length,
      );
      console.log(
        '[GrantAccess] Decrypted content (first 200 chars):',
        plaintext.substring(0, 200),
      );
      console.log('[GrantAccess] Decrypted content (full):', plaintext);
    } catch (error) {
      console.error(
        '[GrantAccess] ✗ Failed to decrypt from encryptedFor:',
        error,
      );
      // Try versions array as fallback
      if (originalMessage.versions && originalMessage.versions.length > 0) {
        const newestVersion = originalMessage.versions[0];
        if (
          newestVersion.encryptedFor &&
          newestVersion.encryptedFor[actorUserId]
        ) {
          console.log(
            '[GrantAccess] ===== DECRYPTING FROM NEWEST VERSION =====',
          );
          console.log(
            '[GrantAccess] Encrypted data length:',
            newestVersion.encryptedFor[actorUserId]?.length || 0,
          );
          console.log(
            '[GrantAccess] Encrypted data (first 200 chars):',
            newestVersion.encryptedFor[actorUserId]?.substring(0, 200) || 'N/A',
          );
          try {
            plaintext = await decryptMessageForUser(
              newestVersion.encryptedFor[actorUserId],
              keys.privateKey,
            );
            console.log(
              '[GrantAccess] ✓ Decrypted plaintext from version, length:',
              plaintext.length,
            );
            console.log(
              '[GrantAccess] Decrypted content (first 200 chars):',
              plaintext.substring(0, 200),
            );
            console.log('[GrantAccess] Decrypted content (full):', plaintext);
          } catch (versionError) {
            console.error(
              '[GrantAccess] ✗ Failed to decrypt from version:',
              versionError,
            );
            return;
          }
        } else {
          console.error(
            '[GrantAccess] ✗ No encrypted version found for sender in versions array',
          );
          return;
        }
      } else {
        return;
      }
    }
  } else if (originalMessage.versions && originalMessage.versions.length > 0) {
    // Try newest version
    const newestVersion = originalMessage.versions[0];
    if (newestVersion.encryptedFor && newestVersion.encryptedFor[actorUserId]) {
      console.log(
        '[GrantAccess] ===== DECRYPTING FROM NEWEST VERSION (fallback) =====',
      );
      console.log(
        '[GrantAccess] Encrypted data length:',
        newestVersion.encryptedFor[actorUserId]?.length || 0,
      );
      console.log(
        '[GrantAccess] Encrypted data (first 200 chars):',
        newestVersion.encryptedFor[actorUserId]?.substring(0, 200) || 'N/A',
      );
      try {
        plaintext = await decryptMessageForUser(
          newestVersion.encryptedFor[actorUserId],
          keys.privateKey,
        );
        console.log(
          '[GrantAccess] ✓ Decrypted plaintext from version, length:',
          plaintext.length,
        );
        console.log(
          '[GrantAccess] Decrypted content (first 200 chars):',
          plaintext.substring(0, 200),
        );
        console.log('[GrantAccess] Decrypted content (full):', plaintext);
      } catch (error) {
        console.error('[GrantAccess] ✗ Failed to decrypt from version:', error);
        return;
      }
    } else {
      console.error(
        '[GrantAccess] ✗ No encrypted version found for sender in versions array',
      );
      return;
    }
  } else {
    console.error(
      '[GrantAccess] ✗ Cannot find plaintext or encrypted version for sender',
    );
    console.error(
      '[GrantAccess] Message has encryptedFor:',
      !!originalMessage.encryptedFor,
    );
    console.error(
      '[GrantAccess] Message has versions:',
      !!originalMessage.versions,
    );
    if (originalMessage.encryptedFor) {
      console.error(
        '[GrantAccess] encryptedFor keys:',
        Object.keys(originalMessage.encryptedFor),
      );
    }
    return;
  }

  try {
    // Re-encrypt for ALL users (including sender and requesting user)
    let userPubKeys = loadUserPublicKeyEntries();
    if (!userPubKeys) {
      console.error('[GrantAccess] ✗ User public keys not found');
      return;
    }

    // CRITICAL: Ensure the sender's own public key is included
    // This ensures the sender can always decrypt their own messages
    if (!userPubKeys[username]?.publicKey) {
      console.log(
        "[GrantAccess] Adding sender's own public key to userPubKeys",
      );
      userPubKeys = {
        ...userPubKeys,
        [username]: {
          publicKey: keys.publicKey,
          blocked: !!userPubKeys[username]?.blocked,
        },
      };
    }

    // CRITICAL: Ensure the requesting user's public key is included
    // The server should have sent it in the access request, but check anyway
    if (!userPubKeys[requestingUsername]?.publicKey) {
      console.error(
        '[GrantAccess] ✗ Requesting user',
        requestingUserId,
        'public key not found in local storage!',
      );
      console.error(
        '[GrantAccess] ✗ Available users:',
        Object.keys(userPubKeys),
      );
      console.error(
        '[GrantAccess] ✗ This means the requesting user cannot decrypt the message!',
      );
      console.error(
        "[GrantAccess] ✗ The server should have sent the requesting user's public key in the access request",
      );
      alert(
        `Cannot grant access: Public key for ${requestingUsername} not found. Please refresh the page and try again.`,
      );
      return;
    } else {
      console.log(
        '[GrantAccess] ✓ Requesting user',
        requestingUserId,
        'public key found in local storage',
      );
    }

    console.log('[GrantAccess] ===== RE-ENCRYPTING MESSAGE =====');
    console.log(
      '[GrantAccess] Plaintext to encrypt - length:',
      plaintext.length,
    );
    console.log(
      '[GrantAccess] Plaintext to encrypt (first 200 chars):',
      plaintext.substring(0, 200),
    );
    console.log('[GrantAccess] Plaintext to encrypt (full):', plaintext);
    console.log(
      '[GrantAccess] Re-encrypting for',
      Object.keys(userPubKeys).length,
      'users:',
      Object.keys(userPubKeys),
    );
    console.log('[GrantAccess] Sender included:', username in userPubKeys);
    console.log(
      '[GrantAccess] Requesting user included:',
      requestingUsername in userPubKeys,
    );

    // Encrypt for all users including the sender
    const filteredKeys = filterPubKeysForEncryption(userPubKeys, {
      room: originalRoom,
      blockedUsers,
    });
    const encryptedMessage = await encryptForAllUsers(
      plaintext,
      filteredKeys,
      keys.publicKey,
    );

    console.log('[GrantAccess] ===== RE-ENCRYPTION COMPLETE =====');
    console.log(
      '[GrantAccess] Encrypted for',
      filteredKeys ? Object.keys(filteredKeys).length + 1 : 1,
      'users (multi-recipient packet)',
    );
    console.log(
      '[GrantAccess] Encrypted message length:',
      encryptedMessage.length,
    );

    console.log('[GrantAccess] ✓ Encrypted for', 'multiple recipients');
    console.log(
      '[GrantAccess] Socket state - connected:',
      activeSocket.connected,
      'id:',
      activeSocket.id,
    );

    // Send grant access message with a single multi-recipient ciphertext
    const emitData = {
      requestingUserId,
      originalRoom,
      originalRoomId: requireRoomIdByName(originalRoom),
      messageTimestamp,
      encryptedMessage,
    };

    console.log('[GrantAccess] Emit data:', {
      requestingUserId,
      originalRoom,
      messageTimestamp,
      encryptedMessageLength: encryptedMessage.length,
    });

    // Helper function to proceed with emit (using arrow function to avoid ES5 strict mode issues)
    const proceedWithEmit = async () => {
      try {
        // Double-check connection before emitting
        if (!activeSocket.connected) {
          console.error('[GrantAccess] ✗ Socket disconnected before emit!');
          alert('Socket disconnected. Please refresh the page and try again.');
          return;
        }

        console.log(
          '[GrantAccess] About to emit CLIENT_GRANT_ACCESS to server...',
        );
        console.log(
          '[GrantAccess] Calling activeSocket.emit with event:',
          SOCKET_EVENTS.CLIENT_GRANT_ACCESS,
        );
        console.log(
          '[GrantAccess] Emit data size:',
          JSON.stringify(emitData).length,
          'bytes',
        );
        console.log('[GrantAccess] Socket ID:', activeSocket.id);
        console.log('[GrantAccess] Socket connected:', activeSocket.connected);

        // Verify socket is actually ready to send
        const io = (activeSocket as any).io;
        if (io && io.engine) {
          const readyState = io.engine.readyState;
          console.log('[GrantAccess] WebSocket engine readyState:', readyState);
          // readyState: 'opening' = 0, 'open' = 1, 'closing' = 2, 'closed' = 3
          if (readyState !== 'open' && readyState !== 1) {
            console.error(
              '[GrantAccess] ✗ WebSocket engine not ready! readyState:',
              readyState,
            );
            alert(
              'Socket is not ready to send data. Please wait a moment and try again.',
            );
            return;
          }
        }

        // Emit the event - socket.emit returns the socket instance
        console.log('[GrantAccess] Calling emit now...');
        try {
          const keysForSign = await loadKeysAsync();
          if (!keysForSign?.sessionId) {
            alert('Session expired. Please log in again.');
            return;
          }
          void emitSignedMutation(activeSocket, {
            event: SOCKET_EVENTS.CLIENT_GRANT_ACCESS,
            payload: {
              ...emitData,
              sessionId: keysForSign.sessionId,
            },
            userId: actorUserId,
            sessionId: keysForSign.sessionId,
            claims: {
              requestingUserId: emitData.requestingUserId,
              originalRoomId: emitData.originalRoomId,
              messageTimestamp: emitData.messageTimestamp,
              encryptedMessage: emitData.encryptedMessage,
            },
          });
          console.log('[GrantAccess] ✓ emit() call completed without error');
        } catch (emitError) {
          console.error('[GrantAccess] ✗ Error during emit() call:', emitError);
          throw emitError;
        }

        // Log after a short delay to verify state
        setTimeout(() => {
          console.log(
            '[GrantAccess] Socket state after emit - connected:',
            activeSocket.connected,
            'id:',
            activeSocket.id,
          );
          if (!activeSocket.connected) {
            console.error('[GrantAccess] ⚠ Socket disconnected after emit!');
          }
        }, 100);

        console.log(
          '[GrantAccess] ✓ CLIENT_GRANT_ACCESS emit called successfully',
        );
        console.log(
          '[GrantAccess] ✓ Access granted to',
          requestingUserId,
          '- re-encrypted for',
          'multiple recipients',
        );
        console.log('[GrantAccess] ===== GRANT ACCESS COMPLETE =====');
      } catch (error) {
        console.error(
          '[GrantAccess] ✗ Error emitting CLIENT_GRANT_ACCESS:',
          error,
        );
        console.error('[GrantAccess] Error stack:', (error as Error)?.stack);
        console.error('[GrantAccess] Error name:', (error as Error)?.name);
        alert('Failed to send access grant. Please try again.');
      }
    };

    // Wait for socket to be fully connected if it's not already
    if (!activeSocket.connected) {
      console.warn(
        '[GrantAccess] Socket not connected, waiting for connection...',
      );
      return new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          console.error('[GrantAccess] ✗ Socket connection timeout');
          alert('Socket is not connected. Please refresh the page.');
          reject(new Error('Socket connection timeout'));
        }, 5000);

        activeSocket.once('connect', () => {
          clearTimeout(timeout);
          console.log('[GrantAccess] ✓ Socket connected, proceeding with emit');
          // Continue with emit below
          void proceedWithEmit();
          resolve();
        });
      });
    }

    // Proceed with emit
    void proceedWithEmit();
  } catch (error) {
    console.error('[GrantAccess] ✗ Failed to grant access:', error);
    console.error('[GrantAccess] Error details:', error);
  }
};

