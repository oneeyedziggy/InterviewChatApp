import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { apiPathForServer, withBasePath } from '@/utils/appPaths';
import { authenticatedFetch } from '../utils/authenticatedTransport';
import {
  clearServerSessionForUser,
  loadKeysForServerAsync,
} from '../utils/gpg';
import { AppModal } from './AppModal';
import { JoinServerAsDialog } from './JoinServerAsDialog';
import { ContextMenuItem, ContextMenuSurface } from './styled/ContextMenu';
import { createServerForCurrentUser } from '../utils/serverCreation';
import { parseInviteUrl, type ParsedInviteLink } from '../utils/inviteLinks';
import { limitNameLength, nameLengthError } from '../utils/nameValidation';
import { showInPageConfirm } from '../utils/inPageDialog';
import { handleContextMenuKeyDown } from '../utils/contextMenuKeyboard';
import {
  loadServerMemberships,
  loadServerMembershipsAsync,
  serverMembershipsChangedEvent,
  moveServerMembership,
  removeServerMembership,
  type ServerMembership,
} from '../utils/serverRegistry';
import {
  CONTEXT_MENU_CLOSE_EVENT,
  closeOtherContextMenus,
} from '../utils/contextMenuEvents';
import { OwnershipDialog } from './OwnershipDialog';
import type { Socket } from '../utils/websocketClient';

const firstGraphemeOf = (label: string) =>
  Array.from(label.trim())[0]?.toUpperCase() ?? '?';

const abbreviationFor = (membership: ServerMembership) =>
  membership.shorthand?.trim() || firstGraphemeOf(membership.label);

export const ServerTabsPanel = () => {
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuSurfaceRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollTimer = useRef<number | undefined>(undefined);
  const [scrollState, setScrollState] = useState({ overflow: false, before: false, after: false });
  const [memberships, setMemberships] = useState<ServerMembership[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [activeServerId, setActiveServerId] = useState('');
  const [unreadByServer, setUnreadByServer] = useState<Record<string, number>>(
    {},
  );
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newServerLabel, setNewServerLabel] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [orderError, setOrderError] = useState('');
  const [joinInvite, setJoinInvite] = useState<ParsedInviteLink | null>(null);
  const [menu, setMenu] = useState<{
    serverId: string;
    userId: string;
    anchor: DOMRect;
  } | null>(null);
  const [ownershipServer, setOwnershipServer] = useState<ServerMembership | null>(null);
  const isInviteInput = (value: string) => /^(?:\/|https?:\/\/|www\.)/i.test(value.trim());
  const inviteInput = isInviteInput(newServerLabel);
  const labelError = inviteInput ? '' : nameLengthError(newServerLabel, 'Server name');

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const update = () => {
      const horizontal = window.innerWidth < 768;
      const style = getComputedStyle(list);
      const padding = horizontal
        ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const size = horizontal ? list.scrollWidth : list.scrollHeight;
      const client = horizontal ? list.clientWidth : list.clientHeight;
      const offset = horizontal ? list.scrollLeft : list.scrollTop;
      const overflow = size - padding > client + 1;
      setScrollState({
        overflow,
        before: overflow && offset > 1,
        after: overflow && offset < size - client - 1,
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    observer?.observe(list);
    for (const child of Array.from(list.children)) observer?.observe(child);
    list.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
    return () => {
      observer?.disconnect();
      list.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [memberships, collapsed]);

  useEffect(() => () => {
    if (scrollTimer.current !== undefined) window.clearInterval(scrollTimer.current);
  }, []);

  useEffect(() => {
    if (!scrollState.overflow && scrollTimer.current !== undefined) {
      window.clearInterval(scrollTimer.current);
      scrollTimer.current = undefined;
    }
  }, [scrollState.overflow]);

  const scrollServers = (direction: number) => {
    const horizontal = window.innerWidth < 768;
    listRef.current?.scrollBy({
      left: horizontal ? direction * 80 : 0,
      top: horizontal ? 0 : direction * 80,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };
  const stopScrolling = () => {
    if (scrollTimer.current !== undefined) window.clearInterval(scrollTimer.current);
    scrollTimer.current = undefined;
  };
  const scrollArrow = (direction: -1 | 1) => (
    <button
      type="button"
      className={`app-server-scroll app-server-scroll--${direction < 0 ? 'before' : 'after'}`}
      aria-label={direction < 0 ? 'Scroll servers backward' : 'Scroll servers forward'}
      disabled={direction < 0 ? !scrollState.before : !scrollState.after}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        stopScrolling();
        event.currentTarget.setPointerCapture(event.pointerId);
        scrollServers(direction);
        scrollTimer.current = window.setInterval(() => scrollServers(direction), 160);
      }}
      onPointerUp={stopScrolling}
      onPointerCancel={stopScrolling}
      onLostPointerCapture={stopScrolling}
      onClick={(event) => {
        if (event.detail === 0) scrollServers(direction);
      }}
    >
      <span aria-hidden="true">{direction < 0 ? '‹' : '›'}</span>
    </button>
  );

  useEffect(() => {
    const refresh = () => {
      setMemberships(loadServerMemberships());
      void loadServerMembershipsAsync().then(() => setMemberships(loadServerMemberships()));
      setActiveServerId(
        new URLSearchParams(window.location.search).get('server') || '',
      );
    };
    refresh();
    window.addEventListener(serverMembershipsChangedEvent, refresh);
    window.addEventListener('storage', refresh);
    const handleUnread = (event: Event) => {
      const detail = (
        event as CustomEvent<{ serverKey?: string; unread?: number }>
      ).detail;
      const serverKey = detail?.serverKey;
      if (!serverKey) return;
      setUnreadByServer((previous) => ({
        ...previous,
        [serverKey]: Math.max(0, detail.unread || 0),
      }));
    };
    window.addEventListener('tenant-unread-changed', handleUnread);
    return () => {
      window.removeEventListener(serverMembershipsChangedEvent, refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('tenant-unread-changed', handleUnread);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const frame = window.requestAnimationFrame(() => {
      menuSurfaceRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')
        ?.focus();
    });
    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.app-server-tab-menu-button')) return;
      if (target?.closest('[role="menu"]')) return;
      setMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(null);
        menuTriggerRef.current?.focus();
      }
    };
    const closeShared = () => setMenu(null);
    document.addEventListener('pointerdown', closeOnPointerDown, true);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener(CONTEXT_MENU_CLOSE_EVENT, closeShared);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', closeOnPointerDown, true);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener(CONTEXT_MENU_CLOSE_EVENT, closeShared);
    };
  }, [menu]);

  const openServer = (
    membership: ServerMembership,
    sessionHandoff?: { sessionId: string; username: string },
  ) => {
    const server = membership.alias || membership.serverId;
    if (server === activeServerId && !sessionHandoff) {
      return;
    }
    window.history.pushState(
      {},
      '',
      `${withBasePath('/')}?server=${encodeURIComponent(server)}`,
    );
    window.dispatchEvent(
      new CustomEvent('popstate', {
        detail: sessionHandoff,
      }),
    );
    setActiveServerId(server);
  };

  const submitAddServer = async () => {
    if (isCreating || labelError) return;
    const trimmedInput = newServerLabel.trim();
    if (inviteInput) {
      try {
        const invite = parseInviteUrl(trimmedInput, window.location.origin);
        setCreateError('');
        setNewServerLabel('');
        setIsCreateOpen(false);
        setJoinInvite(invite);
      } catch (error) {
        setCreateError(
          error instanceof Error ? error.message : 'Paste a valid invite link.',
        );
      }
      return;
    }

    setIsCreating(true);
    setCreateError('');
    try {
      const created = await createServerForCurrentUser(trimmedInput);
      setNewServerLabel('');
      setIsCreateOpen(false);
      openServer(
        {
          serverId: created.serverId,
          alias: created.alias,
          label: created.label,
          username: created.username,
          displayName: created.username,
          userId: created.userId,
        },
        { sessionId: created.sessionId, username: created.username },
      );
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : 'Unable to create a server.',
      );
    } finally {
      setIsCreating(false);
    }
  };

  const leaveServer = async (membership: ServerMembership) => {
    const keys = await loadKeysForServerAsync(membership.serverId);
    if (!keys?.userId || !keys.sessionId) return;
    const confirmed = await showInPageConfirm(
      'Leave this server? You will lose access to its messages, and all local data for this server will be deleted.',
      'Leave server?',
      'Leave server',
    );
    if (!confirmed) return;
    const response = await authenticatedFetch(
      apiPathForServer('/api/leave-server', membership.serverId),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: keys.userId,
          sessionId: keys.sessionId,
        }),
      },
      keys,
    );
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      setCreateError(data.error || 'Unable to leave server.');
      return;
    }
    await clearServerSessionForUser(keys.username, membership.serverId);
    const remaining = removeServerMembership(membership.serverId);
    if ((membership.alias || membership.serverId) === activeServerId) {
      const next = remaining[0];
      if (next) openServer(next);
      else window.history.pushState({}, '', withBasePath('/'));
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  const openTabMenu = (
    serverId: string,
    userId: string,
    event: MouseEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();
    menuTriggerRef.current = event.currentTarget;
    const anchor = event.currentTarget.getBoundingClientRect();
    if (menu?.serverId !== serverId || menu.userId !== userId) {
      closeOtherContextMenus();
    }
    setMenu((current) =>
      current?.serverId === serverId && current.userId === userId ? null : { serverId, userId, anchor },
    );
  };

  const ownershipSocket =
    typeof window !== 'undefined'
      ? (window as Window & { __socket?: Socket }).__socket
      : undefined;

  return (
    <aside
      className={`app-server-tabs-panel${collapsed ? ' app-server-tabs-panel--collapsed' : ''}`}
      aria-label="Servers"
    >
      <button
        type="button"
        className="app-server-tabs-toggle"
        aria-label={collapsed ? 'Expand servers' : 'Collapse servers'}
        title={collapsed ? 'Expand servers' : 'Collapse servers'}
        onClick={() => setCollapsed((value) => !value)}
      >
        {collapsed ? '»' : '«'}
      </button>
      <div className={`app-server-tabs-viewport${scrollState.overflow ? ' app-server-tabs-viewport--overflow' : ''}`}>
        {scrollState.overflow && scrollArrow(-1)}
      <div ref={listRef} className="app-server-tabs-list">
        {memberships.map((membership, index) => (
          <div
            className={`app-server-tab-row${(membership.alias || membership.serverId) === activeServerId ? ' app-server-tab-row--active' : ''}${menu?.serverId === membership.serverId && menu.userId === membership.userId ? ' app-server-tab-row--menu-open' : ''}`}
            key={JSON.stringify([membership.serverId, membership.userId])}
          >
            <button
              type="button"
              className={`app-server-tab${(membership.alias || membership.serverId) === activeServerId ? ' app-server-tab--active' : ''}`}
              title={membership.label}
              aria-label={membership.label}
              onClick={() => openServer(membership)}
            >
              <span aria-hidden="true">
                {collapsed
                  ? abbreviationFor(membership)
                  : firstGraphemeOf(membership.label)}
              </span>
              {!collapsed && (
                <span className="app-server-tab-label">
                  {membership.label}
                  {(unreadByServer[membership.alias || membership.serverId] ||
                    0) > 0 && (
                    <span
                      aria-label={`${unreadByServer[membership.alias || membership.serverId]} unread messages`}
                    >
                      {' '}
                      ({unreadByServer[membership.alias || membership.serverId]}
                      )
                    </span>
                  )}
                </span>
              )}
            </button>
            <button
              type="button"
              className="app-server-tab-menu-button"
              aria-label={`Actions for ${membership.label}`}
              aria-expanded={menu?.serverId === membership.serverId && menu.userId === membership.userId}
              title={`Actions for ${membership.label}`}
              onClick={(event) => openTabMenu(membership.serverId, membership.userId, event)}
            >
              ⋯
            </button>
            {menu?.serverId === membership.serverId && menu.userId === membership.userId &&
              createPortal(
                <ContextMenuSurface
                  ref={menuSurfaceRef}
                  role="menu"
                  $top={menu.anchor.bottom + 4}
                  $left={Math.max(8, menu.anchor.right - 150)}
                  $zIndex={12010}
                  onKeyDown={(event: ReactKeyboardEvent<HTMLElement>) =>
                    handleContextMenuKeyDown(event, () => {
                      setMenu(null);
                      menuTriggerRef.current?.focus();
                    })
                  }
                >
                  {([-1, 1] as const).map((direction) => (
                    <ContextMenuItem
                      key={direction}
                      type="button"
                      role="menuitem"
                      disabled={direction === -1 ? index === 0 : index === memberships.length - 1}
                      onClick={() => {
                        try {
                          setMemberships(moveServerMembership(membership.serverId, membership.userId, direction));
                          setOrderError('');
                          setMenu(null);
                          menuTriggerRef.current?.focus();
                        } catch (error) {
                          setOrderError(error instanceof Error ? error.message : 'Unable to save server order.');
                          setMenu(null);
                          menuTriggerRef.current?.focus();
                        }
                      }}
                    >
                      {direction === -1 ? 'Move server earlier' : 'Move server later'}
                    </ContextMenuItem>
                  ))}
                  <ContextMenuItem
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      setOwnershipServer(membership);
                    }}
                  >
                    Server ownership
                  </ContextMenuItem>
                  <ContextMenuItem
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      void leaveServer(membership);
                    }}
                  >
                    Leave server
                  </ContextMenuItem>
                </ContextMenuSurface>,
                document.body,
              )}
          </div>
        ))}
        <button
          type="button"
          className="app-server-tab app-server-tab--add"
          aria-label="Add a server"
          title="Add a server"
          onClick={() => {
            setCreateError('');
            setIsCreateOpen(true);
          }}
        >
          +
        </button>
      </div>
        {scrollState.overflow && scrollArrow(1)}
      </div>
      {orderError && <span className="app-auth-error" role="alert">{orderError}</span>}
      <AppModal
        open={isCreateOpen}
        title="Add/Join a server"
        onClose={() => setIsCreateOpen(false)}
        showCloseButton
        closeDisabled={isCreating}
        actions={
          <button
            type="button"
            className="app-primary-button"
            disabled={!newServerLabel.trim() || isCreating || !!labelError}
            onClick={() => void submitAddServer()}
          >
            {isCreating
              ? 'Creating...'
              : inviteInput
                ? 'Join server'
                : 'Create server'}
          </button>
        }
      >
        <label className="app-dialog-field">
          <span className="app-auth-label">Server name or invite link</span>
          <input
            className="app-text-input"
            aria-label="Server name or invite link"
            autoFocus
            disabled={isCreating}
            value={newServerLabel}
            aria-invalid={!!labelError}
            aria-describedby={labelError ? 'server-name-error' : undefined}
            onChange={(event) => {
              const value = event.target.value;
              setNewServerLabel(isInviteInput(value) ? value : limitNameLength(value));
              setCreateError('');
            }}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                newServerLabel.trim() &&
                !isCreating
              ) {
                event.preventDefault();
                void submitAddServer();
              }
            }}
          />
        </label>
        {labelError && <span id="server-name-error" className="app-auth-error" role="alert">{labelError}</span>}
        {createError && (
          <span className="app-auth-error" role="alert">
            {createError}
          </span>
        )}
      </AppModal>
      {joinInvite && (
        <JoinServerAsDialog
          invite={joinInvite}
          onClose={() => setJoinInvite(null)}
          onJoined={(joined) => {
            setJoinInvite(null);
            openServer(joined.membership, {
              sessionId: joined.sessionId,
              username: joined.username,
            });
          }}
        />
      )}
      <OwnershipDialog
        open={!!ownershipServer}
        scope="server"
        roomLabel={ownershipServer?.label}
        socket={ownershipSocket}
        onClose={() => setOwnershipServer(null)}
      />
    </aside>
  );
};
