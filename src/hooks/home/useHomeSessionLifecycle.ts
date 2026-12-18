import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { type Socket } from '../../utils/websocketClient';
import { type Messages } from '../../types/types';
import {
  restoreSession,
  revalidateSessionIfStale,
} from '../../utils/homeSession';
import { warmPrivateKeyBroker } from '../../utils/gpg';
import { initializeHomeSocket } from '../../utils/homeSocketInitializer';
import { getBlockedUsers } from '../../utils/userSettings';
import { type JoinRequest } from '../../contexts/home/homePageTypes';
import type { RoomOrganization } from '../../utils/homeSocket/categoryOrganization';

type TenantSnapshot = {
  chatValues: Messages;
  roomList: string[];
  leftRooms: Set<string>;
  currentRoom: string;
  roomNotifications: Record<string, number>;
};

const tenantSnapshots = new Map<string, TenantSnapshot>();
const MAX_TENANT_SNAPSHOTS = 5;

const storeTenantSnapshot = (serverKey: string, snapshot: TenantSnapshot) => {
  tenantSnapshots.delete(serverKey);
  tenantSnapshots.set(serverKey, snapshot);
  while (tenantSnapshots.size > MAX_TENANT_SNAPSHOTS) {
    const oldestServerKey = tenantSnapshots.keys().next().value as
      | string
      | undefined;
    if (!oldestServerKey) return;
    tenantSnapshots.delete(oldestServerKey);
  }
};

const routeServerKey = (): string =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get('server') || '';

const publishTenantUnreadCount = (
  serverKey: string,
  roomNotifications: Record<string, number>,
) => {
  if (typeof window === 'undefined' || !serverKey) return;
  const unread = Object.values(roomNotifications).reduce(
    (total, count) => total + Math.max(0, count || 0),
    0,
  );
  window.dispatchEvent(
    new CustomEvent('tenant-unread-changed', {
      detail: { serverKey, unread },
    }),
  );
};

type UseHomeSessionLifecycleArgs = {
  authToken: string;
  username: string;
  setAuthToken: Dispatch<SetStateAction<string>>;
  setUsername: Dispatch<SetStateAction<string>>;
  setBlockedUsers: Dispatch<SetStateAction<string[]>>;
  setChatValues: Dispatch<SetStateAction<Messages>>;
  setUserList: Dispatch<SetStateAction<string[]>>;
  setLoggedInUsers: Dispatch<SetStateAction<string[]>>;
  setActiveUsers: Dispatch<SetStateAction<string[]>>;
  setRoomList: Dispatch<SetStateAction<string[]>>;
  setCurrentRoom: Dispatch<SetStateAction<string>>;
  setRoomNotifications: Dispatch<SetStateAction<Record<string, number>>>;
  setUserLastSeen: Dispatch<SetStateAction<Record<string, number>>>;
  setUserJoinOrder: Dispatch<SetStateAction<string[] | undefined>>;
  setRoomMembers: Dispatch<SetStateAction<Record<string, Set<string>>>>;
  setActiveJoinRequests: Dispatch<SetStateAction<JoinRequest[]>>;
  setIsSwitchingServer: Dispatch<SetStateAction<boolean>>;
  onForceReauth: () => void;
  getSocket: () => Socket | undefined;
  getLeftRooms: () => Set<string>;
  getChatValues: () => Messages;
  getRoomNotifications: () => Record<string, number>;
  getHiddenDmUnreadBaseline: () => Record<string, number>;
  setLeftRooms: Dispatch<SetStateAction<Set<string>>>;
  setHiddenDmUnreadBaseline: Dispatch<SetStateAction<Record<string, number>>>;
  getCurrentRoom: () => string;
  getRoomList: () => string[];
  setSocket: (next: Socket | undefined) => void;
  setRoomOrganization?: (organization: RoomOrganization | undefined) => void;
};

export const useHomeSessionLifecycle = ({
  authToken,
  username,
  setAuthToken,
  setUsername,
  setBlockedUsers,
  setChatValues,
  setUserList,
  setLoggedInUsers,
  setActiveUsers,
  setRoomList,
  setCurrentRoom,
  setRoomNotifications,
  setUserLastSeen,
  setUserJoinOrder,
  setRoomMembers,
  setActiveJoinRequests,
  setIsSwitchingServer,
  onForceReauth,
  getSocket,
  getLeftRooms,
  getChatValues,
  getRoomNotifications,
  getHiddenDmUnreadBaseline,
  setLeftRooms,
  setHiddenDmUnreadBaseline,
  getCurrentRoom,
  getRoomList,
  setSocket,
  setRoomOrganization,
}: UseHomeSessionLifecycleArgs) => {
  const initializeSession = async (
    sessionIdToVerify: string,
    usernameToSet: string,
  ) => {
    console.log('[Home] Initializing session for user:', usernameToSet);

    setAuthToken(sessionIdToVerify);
    setUsername(usernameToSet);
  };

  useEffect(() => {
    let cancelled = false;
    let lastServerKey = routeServerKey();

    const restore = async () => {
      await restoreSession({
        isCancelled: () => cancelled,
        initializeSession,
        onForceReauth,
      });
    };

    void restore();

    const revalidateOnForeground = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      void warmPrivateKeyBroker();
      void revalidateSessionIfStale({
        isCancelled: () => cancelled,
        initializeSession,
        onForceReauth,
      });
    };
    const warmBeforePageHide = () => {
      void warmPrivateKeyBroker();
    };
    window.addEventListener('focus', revalidateOnForeground);
    window.addEventListener('pagehide', warmBeforePageHide);
    document.addEventListener('visibilitychange', revalidateOnForeground);
    const handleServerNavigation = (event: Event) => {
      const handoff = (
        event as CustomEvent<{
          sessionId?: string;
          username?: string;
        }>
      ).detail;
      const socket = getSocket();
      if (socket?.connected) {
        socket.disconnect();
      }
      setSocket(undefined);
      setRoomOrganization?.(undefined);
      if ((window as any).__socket?.connected) {
        (window as any).__socket.disconnect();
        (window as any).__socket = undefined;
      }
      const nextServerKey = routeServerKey();
      if (lastServerKey) {
        const snapshot = {
          chatValues: getChatValues(),
          roomList: getRoomList(),
          leftRooms: new Set(getLeftRooms()),
          currentRoom: getCurrentRoom(),
          roomNotifications: getRoomNotifications(),
        };
        storeTenantSnapshot(lastServerKey, snapshot);
        publishTenantUnreadCount(lastServerKey, snapshot.roomNotifications);
      }
      const nextSnapshot = tenantSnapshots.get(nextServerKey);
      setChatValues(nextSnapshot?.chatValues || {});
      setRoomList(nextSnapshot?.roomList || []);
      setCurrentRoom(nextSnapshot?.currentRoom || '');
      setLeftRooms(nextSnapshot?.leftRooms || new Set());
      setRoomNotifications(nextSnapshot?.roomNotifications || {});
      setHiddenDmUnreadBaseline({});
      setUserList([]);
      setLoggedInUsers([]);
      setActiveUsers([]);
      setUserLastSeen({});
      setUserJoinOrder(undefined);
      setRoomMembers({});
      setActiveJoinRequests([]);
      lastServerKey = nextServerKey;
      if (handoff?.sessionId && handoff.username) {
        setIsSwitchingServer(false);
        setAuthToken(handoff.sessionId);
        setUsername(handoff.username);
      } else {
        setIsSwitchingServer(true);
        setAuthToken('');
        setUsername('');
        void restore();
      }
    };
    window.addEventListener('popstate', handleServerNavigation);

    return () => {
      cancelled = true;
      window.removeEventListener('popstate', handleServerNavigation);
      window.removeEventListener('focus', revalidateOnForeground);
      window.removeEventListener('pagehide', warmBeforePageHide);
      document.removeEventListener('visibilitychange', revalidateOnForeground);
    };
    // initializeSession intentionally omitted to preserve mount-only behavior
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setBlockedUsers(getBlockedUsers());
  }, [setBlockedUsers]);

  useEffect(() => {
    let effectDisposed = false;
    let disposeSocket: (() => void) | undefined;
    console.log(
      '[Home] useEffect triggered, authToken:',
      authToken,
      'username:',
      username,
    );
    if (authToken && username) {
      setRoomOrganization?.(undefined);
      setIsSwitchingServer(false);
      console.log('[Home] Calling socketInitializer');
      void initializeHomeSocket({
        authToken,
        username,
        setAuthToken,
        setChatValues,
        setUserList,
        setLoggedInUsers,
        setActiveUsers,
        setRoomList,
        setLeftRooms,
        setCurrentRoom,
        setRoomNotifications,
        setUserLastSeen,
        setUserJoinOrder,
        setRoomMembers,
        setActiveJoinRequests,
        getSocket,
        getLeftRooms,
        getChatValues,
        getRoomNotifications,
        getHiddenDmUnreadBaseline,
        getCurrentRoom,
        getRoomList,
        setSocket,
        setRoomOrganization,
        setHiddenDmUnreadBaseline,
      }).then((dispose) => {
        if (effectDisposed) {
          dispose();
          return;
        }
        disposeSocket = dispose;
      });
    } else {
      setRoomOrganization?.(undefined);
      console.log('[Home] No authToken, skipping socket initialization');
    }

    return () => {
      effectDisposed = true;
      disposeSocket?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, username]);
};
