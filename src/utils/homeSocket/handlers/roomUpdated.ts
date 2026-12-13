import { SOCKET_EVENTS } from '../../../constants';
import { getRoomNameByRoomId, removeRoomIdentity } from '../../identityMap';
import { applyEncryptedRoomDirectory } from '../identityDirectory';
import { asRecord } from '../payloadGuards';
import { withVerifiedPayload } from '../serverSignature';
import { appendMissingByIdentity } from '../messageState';
import type { HomeSocketContext, RegisterListener } from './context';

export const registerRoomUpdatedHandler = (ctx: HomeSocketContext, on: RegisterListener) => {
  on(SOCKET_EVENTS.SERVER_ROOM_UPDATED, withVerifiedPayload(SOCKET_EVENTS.SERVER_ROOM_UPDATED, async payload => {
    const data = asRecord(payload);
    if (!data || typeof data.roomId !== 'string' || !data.roomId || data.roomId.startsWith('@dmid:') ||
        typeof data.deleted !== 'boolean') {
      console.error('[Socket] Invalid room update');
      return;
    }
    const roomId = data.roomId;
    const previousName = getRoomNameByRoomId(roomId) || roomId;
    if (data.deleted) removeRoomIdentity(roomId);
    else await applyEncryptedRoomDirectory(data);
    if (ctx.session.disposed) return;
    const nextName = getRoomNameByRoomId(roomId) || previousName;
    const matches = (name: string) => name === roomId || name === previousName;
    const updateMap = <T,>(previous: Record<string, T>, merge?: (a: T, b: T) => T): Record<string, T> => {
      const next = { ...previous };
      for (const key of Object.keys(previous)) {
        if (!matches(key)) continue;
        if (!data.deleted && key !== nextName) {
          next[nextName] = next[nextName] !== undefined && merge ? merge(next[nextName], previous[key]) : previous[key];
        }
        if (data.deleted || key !== nextName) delete next[key];
      }
      return next;
    };
    ctx.setChatValues(previous => updateMap(previous, appendMissingByIdentity));
    ctx.setRoomNotifications(previous => updateMap(previous, Math.max));
    ctx.setRoomMembers(previous => updateMap(previous, (a, b) => new Set([...a, ...b])));
    ctx.setHiddenDmUnreadBaseline(previous => updateMap(previous, Math.max));
    ctx.setLeftRooms(previous => new Set(Array.from(previous).flatMap(name =>
      matches(name) ? data.deleted ? [] : [nextName] : [name])));
    ctx.setRoomList(previous => Array.from(new Set(previous.flatMap(name =>
      matches(name) ? data.deleted ? [] : [nextName] : [name]))));
    if (matches(ctx.getCurrentRoom())) {
      const fallback = ctx.getRoomList().find(name => !matches(name) && !ctx.getLeftRooms().has(name)) || '';
      ctx.setCurrentRoom(data.deleted ? fallback : nextName);
    }
  }));
};
