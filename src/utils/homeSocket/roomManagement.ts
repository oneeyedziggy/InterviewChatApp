import { SOCKET_EVENTS } from '../../constants';
import { encryptForAllUsers, loadKeysAsync } from '../gpg';
import { getRoomDirectoryTimestampSnapshot, requireRoomIdByName } from '../identityMap';
import { countUnicodeCodePoints, normalizeRoomName } from '../unicode';
import { requireValidNameLength } from '../nameValidation';
import { sha256Hex } from '../crypto/sha256';
import { isDmRoom } from '../dmRooms';
import type { Socket } from '../websocketClient';
import { collectEncryptionRecipients } from './identityDirectory';

export const canManageRooms = (username: string, authToken: string): boolean => !!username && !!authToken;

const request = async (socket: Socket, event: string, payload: Record<string, unknown>) => {
  if (!socket.connected || !socket.request) throw new Error('Reconnect before managing rooms.');
  const result = await socket.request(event, payload);
  if (!result.outcome.success || result.result?.action !== event || result.result.success !== true) {
    throw new Error(result.outcome.message || 'Unable to confirm room changes.');
  }
};

export const renameRegularRoom = async (socket: Socket, room: string, label: string) => {
  requireValidNameLength(label, 'Room name');
  if (isDmRoom(room) || !label.trim()) throw new Error('Enter a name for a regular room.');
  const roomId = requireRoomIdByName(room);
  const keys = await loadKeysAsync();
  if (!keys?.publicKey) throw new Error('Log in again before renaming rooms.');
  const expectedUpdatedAt = getRoomDirectoryTimestampSnapshot()[roomId] || 0;
  await request(socket, SOCKET_EVENTS.CLIENT_ROOM_RENAME, {
    roomId,
    roomNameCiphertext: await encryptForAllUsers(label.trim(), collectEncryptionRecipients(), keys.publicKey),
    roomNameHash: await sha256Hex(normalizeRoomName(label)),
    nameLength: countUnicodeCodePoints(label.trim()),
    expectedUpdatedAt,
    directoryUpdatedAt: Math.max(Date.now(), expectedUpdatedAt + 1),
  });
};

export const deleteRegularRoom = async (socket: Socket, room: string, revision: number) => {
  if (isDmRoom(room)) throw new Error('Direct messages cannot be deleted as shared rooms.');
  await request(socket, SOCKET_EVENTS.CLIENT_ROOM_DELETE, { roomId: requireRoomIdByName(room), revision });
};
