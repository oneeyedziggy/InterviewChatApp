import type { Dispatch, SetStateAction } from 'react';
import { type Socket } from '../../websocketClient';
import { type Messages } from '../../../types/types';
import type { JoinRequest } from '../../../contexts/home/homePageTypes';
import { getRoomNameByRoomId, getUsernameByUserId } from '../../identityMap';
import { appendMissingByIdentity } from '../messageState';
import { toDisplayUsers } from '../roomKeys';
import type { RoomOrganization } from '../categoryOrganization';

export type InitSocketArgs = {
  authToken: string;
  username: string;
  setAuthToken: Dispatch<SetStateAction<string>>;
  setChatValues: Dispatch<SetStateAction<Messages>>;
  setUserList: Dispatch<SetStateAction<string[]>>;
  setLoggedInUsers: Dispatch<SetStateAction<string[]>>;
  setActiveUsers: Dispatch<SetStateAction<string[]>>;
  setRoomList: Dispatch<SetStateAction<string[]>>;
  setLeftRooms: Dispatch<SetStateAction<Set<string>>>;
  setCurrentRoom: Dispatch<SetStateAction<string>>;
  setRoomNotifications: Dispatch<SetStateAction<Record<string, number>>>;
  setUserLastSeen: Dispatch<SetStateAction<Record<string, number>>>;
  setUserJoinOrder: Dispatch<SetStateAction<string[] | undefined>>;
  setRoomMembers: Dispatch<SetStateAction<Record<string, Set<string>>>>;
  setActiveJoinRequests: Dispatch<SetStateAction<JoinRequest[]>>;
  getSocket: () => Socket | undefined;
  getLeftRooms: () => Set<string>;
  getChatValues: () => Messages;
  getRoomNotifications: () => Record<string, number>;
  getHiddenDmUnreadBaseline: () => Record<string, number>;
  getCurrentRoom: () => string;
  getRoomList: () => string[];
  setHiddenDmUnreadBaseline: Dispatch<SetStateAction<Record<string, number>>>;
  setSocket: (next: Socket | undefined) => void;
  setRoomOrganization?: (organization: RoomOrganization | undefined) => void;
};

export type HomeSocketContext = InitSocketArgs & {
  socket: Socket;
  /** Mutable state shared across handlers for the lifetime of one socket. */
  session: {
    forcedRoomPayloads: Set<string>;
    preferredRoomFromPrefs: string;
    organization?: RoomOrganization;
    disposed?: boolean;
  };
  refreshDisplayedUserLists: () => void;
  reconcileRoomsWithResolvedNames: (source: string) => void;
  applyPresence: (
    loggedInUsers: unknown,
    activeUsers: unknown,
    options?: { includeUserList?: boolean },
  ) => void;
};

export type RegisterListener = (
  event: string,
  handler: (...args: any[]) => void,
) => void;

const toUsernames = (users: string[]) =>
  users.map((user) => getUsernameByUserId(user) || user);

export const reconcileRoomKeys = <T,>(
  previous: Record<string, T>,
  merge: (existing: T, incoming: T) => T,
): Record<string, T> => {
  const updated = { ...previous };
  let changed = false;
  for (const [room, value] of Object.entries(previous)) {
    const resolved = getRoomNameByRoomId(room);
    if (!resolved || resolved === room) continue;
    updated[resolved] = Object.prototype.hasOwnProperty.call(updated, resolved)
      ? merge(updated[resolved], value)
      : value;
    delete updated[room];
    changed = true;
  }
  return changed ? updated : previous;
};

export const createHomeSocketContext = (
  args: InitSocketArgs,
  socket: Socket,
): HomeSocketContext => {
  const {
    getCurrentRoom,
    setChatValues,
    setCurrentRoom,
    setRoomNotifications,
    setLeftRooms,
    setHiddenDmUnreadBaseline,
    setRoomMembers,
    setUserList,
    setLoggedInUsers,
    setActiveUsers,
  } = args;

  const reconcileRoomsWithResolvedNames = (source: string) => {
    const currentRoom = getCurrentRoom();
    const resolvedCurrentRoom = getRoomNameByRoomId(currentRoom) || currentRoom;
    setChatValues((prev) => reconcileRoomKeys(prev, appendMissingByIdentity));
    setRoomNotifications((prev) => reconcileRoomKeys(prev, Math.max));
    setHiddenDmUnreadBaseline((prev) => reconcileRoomKeys(prev, Math.max));
    setRoomMembers((prev) => reconcileRoomKeys(prev, (a, b) => new Set([...a, ...b])));
    setLeftRooms((prev) => {
      const next = new Set(Array.from(prev, (room) => getRoomNameByRoomId(room) || room));
      return next.size === prev.size && Array.from(prev).every((room) => next.has(room)) ? prev : next;
    });
    if (resolvedCurrentRoom !== currentRoom) {
      console.log(
        `[Socket] Re-resolving currentRoom after ${source} resolved a room name:`,
        { from: currentRoom, to: resolvedCurrentRoom },
      );
      setCurrentRoom(resolvedCurrentRoom);
    }
  };

  const refreshDisplayedUserLists = () => {
    setUserList(toUsernames);
  };

  const applyPresence: HomeSocketContext['applyPresence'] = (
    loggedInUsers,
    activeUsers,
    options = {},
  ) => {
    const loggedInIds = Array.isArray(loggedInUsers)
      ? loggedInUsers.filter((user): user is string => typeof user === 'string' && !!user)
      : [];
    const activeIds = Array.isArray(activeUsers)
      ? activeUsers.filter((user): user is string => typeof user === 'string' && !!user)
      : [];
    setLoggedInUsers(loggedInIds);
    setActiveUsers(activeIds);
    if (options.includeUserList) {
      setUserList(toDisplayUsers([...loggedInIds, ...activeIds]));
    }
  };

  return {
    ...args,
    socket,
    session: { forcedRoomPayloads: new Set(), preferredRoomFromPrefs: '' },
    refreshDisplayedUserLists,
    reconcileRoomsWithResolvedNames,
    applyPresence,
  };
};
