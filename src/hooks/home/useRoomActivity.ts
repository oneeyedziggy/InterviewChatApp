import { useEffect, useState } from 'react';
import { SOCKET_EVENTS } from '../../constants';
import type { Message } from '../../types/types';
import { captureIdentityScope, isIdentityScopeCurrent } from '../../utils/identityMap';
import type { Socket } from '../../utils/websocketClient';

type ActivityRoom = { roomId: string; name: string };

function isCandidate(value: unknown, roomId: string): value is Message {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const message = value as Record<string, unknown>;
  return typeof message.id === 'string' && message.id !== '' &&
    typeof message.timestamp === 'number' && Number.isSafeInteger(message.timestamp) && message.timestamp >= 0 &&
    typeof message.userId === 'string' && message.roomId === roomId &&
    typeof message.content === 'string' &&
    (message.encryptedMessage === undefined || typeof message.encryptedMessage === 'string') &&
    (message.encryptedFor == null || (typeof message.encryptedFor === 'object' && !Array.isArray(message.encryptedFor))) &&
    (message.versions === undefined || Array.isArray(message.versions));
}

export function useRoomActivity(
  socket: Socket | undefined,
  rooms: ActivityRoom[],
  blockedUsers: string[],
  enabled: boolean,
) {
  const [state, setState] = useState<{ key: string; activity: Record<string, number>; error: string }>({ key: '', activity: {}, error: '' });
  const roomKey = JSON.stringify(rooms);
  const blockedKey = JSON.stringify(blockedUsers);
  const scope = captureIdentityScope();
  const stateKey = JSON.stringify([scope.serverId, scope.accountUserId, roomKey, blockedKey]);

  useEffect(() => {
    let active = true;
    let running = false;
    let pending = false;
    let timer: number | undefined;
    if (!enabled || !socket || !scope.serverId || !scope.accountUserId) {
      return () => { active = false; };
    }
    const captured = { serverId: scope.serverId, accountUserId: scope.accountUserId };
    const targets = JSON.parse(roomKey) as ActivityRoom[];
    const blocked = new Set(JSON.parse(blockedKey) as string[]);
    const fetchActivity = async () => {
      const { loadKeysAsync } = await import('../../utils/gpg');
      const { decryptIncomingMessage, isBlockedAuthor, isEncryptedMessageWithoutReadableContent } =
        await import('../../utils/homeSocket/messageState');
      const keys = await loadKeysAsync();
      if (!keys || keys.userId !== captured.accountUserId || !isIdentityScopeCurrent(captured)) {
        throw new Error('Activity account or server changed.');
      }
      if (!socket.connected || !socket.request) throw new Error('Activity connection is unavailable.');
      const activity: Record<string, number> = {};
      for (const room of targets) {
        let beforeId = '@start';
        let beforeTimestamp = 0;
        while (active) {
          const response = await socket.request(SOCKET_EVENTS.CLIENT_CATEGORY_ACTIVITY, {
            roomId: room.roomId, beforeId, beforeTimestamp,
          });
          if (!active || !isIdentityScopeCurrent(captured)) return;
          const result = response.result;
          if (!response.outcome.success || !result || result.action !== SOCKET_EVENTS.CLIENT_CATEGORY_ACTIVITY ||
              result.success !== true || result.roomId !== room.roomId || !Array.isArray(result.candidates) ||
              typeof result.hasMore !== 'boolean' || !result.candidates.every(candidate => isCandidate(candidate, room.roomId))) {
            throw new Error(response.outcome.message || 'Invalid room activity response.');
          }
          const candidates: Message[] = result.candidates;
          for (const candidate of candidates) {
            if (isBlockedAuthor(candidate, blocked)) continue;
            const decrypted = await decryptIncomingMessage(candidate, keys, captured.accountUserId, { normalizeDecrypted: true });
            if (!isEncryptedMessageWithoutReadableContent(decrypted)) {
              activity[room.name] = candidate.timestamp;
              break;
            }
          }
          if (activity[room.name] !== undefined || !result.hasMore) break;
          const last = candidates[candidates.length - 1];
          if (!last?.id || (last.id === beforeId && last.timestamp === beforeTimestamp)) {
            throw new Error('Invalid room activity cursor.');
          }
          beforeId = last.id;
          beforeTimestamp = last.timestamp;
        }
      }
      if (active && isIdentityScopeCurrent(captured)) setState({ key: stateKey, activity, error: '' });
    };
    const run = () => {
      if (!active) return;
      if (running) { pending = true; return; }
      running = true;
      void fetchActivity().catch(error => {
        console.error('[room activity] Failed to load activity:', error);
        if (active) setState(current => ({ key: stateKey, activity: current.key === stateKey ? current.activity : {}, error: 'Unable to load room activity.' }));
      }).finally(() => {
        running = false;
        if (active && pending) { pending = false; schedule(); }
      });
    };
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(run, 100);
    };
    socket.on(SOCKET_EVENTS.SERVER_MESSAGE, schedule);
    socket.on('connect', schedule);
    schedule();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      socket.off(SOCKET_EVENTS.SERVER_MESSAGE, schedule);
      socket.off('connect', schedule);
    };
  }, [socket, enabled, roomKey, blockedKey, scope.serverId, scope.accountUserId, stateKey]);

  return enabled && state.key === stateKey ? state : { activity: {}, error: '' };
}
