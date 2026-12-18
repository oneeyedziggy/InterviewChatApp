import { renderMessageActions } from './renderMessageActions';
import { renderMessageUserMenu } from './renderMessageUserMenu';
import { renderMessageContent } from './renderMessageContent';
import { useEffect, useState } from 'react';
import { MessageSecurityInfoDialog } from './MessageSecurityInfoDialog';
import { FEATURES } from '../../constants';
import { type Message, type MessageSecurityInfo } from '../../types/types';
import { canUserViewMessage } from '../../utils/messages';
import { CONTEXT_MENU_CLOSE_EVENT, closeOtherContextMenus } from '../../utils/contextMenuEvents';
import { getCurrentUserId, getRoomIdByName, getUsernameByUserId } from '../../utils/identityMap';
import { getOwnershipSnapshot, isProtectedOwner } from '../../utils/ownership';
import {
  readImportedTransferMarkers,
  transferImportMarker,
  transferImportMarkerFromParts,
  getDefaultImportedTransferNote,
  messageKey,
  expansionKey,
  resolveDisplayUsername,
  isSameMessageRun,
} from './messageThreadShared';

export const MessageWithReplies = ({
  message,
  securityInfo,
  getLocallyVerifiedMessageSecurityInfo,
  allMessages,
  childrenByParent,
  room,
  username,
  onRequestAccess,
  onGrantAccess,
  onDenyAccess,
  onSelectVersion,
  onReply,
  onEdit,
  onDelete,
  onVote,
  onMessageUser,
  onSendPublicKeyToUser,
  onImportTransferredAccount,
  onBlockUser,
  onUnblockUser,
  blockedUsers,
  getUnreadDirectRepliesCount,
  markDirectRepliesRead,
  replyingTo,
  editingMessageTimestamp,
  indentLevel = 0,
  collapseIntoPrevious = false,
  expandedMessageIds,
  onToggleExpanded,
}: {
  message: Message;
  /** MLS-only: locally verified receipt details for this row's optional menu item. */
  securityInfo?: MessageSecurityInfo;
  /** MLS-only: resolve local verification evidence for nested replies. */
  getLocallyVerifiedMessageSecurityInfo?: (
    message: Message,
  ) => MessageSecurityInfo | undefined;
  allMessages: Message[];
  childrenByParent: Map<number, Message[]>;
  room: string;
  username?: string;
  onRequestAccess?: (
    messageUserId: string,
    room: string,
    messageTimestamp: number,
  ) => void;
  onGrantAccess?: (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => void;
  onDenyAccess?: (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => void;
  onSelectVersion?: (
    room: string,
    messageTimestamp: number,
    versionIndex: number,
  ) => void;
  onReply?: (messageTimestamp: number) => void;
  onEdit?: (
    messageTimestamp: number,
    content: string,
    messageId?: string,
  ) => void;
  onDelete?: (messageTimestamp: number, messageId?: string) => void;
  onVote?: (
    room: string,
    messageTimestamp: number,
    voteType: 'up' | 'down',
  ) => void;
  onMessageUser?: (targetUser: string) => void;
  onSendPublicKeyToUser?: (
    targetUser: string,
    password: string,
  ) => Promise<boolean>;
  onImportTransferredAccount?: (
    fromUser: string,
    encryptedPackage: string,
  ) => Promise<{ success: boolean; message: string }>;
  onBlockUser?: (targetUser: string) => void;
  onUnblockUser?: (targetUser: string) => void;
  blockedUsers?: string[];
  getUnreadDirectRepliesCount?: (messageTimestamp: number) => number;
  markDirectRepliesRead?: (messageTimestamp: number) => void;
  replyingTo?: number;
  editingMessageTimestamp?: number;
  indentLevel?: number;
  collapseIntoPrevious?: boolean;
  expandedMessageIds: Set<string>;
  onToggleExpanded: (message: Message) => void;
}) => {
  const transferDisplayFromUser =
    (message.keyTransferFromUserId
      ? getUsernameByUserId(message.keyTransferFromUserId)
      : undefined) || message.keyTransferFromUserId;

  const isExpanded = expandedMessageIds.has(expansionKey(message));
  const [isCompactHovered, setIsCompactHovered] = useState(false);
  const [actionMenuAnchor, setActionMenuAnchor] = useState<DOMRect | null>(
    null,
  );
  const [isSecurityInfoOpen, setIsSecurityInfoOpen] = useState(false);
  const [userContextMenuAnchor, setUserContextMenuAnchor] =
    useState<DOMRect | null>(null);
  const [pendingSendKeyConfirm, setPendingSendKeyConfirm] = useState<{
    user: string;
    anchor: DOMRect;
  } | null>(null);
  const [isImportingTransfer, setIsImportingTransfer] = useState(false);
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false);
  const [transferPassword, setTransferPassword] = useState('');
  const [isSendingTransfer, setIsSendingTransfer] = useState(false);
  const [isImportedOnThisDevice, setIsImportedOnThisDevice] = useState(() => {
    if (!message.keyTransferEncryptedPackage) {
      return false;
    }
    const marker = transferImportMarker(message);
    return !!readImportedTransferMarkers()[marker];
  });
  const [importTransferStatus, setImportTransferStatus] = useState<
    'success' | 'error' | null
  >(() => {
    if (!message.keyTransferEncryptedPackage) {
      return null;
    }
    const marker = transferImportMarker(message);
    return readImportedTransferMarkers()[marker] ? 'success' : null;
  });
  const [importTransferNote, setImportTransferNote] = useState(() => {
    if (!message.keyTransferEncryptedPackage) {
      return '';
    }
    const marker = transferImportMarker(message);
    if (!readImportedTransferMarkers()[marker]) {
      return '';
    }
    return getDefaultImportedTransferNote(transferDisplayFromUser);
  });
  const replies = childrenByParent.get(message.timestamp) ?? [];
  const hasReplies = replies.length > 0;
  const messageDisplayUsername = resolveDisplayUsername(message);
  const isOwnNonSystemMessage =
    !!username &&
    message.userId === getCurrentUserId() &&
    message.userId !== 'system';
  const isSystemMessage = message.userId === 'system';
  const currentUserId = getCurrentUserId();
  const voteIdentityKey = currentUserId || username;
  const isDeletedMessage =
    !!message.deleted || message.content === 'Message deleted';
  const isCompactMessage = collapseIntoPrevious;

  const sortedReplies = [...replies]
    .filter((r) => canUserViewMessage(r, username))
    .sort((a, b) => a.timestamp - b.timestamp);
  const unreadDirectRepliesCount = getUnreadDirectRepliesCount
    ? getUnreadDirectRepliesCount(message.timestamp)
    : 0;

  useEffect(() => {
    if (!message.keyTransferEncryptedPackage) {
      setIsImportedOnThisDevice(false);
      setImportTransferStatus(null);
      setImportTransferNote('');
      return;
    }
    const marker = transferImportMarkerFromParts(
      message.id,
      message.timestamp,
      transferDisplayFromUser,
    );
    const imported = !!readImportedTransferMarkers()[marker];
    setIsImportedOnThisDevice(imported);
    setImportTransferStatus(imported ? 'success' : null);
    if (imported && !importTransferNote) {
      setImportTransferNote(
        getDefaultImportedTransferNote(transferDisplayFromUser),
      );
    }
  }, [
    message.id,
    message.timestamp,
    message.keyTransferEncryptedPackage,
    transferDisplayFromUser,
    importTransferNote,
  ]);

  useEffect(() => {
    if (isExpanded && hasReplies && markDirectRepliesRead) {
      markDirectRepliesRead(message.timestamp);
    }
  }, [hasReplies, isExpanded, markDirectRepliesRead, message.timestamp]);

  useEffect(() => {
    const handleSharedClose = () => {
      setActionMenuAnchor(null);
      setUserContextMenuAnchor(null);
    };
    window.addEventListener(CONTEXT_MENU_CLOSE_EVENT, handleSharedClose);
    return () => {
      window.removeEventListener(CONTEXT_MENU_CLOSE_EVENT, handleSharedClose);
    };
  }, []);

  useEffect(() => {
    if (!actionMenuAnchor && !userContextMenuAnchor) return;

    const handleOutsidePointer = () => {
      setActionMenuAnchor(null);
      setUserContextMenuAnchor(null);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActionMenuAnchor(null);
        setUserContextMenuAnchor(null);
      }
    };

    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('touchstart', handleOutsidePointer);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('touchstart', handleOutsidePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [actionMenuAnchor, userContextMenuAnchor]);

  const closeActionMenu = () => {
    setActionMenuAnchor(null);
  };

  const closeUserContextMenu = () => {
    setUserContextMenuAnchor(null);
  };

  const localTimestamp = new Date(message.timestamp * 1000).toLocaleString();

  const isBlockedAuthor =
    !!blockedUsers && blockedUsers.includes(message.userId);

  const renderAuthorLine = () => (
    <span
      title={`Sent at ${localTimestamp}`}
      style={{
        cursor: 'help',
        textDecoration: 'underline',
        textDecorationStyle: 'dotted',
      }}
      onContextMenu={(event) => {
        if (
          !onMessageUser ||
          !onSendPublicKeyToUser ||
          !onBlockUser ||
          !onUnblockUser ||
          !username ||
          message.userId === 'system'
        ) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();

        const rect = (
          event.currentTarget as HTMLElement
        ).getBoundingClientRect();
        setUserContextMenuAnchor((current) => {
          if (current) {
            return null;
          }
          closeOtherContextMenus();
          return rect;
        });
      }}
    >
      <span>{messageDisplayUsername}</span>
      <span
        style={{
          marginLeft: '6px',
          fontSize: '0.62em',
          color: '#8f9bad',
          fontWeight: 400,
        }}
      >
        {localTimestamp}
      </span>
    </span>
  );

  let hasAccess = false;
  let encryptedData: string | null = null;

  if (message.encryptedMessage) {
    hasAccess = true;
    encryptedData = message.encryptedMessage;
  } else if (message.versions && message.versions.length > 0) {
    const newestVersion = message.versions[0];
    if (newestVersion.encryptedMessage) {
      hasAccess = true;
      encryptedData = newestVersion.encryptedMessage;
    }
  }

  return (
    <div
      style={{
        position: 'relative',
        marginBottom: isCompactMessage ? '1px' : '4px',
        paddingLeft: indentLevel > 0 ? '24px' : '0',
      }}
      onMouseEnter={() => {
        if (isCompactMessage) {
          setIsCompactHovered(true);
        }
      }}
      onMouseLeave={() => {
        if (isCompactMessage) {
          setIsCompactHovered(false);
        }
      }}
    >
      {indentLevel > 0 && (
        <>
          <div
            style={{
              position: 'absolute',
              left: '12px',
              top: '-8px',
              height: '20px',
              width: '1px',
              backgroundColor: '#d0d0d0',
            }}
          />

          <div
            style={{
              position: 'absolute',
              left: '12px',
              top: '12px',
              width: '12px',
              height: '1px',
              backgroundColor: '#d0d0d0',
              borderTopRightRadius: '6px',
              borderBottomRightRadius: '6px',
            }}
          />
        </>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: '8px',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {FEATURES.MESSAGE_VOTING && onVote && username && (
          <>
            {hasReplies && (
              <button
                onClick={() => {
                  const nextIsExpanded = !isExpanded;
                  onToggleExpanded(message);
                  if (nextIsExpanded && markDirectRepliesRead) {
                    markDirectRepliesRead(message.timestamp);
                  }
                }}
                style={{
                  padding: '2px 4px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  border: 'none',
                  color: unreadDirectRepliesCount ? '#0b7a6f' : '#666',
                  minWidth: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  alignSelf: 'center',
                }}
                aria-label={isExpanded ? 'Collapse replies' : 'Expand replies'}
                title={isExpanded ? 'Collapse replies' : 'Expand replies'}
              >
                {isExpanded ? '−' : '+'}
              </button>
            )}
            {!hasReplies && <div style={{ width: '20px', flexShrink: 0 }} />}
          </>
        )}

        {!FEATURES.MESSAGE_VOTING && (
          <div
            style={{
              minWidth: '20px',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {hasReplies ? (
              <button
                onClick={() => {
                  const nextIsExpanded = !isExpanded;
                  onToggleExpanded(message);
                  if (nextIsExpanded && markDirectRepliesRead) {
                    markDirectRepliesRead(message.timestamp);
                  }
                }}
                style={{
                  padding: '2px 4px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  border: 'none',
                  color: unreadDirectRepliesCount ? '#0b7a6f' : '#666',
                }}
                aria-label={isExpanded ? 'Collapse replies' : 'Expand replies'}
                title={isExpanded ? 'Collapse replies' : 'Expand replies'}
              >
                {isExpanded ? '−' : '+'}
              </button>
            ) : (
              <div style={{ width: '20px' }} />
            )}
          </div>
        )}

        {FEATURES.MESSAGE_VOTING &&
          onVote &&
          username &&
          !isDeletedMessage &&
          !isSystemMessage && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0px',
                flexShrink: 0,
                marginRight: '4px',
                alignSelf: 'center',
              }}
            >
              <button
                onClick={() => onVote(room, message.timestamp, 'up')}
                aria-label="Upvote"
                style={{
                  padding: '0',
                  fontSize: '14px',
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  border: 'none',
                  color:
                    message.userVotes?.[voteIdentityKey || ''] === 'up'
                      ? '#4caf50'
                      : '#999',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '16px',
                  height: '16px',
                  lineHeight: '1',
                }}
                title="Upvote"
              >
                ▲
              </button>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 'bold',
                  color: '#666',
                  minWidth: '16px',
                  textAlign: 'center',
                }}
              >
                {message.voteTotal ?? 0}
              </span>
              <button
                onClick={() => onVote(room, message.timestamp, 'down')}
                aria-label="Downvote"
                style={{
                  padding: '0',
                  fontSize: '14px',
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  border: 'none',
                  color:
                    message.userVotes?.[voteIdentityKey || ''] === 'down'
                      ? '#f44336'
                      : '#999',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '16px',
                  height: '16px',
                  lineHeight: '1',
                }}
                title="Downvote"
              >
                ▼
              </button>
            </div>
          )}

        {(unreadDirectRepliesCount ?? 0) > 0 && (
          <span
            style={{
              fontSize: '11px',
              fontWeight: 700,
              color: '#0b7a6f',
              backgroundColor: '#dff7f4',
              border: '1px solid #95d9d1',
              borderRadius: '999px',
              padding: '1px 7px',
              alignSelf: 'center',
              whiteSpace: 'nowrap',
            }}
            title="Unread replies"
          >
            {unreadDirectRepliesCount} new
          </span>
        )}

        <div className="app-message-content" style={{ flex: 1, minWidth: 0, position: 'relative' }}>
          {isCompactMessage && (
            <span
              className="app-message-timestamp"
              style={{
                position: 'absolute',
                right: 0,
                top: '4px',
                fontSize: '11px',
                color: 'var(--app-surface)',
                background: 'color-mix(in srgb, var(--app-fg) 92%, black)',
                border: '1px solid color-mix(in srgb, var(--app-fg) 72%, black)',
                borderRadius: '10px',
                padding: '1px 6px',
                opacity: isCompactHovered ? 1 : 0,
                transform: isCompactHovered ? 'translateX(0)' : 'translateX(4px)',
                transition: 'opacity 140ms ease, transform 140ms ease',
                pointerEvents: 'none',
                whiteSpace: 'nowrap',
                zIndex: 2,
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.28)',
              }}
            >
              {localTimestamp}
            </span>
          )}
          {renderMessageContent({
            message,
            isCompactMessage,
            renderAuthorLine,
            transferDisplayFromUser,
            onImportTransferredAccount,
            isImportingTransfer,
            setIsImportingTransfer,
            setIsImportedOnThisDevice,
            setImportTransferStatus,
            setImportTransferNote,
            isImportedOnThisDevice,
            importTransferNote,
            importTransferStatus,
            hasAccess,
            onGrantAccess,
            onDenyAccess,
            username,
            onSelectVersion,
            room,
          })}
        </div>

        {renderMessageUserMenu({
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
          isProtectedAuthor: isProtectedOwner(
            getOwnershipSnapshot(),
            message.userId,
            getRoomIdByName(room),
            room,
          ),
          pendingSendKeyConfirm,
          messageDisplayUsername,
          setTransferPassword,
          setIsPasswordDialogOpen,
          isPasswordDialogOpen,
          isSendingTransfer,
          setIsSendingTransfer,
          transferPassword,
        })}

        {renderMessageActions({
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
        })}
      </div>

      {securityInfo && isSecurityInfoOpen && (
        <MessageSecurityInfoDialog
          info={securityInfo}
          onClose={() => setIsSecurityInfoOpen(false)}
        />
      )}

      {hasReplies && (
        <div
          style={{
            position: 'relative',
            marginTop: '4px',
            paddingLeft: '24px',
            display: 'grid',
            gridTemplateRows: isExpanded ? '1fr' : '0fr',
            transition: 'grid-template-rows 220ms ease',
          }}
        >
          <div
            style={{
              overflow: 'hidden',
              minHeight: 0,
              opacity: isExpanded ? 1 : 0,
              transition: 'opacity 180ms ease',
            }}
          >
            {sortedReplies.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  left: '12px',
                  top: '0',
                  bottom: '0',
                  width: '1px',
                  backgroundColor: '#d0d0d0',
                }}
              />
            )}

            {sortedReplies.map((reply, index) => {
              const previousReply =
                index > 0 ? sortedReplies[index - 1] : undefined;
              const collapseIntoPrevious = isSameMessageRun(
                previousReply,
                reply,
              );
              return (
                <div
                  key={messageKey(reply, index)}
                  style={{ position: 'relative' }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      left: '-12px',
                      top: '12px',
                      width: '12px',
                      height: '1px',
                      backgroundColor: '#d0d0d0',
                      borderTopLeftRadius: '6px',
                      borderBottomLeftRadius: '6px',
                    }}
                  />

                  <MessageWithReplies
                    message={reply}
                    securityInfo={getLocallyVerifiedMessageSecurityInfo?.(
                      reply,
                    )}
                    getLocallyVerifiedMessageSecurityInfo={
                      getLocallyVerifiedMessageSecurityInfo
                    }
                    allMessages={allMessages}
                    childrenByParent={childrenByParent}
                    room={room}
                    username={username}
                    onRequestAccess={onRequestAccess}
                    onGrantAccess={onGrantAccess}
                    onDenyAccess={onDenyAccess}
                    onSelectVersion={onSelectVersion}
                    onReply={onReply}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onVote={onVote}
                    onMessageUser={onMessageUser}
                    onSendPublicKeyToUser={onSendPublicKeyToUser}
                    onImportTransferredAccount={onImportTransferredAccount}
                    onBlockUser={onBlockUser}
                    onUnblockUser={onUnblockUser}
                    blockedUsers={blockedUsers}
                    getUnreadDirectRepliesCount={getUnreadDirectRepliesCount}
                    markDirectRepliesRead={markDirectRepliesRead}
                    replyingTo={replyingTo}
                    editingMessageTimestamp={editingMessageTimestamp}
                    indentLevel={indentLevel + 1}
                    collapseIntoPrevious={collapseIntoPrevious}
                    expandedMessageIds={expandedMessageIds}
                    onToggleExpanded={onToggleExpanded}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

