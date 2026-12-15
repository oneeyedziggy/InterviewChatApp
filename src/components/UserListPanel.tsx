import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { styled } from 'styled-components';
import { ScrollableDiv } from './styled/ScrollableDiv';
import { ContextMenuItem, ContextMenuSurface } from './styled/ContextMenu';
import { ConfirmPopover } from './ConfirmPopover';
import {
  CONTEXT_MENU_CLOSE_EVENT,
  closeOtherContextMenus,
} from '../utils/contextMenuEvents';
import { isUserBlocked } from '../utils/userSettings';
import {
  getCurrentUserId,
  getUserDisplayLabel,
  getUserIdByUsername,
  getUsernameByUserId,
} from '../utils/identityMap';
import { handleContextMenuKeyDown } from '../utils/contextMenuKeyboard';
import { OwnershipDialog } from './OwnershipDialog';
import {
  useOwnershipSnapshot,
  type OwnershipSnapshot,
} from '../utils/ownership';
import type { Socket } from '../utils/websocketClient';

const MenuButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 21px;
  height: 19px;
  flex: 0 0 21px;
  border: 1px solid #aab5c5;
  border-radius: 5px;
  background: #f3f6fb;
  cursor: pointer;
  padding: 0;
  font-size: 17px;
  font-weight: 800;
  line-height: 1;
  color: #14253d;

  &:hover {
    background: #d8e4f4;
    border-color: #14253d;
  }

  &:focus-visible {
    outline: 2px solid #14253d;
    outline-offset: 2px;
  }
`;

const UserName = styled.span`
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const OwnershipBadge = styled.span`
  flex: 0 0 auto;
  margin-left: 3px;
  padding: 1px 4px;
  border: 1px solid var(--app-border);
  border-radius: 4px;
  background: var(--app-panel);
  color: var(--app-fg);
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
`;

const UserRow = styled.div<{
  $isSelf?: boolean;
  $loggedIn?: boolean;
  $blocked?: boolean;
}>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-style: none;
  border-radius: 5px;
  background-color: ${(p) =>
    p.$blocked ? '#f2f4f7' : p.$isSelf ? '#b8ccee' : '#e5edf9'};
  color: ${(p) =>
    p.$blocked
      ? '#9ca8ba'
      : p.$isSelf
        ? '#0c1b33'
        : p.$loggedIn
          ? '#27486c'
          : '#516b8d'};
  font-weight: ${(p) => (p.$isSelf ? 700 : p.$loggedIn ? 500 : 400)};
  margin: 0 2px 2px 0;
  padding: 2px 3px 2px 7px;
  font-size: 12px;
  position: relative;

  &:hover {
    background-color: ${(p) =>
      p.$blocked ? '#e6e9ed' : p.$isSelf ? '#a8bfdc' : '#d7e2f1'};
  }
`;

const SectionLabel = styled.div`
  font-size: 11px;
  color: #666;
  margin-top: 2px;
  margin-bottom: 2px;
  font-weight: bold;
`;

type PendingAction =
  | { type: 'block'; user: string; anchor: DOMRect }
  | { type: 'sendKey'; user: string; anchor: DOMRect };

type UserListPanelProps = {
  currentUsername: string;
  loggedInUsers: string[];
  activeUsers: string[];
  userLastSeen: Record<string, number>;
  blockedUsers: string[];
  onMessageUser: (user: string) => void;
  onSendPublicKey: (user: string) => void;
  onBlockUser: (user: string) => void;
  onUnblockUser: (user: string) => void;
  currentRoomId?: string;
  currentRoomLabel?: string;
  socket?: Socket;
};

const UserListEntry = ({
  user,
  loggedIn,
  blocked,
  onMessageUser,
  onSendPublicKey,
  onBlockUser,
  onUnblockUser,
  currentRoomId,
  currentRoomLabel,
  socket,
  currentUserId,
  ownership,
}: {
  user: string;
  loggedIn: boolean;
  blocked: boolean;
  onMessageUser: (user: string) => void;
  onSendPublicKey: (user: string) => void;
  onBlockUser: (user: string) => void;
  onUnblockUser: (user: string) => void;
  currentRoomId?: string;
  currentRoomLabel?: string;
  socket?: Socket;
  currentUserId?: string;
  ownership: OwnershipSnapshot;
}) => {
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [ownershipScope, setOwnershipScope] = useState<
    'server' | 'room' | null
  >(null);

  const isSelf = user === currentUserId;
  const label = getUserDisplayLabel(user);
  const serverOwner = ownership.serverOwners.includes(user);
  const roomStatus = currentRoomId
    ? ownership.roomOwners[currentRoomId]
    : undefined;
  const roomOwnerIds = roomStatus?.effective ?? ownership.serverOwners;
  const roomOwner = !!currentRoomId && roomOwnerIds.includes(user);
  const inheritedRoomOwner =
    roomOwner &&
    ownership.serverOwners.includes(user) &&
    !roomStatus?.explicit.includes(user);
  const currentUserIsServerOwner = !!currentUserId &&
    ownership.serverOwners.includes(currentUserId);
  const currentUserIsRoomOwner =
    !!currentRoomId && !!currentUserId && roomOwnerIds.includes(currentUserId);
  const ownerLabel = label === user ? label : `${label} [${user}]`;

  useEffect(() => {
    if (!menuAnchor) return;
    const close = () => setMenuAnchor(null);
    const closeViaSharedSignal = () => setMenuAnchor(null);
    document.addEventListener('mousedown', close);
    window.addEventListener(CONTEXT_MENU_CLOSE_EVENT, closeViaSharedSignal);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener(
        CONTEXT_MENU_CLOSE_EVENT,
        closeViaSharedSignal,
      );
    };
  }, [menuAnchor]);

  const openConfirm = (type: 'block' | 'sendKey', e: React.MouseEvent) => {
    const anchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenuAnchor(null);
    closeOtherContextMenus();
    setPending({ type, user, anchor });
  };

  return (
    <UserRow
      $isSelf={isSelf}
      $loggedIn={loggedIn}
      $blocked={!isSelf && blocked}
    >
      <UserName title={ownerLabel}>
        {label} {!isSelf && blocked ? '⊘' : loggedIn ? '🟢' : '⚫'}
      </UserName>
      {serverOwner && (
        <OwnershipBadge title="Server owner" aria-label="Server owner">
          Server owner
        </OwnershipBadge>
      )}
      {roomOwner && (
        <OwnershipBadge
          title={
            inheritedRoomOwner
              ? 'Room owner (inherited from server)'
              : 'Room owner'
          }
          aria-label={
            inheritedRoomOwner
              ? 'Room owner, inherited from server'
              : 'Room owner'
          }
        >
          Room owner
        </OwnershipBadge>
      )}
      <MenuButton
        type="button"
        aria-label={`Actions for ${label}`}
        title={`Actions for ${ownerLabel}`}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          e.stopPropagation();
          const anchor = (
            e.currentTarget as HTMLElement
          ).getBoundingClientRect();
          setPending(null);
          setMenuAnchor((current) => {
            const next = current ? null : anchor;
            if (!current) {
              closeOtherContextMenus();
            }
            return next;
          });
        }}
      >
        ⋯
      </MenuButton>
      {menuAnchor &&
        createPortal(
          <ContextMenuSurface
            role="menu"
            $top={menuAnchor.bottom + 4}
            $left={Math.max(8, menuAnchor.right - 140)}
            $zIndex={12010}
            $minWidth={150}
            onMouseDown={(e: MouseEvent<HTMLElement>) => e.stopPropagation()}
            onKeyDown={(event: ReactKeyboardEvent<HTMLElement>) =>
              handleContextMenuKeyDown(event, () => setMenuAnchor(null))
            }
          >
            <ContextMenuItem
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuAnchor(null);
                onMessageUser(user);
              }}
            >
              Message
            </ContextMenuItem>
            <ContextMenuItem
              type="button"
              role="menuitem"
              title="Send a copy of your account keys/settings so this user can import and log into it on any device they use."
              onClick={(e: MouseEvent<HTMLButtonElement>) =>
                openConfirm('sendKey', e)
              }
            >
              Send private key
            </ContextMenuItem>
            {!isSelf && blocked ? (
              <ContextMenuItem
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuAnchor(null);
                  onUnblockUser(user);
                }}
              >
                Unblock
              </ContextMenuItem>
            ) : !isSelf ? (
              <ContextMenuItem
                type="button"
                role="menuitem"
                $danger
                onClick={(e: MouseEvent<HTMLButtonElement>) =>
                  openConfirm('block', e)
                }
              >
                Block
              </ContextMenuItem>
            ) : null}
            {currentUserIsServerOwner &&
              (isSelf || !serverOwner) && (
                <ContextMenuItem
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuAnchor(null);
                    setOwnershipScope('server');
                  }}
                >
                  {isSelf ? 'Manage server ownership' : 'Add as server co-owner'}
                </ContextMenuItem>
              )}
            {currentUserIsRoomOwner &&
              currentRoomId &&
              (isSelf || !roomOwner) && (
                <ContextMenuItem
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuAnchor(null);
                    setOwnershipScope('room');
                  }}
                >
                  {isSelf ? 'Manage room ownership' : 'Add as room co-owner'}
                </ContextMenuItem>
              )}
          </ContextMenuSurface>,
          document.body,
        )}
      {ownershipScope && (
        <OwnershipDialog
          open
          scope={ownershipScope}
          roomId={ownershipScope === 'room' ? currentRoomId : undefined}
          roomLabel={ownershipScope === 'room' ? currentRoomLabel : undefined}
          initialTargetUserId={isSelf ? undefined : user}
          socket={socket}
          onClose={() => setOwnershipScope(null)}
        />
      )}
      {pending?.type === 'block' && pending.user === user && (
        <ConfirmPopover
          message={`Block ${label}? You will no longer see their messages or encrypt for them.`}
          confirmLabel="Block"
          variant="danger"
          anchorRect={pending.anchor}
          onConfirm={() => {
            onBlockUser(user);
            setPending(null);
          }}
          onCancel={() => setPending(null)}
        />
      )}
      {pending?.type === 'sendKey' && pending.user === user && (
        <ConfirmPopover
          message={`Send your private key bundle to ${label}?`}
          confirmLabel="Send"
          variant="primary"
          anchorRect={pending.anchor}
          onConfirm={() => {
            onSendPublicKey(user);
            setPending(null);
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </UserRow>
  );
};

export const UserListPanel = ({
  loggedInUsers,
  activeUsers,
  userLastSeen,
  blockedUsers,
  onMessageUser,
  onSendPublicKey,
  onBlockUser,
  onUnblockUser,
  currentRoomId,
  currentRoomLabel,
  socket,
}: UserListPanelProps) => {
  const ownership = useOwnershipSnapshot();
  const currentUserId = getCurrentUserId();
  const sortByLastSeen = useCallback(
    (a: string, b: string) => (userLastSeen[b] || 0) - (userLastSeen[a] || 0),
    [userLastSeen],
  );

  const blockedSet = new Set(blockedUsers.filter((u) => u !== 'undefined'));
  const blockedKeysById = new Map(
    Array.from(blockedSet, (key) => [
      getUsernameByUserId(key) ? key : getUserIdByUsername(key) || key,
      key,
    ]),
  );
  const isBlocked = (user: string) =>
    blockedKeysById.has(user) || isUserBlocked(user);

  const loggedInSorted = loggedInUsers
    .filter((u) => u !== 'undefined')
    .sort(sortByLastSeen);
  const activeSorted = activeUsers
    .filter((u) => u !== 'undefined' && !loggedInUsers.includes(u))
    .sort(sortByLastSeen);

  const filteredLoggedIn = loggedInSorted.filter((u) => !isBlocked(u));
  const filteredActive = activeSorted.filter((u) => !isBlocked(u));

  const blockedFromLists = [...loggedInSorted, ...activeSorted].filter((u) =>
    isBlocked(u),
  );
  const blockedDetached = Array.from(blockedKeysById.keys()).filter(
    (u) =>
      u !== 'undefined' &&
      !loggedInSorted.includes(u) &&
      !activeSorted.includes(u),
  );
  const blockedList = Array.from(
    new Set([...blockedFromLists, ...blockedDetached]),
  ).sort(sortByLastSeen);

  return (
    <>
      <ScrollableDiv $padding="0 2px 0 0" $border="none">
        {filteredLoggedIn.length > 0 && (
          <>
            <SectionLabel>Logged In ({filteredLoggedIn.length}):</SectionLabel>
            {filteredLoggedIn.map((user) => (
              <UserListEntry
                key={user}
                user={user}
                loggedIn
                blocked={isBlocked(user)}
                onMessageUser={onMessageUser}
                onSendPublicKey={onSendPublicKey}
                onBlockUser={onBlockUser}
                onUnblockUser={onUnblockUser}
                currentRoomId={currentRoomId}
                currentRoomLabel={currentRoomLabel}
                socket={socket}
                currentUserId={currentUserId}
                ownership={ownership}
              />
            ))}
          </>
        )}
        {filteredActive.length > 0 && (
          <>
            <SectionLabel
              style={{
                marginTop: filteredLoggedIn.length > 0 ? '8px' : '4px',
              }}
            >
              Active (Not Logged In) ({filteredActive.length}):
            </SectionLabel>
            {filteredActive.map((user) => (
              <UserListEntry
                key={user}
                user={user}
                loggedIn={false}
                blocked={isBlocked(user)}
                onMessageUser={onMessageUser}
                onSendPublicKey={onSendPublicKey}
                onBlockUser={onBlockUser}
                onUnblockUser={onUnblockUser}
                currentRoomId={currentRoomId}
                currentRoomLabel={currentRoomLabel}
                socket={socket}
                currentUserId={currentUserId}
                ownership={ownership}
              />
            ))}
          </>
        )}
        {blockedList.length > 0 && (
          <>
            <SectionLabel
              style={{
                marginTop:
                  filteredLoggedIn.length > 0 || filteredActive.length > 0
                    ? '8px'
                    : '4px',
              }}
            >
              Blocked ({blockedList.length}):
            </SectionLabel>
            {blockedList.map((user) => (
              <UserListEntry
                key={user}
                user={user}
                loggedIn={false}
                blocked
                onMessageUser={onMessageUser}
                onSendPublicKey={onSendPublicKey}
                onBlockUser={onBlockUser}
                onUnblockUser={() => onUnblockUser(blockedKeysById.get(user) || user)}
                currentRoomId={currentRoomId}
                currentRoomLabel={currentRoomLabel}
                socket={socket}
                currentUserId={currentUserId}
                ownership={ownership}
              />
            ))}
          </>
        )}
        {filteredLoggedIn.length === 0 &&
          filteredActive.length === 0 &&
          blockedList.length === 0 && (
            <div style={{ fontSize: '12px', color: '#999', padding: '4px' }}>
              No users
            </div>
          )}
      </ScrollableDiv>
    </>
  );
};
