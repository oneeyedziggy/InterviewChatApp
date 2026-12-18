import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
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
  isProtectedOwner,
  type OwnershipSnapshot,
} from '../utils/ownership';
import type { Socket } from '../utils/websocketClient';
import { SortPill } from './SortPill';
import { isDmRoom } from '../utils/dmRooms';
import { showInPageAlert } from '../utils/inPageDialog';

type UserSortMode = 'role' | 'alphabetical' | 'activity' | 'join';
const USER_SORT_OPTIONS: ReadonlyArray<{ value: UserSortMode; label: string; shortLabel: string }> = [
  { value: 'role', label: 'Role', shortLabel: 'Role' },
  { value: 'alphabetical', label: 'Alphabetical', shortLabel: 'A-Z' },
  { value: 'activity', label: 'Activity', shortLabel: 'Activity' },
  { value: 'join', label: 'Join date', shortLabel: 'Join' },
];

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
  margin-left: 6px;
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
  userJoinOrder?: string[];
  moderatorIds?: readonly string[];
  blockedUsers: string[];
  onMessageUser: (user: string) => void;
  onSendPublicKey: (user: string) => void;
  onBlockUser: (user: string) => void;
  onUnblockUser: (user: string) => void;
  currentRoomId?: string;
  currentRoomLabel?: string;
  socket?: Socket;
  headingActions?: ReactNode;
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
  moderator,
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
  moderator: boolean;
}) => {
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [ownershipAction, setOwnershipAction] = useState<{
    scope: 'server' | 'room';
    action?: 'add' | 'transfer';
  } | null>(null);
  const [submenuAnchor, setSubmenuAnchor] = useState<DOMRect | null>(null);
  const [submenuPosition, setSubmenuPosition] = useState({ left: 0, top: 0 });
  const menuButton = useRef<HTMLButtonElement>(null);
  const ownershipButton = useRef<HTMLButtonElement>(null);
  const submenu = useRef<HTMLDivElement>(null);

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
  const protectedUser =
    isProtectedOwner(ownership, user, currentRoomId, currentRoomLabel) ||
    (moderator && (!currentRoomLabel || !isDmRoom(currentRoomLabel)));

  useEffect(() => {
    if (!menuAnchor) return;
    const close = () => {
      setMenuAnchor(null);
      setSubmenuAnchor(null);
    };
    const closeViaSharedSignal = close;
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

  useLayoutEffect(() => {
    if (!submenuAnchor || !submenu.current) return;
    const position = () => {
      const bounds = submenu.current?.getBoundingClientRect();
      if (!bounds) return;
      const left = submenuAnchor.right + bounds.width <= window.innerWidth - 8
        ? submenuAnchor.right
        : submenuAnchor.left - bounds.width;
      setSubmenuPosition({
        left: Math.max(8, Math.min(left, window.innerWidth - bounds.width - 8)),
        top: Math.max(8, Math.min(submenuAnchor.top, window.innerHeight - bounds.height - 8)),
      });
    };
    position();
    submenu.current.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [submenuAnchor]);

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
        ref={menuButton}
        type="button"
        aria-label={`Actions for ${label}`}
        title={`Actions for ${ownerLabel}`}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          e.stopPropagation();
          const anchor = (
            e.currentTarget as HTMLElement
          ).getBoundingClientRect();
          setPending(null);
          setSubmenuAnchor(null);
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
              handleContextMenuKeyDown(event, () => {
                setMenuAnchor(null);
                setSubmenuAnchor(null);
                menuButton.current?.focus();
              })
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
            ) : !isSelf && !protectedUser ? (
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
            {((currentUserIsServerOwner && (isSelf || !serverOwner)) ||
              (currentUserIsRoomOwner && (isSelf || !roomOwner)) ||
              (!isSelf && (currentUserIsServerOwner || currentUserIsRoomOwner))) && (
              <ContextMenuItem
                ref={ownershipButton}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={!!submenuAnchor}
                onClick={(event) => setSubmenuAnchor(
                  submenuAnchor ? null : event.currentTarget.getBoundingClientRect(),
                )}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    setSubmenuAnchor(event.currentTarget.getBoundingClientRect());
                  }
                }}
              >
                Ownership <span aria-hidden="true">▸</span>
              </ContextMenuItem>
            )}
          </ContextMenuSurface>,
          document.body,
        )}
      {menuAnchor && submenuAnchor && createPortal(
        <ContextMenuSurface
          ref={submenu}
          role="menu"
          aria-label="Ownership"
          $top={submenuPosition.top}
          $left={submenuPosition.left}
          $zIndex={12011}
          $minWidth={195}
          onMouseDown={(event: MouseEvent<HTMLElement>) => event.stopPropagation()}
          onKeyDown={(event: ReactKeyboardEvent<HTMLElement>) => {
            event.stopPropagation();
            if (event.key === 'ArrowLeft' || event.key === 'Escape') {
              event.preventDefault();
              setSubmenuAnchor(null);
              ownershipButton.current?.focus();
            } else {
              handleContextMenuKeyDown(event, () => {});
            }
          }}
        >
          {(['server', 'room'] as const).flatMap((scope) => {
            const allowed = scope === 'server' ? currentUserIsServerOwner : currentUserIsRoomOwner;
            const targetIsOwner = scope === 'server' ? serverOwner : roomOwner;
            if (!allowed) return [];
            const open = (action?: 'add' | 'transfer') => {
              menuButton.current?.focus();
              setMenuAnchor(null);
              setSubmenuAnchor(null);
              setOwnershipAction({ scope, action });
            };
            if (isSelf) return [
              <ContextMenuItem key={scope} type="button" role="menuitem" onClick={() => open()}>
                Manage {scope} ownership
              </ContextMenuItem>,
            ];
            const actions: ('add' | 'transfer')[] = targetIsOwner
              ? ['transfer']
              : ['add', 'transfer'];
            return actions.map((action) => (
              <ContextMenuItem key={`${scope}-${action}`} type="button" role="menuitem" onClick={() => open(action)}>
                {action === 'add' ? `Add as ${scope} co-owner` : `Transfer ${scope} ownership`}
              </ContextMenuItem>
            ));
          })}
        </ContextMenuSurface>,
        document.body,
      )}
      {ownershipAction && (
        <OwnershipDialog
          open
          scope={ownershipAction.scope}
          action={ownershipAction.action}
          roomId={ownershipAction.scope === 'room' ? currentRoomId : undefined}
          roomLabel={ownershipAction.scope === 'room' ? currentRoomLabel : undefined}
          initialTargetUserId={isSelf ? undefined : user}
          socket={socket}
          onClose={() => setOwnershipAction(null)}
        />
      )}
      {pending?.type === 'block' && pending.user === user && (
        <ConfirmPopover
          message={`Block ${label}? You will no longer see their messages or encrypt for them.`}
          confirmLabel="Block"
          variant="danger"
          anchorRect={pending.anchor}
          onConfirm={() => {
            if (protectedUser) {
              showInPageAlert('This user is protected from blocking in this scope.');
            } else {
              onBlockUser(user);
            }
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
  userJoinOrder,
  moderatorIds = [],
  blockedUsers,
  onMessageUser,
  onSendPublicKey,
  onBlockUser,
  onUnblockUser,
  currentRoomId,
  currentRoomLabel,
  socket,
  headingActions,
}: UserListPanelProps) => {
  const ownership = useOwnershipSnapshot();
  const currentUserId = getCurrentUserId();
  const [sortMode, setSortMode] = useState<UserSortMode>('role');
  const joinRanks = new Map(userJoinOrder?.map((user, index) => [user, index]));
  const owners = new Set([
    ...ownership.serverOwners,
    ...(currentRoomId ? ownership.roomOwners[currentRoomId]?.effective ?? [] : []),
  ]);
  const moderators = new Set(moderatorIds);
  const compareNames = (a: string, b: string) => {
    const first = getUserDisplayLabel(a);
    const second = getUserDisplayLabel(b);
    return Number(!/^[0-9]/.test(first)) - Number(!/^[0-9]/.test(second)) ||
      first.localeCompare(second, undefined, { sensitivity: 'base', numeric: true }) ||
      a.localeCompare(b);
  };
  const compareUsers = (a: string, b: string) => {
    if (sortMode === 'activity') {
      return (userLastSeen[b] ?? 0) - (userLastSeen[a] ?? 0) || compareNames(a, b);
    }
    if (sortMode === 'join') {
      return (joinRanks.get(a) ?? Infinity) - (joinRanks.get(b) ?? Infinity) || compareNames(a, b);
    }
    return compareNames(a, b);
  };

  const blockedSet = new Set(blockedUsers.filter((u) => u !== 'undefined'));
  const blockedKeysById = new Map(
    Array.from(blockedSet, (key) => [
      getUsernameByUserId(key) ? key : getUserIdByUsername(key) || key,
      key,
    ]),
  );
  const isBlocked = (user: string) =>
    blockedKeysById.has(user) || isUserBlocked(user);

  const listedUsers = Array.from(new Set([...loggedInUsers, ...activeUsers]))
    .filter((user) => user && user !== 'undefined');
  const visibleUsers = listedUsers.filter((user) => !isBlocked(user)).sort(compareUsers);
  const blockedFromLists = listedUsers.filter(isBlocked);
  const blockedDetached = Array.from(blockedKeysById.keys()).filter(
    (u) => u !== 'undefined' && !listedUsers.includes(u),
  );
  const blockedList = Array.from(
    new Set([...blockedFromLists, ...blockedDetached]),
  ).sort(compareUsers);
  const groups = sortMode === 'role'
    ? [
        { label: 'Owners', users: visibleUsers.filter((user) => owners.has(user)) },
        { label: 'Moderators', users: visibleUsers.filter((user) => !owners.has(user) && moderators.has(user)) },
        { label: 'Members', users: visibleUsers.filter((user) => !owners.has(user) && !moderators.has(user)) },
      ]
    : [{ label: 'Users', users: visibleUsers }];

  return (
    <>
      <div className="app-people-controls">
        {headingActions && (
          <div className="app-people-heading">
            <div className="app-people-heading-labels">
              <span>Users</span>
              <span>User order</span>
            </div>
            {headingActions}
          </div>
        )}
        <SortPill
          label="User order"
          name="user-order"
          options={USER_SORT_OPTIONS}
          value={sortMode}
          onChange={setSortMode}
          hideLegend={!!headingActions}
        />
      </div>
      {sortMode === 'join' && !userJoinOrder && (
        <div role="status">Join order is unavailable.</div>
      )}
      <ScrollableDiv $padding="0 2px 0 0" $border="none">
        {groups.map(({ label, users }) => users.length > 0 && (
          <div key={label}>
            <SectionLabel>{label} ({users.length}):</SectionLabel>
            {users.map((user) => (
              <UserListEntry
                key={user}
                user={user}
                loggedIn={loggedInUsers.includes(user)}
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
                moderator={moderators.has(user)}
              />
            ))}
          </div>
        ))}
        {blockedList.length > 0 && (
          <>
            <SectionLabel
              style={{
                marginTop:
                  visibleUsers.length > 0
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
                moderator={moderators.has(user)}
              />
            ))}
          </>
        )}
        {visibleUsers.length === 0 &&
          blockedList.length === 0 && (
            <div style={{ fontSize: '12px', color: '#999', padding: '4px' }}>
              No users
            </div>
          )}
      </ScrollableDiv>
    </>
  );
};
