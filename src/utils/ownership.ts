import { useEffect, useState } from 'react';
import type { Socket } from './websocketClient';
import { getDmParticipants, isDmRoom } from './dmRooms';

export type RoomOwnershipStatus = {
  explicit: string[];
  effective: string[];
  inherited: boolean;
};

export type OwnershipSnapshot = {
  serverOwners: string[];
  roomOwners: Record<string, RoomOwnershipStatus>;
};

export type OwnershipEvent = {
  id: string;
  action: 'add' | 'transfer' | 'relinquish' | 'bootstrap';
  scope: 'server' | 'room';
  serverId: string;
  roomId?: string;
  actorId: string;
  previousOwners: string[];
  newOwners: string[];
  timestamp: number;
};

const OWNERSHIP_CHANGED_EVENT = 'ownership-state-changed';
let ownershipSnapshot: OwnershipSnapshot = {
  serverOwners: [],
  roomOwners: {},
};
let latestOwnershipEvent: OwnershipEvent | null = null;

const normalizeIds = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ).sort();
};

export const getOwnershipSnapshot = () => ownershipSnapshot;

export const isProtectedOwner = (
  snapshot: OwnershipSnapshot,
  userId: string,
  roomId?: string,
  room?: string,
): boolean => {
  if (room && isDmRoom(room)) {
    return !!getDmParticipants(room)?.includes(userId) &&
      snapshot.serverOwners.includes(userId);
  }
  return snapshot.serverOwners.includes(userId) ||
    (!!roomId && !!snapshot.roomOwners[roomId]?.effective.includes(userId));
};

export const getLatestOwnershipEvent = () => latestOwnershipEvent;

export const setOwnershipSnapshot = (snapshot: OwnershipSnapshot) => {
  ownershipSnapshot = {
    serverOwners: normalizeIds(snapshot.serverOwners),
    roomOwners: Object.fromEntries(
      Object.entries(snapshot.roomOwners || {}).map(([roomId, status]) => [
        roomId,
        {
          explicit: normalizeIds(status.explicit),
          effective: normalizeIds(status.effective),
          inherited: !!status.inherited,
        },
      ]),
    ),
  };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OWNERSHIP_CHANGED_EVENT));
  }
};

export const applyOwnershipEvent = (event: OwnershipEvent) => {
  latestOwnershipEvent = event;
  if (event.scope === 'server') {
    ownershipSnapshot = {
      ...ownershipSnapshot,
      serverOwners: normalizeIds(event.newOwners),
    };
  } else if (event.scope === 'room' && event.roomId) {
    const inherited =
      event.action === 'relinquish' &&
      ownershipSnapshot.roomOwners[event.roomId]?.explicit.length === 1;
    ownershipSnapshot = {
      ...ownershipSnapshot,
      roomOwners: {
        ...ownershipSnapshot.roomOwners,
        [event.roomId]: {
          explicit: inherited ? [] : normalizeIds(event.newOwners),
          effective: normalizeIds(event.newOwners),
          inherited,
        },
      },
    };
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OWNERSHIP_CHANGED_EVENT));
  }
};

export const useOwnershipSnapshot = () => {
  const [snapshot, setSnapshot] = useState(getOwnershipSnapshot);
  useEffect(() => {
    const refresh = () => setSnapshot(getOwnershipSnapshot());
    window.addEventListener(OWNERSHIP_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(OWNERSHIP_CHANGED_EVENT, refresh);
  }, []);
  return snapshot;
};

export const mutateServerOwner = async (
  socket: Socket | undefined,
  action: 'add' | 'transfer' | 'relinquish',
  targetUserId = '',
) => {
  const { loadKeysAsync } = await import('./gpg');
  const keys = await loadKeysAsync();
  if (!socket || !keys?.userId || !keys.sessionId) {
    throw new Error('Reconnect and verify your account before changing ownership.');
  }
  const request = socket.request;
  if (!request) {
    throw new Error('This connection does not support ownership changes.');
  }
  const event =
    action === 'add'
      ? 'clientServerOwnerAdd'
      : action === 'transfer'
        ? 'clientServerOwnerTransfer'
        : 'clientServerOwnerRelinquish';
  const response = await request.call(
    socket,
    event,
    targetUserId ? { targetUserId } : {},
  );
  if (!response.outcome.success) {
    throw new Error(
      response.outcome.message ||
        (typeof response.result?.message === 'string'
          ? response.result.message
          : undefined) ||
        (response.outcome.code
          ? `Ownership change failed (${response.outcome.code}).`
          : undefined) ||
        'The ownership change could not be confirmed.',
    );
  }
  if (response.result && response.result.success === false) {
    throw new Error(
      typeof response.result.message === 'string'
        ? response.result.message
        : 'The ownership change was rejected.',
    );
  }
};

export const mutateRoomOwner = async (
  socket: Socket | undefined,
  roomId: string,
  action: 'add' | 'transfer' | 'relinquish',
  targetUserId = '',
) => {
  const { loadKeysAsync } = await import('./gpg');
  const keys = await loadKeysAsync();
  if (!socket || !keys?.userId || !keys.sessionId) {
    throw new Error('Reconnect and verify your account before changing ownership.');
  }
  const request = socket.request;
  if (!request) {
    throw new Error('This connection does not support ownership changes.');
  }
  if (!roomId) throw new Error('Missing authoritative room identity.');
  const event =
    action === 'add'
      ? 'clientRoomOwnerAdd'
      : action === 'transfer'
        ? 'clientRoomOwnerTransfer'
        : 'clientRoomOwnerRelinquish';
  const response = await request.call(socket, event, {
    roomId,
    ...(targetUserId ? { targetUserId } : {}),
  });
  if (!response.outcome.success) {
    throw new Error(
      response.outcome.message ||
        (typeof response.result?.message === 'string'
          ? response.result.message
          : undefined) ||
        (response.outcome.code
          ? `Ownership change failed (${response.outcome.code}).`
          : undefined) ||
        'The ownership change could not be confirmed.',
    );
  }
  if (response.result && response.result.success === false) {
    throw new Error(
      typeof response.result.message === 'string'
        ? response.result.message
        : 'The ownership change was rejected.',
    );
  }
};
