import type { Message } from '../../types/types';
import { getUserDisplayLabel, getUsernameByUserId } from '../../utils/identityMap';

const IMPORTED_TRANSFER_MARKERS_KEY = 'imported_transfer_markers_v1';

export const readImportedTransferMarkers = (): Record<string, boolean> => {
  if (typeof window === 'undefined') {
    return {};
  }

  const raw = localStorage.getItem(IMPORTED_TRANSFER_MARKERS_KEY);
  if (!raw) {
    return {};
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const markers: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === true) {
        markers[key] = true;
      }
    }
    return markers;
  } catch {
    return {};
  }
};

export const markTransferAsImported = (marker: string): void => {
  if (typeof window === 'undefined' || !marker) {
    return;
  }

  const existing = readImportedTransferMarkers();
  existing[marker] = true;
  localStorage.setItem(IMPORTED_TRANSFER_MARKERS_KEY, JSON.stringify(existing));
};

export const transferImportMarker = (message: Message): string => {
  if (message.id && message.id.trim() !== '') {
    return `id:${message.id}`;
  }
  const fromUser =
    (message.keyTransferFromUserId
      ? getUsernameByUserId(message.keyTransferFromUserId)
      : undefined) ||
    message.keyTransferFromUserId ||
    'unknown';
  return `legacy:${message.timestamp}:${fromUser}`;
};

export const transferImportMarkerFromParts = (
  messageID: string | undefined,
  messageTimestamp: number,
  fromUser: string | undefined,
): string => {
  if (messageID && messageID.trim() !== '') {
    return `id:${messageID}`;
  }
  return `legacy:${messageTimestamp}:${fromUser || 'unknown'}`;
};

export const getDefaultImportedTransferNote = (
  fromUser: string | undefined,
): string => {
  if (fromUser) {
    return `Imported account from ${fromUser}. It is now available in your local login list.`;
  }
  return 'Imported account is available in your local login list.';
};

export const messageKey = (message: Message, index: number): string => {
  if (message.id && message.id.trim() !== '') {
    return `id:${message.id}`;
  }
  return `ts:${message.timestamp}:u:${message.userId || 'unknown'}:i:${index}`;
};

export const expansionKey = (message: Message): string =>
  message.id || `ts:${message.timestamp}:u:${message.userId || 'unknown'}`;

export const isUnreadableEncryptedMessage = (message: Message): boolean => {
  const hasEncryptedPayload =
    !!message.encryptedMessage ||
    !!message.encryptedFor ||
    (message.versions?.length || 0) > 0;
  const content = (message.content || '').trim();
  return (
    hasEncryptedPayload &&
    (!content ||
      content.includes('🔒') ||
      content.includes('[Encrypted message]'))
  );
};

export const resolveDisplayUsername = (message: Message): string => {
  if (message.userId === 'system') {
    return 'system';
  }
  if (message.userId) {
    const mapped = getUserDisplayLabel(message.userId);
    if (mapped) {
      return mapped;
    }
  }
  return message.userId || 'unknown';
};

export const resolveSystemUserRefs = (content: string): string => {
  if (!content || content.trim() === '') {
    return content;
  }

  return content.replace(/userId:([A-Za-z0-9:_-]+)/g, (full, userID) => {
    const mapped = getUsernameByUserId(userID);
    return mapped || full;
  });
};

export const isSameMessageRun = (
  previous: Message | undefined,
  current: Message,
): boolean => {
  if (!previous) {
    return false;
  }
  const previousReplyTo = previous.replyTo ?? null;
  const currentReplyTo = current.replyTo ?? null;
  return (
    (previous.userId || previous.username) ===
      (current.userId || current.username) && previousReplyTo === currentReplyTo
  );
};

