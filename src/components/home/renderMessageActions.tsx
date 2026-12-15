import { createPortal } from 'react-dom';
import type {
  Dispatch,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  SetStateAction,
} from 'react';
import { ContextMenuItem, ContextMenuSurface } from '../styled/ContextMenu';
import type { Message, MessageSecurityInfo } from '../../types/types';
import { closeOtherContextMenus } from '../../utils/contextMenuEvents';
import { handleContextMenuKeyDown } from '../../utils/contextMenuKeyboard';

export const renderMessageActions = ({
  isDeletedMessage,
  isSystemMessage,
  onReply,
  isOwnNonSystemMessage,
  onEdit,
  onDelete,
  securityInfo,
  isCompactMessage,
  setActionMenuAnchor,
  actionMenuAnchor,
  replyingTo,
  message,
  closeActionMenu,
  editingMessageTimestamp,
  setIsSecurityInfoOpen,
}: {
  isDeletedMessage: boolean;
  isSystemMessage: boolean;
  onReply?: (timestamp: number) => void;
  isOwnNonSystemMessage: boolean;
  onEdit?: (timestamp: number, content: string, messageId?: string) => void;
  onDelete?: (timestamp: number, messageId?: string) => void;
  securityInfo?: MessageSecurityInfo;
  isCompactMessage: boolean;
  setActionMenuAnchor: Dispatch<SetStateAction<DOMRect | null>>;
  actionMenuAnchor: DOMRect | null;
  replyingTo?: number;
  message: Message;
  closeActionMenu: () => void;
  editingMessageTimestamp?: number;
  setIsSecurityInfoOpen: Dispatch<SetStateAction<boolean>>;
}) => (
  <>
    {!isDeletedMessage &&
      !isSystemMessage &&
      (onReply ||
        (isOwnNonSystemMessage && (onEdit || onDelete)) ||
        securityInfo) && (
        <div
          style={{
            marginLeft: 'auto',
            marginTop: '2px',
            marginRight: '3px',
            position: 'relative',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            aria-label="Message actions"
            title="Message actions"
            style={{
              listStyle: 'none',
              cursor: 'pointer',
              border: '1px solid #b8c8de',
              borderRadius: '6px',
              padding: isCompactMessage ? '0 4px' : '0 6px',
              height: isCompactMessage ? '16px' : '20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#1a3352',
              background: '#eaf2fb',
              fontWeight: 700,
            }}
            onClick={(e) => {
              e.stopPropagation();
              const anchor = (
                e.currentTarget as HTMLElement
              ).getBoundingClientRect();
              setActionMenuAnchor((current) => {
                if (current) return null;
                closeOtherContextMenus();
                return anchor;
              });
            }}
          >
            ⋯
          </button>
          {actionMenuAnchor &&
            createPortal(
              <ContextMenuSurface
                role="menu"
                $top={actionMenuAnchor.bottom + 4}
                $left={Math.max(8, actionMenuAnchor.right - 152)}
                $zIndex={12000}
                $minWidth={152}
                onMouseDown={(e: MouseEvent<HTMLElement>) =>
                  e.stopPropagation()
                }
                onKeyDown={(event: ReactKeyboardEvent<HTMLElement>) =>
                  handleContextMenuKeyDown(event, closeActionMenu)
                }
              >
                {!isSystemMessage && onReply && (
                  <ContextMenuItem
                    type="button"
                    role="menuitem"
                    $active={replyingTo === message.timestamp}
                    onClick={() => {
                      onReply(message.timestamp);
                      closeActionMenu();
                    }}
                  >
                    Reply
                  </ContextMenuItem>
                )}
                {isOwnNonSystemMessage && onEdit && (
                  <ContextMenuItem
                    type="button"
                    role="menuitem"
                    $active={editingMessageTimestamp === message.timestamp}
                    onClick={() => {
                      onEdit(
                        message.timestamp,
                        message.content,
                        message.id,
                      );
                      closeActionMenu();
                    }}
                  >
                    Edit
                  </ContextMenuItem>
                )}
                {isOwnNonSystemMessage && onDelete && (
                  <ContextMenuItem
                    type="button"
                    role="menuitem"
                    $danger
                    onClick={() => {
                      onDelete(message.timestamp, message.id);
                      closeActionMenu();
                    }}
                  >
                    Delete
                  </ContextMenuItem>
                )}
                {securityInfo && (
                  <ContextMenuItem
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeActionMenu();
                      setIsSecurityInfoOpen(true);
                    }}
                  >
                    Security info
                  </ContextMenuItem>
                )}
              </ContextMenuSurface>,
              document.body,
            )}
        </div>
      )}
  </>
);
