import { SOCKET_EVENTS } from '../../constants';
import { base64ToBytes, bytesToBase64 } from '../crypto/base64';
import {
  runMlsOwnedOperation,
  saveMlsStateChanges,
  type MlsOwnedDeviceSession,
} from './deviceSession';
import { mlsRequest, MlsRequestError, type MlsRequester } from './manifestClient';

export type DmGroupContext = {
  serverAudience: string;
  roomId: string;
  participants: [string, string];
};

type SavedGroup = DmGroupContext & {
  version: 2;
  groupId: string;
  status: 'pending' | 'registered';
};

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
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The saved MLS group registration is invalid.');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(',');
  if (
    !(
      (record.version === 1 &&
        keys === 'groupId,participants,roomId,serverAudience,version') ||
      (record.version === 2 &&
        keys === 'groupId,participants,roomId,serverAudience,status,version' &&
        (record.status === 'pending' || record.status === 'registered'))
    ) ||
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
  return {
    ...context,
    version: 2,
    groupId: record.groupId,
    status: record.version === 1 ? 'registered' : record.status as SavedGroup['status'],
  };
};

const serverEpoch = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('The server returned an invalid MLS group epoch.');
  }
  return value;
};

const normalizeContext = (input: DmGroupContext): DmGroupContext => {
  if (
    !input.serverAudience.trim() ||
    !input.roomId.trim() ||
    input.participants.length !== 2 ||
    input.participants.some((user) => !user.trim()) ||
    input.participants[0] === input.participants[1]
  ) {
    throw new Error('Invalid MLS DM group context.');
  }
  const [first, second] = input.participants;
  return {
    ...input,
    participants: first < second ? [first, second] : [second, first],
  };
};

const ownedContext = (
  session: MlsOwnedDeviceSession,
  input: DmGroupContext,
) => {
  if (
    input.serverAudience !== session.serverAudience ||
    !input.participants.includes(session.userId)
  ) {
    throw new Error('The MLS DM context does not match the owned account.');
  }
  return normalizeContext(input);
};

export const loadRegisteredDmGroupId = async (
  session: MlsOwnedDeviceSession,
  input: DmGroupContext,
): Promise<string | null> => {
  const context = ownedContext(session, input);
  const stored = await session.store.getApplication(groupKey(context.roomId));
  if (!stored) return null;
  const group = parseSavedGroup(stored, context);
  if (group.status !== 'registered') {
    throw new Error('The MLS DM group registration is not confirmed.');
  }
  const groupId = decodeGroupId(group.groupId);
  if (!session.identity.has_group(groupId)) {
    throw new Error('The saved MLS group state is missing.');
  }
  session.identity.verify_dm_group(
    groupId,
    context.serverAudience,
    context.roomId,
    ...context.participants,
  );
  return group.groupId;
};

export const makeDmGroupRegistrationChange = (
  input: DmGroupContext,
  groupId: string,
): { key: Uint8Array; value: Uint8Array } => {
  const context = normalizeContext(input);
  decodeGroupId(groupId);
  return {
    key: groupKey(context.roomId),
    value: encoder.encode(
      JSON.stringify({ version: 2, ...context, groupId, status: 'registered' }),
    ),
  };
};

/**
 * Called only inside runAsMlsDeviceOwner. The created group and registration
 * intent are saved together before the server sees the group ID. A competing
 * registration is only a hint until its Welcome is verified. On any state save
 * error the owner session must end and restore from storage.
 */
const registerDmGroupInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  input: DmGroupContext,
  mutation: { started: () => void; saved: () => void },
): Promise<DmGroupRegistration> => {
  const context = ownedContext(session, input);
  const key = groupKey(context.roomId);
  const stored = await session.store.getApplication(key);
  let group: SavedGroup;
  if (stored) {
    group = parseSavedGroup(stored, context);
  } else {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    group = {
      version: 2,
      ...context,
      groupId: encodeGroupId(bytes),
      status: 'pending',
    };
    mutation.started();
    session.identity.create_dm_group(
      bytes, context.serverAudience, context.roomId, ...context.participants,
    );
    await saveMlsStateChanges(session.store, session.identity, undefined, [
      { key, value: encoder.encode(JSON.stringify(group)) },
    ]);
    mutation.saved();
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
    if (group.status === 'registered') {
      throw new Error('The server changed the registered MLS group for this room.');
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
  if (group.status === 'pending') {
    await session.store.commit([], undefined, [
      makeDmGroupRegistrationChange(context, group.groupId),
    ]);
  }
  return {
    status: 'registered',
    groupId: group.groupId,
    serverEpoch: epoch,
    needsCatchUp: BigInt(epoch) > localEpoch,
  };
};

export const registerDmGroup = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  input: DmGroupContext,
): Promise<DmGroupRegistration> =>
  runMlsOwnedOperation(session, (mutation) =>
    registerDmGroupInternal(session, request, input, mutation),
  );

/** Allows replacing only a never-confirmed local group that lost registration. */
export const verifyDmWelcomeRegistration = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  input: DmGroupContext,
  incomingGroupId: string,
  mutation: { started: () => void; saved: () => void },
): Promise<void> => {
  const context = ownedContext(session, input);
  decodeGroupId(incomingGroupId);
  const stored = await session.store.getApplication(groupKey(context.roomId));
  if (!stored) return;
  const group = parseSavedGroup(stored, context);
  if (group.status !== 'pending' || group.groupId === incomingGroupId) {
    throw new Error('An MLS group is already registered for this DM.');
  }
  const registration = await registerDmGroupInternal(session, request, context, mutation);
  if (
    registration.status !== 'awaiting-welcome' ||
    registration.groupId !== incomingGroupId
  ) {
    throw new Error('The MLS Welcome does not match the registered group.');
  }
};
