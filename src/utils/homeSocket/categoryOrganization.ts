import { SOCKET_EVENTS } from '../../constants';
import {
  decryptMessageForUser,
  encryptForAllUsers,
  loadKeysAsync,
  updateEncryptedDirectoryEntry,
} from '../gpg';
import type { Socket } from '../websocketClient';
import { collectEncryptionRecipients } from './identityDirectory';
import { asRecord } from './payloadGuards';
import { withVerifiedPayload } from './serverSignature';
import { requireValidNameLength } from '../nameValidation';
import { countUnicodeCodePoints } from '../unicode';
import type { HomeSocketContext, RegisterListener } from './handlers/context';

export type RoomCategory = {
  id: string;
  roomIds: string[];
  labelCiphertext?: string;
  directoryUpdatedAt: number;
  label?: string;
};

export type RoomOrganization = {
  defaultCategoryId: string;
  revision: number;
  categories: RoomCategory[];
};

const parseOrganization = (value: unknown): RoomOrganization | undefined => {
  const record = asRecord(value);
  if (
    !record ||
    typeof record.defaultCategoryId !== 'string' ||
    !record.defaultCategoryId ||
    !Number.isSafeInteger(record.revision) ||
    (record.revision as number) < 0 ||
    !Array.isArray(record.categories)
  ) {
    return undefined;
  }
  const categories: RoomCategory[] = [];
  const ids = new Set<string>();
  const rooms = new Set<string>();
  for (const raw of record.categories) {
    const category = asRecord(raw);
    if (
      !category ||
      typeof category.id !== 'string' ||
      !category.id ||
      ids.has(category.id) ||
      !Number.isSafeInteger(category.directoryUpdatedAt) ||
      (category.directoryUpdatedAt as number) < 0 ||
      !Array.isArray(category.roomIds) ||
      (category.labelCiphertext !== undefined &&
        typeof category.labelCiphertext !== 'string')
    ) {
      return undefined;
    }
    const roomIds: string[] = [];
    for (const roomId of category.roomIds) {
      if (
        typeof roomId !== 'string' ||
        !roomId ||
        roomId.startsWith('@dmid:') ||
        rooms.has(roomId)
      ) {
        return undefined;
      }
      rooms.add(roomId);
      roomIds.push(roomId);
    }
    ids.add(category.id);
    categories.push({
      id: category.id,
      roomIds,
      labelCiphertext: category.labelCiphertext as string | undefined,
      directoryUpdatedAt: category.directoryUpdatedAt as number,
    });
  }
  if (!ids.has(record.defaultCategoryId)) return undefined;
  return {
    defaultCategoryId: record.defaultCategoryId,
    revision: record.revision as number,
    categories,
  };
};

export const applyRoomOrganization = async (
  ctx: HomeSocketContext,
  payload: unknown,
): Promise<void> => {
  const record = asRecord(payload);
  if (!record || record.organization === undefined) return;
  const next = parseOrganization(record.organization);
  if (!next) {
    console.error('[Socket] Invalid room organization');
    return;
  }
  const previous = ctx.session.organization;
  if (previous && next.revision < previous.revision) return;
  const keys = await loadKeysAsync();
  for (const category of next.categories) {
    if (!category.labelCiphertext) {
      if (category.id === next.defaultCategoryId) category.label = 'Rooms';
      else console.warn('[Socket] Category label is unavailable:', category.id);
      continue;
    }
    const old = previous?.categories.find((item) => item.id === category.id);
    if (old?.directoryUpdatedAt === category.directoryUpdatedAt && old.label) {
      category.label = old.label;
      continue;
    }
    if (!keys?.privateKey) {
      console.warn('[Socket] Missing key for category label:', category.id);
      continue;
    }
    try {
      category.label = await decryptMessageForUser(
        category.labelCiphertext,
        keys.privateKey,
        { suppressErrorLog: true },
      );
    } catch (error) {
      console.warn('[Socket] Cannot decrypt category label:', category.id, error);
    }
  }
  if (ctx.session.disposed || (ctx.session.organization && next.revision < ctx.session.organization.revision)) return;
  ctx.session.organization = next;
  ctx.setRoomOrganization?.(next);
};

export const registerRoomOrganizationHandler = (
  ctx: HomeSocketContext,
  on: RegisterListener,
): void => {
  on(
    SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION,
    withVerifiedPayload(SOCKET_EVENTS.SERVER_ROOM_ORGANIZATION, (payload) =>
      applyRoomOrganization(ctx, payload),
    ),
  );
};

const requestCategoryMutation = async (
  socket: Socket,
  event: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  if (!socket.connected || !socket.request) {
    throw new Error('Socket is unavailable for category management');
  }
  const response = await socket.request(event, payload);
  if (!response.outcome.success) {
    const error = new Error(response.outcome.message || 'Category request failed');
    Object.assign(error, { code: response.outcome.code });
    throw error;
  }
  if (!response.result || response.result.action !== event || response.result.success !== true) {
    throw new Error('Missing verified category result');
  }
  return response.result;
};

export const createRoomCategory = async (
  socket: Socket,
  label: string,
  revision: number,
): Promise<string> => {
  requireValidNameLength(label, 'Category name');
  const keys = await loadKeysAsync();
  if (!keys?.publicKey || !label.trim()) throw new Error('Missing category label or encryption key');
  const ciphertext = await encryptForAllUsers(
    label,
    collectEncryptionRecipients(),
    keys.publicKey,
  );
  const result = await requestCategoryMutation(socket, SOCKET_EVENTS.CLIENT_CATEGORY_CREATE, {
    labelCiphertext: ciphertext,
    nameLength: countUnicodeCodePoints(label.trim()),
    directoryUpdatedAt: Date.now(),
    revision,
  });
  if (typeof result.categoryId !== 'string' || !result.categoryId) {
    throw new Error('Missing server-assigned category ID');
  }
  return result.categoryId;
};

export const moveRoomToCategory = async (
  socket: Socket,
  roomId: string,
  categoryId: string,
  revision: number,
): Promise<void> => {
  await requestCategoryMutation(socket, SOCKET_EVENTS.CLIENT_CATEGORY_MOVE_ROOM, {
    roomId,
    categoryId,
    revision,
  });
};

export const renameRoomCategory = async (
  socket: Socket,
  category: RoomCategory,
  label: string,
  revision: number,
): Promise<void> => {
  requireValidNameLength(label, 'Category name');
  const keys = await loadKeysAsync();
  if (!keys?.publicKey || !label.trim()) throw new Error('Missing category label or encryption key');
  const recipients = collectEncryptionRecipients();
  const labelCiphertext = category.labelCiphertext
    ? await updateEncryptedDirectoryEntry(category.labelCiphertext, keys.privateKey, recipients, label.trim())
    : await encryptForAllUsers(label.trim(), recipients, keys.publicKey);
  await requestCategoryMutation(socket, SOCKET_EVENTS.CLIENT_CATEGORY_RENAME, {
    categoryId: category.id,
    labelCiphertext,
    nameLength: countUnicodeCodePoints(label.trim()),
    directoryUpdatedAt: Math.max(Date.now(), category.directoryUpdatedAt + 1),
    revision,
  });
};

export const deleteRoomCategory = async (
  socket: Socket, categoryId: string, destinationId: string, revision: number,
): Promise<void> => {
  await requestCategoryMutation(socket, SOCKET_EVENTS.CLIENT_CATEGORY_DELETE, {
    categoryId, destinationId, revision,
  });
};

export const reorderRoomCategory = async (
  socket: Socket, categoryId: string, beforeId: string | undefined, revision: number,
): Promise<void> => {
  await requestCategoryMutation(socket, SOCKET_EVENTS.CLIENT_CATEGORY_REORDER, {
    categoryId, beforeId: beforeId || '@end', revision,
  });
};

export const reorderCategoryRoom = async (
  socket: Socket, categoryId: string, roomId: string, beforeId: string | undefined, revision: number,
): Promise<void> => {
  await requestCategoryMutation(socket, SOCKET_EVENTS.CLIENT_CATEGORY_REORDER_ROOM, {
    categoryId, roomId, beforeId: beforeId || '@end', revision,
  });
};

export const refreshCategoryDirectories = async (
  ctx: HomeSocketContext,
  incomingUserPubKeys: unknown,
): Promise<void> => {
  const keys = await loadKeysAsync();
  if (!keys?.publicKey || !keys.userId || !ctx.session.organization) return;
  const recipients = collectEncryptionRecipients(incomingUserPubKeys);
  if (!Object.keys(recipients).some((id) => id !== keys.userId)) return;
  const categoryIDs = ctx.session.organization.categories
    .filter((category) => category.labelCiphertext && category.label)
    .map((category) => category.id);
  for (const categoryID of categoryIDs) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = ctx.session.organization;
      const category = current?.categories.find((item) => item.id === categoryID);
      if (!current || !category?.label || !category.labelCiphertext) break;
      try {
        const labelCiphertext = await updateEncryptedDirectoryEntry(category.labelCiphertext, keys.privateKey, recipients);
        if (labelCiphertext === category.labelCiphertext) break;
        await requestCategoryMutation(ctx.socket, SOCKET_EVENTS.CLIENT_CATEGORY_REFRESH, {
          categoryId: category.id,
          labelCiphertext,
          directoryUpdatedAt: category.directoryUpdatedAt,
          revision: current.revision,
        });
        break;
      } catch (error) {
        if (attempt === 0 && error instanceof Error && 'code' in error && error.code === 'stale_revision') continue;
        console.warn('[Socket] Category directory refresh failed:', categoryID, error);
        break;
      }
    }
  }
};
