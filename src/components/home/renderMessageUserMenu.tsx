import { createPortal } from 'react-dom';
import type {
  Dispatch,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  SetStateAction,
} from 'react';
import { AppModal } from '../AppModal';
import { ConfirmPopover } from '../ConfirmPopover';
import { ContextMenuItem, ContextMenuSurface } from '../styled/ContextMenu';
import type { Message } from '../../types/types';
import { handleContextMenuKeyDown } from '../../utils/contextMenuKeyboard';

export const renderMessageUserMenu = ({
  userContextMenuAnchor,
  onMessageUser,
  onSendPublicKeyToUser,
  onBlockUser,
  onUnblockUser,
  username,
  message,
  closeUserContextMenu,
  setPendingSendKeyConfirm,
  currentUserId,
  isBlockedAuthor,
  isProtectedAuthor,
  pendingSendKeyConfirm,
  messageDisplayUsername,
  setTransferPassword,
  setIsPasswordDialogOpen,
  isPasswordDialogOpen,
  isSendingTransfer,
  setIsSendingTransfer,
  transferPassword,
}: {
  userContextMenuAnchor: DOMRect | null;
  onMessageUser?: (targetUser: string) => void;
  onSendPublicKeyToUser?: (
    targetUser: string,
    password: string,
  ) => Promise<boolean>;
  onBlockUser?: (targetUser: string) => void;
  onUnblockUser?: (targetUser: string) => void;
  username?: string;
  message: Message;
  closeUserContextMenu: () => void;
  setPendingSendKeyConfirm: Dispatch<
    SetStateAction<{ user: string; anchor: DOMRect } | null>
  >;
  currentUserId?: string;
  isBlockedAuthor: boolean;
  isProtectedAuthor: boolean;
  pendingSendKeyConfirm: { user: string; anchor: DOMRect } | null;
  messageDisplayUsername: string;
  setTransferPassword: Dispatch<SetStateAction<string>>;
  setIsPasswordDialogOpen: Dispatch<SetStateAction<boolean>>;
  isPasswordDialogOpen: boolean;
  isSendingTransfer: boolean;
  setIsSendingTransfer: Dispatch<SetStateAction<boolean>>;
  transferPassword: string;
}) => (
  <>
    {userContextMenuAnchor &&
      onMessageUser &&
      onSendPublicKeyToUser &&
      onBlockUser &&
      onUnblockUser &&
      username &&
      message.userId !== 'system' &&
      createPortal(
        <ContextMenuSurface
          role="menu"
          $top={userContextMenuAnchor.bottom + 4}
          $left={Math.max(8, userContextMenuAnchor.left)}
          $zIndex={12010}
          $minWidth={165}
          onMouseDown={(e: MouseEvent<HTMLElement>) => e.stopPropagation()}
          onKeyDown={(event: ReactKeyboardEvent<HTMLElement>) =>
            handleContextMenuKeyDown(event, closeUserContextMenu)
          }
        >
          <ContextMenuItem
            type="button"
            role="menuitem"
            onClick={() => {
              onMessageUser(message.userId);
              closeUserContextMenu();
            }}
          >
            Message
          </ContextMenuItem>
          <ContextMenuItem
            type="button"
            role="menuitem"
            title="Send a copy of your account keys/settings so this user can import and log into it on any device they use."
            onClick={() => {
              if (userContextMenuAnchor) {
                setPendingSendKeyConfirm({
                  user: message.userId,
                  anchor: userContextMenuAnchor,
                });
              }
              closeUserContextMenu();
            }}
          >
            Send private key
          </ContextMenuItem>
          {message.userId !== currentUserId && isBlockedAuthor ? (
            <ContextMenuItem
              type="button"
              role="menuitem"
              onClick={() => {
                onUnblockUser(message.userId);
                closeUserContextMenu();
              }}
            >
              Unblock
            </ContextMenuItem>
          ) : message.userId !== currentUserId && !isProtectedAuthor ? (
            <ContextMenuItem
              type="button"
              role="menuitem"
              $danger
              onClick={() => {
                onBlockUser(message.userId);
                closeUserContextMenu();
              }}
            >
              Block
            </ContextMenuItem>
          ) : null}
        </ContextMenuSurface>,
        document.body,
      )}

    {pendingSendKeyConfirm &&
      pendingSendKeyConfirm.user === message.userId &&
      onSendPublicKeyToUser && (
        <ConfirmPopover
          message={`Send your private key bundle to ${messageDisplayUsername}?`}
          confirmLabel="Send"
          variant="primary"
          anchorRect={pendingSendKeyConfirm.anchor}
          onConfirm={() => {
            setPendingSendKeyConfirm(null);
            setTransferPassword('');
            setIsPasswordDialogOpen(true);
          }}
          onCancel={() => setPendingSendKeyConfirm(null)}
        />
      )}

    <AppModal
      open={isPasswordDialogOpen}
      title="Verify your password"
      onClose={() => {
        if (!isSendingTransfer) setIsPasswordDialogOpen(false);
      }}
      actions={
        <>
          <button
            type="button"
            className="app-secondary-button"
            disabled={isSendingTransfer}
            onClick={() => setIsPasswordDialogOpen(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="app-primary-button"
            disabled={!transferPassword || isSendingTransfer}
            onClick={() => {
              void (async () => {
                setIsSendingTransfer(true);
                const sendTransfer = onSendPublicKeyToUser;
                if (!sendTransfer) {
                  setIsSendingTransfer(false);
                  return;
                }
                const sent = await sendTransfer(
                  message.userId,
                  transferPassword,
                );
                setIsSendingTransfer(false);
                if (sent) {
                  setTransferPassword('');
                  setIsPasswordDialogOpen(false);
                }
              })();
            }}
          >
            {isSendingTransfer ? 'Verifying...' : 'Verify and send'}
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
        value={transferPassword}
        onChange={(event) => setTransferPassword(event.target.value)}
        aria-label="AES password"
      />
    </AppModal>

  </>
);
