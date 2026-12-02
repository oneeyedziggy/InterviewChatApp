import { SOCKET_EVENTS } from '../../constants';
import { base64ToBytes, bytesToBase64 } from '../crypto/base64';
import { saveMlsStateChanges, type MlsOwnedDeviceSession } from './deviceSession';
import { mlsRequest, MlsRequestError, type MlsRequester } from './manifestClient';

type DmGroupContext = {
  serverAudience: string;
  roomId: string;
  participants: [string, string];
};

type SavedGroup = DmGroupContext & { version: 1; groupId: string };

export type DmGroupRegistration =
  | { status: 'registered'; groupId: string; serverEpoch: number; needsCatchUp: boolean }
  | { status: 'awaiting-welcome'; groupId: string; serverEpoch: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const groupKey = (roomId: string) => encoder.encode(`dm-group:v1:${roomId}`);
const encodeGroupId = (bytes: Uint8Array) =>
  bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const decodeGroupId = (value: unknown): Uint8Array => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error('Invalid MLS group ID.');
  }
  const bytes = base64ToBytes(value.replace(/-/g, '+').replace(/_/g, '/') + '=');
  if (bytes.length !== 32 || encodeGroupId(bytes) !== value) {
    throw new Error('Invalid MLS group ID.');
  }
  return bytes;
};

const parseSavedGroup = (bytes: Uint8Array, context: DmGroupContext): SavedGroup => {
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(bytes));
  } catch {
    throw new Error('The saved MLS group registration is corrupt.');
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !==
      'groupId,participants,roomId,serverAudience,version'
  ) {
    throw new Error('The saved MLS group registration is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    record.serverAudience !== context.serverAudience ||
    record.roomId !== context.roomId ||
    !Array.isArray(record.participants) ||
    record.participants.length !== 2 ||
    record.participants.some((user, index) => user !== context.participants[index])
  ) {
    throw new Error('The saved MLS group does not match this room.');
  }
  if (typeof record.groupId !== 'string') {
    throw new Error('The saved MLS group ID is invalid.');
  }
  decodeGroupId(record.groupId);
  return { ...context, version: 1, groupId: record.groupId };
};

const serverEpoch = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('The server returned an invalid MLS group epoch.');
  }
  return value;
};

/**
 * Called only inside runAsMlsDeviceOwner. The created group and registration
 * intent are saved together before the server sees the group ID. An existing
 * competing group is only a server hint until its Welcome is verified. On any
 * state save error the owner session must end and restore from storage.
 */
export const registerDmGroup = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  input: DmGroupContext,
): Promise<DmGroupRegistration> => {
  if (
    !input.serverAudience.trim() ||
    !input.roomId.trim() ||
    input.participants.some((user) => !user.trim()) ||
    input.participants[0] === input.participants[1]
  ) {
    throw new Error('Invalid MLS DM group context.');
  }
  const [first, second] = input.participants;
  const context: DmGroupContext = {
    ...input,
    participants: first < second ? [first, second] : [second, first],
  };
  const key = groupKey(context.roomId);
  const stored = await session.store.getApplication(key);
  let group: SavedGroup;
  if (stored) {
    group = parseSavedGroup(stored, context);
  } else {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    group = { version: 1, ...context, groupId: encodeGroupId(bytes) };
    session.identity.create_dm_group(
      bytes, context.serverAudience, context.roomId, ...context.participants,
    );
    await saveMlsStateChanges(session.store, session.identity, undefined, [
      { key, value: encoder.encode(JSON.stringify(group)) },
    ]);
  }
  const groupId = decodeGroupId(group.groupId);
  if (!session.identity.has_group(groupId)) {
    throw new Error('The saved MLS group state is missing.');
  }
  session.identity.verify_dm_group(
    groupId, context.serverAudience, context.roomId, ...context.participants,
  );
  let result: Record<string, unknown>;
  try {
    result = await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_CREATE_GROUP, {
      roomId: context.roomId,
      groupId: group.groupId,
      deviceId: session.deviceId,
      lease: session.lease,
    });
  } catch (error) {
    if (!(error instanceof MlsRequestError) || error.code !== 'group_exists' || !error.result) {
      throw error;
    }
    if (error.result.roomId !== context.roomId) {
      throw new Error('The server returned a group for a different room.');
    }
    const winner = encodeGroupId(decodeGroupId(error.result.groupId));
    if (winner === group.groupId) {
      throw new Error('The server returned an inconsistent MLS registration.');
    }
    return {
      status: 'awaiting-welcome',
      groupId: winner,
      serverEpoch: serverEpoch(error.result.currentEpoch),
    };
  }
  if (result.roomId !== context.roomId || result.groupId !== group.groupId) {
    throw new Error('The server returned a mismatched MLS group.');
  }
  const epoch = serverEpoch(result.currentEpoch);
  const localEpoch = session.identity.group_epoch(groupId);
  if (BigInt(epoch) < localEpoch) {
    throw new Error('The server MLS group epoch moved backwards.');
  }
  return {
    status: 'registered',
    groupId: group.groupId,
    serverEpoch: epoch,
    needsCatchUp: BigInt(epoch) > localEpoch,
  };
};
