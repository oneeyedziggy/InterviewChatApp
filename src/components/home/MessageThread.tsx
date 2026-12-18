import {
  type CSSProperties,
  type ReactNode,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { List, useListRef, type RowComponentProps } from 'react-window';
import { type Socket } from '../../utils/websocketClient';
import { getRoomIdByName, getRoomNameByRoomId } from '../../utils/identityMap';
import { SOCKET_EVENTS } from '../../constants';
import {
  type Message,
  type MessageSecurityInfo,
  type Messages,
} from '../../types/types';
import { canUserViewMessage } from '../../utils/messages';
import { loadKeysAsync } from '../../utils/gpg';
import { emitSignedMutation } from '../../utils/socketAuth';
import {
  requireRoomIdByName,
  requireCurrentUserId as requireUserIdByUsername,
} from '../../utils/identityMap';

import { MessageWithReplies } from './MessageWithReplies';
import {
  messageKey,
  expansionKey,
  isUnreadableEncryptedMessage,
  isSameMessageRun,
} from './messageThreadShared';

const MeasuredRow = ({
  style,
  ariaAttributes,
  measureKey,
  onMeasure,
  children,
}: {
  style: CSSProperties;
  ariaAttributes: RowComponentProps<object>['ariaAttributes'];
  measureKey: string;
  onMeasure: (key: string, height: number) => void;
  children: ReactNode;
}) => {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const onMeasureRef = useRef(onMeasure);
  onMeasureRef.current = onMeasure;

  useLayoutEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const report = () =>
      onMeasureRef.current(measureKey, Math.ceil(node.getBoundingClientRect().height));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measureKey]);

  return (
    <div {...ariaAttributes} style={style}>
      {/* flow-root keeps the row's bottom margin inside the measured box */}
      <div ref={contentRef} style={{ display: 'flow-root' }}>
        {children}
      </div>
    </div>
  );
};

type MessageThreadRowProps = {
  messages: Message[];
  allMessages: Message[];
  currentRoom: string;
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
  replyingTo?: number;
  editingMessageTimestamp?: number;
  socket?: Socket;
  getLocallyVerifiedMessageSecurityInfo?: (
    message: Message,
  ) => MessageSecurityInfo | undefined;
  childrenByParent: Map<number, Message[]>;
  getUnreadDirectRepliesCount: (messageTimestamp: number) => number;
  markDirectRepliesRead: (messageTimestamp: number) => void;
  expandedMessageIds: Set<string>;
  onToggleExpanded: (message: Message, index: number) => void;
  onMeasure: (key: string, height: number) => void;
};

const MessageThreadRow = ({
  ariaAttributes,
  index,
  style,
  messages,
  allMessages,
  currentRoom,
  username,
  onRequestAccess,
  onGrantAccess,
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
  replyingTo,
  editingMessageTimestamp,
  socket,
  getLocallyVerifiedMessageSecurityInfo,
  childrenByParent,
  getUnreadDirectRepliesCount,
  markDirectRepliesRead,
  expandedMessageIds,
  onToggleExpanded,
  onMeasure,
}: RowComponentProps<MessageThreadRowProps>) => {
  const message = messages[index];
  if (!message) return null;
  const previousMessage = index > 0 ? messages[index - 1] : undefined;
  const collapseIntoPrevious = isSameMessageRun(previousMessage, message);

  return (
    <MeasuredRow
      style={style}
      ariaAttributes={ariaAttributes}
      measureKey={`${currentRoom.length}:${currentRoom}|${messageKey(message, index)}`}
      onMeasure={onMeasure}
    >
      <MessageWithReplies
        message={message}
        securityInfo={getLocallyVerifiedMessageSecurityInfo?.(message)}
        getLocallyVerifiedMessageSecurityInfo={
          getLocallyVerifiedMessageSecurityInfo
        }
        allMessages={allMessages}
        childrenByParent={childrenByParent}
        room={currentRoom}
        username={username}
        onRequestAccess={onRequestAccess}
        onGrantAccess={onGrantAccess}
        onDenyAccess={(
          requestingUserId: string,
          originalRoom: string,
          messageTimestamp: number,
        ) => {
          void (async () => {
            const keys = await loadKeysAsync();
            if (!socket || !username || !keys?.sessionId) return;
            const voterUserId = requireUserIdByUsername(username);
            const originalRoomId = requireRoomIdByName(originalRoom);
            void emitSignedMutation(socket, {
              event: SOCKET_EVENTS.CLIENT_DENY_ACCESS,
              payload: {
                requestingUserId,
                originalRoomId,
                messageTimestamp,
                sessionId: keys.sessionId,
              },
              userId: voterUserId,
              sessionId: keys.sessionId,
              claims: {
                requestingUserId,
                originalRoomId,
                messageTimestamp,
              },
            });
          })();
        }}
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
        indentLevel={0}
        collapseIntoPrevious={collapseIntoPrevious}
        expandedMessageIds={expandedMessageIds}
        onToggleExpanded={(expandedMessage) =>
          onToggleExpanded(expandedMessage, index)
        }
      />
    </MeasuredRow>
  );
};

const MessageThreadCard = ({
  messages,
  allMessages,
  currentRoom,
  username,
  onRequestAccess,
  onGrantAccess,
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
  replyingTo,
  editingMessageTimestamp,
  socket,
  onLoadOlder,
  getLocallyVerifiedMessageSecurityInfo,
}: {
  messages: Message[];
  allMessages: Message[];
  currentRoom: string;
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
  replyingTo?: number;
  editingMessageTimestamp?: number;
  socket?: Socket;
  onLoadOlder?: () => void;
  /** MLS-only: resolve local verification evidence for each message row. */
  getLocallyVerifiedMessageSecurityInfo?: (
    message: Message,
  ) => MessageSecurityInfo | undefined;
}) => {
  const threadAreaRef = useRef<HTMLDivElement | null>(null);
  const listRef = useListRef(null);
  const [threadHeight, setThreadHeight] = useState(0);
  const [measuredHeightsSnapshot, setMeasuredHeightsSnapshot] = useState(() => ({
    heights: new Map<string, number>(),
  }));
  const [expandedMessageIds, setExpandedMessageIds] = useState<Set<string>>(
    new Set(),
  );
  const [expandedStorageKey, setExpandedStorageKey] = useState('');
  const shouldStickToBottomRef = useRef(true);
  const measuredHeightsRef = useRef(measuredHeightsSnapshot.heights);
  const measuredWidthRef = useRef(0);
  const previousMessagesRef = useRef(messages);
  const scrollOffsetRef = useRef(0);
  const didInitializeReadMarkersRef = useRef(false);
  const messageCount = messages.length;
  const storageKey = `home_message_expansions_${username || 'anonymous'}_${encodeURIComponent(currentRoom)}`;

  useEffect(() => {
    setExpandedStorageKey(storageKey);
    if (typeof window === 'undefined') {
      setExpandedMessageIds(new Set());
      return;
    }
    try {
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      setExpandedMessageIds(
        new Set(
          Array.isArray(parsed)
            ? parsed.filter(
                (value): value is string => typeof value === 'string',
              )
            : [],
        ),
      );
    } catch {
      setExpandedMessageIds(new Set());
    }
  }, [storageKey]);

  useEffect(() => {
    if (expandedStorageKey !== storageKey || typeof window === 'undefined') {
      return;
    }
    localStorage.setItem(
      storageKey,
      JSON.stringify(Array.from(expandedMessageIds)),
    );
  }, [expandedMessageIds, expandedStorageKey, storageKey]);

  const childrenByParent = useMemo(() => {
    const map = new Map<number, Message[]>();
    allMessages.forEach((msg) => {
      if (msg.replyTo === undefined || msg.replyTo === null) return;
      const parentTimestamp =
        typeof msg.replyTo === 'number' ? msg.replyTo : Number(msg.replyTo);
      const existing = map.get(parentTimestamp) ?? [];
      existing.push(msg);
      map.set(parentTimestamp, existing);
    });

    map.forEach((replies, parentTs) => {
      map.set(
        parentTs,
        [...replies]
          .filter((r) => canUserViewMessage(r, username))
          .sort((a, b) => a.timestamp - b.timestamp),
      );
    });

    return map;
  }, [allMessages, username]);

  const [
    lastReadDirectReplyTimestampByMessage,
    setLastReadDirectReplyTimestampByMessage,
  ] = useState<Record<number, number>>({});

  useEffect(() => {
    didInitializeReadMarkersRef.current = false;
    setLastReadDirectReplyTimestampByMessage({});
  }, [currentRoom]);

  useEffect(() => {
    if (didInitializeReadMarkersRef.current) return;
    if (allMessages.length === 0) return;

    const baseline: Record<number, number> = {};
    allMessages.forEach((msg) => {
      const directReplies = childrenByParent.get(msg.timestamp) ?? [];
      baseline[msg.timestamp] =
        directReplies.length > 0
          ? directReplies[directReplies.length - 1].timestamp
          : msg.timestamp;
    });

    setLastReadDirectReplyTimestampByMessage(baseline);
    didInitializeReadMarkersRef.current = true;
  }, [allMessages, childrenByParent]);

  const unreadDirectRepliesCountByMessage = useMemo(() => {
    const unreadCounts: Record<number, number> = {};

    allMessages.forEach((msg) => {
      const directReplies = childrenByParent.get(msg.timestamp) ?? [];
      const lastReadTimestamp =
        lastReadDirectReplyTimestampByMessage[msg.timestamp] ?? msg.timestamp;
      unreadCounts[msg.timestamp] = directReplies.filter(
        (reply) => reply.timestamp > lastReadTimestamp,
      ).length;
    });

    return unreadCounts;
  }, [allMessages, childrenByParent, lastReadDirectReplyTimestampByMessage]);

  const markDirectRepliesRead = (messageTimestamp: number) => {
    const directReplies = childrenByParent.get(messageTimestamp) ?? [];
    const latestReplyTimestamp =
      directReplies.length > 0
        ? directReplies[directReplies.length - 1].timestamp
        : messageTimestamp;

    setLastReadDirectReplyTimestampByMessage((prev) => {
      if (prev[messageTimestamp] === latestReplyTimestamp) {
        return prev;
      }

      return {
        ...prev,
        [messageTimestamp]: latestReplyTimestamp,
      };
    });
  };

  const getUnreadDirectRepliesCount = (messageTimestamp: number) =>
    unreadDirectRepliesCountByMessage[messageTimestamp] ?? 0;

  const scrollToBottom = useCallback(() => {
    const node = listRef.current?.element;
    if (!node) return;
    const distanceFromBottom =
      node.scrollHeight - node.scrollTop - node.clientHeight;
    if (distanceFromBottom <= 2) return;
    node.scrollTop = node.scrollHeight;
  }, [listRef]);

  useEffect(() => {
    shouldStickToBottomRef.current = true;
    const raf = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(raf);
  }, [currentRoom, scrollToBottom]);

  useEffect(() => {
    measuredHeightsRef.current.clear();
    measuredWidthRef.current = 0;
    setMeasuredHeightsSnapshot({ heights: measuredHeightsRef.current });
  }, [currentRoom]);

  useEffect(() => {
    if (!shouldStickToBottomRef.current) return;
    const raf = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(raf);
  }, [messageCount, currentRoom, scrollToBottom]);

  useEffect(() => {
    if (!shouldStickToBottomRef.current) return;
    const raf = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(raf);
  }, [measuredHeightsSnapshot, scrollToBottom]);

  useEffect(() => {
    const area = threadAreaRef.current;
    if (!area) return;
    const updateHeight = () => setThreadHeight(area.clientHeight);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    if (!node) return;
    scrollOffsetRef.current = node.scrollTop;
    if (node.scrollTop <= 48) onLoadOlder?.();
    const threshold = 24;
    shouldStickToBottomRef.current =
      node.scrollHeight - node.scrollTop - node.clientHeight <= threshold;
  };

  const estimateMessageSize = useCallback(
    (message: Message): number => {
      const contentLines = Math.max(
        1,
        Math.ceil((message.content?.length || 0) / 72),
      );
      const replies = childrenByParent.get(message.timestamp) || [];
      const baseSize = 58 + contentLines * 18;
      if (
        !expandedMessageIds.has(expansionKey(message)) ||
        replies.length === 0
      ) {
        return baseSize;
      }
      return (
        baseSize +
        4 +
        replies.reduce((total, reply) => total + estimateMessageSize(reply), 0)
      );
    },
    [childrenByParent, expandedMessageIds],
  );

  const toggleExpanded = (message: Message) => {
    setExpandedMessageIds((previous) => {
      const next = new Set(previous);
      const key = expansionKey(message);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const messageSize = useCallback(
    (message: Message, index: number) => {
      const key = `${currentRoom.length}:${currentRoom}|${messageKey(message, index)}`;
      return (
        measuredHeightsSnapshot.heights.get(key) ??
        estimateMessageSize(message)
      );
    },
    [currentRoom, estimateMessageSize, measuredHeightsSnapshot],
  );
  const itemSize = useCallback(
    (index: number) => {
      const message = messages[index];
      return message ? messageSize(message, index) : 76;
    },
    [messageSize, messages],
  );

  useLayoutEffect(() => {
    const previousMessages = previousMessagesRef.current;
    previousMessagesRef.current = messages;
    if (previousMessages === messages || shouldStickToBottomRef.current) return;
    const node = listRef.current?.element;
    if (!node || previousMessages.length === 0 || messages.length === 0) return;

    let anchorIndex = 0;
    let offsetWithinAnchor = scrollOffsetRef.current;
    while (anchorIndex < previousMessages.length - 1) {
      const size = messageSize(previousMessages[anchorIndex], anchorIndex);
      if (offsetWithinAnchor < size) break;
      offsetWithinAnchor -= size;
      anchorIndex += 1;
    }

    const anchorMessage = previousMessages[anchorIndex];
    const anchorKey = messageKey(anchorMessage, anchorIndex);
    const nextAnchorIndex = messages.findIndex(
      (message, index) => messageKey(message, index) === anchorKey,
    );
    if (nextAnchorIndex < 0) return;

    let nextScrollOffset = offsetWithinAnchor;
    for (let index = 0; index < nextAnchorIndex; index += 1) {
      nextScrollOffset += messageSize(messages[index], index);
    }
    node.scrollTop = nextScrollOffset;
    scrollOffsetRef.current = nextScrollOffset;
  }, [itemSize, listRef, messageSize, messages]);

  const handleRowMeasured = useCallback((key: string, height: number) => {
    if (measuredHeightsRef.current.get(key) === height) return;
    measuredHeightsRef.current.set(key, height);
    setMeasuredHeightsSnapshot({ heights: measuredHeightsRef.current });
  }, []);

  const handleResize = useCallback((size: { width: number }) => {
    if (measuredWidthRef.current && measuredWidthRef.current !== size.width) {
      measuredHeightsRef.current.clear();
      setMeasuredHeightsSnapshot({ heights: measuredHeightsRef.current });
    }
    measuredWidthRef.current = size.width;
  }, []);

  const rowKey = useCallback(
    (index: number) => {
      const message = messages[index];
      return message ? messageKey(message, index) : index;
    },
    [messages],
  );

  return (
    <div
      ref={threadAreaRef}
      style={{ height: '100%', minHeight: 0, width: '100%' }}
    >
      <List
        listRef={listRef}
        className="app-message-thread-card"
        style={{ height: threadHeight || 320, width: '100%' }}
        defaultHeight={320}
        rowCount={messages.length}
        rowHeight={itemSize}
        rowKey={rowKey}
        rowComponent={MessageThreadRow}
        rowProps={{
          messages,
          allMessages,
          currentRoom,
          username,
          onRequestAccess,
          onGrantAccess,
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
          replyingTo,
          editingMessageTimestamp,
          socket,
          getLocallyVerifiedMessageSecurityInfo,
          childrenByParent,
          getUnreadDirectRepliesCount,
          markDirectRepliesRead,
          expandedMessageIds,
          onToggleExpanded: toggleExpanded,
          onMeasure: handleRowMeasured,
        }}
        onResize={handleResize}
        onScroll={handleScroll}
        onRowsRendered={({ startIndex }) => {
          if (startIndex <= 1) onLoadOlder?.();
        }}
      />
    </div>
  );
};

export const renderMessageThread = (
  messages: Messages,
  currentRoom: string,
  username?: string,
  blockedUsers: string[] = [],
  onRequestAccess?: (
    messageUserId: string,
    room: string,
    messageTimestamp: number,
  ) => void,
  onGrantAccess?: (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => void,
  onSelectVersion?: (
    room: string,
    messageTimestamp: number,
    versionIndex: number,
  ) => void,
  allMessages?: Messages,
  onReply?: (messageTimestamp: number) => void,
  onEdit?: (
    messageTimestamp: number,
    content: string,
    messageId?: string,
  ) => void,
  onDelete?: (messageTimestamp: number, messageId?: string) => void,
  onVote?: (
    room: string,
    messageTimestamp: number,
    voteType: 'up' | 'down',
  ) => void,
  onMessageUser?: (targetUser: string) => void,
  onSendPublicKeyToUser?: (
    targetUser: string,
    password: string,
  ) => Promise<boolean>,
  onImportTransferredAccount?: (
    fromUser: string,
    encryptedPackage: string,
  ) => Promise<{ success: boolean; message: string }>,
  onBlockUser?: (targetUser: string) => void,
  onUnblockUser?: (targetUser: string) => void,
  replyingTo?: number,
  editingMessageTimestamp?: number,
  socket?: Socket,
  onLoadOlder?: () => void,
  // MLS-only: normal chat omits this lookup; never use server-provided claims as evidence.
  getLocallyVerifiedMessageSecurityInfo?: (
    message: Message,
  ) => MessageSecurityInfo | undefined,
) => {
  const resolvedRoom =
    (currentRoom && messages[currentRoom] && currentRoom) ||
    (currentRoom && getRoomNameByRoomId(currentRoom)) ||
    (currentRoom && getRoomIdByName(currentRoom)) ||
    currentRoom;
  if (resolvedRoom && Object.keys(messages).length && messages[resolvedRoom]) {
    const allRoomMessages = messages[resolvedRoom];
    const visibleRoomMessages = allRoomMessages.filter(
      (msg) =>
        canUserViewMessage(msg, username) && !isUnreadableEncryptedMessage(msg),
    );
    const topLevelMessages = allRoomMessages.filter(
      (msg) => !msg.replyTo && msg.replyTo !== 0,
    );
    const visibleMessages = topLevelMessages.filter((msg) =>
      canUserViewMessage(msg, username),
    );
    const sortedMessages = [...visibleMessages].sort(
      (a, b) => a.timestamp - b.timestamp,
    );

    return (
      <MessageThreadCard
        messages={sortedMessages}
        allMessages={visibleRoomMessages}
        currentRoom={resolvedRoom}
        username={username}
        onRequestAccess={onRequestAccess}
        onGrantAccess={onGrantAccess}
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
        replyingTo={replyingTo}
        editingMessageTimestamp={editingMessageTimestamp}
        socket={socket}
        onLoadOlder={onLoadOlder}
        getLocallyVerifiedMessageSecurityInfo={
          getLocallyVerifiedMessageSecurityInfo
        }
      />
    );
  }

  return null;
};
