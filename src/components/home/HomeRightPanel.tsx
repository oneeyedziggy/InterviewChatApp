import { UserListPanel } from '../UserListPanel';
import { InviteDialog } from '../InviteDialog';
import { ThemeToggleStretch } from '../ThemeToggle';
import {
  SidePanel,
  PrimaryButton,
  MobilePanelHeader,
  VerticalResizableSections,
} from './LayoutPrimitives';
import {
  useHomePresence,
  useHomeRooms,
} from '../../contexts/home/useHomePageSelectors';
import { withBasePath } from '@/utils/appPaths';
import { AppModal } from '../AppModal';
import { useState } from 'react';
import { getRoomIdByName } from '../../utils/identityMap';

const BUILD_STAMP = process.env.NEXT_PUBLIC_BUILD_STAMP ?? 'unknown-build';
const rightSidebarSectionTitleStyle = {
  color: 'var(--app-muted)',
  fontSize: '12px',
  fontWeight: 700,
  letterSpacing: '0.02em',
  textTransform: 'uppercase' as const,
  whiteSpace: 'nowrap' as const,
};

export const HomeRightPanel = () => {
  const [keyTransferUser, setKeyTransferUser] = useState<string | null>(null);
  const [keyTransferPassword, setKeyTransferPassword] = useState('');
  const [isKeyTransferPending, setIsKeyTransferPending] = useState(false);
  const { socket } = useHomeRooms();
  const {
    username,
    loggedInUsers,
    activeUsers,
    userLastSeen,
    userJoinOrder,
    blockedUsers,
    activeJoinRequests,
    currentRoom,
    handleMessageUser,
    handleSendPublicKeyToUser,
    handleBlockUser,
    handleUnblockUser,
    handleVoteJoin,
    handleLogout,
  } = useHomePresence();
  const currentRoomId =
    currentRoom && !currentRoom.startsWith('@dmid:')
      ? getRoomIdByName(currentRoom)
      : undefined;

  return (
    <SidePanel aria-label="Users, logout, and additional info panel">
      <MobilePanelHeader title="People" previousSlide={1} />
      <VerticalResizableSections
        storageKey="home.layout.right.usersSectionPct"
        defaultTopSize={82}
        top={
          <div className="flex h-full min-h-0 flex-col">
            <div className="app-right-panel-controls mb-3 min-w-0 pb-2">
              <div className="mb-3">
                <div
                  style={{
                    ...rightSidebarSectionTitleStyle,
                    marginBottom: '5px',
                  }}
                >
                  Theme
                </div>
                <ThemeToggleStretch compact />
              </div>
            </div>
            <UserListPanel
              currentUsername={username}
              loggedInUsers={loggedInUsers}
              activeUsers={activeUsers}
              userLastSeen={userLastSeen}
              userJoinOrder={userJoinOrder}
              blockedUsers={blockedUsers}
              currentRoomId={currentRoomId}
              currentRoomLabel={currentRoom}
              socket={socket}
              headingActions={<InviteDialog />}
              onMessageUser={handleMessageUser}
              onSendPublicKey={(user) => {
                setKeyTransferPassword('');
                setKeyTransferUser(user);
              }}
              onBlockUser={handleBlockUser}
              onUnblockUser={handleUnblockUser}
            />
            <AppModal
              open={!!keyTransferUser}
              title="Verify your password"
              onClose={() => {
                if (!isKeyTransferPending) setKeyTransferUser(null);
              }}
              actions={
                <>
                  <button
                    type="button"
                    className="app-secondary-button"
                    onClick={() => setKeyTransferUser(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="app-primary-button"
                    disabled={!keyTransferPassword || isKeyTransferPending}
                    onClick={() => {
                      if (!keyTransferUser) return;
                      void (async () => {
                        setIsKeyTransferPending(true);
                        await handleSendPublicKeyToUser(
                          keyTransferUser,
                          keyTransferPassword,
                        );
                        setIsKeyTransferPending(false);
                        setKeyTransferPassword('');
                        setKeyTransferUser(null);
                      })();
                    }}
                  >
                    {isKeyTransferPending ? 'Verifying...' : 'Verify and send'}
                  </button>
                </>
              }
            >
              <p className="app-dialog-message">
                Re-enter your AES password to authorize sending this encrypted
                private-key bundle.
              </p>
              <input
                className="app-text-input app-dialog-password-input"
                type="password"
                autoFocus
                value={keyTransferPassword}
                onChange={(event) => setKeyTransferPassword(event.target.value)}
                aria-label="AES password"
              />
            </AppModal>
          </div>
        }
        bottom={
          <div className="flex h-full min-h-0 flex-col gap-2 border-t border-app-border pt-2">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {activeJoinRequests
                .filter((req) => req.room === currentRoom)
                .map((req) => (
                  <div
                    key={`${req.roomId}:${req.requestingUserId}`}
                    className="mb-2 rounded-md border border-app-border bg-amber-100 p-2"
                  >
                    <div
                      className="mb-2 text-xs text-app-fg"
                      style={{ overflowWrap: 'anywhere' }}
                    >
                      {req.requestingUser} would like to join
                    </div>
                    <div className="flex gap-2">
                      <PrimaryButton
                        type="button"
                        onClick={() =>
                          handleVoteJoin(
                            req.requestingUserId,
                            req.requestingUser,
                            req.roomId,
                            req.room,
                            true,
                          )
                        }
                        className="flex-1 bg-emerald-600 px-2 py-1 text-xs"
                      >
                        Accept
                      </PrimaryButton>
                      <PrimaryButton
                        type="button"
                        onClick={() =>
                          handleVoteJoin(
                            req.requestingUserId,
                            req.requestingUser,
                            req.roomId,
                            req.room,
                            false,
                          )
                        }
                        className="flex-1 bg-red-500 px-2 py-1 text-xs"
                      >
                        Deny
                      </PrimaryButton>
                    </div>
                  </div>
                ))}
            </div>
            <PrimaryButton
              type="button"
              onClick={() => void handleLogout()}
              className="w-full bg-red-600"
            >
              Logout
            </PrimaryButton>
            <div className="text-center text-[11px] font-semibold text-app-muted">
              Build: {BUILD_STAMP}
            </div>
            <div className="mb-1 mt-3 flex justify-end">
              <a
                href={withBasePath('/diagrams/')}
                target="_blank"
                rel="noopener noreferrer"
                className="app-architecture-link inline-flex min-h-[36px] items-center rounded-md border border-app-border bg-app-surface text-[13px] font-semibold text-app-muted transition-colors duration-150 hover:bg-app-panel hover:text-app-fg"
              >
                Architecture diagrams
              </a>
            </div>
          </div>
        }
      />
    </SidePanel>
  );
};
