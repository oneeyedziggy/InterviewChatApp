import { MESSAGE_LIMITS, SOCKET_EVENTS } from '../../constants';
import { base64ToBytes, bytesToBase64 } from '../crypto/base64';
import {
  runMlsOwnedOperation,
  saveMlsStateChanges,
  type MlsOwnedDeviceSession,
} from './deviceSession';
import {
  makeDmGroupRegistrationChange,
  loadRegisteredDmGroupId,
  verifyDmWelcomeRegistration,
  type DmGroupContext,
} from './groupRegistration';
import {
  isLeafTrusted,
  loadTrustedManifest,
  mlsRequest,
  MlsRequestError,
  trustedLeafManifest,
  withManifestLock,
  type MlsRequester,
} from './manifestClient';
import { loadMlsWasm, type MlsWasmProcessed } from './wasm';
import { buildSeenVector, parseSeenVector, type MlsSeenEntry } from './seenVector';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_PAGE_SIZE = 100;
const MAX_MLS_CIPHERTEXT_BYTES = 16 * 1024;
type Mutation = { started: () => void; saved: () => void };

type DmMessageEnvelope = {
  version: 1;
  type: 'message';
  messageId: string;
  counter: number;
  createdAt: number;
  body: string;
  replyTo?: string;
  seen?: MlsSeenEntry[];
};

type OutgoingMessage = {
  version: 1;
  operationId: string;
  lease: number;
  durableMessageRefs: boolean;
  ciphertext: string;
  epoch: number;
  envelope: DmMessageEnvelope;
  status: 'pending' | 'sent' | 'failed' | 'superseded';
  errorCode?: string;
  serverSeq?: number;
};

type GroupCursor = {
  version: 1;
  lastProcessedSeq: number;
  pendingAck: number | null;
  highestCounters: Record<string, number>;
};

type PendingInvitation = {
  version: 1;
  groupId: string;
  epoch: number;
  expectedLastSeq: number;
  operationId: string;
  lease: number;
  commit: string;
  welcome: string;
  recipients: Array<{ userId: string; deviceId: string; signatureKey: string }>;
  errorCode?: string;
};

export type MlsSender = {
  userId: string;
  deviceId: string;
  signatureKey: Uint8Array;
  fingerprint: string;
  senderLeaf: number;
  manifestEvidence?: MlsManifestEvidence;
};

export type MlsManifestEvidence = {
  identityFingerprint: string;
  manifestSequence: number;
};

export type MlsReceivedSecurity = MlsManifestEvidence & {
  memberDeviceCount: number;
  receivedAt: number;
};

export type MlsReceivedMessage = {
  messageId: string;
  userId: string;
  deviceId: string;
  body: string;
  createdAt: number;
  epoch: number;
  serverSeq: number;
  replyTo?: string;
  senderFingerprint: string;
  security?: MlsReceivedSecurity;
};

export type MlsOutgoingMessage = {
  messageId: string;
  body: string;
  createdAt: number;
  epoch: number;
  status: 'pending' | 'sent' | 'failed';
  replyTo?: string;
  errorCode?: string;
  serverSeq?: number;
};

export type MlsMessageGap = {
  userId: string;
  deviceId: string;
  epoch: number;
  expectedCounter: number;
  receivedCounter: number;
  serverSeq: number;
};

export type MlsSeenDiscrepancy = {
  userId: string;
  deviceId: string;
  epoch: number;
  expectedCounter: number;
  reportedCounter: number;
  reporterUserId: string;
  reporterDeviceId: string;
  serverSeq: number;
};

type StoredMlsMessageGap = Omit<MlsMessageGap, 'epoch'> & { epoch?: number };

export type DmSenderVerifier = (
  sender: MlsSender & { serverAudience: string },
) => Promise<MlsManifestEvidence | void>;

export type DmCommitValidator = (input: {
  context: DmGroupContext;
  sender: MlsSender;
  summary: unknown;
}) => Promise<boolean>;

export type DmSyncResult = {
  messages: MlsReceivedMessage[];
  gaps: MlsMessageGap[];
  seenDiscrepancies: MlsSeenDiscrepancy[];
  lastProcessedSeq: number;
  hasMore: boolean;
};

export const verifyManifestSender: DmSenderVerifier = async (sender) => {
  const state = trustedLeafManifest(sender.serverAudience, {
    userId: sender.userId,
    deviceId: sender.deviceId,
    signatureKey: bytesToBase64(sender.signatureKey),
  });
  if (!state?.identityFingerprint) {
    throw new Error(
      `MLS sender device ${sender.deviceId} is not trusted by the signed device manifest.`,
    );
  }
  return {
    identityFingerprint: state.identityFingerprint,
    manifestSequence: state.sequence,
  };
};

const textKey = (value: string) => encoder.encode(value);
const cursorKey = (groupId: string, deviceId: string) =>
  textKey(`dm-cursor:v1:${groupId}:${deviceId}`);
const counterKey = (groupId: string, deviceId: string, epoch: number) =>
  textKey(`dm-counter:v1:${groupId}:${deviceId}:${epoch}`);
const outgoingKey = (groupId: string, messageId: string) =>
  textKey(`dm-outgoing:v1:${groupId}:${messageId}`);
const receivedKey = (groupId: string, messageId: string) =>
  textKey(`dm-received:v1:${groupId}:${messageId}`);
const gapKey = (groupId: string, serverSeq: number, start?: number) =>
  textKey(`dm-gap:v1:${groupId}:${serverSeq}${start === undefined ? '' : `:${start}`}`);
const seenDiscrepancyKey = (
  groupId: string, epoch: number, userId: string, deviceId: string,
) => textKey(`dm-seen-gap:v1:${groupId}:${JSON.stringify([epoch, userId, deviceId])}`);
const invitationKey = (groupId: string) =>
  textKey(`dm-invitation:v1:${groupId}`);

const encode = (value: unknown) => encoder.encode(JSON.stringify(value));
const decodeRecord = <T>(bytes: Uint8Array, description: string): T => {
  try {
    return JSON.parse(decoder.decode(bytes)) as T;
  } catch {
    throw new Error(`The saved ${description} is corrupt.`);
  }
};

const decodeBase64 = (value: unknown, description: string): Uint8Array => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`The server returned an invalid ${description}.`);
  }
  const bytes = base64ToBytes(value);
  if (bytesToBase64(bytes) !== value) {
    throw new Error(`The ${description} is invalid.`);
  }
  return bytes;
};

const integer = (value: unknown, description: string, minimum = 0): number => {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum
  ) {
    throw new Error(`The server returned an invalid ${description}.`);
  }
  return value;
};

const groupBytes = (groupId: string) => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(groupId)) {
    throw new Error('The saved MLS group ID is invalid.');
  }
  const bytes = base64ToBytes(groupId.replace(/-/g, '+').replace(/_/g, '/') + '=');
  if (
    bytes.length !== 32 ||
    bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !==
      groupId
  ) {
    throw new Error('The saved MLS group ID is invalid.');
  }
  return bytes;
};

const readCursor = async (
  session: MlsOwnedDeviceSession,
  groupId: string,
): Promise<GroupCursor> => {
  const stored = await session.store.getApplication(
    cursorKey(groupId, session.deviceId),
  );
  if (!stored) {
    return {
      version: 1,
      lastProcessedSeq: 0,
      pendingAck: null,
      highestCounters: {},
    };
  }
  const cursor = decodeRecord<GroupCursor>(stored, 'MLS delivery cursor');
  if (
    cursor.version !== 1 ||
    !Number.isSafeInteger(cursor.lastProcessedSeq) ||
    cursor.lastProcessedSeq < 0 ||
    (cursor.pendingAck !== null &&
      (!Number.isSafeInteger(cursor.pendingAck) ||
        cursor.pendingAck < cursor.lastProcessedSeq)) ||
    typeof cursor.highestCounters !== 'object' ||
    cursor.highestCounters === null ||
    Array.isArray(cursor.highestCounters) ||
    Object.values(cursor.highestCounters).some(
      (counter) => !Number.isSafeInteger(counter) || counter < 0,
    )
  ) {
    throw new Error('The saved MLS delivery cursor is invalid.');
  }
  return cursor;
};

const saveApplicationRecords = async (
  session: MlsOwnedDeviceSession,
  records: Array<{ key: Uint8Array; value: Uint8Array | null }>,
) => session.store.commit([], undefined, records);

const acknowledge = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  groupId: string,
  cursor: GroupCursor,
): Promise<GroupCursor> => {
  if (cursor.pendingAck === null) return cursor;
  const result = await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_ACK, {
    groupId,
    deviceId: session.deviceId,
    lease: session.lease,
    seq: cursor.pendingAck,
  });
  if (result.groupId !== groupId || result.deliveredSeq !== cursor.pendingAck) {
    throw new Error('The server returned a mismatched MLS acknowledgement.');
  }
  const updated = { ...cursor, pendingAck: null };
  await saveApplicationRecords(session, [
    { key: cursorKey(groupId, session.deviceId), value: encode(updated) },
  ]);
  return updated;
};

const validateEnvelope = (value: unknown): DmMessageEnvelope => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The decrypted MLS message is invalid.');
  }
  const record = value as Record<string, unknown>;
  const allowed = ['body', 'counter', 'createdAt', 'messageId', 'type', 'version'];
  if (record.replyTo !== undefined) allowed.push('replyTo');
  if (record.seen !== undefined) allowed.push('seen');
  if (
    Object.keys(record).sort().join(',') !== allowed.sort().join(',') ||
    record.version !== 1 ||
    record.type !== 'message' ||
    typeof record.messageId !== 'string' ||
    !record.messageId ||
    !Number.isSafeInteger(record.counter) ||
    (record.counter as number) < 1 ||
    !Number.isSafeInteger(record.createdAt) ||
    (record.createdAt as number) < 0 ||
    typeof record.body !== 'string' ||
    !record.body.trim() ||
    (record.replyTo !== undefined &&
      (typeof record.replyTo !== 'string' || !record.replyTo))
  ) {
    throw new Error('The decrypted MLS message has an invalid shape.');
  }
  const seen = record.seen === undefined ? undefined : parseSeenVector(record.seen);
  return { ...record, ...(seen ? { seen } : {}) } as DmMessageEnvelope;
};

const parseOutgoing = (bytes: Uint8Array): OutgoingMessage => {
  const value = decodeRecord<unknown>(bytes, 'saved MLS message');
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The saved MLS message is invalid.');
  }
  const record = value as Record<string, unknown>;
  const allowed = ['ciphertext', 'envelope', 'epoch', 'lease', 'operationId', 'status', 'version'];
  if (record.durableMessageRefs !== undefined) allowed.push('durableMessageRefs');
  if (record.errorCode !== undefined) allowed.push('errorCode');
  if (record.serverSeq !== undefined) allowed.push('serverSeq');
  if (
    Object.keys(record).sort().join(',') !== allowed.sort().join(',') ||
    record.version !== 1 ||
    typeof record.operationId !== 'string' ||
    !record.operationId.trim() ||
    typeof record.ciphertext !== 'string' ||
    (record.durableMessageRefs !== undefined && typeof record.durableMessageRefs !== 'boolean') ||
    (record.serverSeq !== undefined &&
      (typeof record.serverSeq !== 'number' || !Number.isSafeInteger(record.serverSeq) ||
       record.serverSeq < 1 || record.status !== 'sent')) ||
    typeof record.status !== 'string' ||
    !['pending', 'sent', 'failed', 'superseded'].includes(record.status) ||
    (record.errorCode !== undefined && typeof record.errorCode !== 'string')
  ) {
    throw new Error('The saved MLS message is invalid.');
  }
  decodeBase64(record.ciphertext, 'saved MLS message ciphertext');
  const envelope = validateEnvelope(record.envelope);
  const epoch = integer(record.epoch, 'saved MLS message epoch');
  const lease = integer(record.lease, 'saved MLS message lease', 1);
  if (encoder.encode(envelope.messageId).length > MAX_MLS_CIPHERTEXT_BYTES) {
    throw new Error('The saved MLS message identity is invalid.');
  }
  return {
    version: 1,
    operationId: record.operationId,
    lease,
    durableMessageRefs: record.durableMessageRefs === true,
    ciphertext: record.ciphertext,
    envelope,
    epoch,
    status: record.status as OutgoingMessage['status'],
    ...(typeof record.errorCode === 'string'
      ? { errorCode: record.errorCode }
      : {}),
    ...(typeof record.serverSeq === 'number' ? { serverSeq: record.serverSeq } : {}),
  };
};

const parseManifestEvidence = (value: unknown): MlsManifestEvidence => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The MLS manifest verification evidence is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.identityFingerprint !== 'string' ||
    !/^(?:[0-9A-F]{40}|[0-9A-F]{64})$/.test(record.identityFingerprint)
  ) {
    throw new Error('The MLS manifest verification evidence is invalid.');
  }
  return {
    identityFingerprint: record.identityFingerprint,
    manifestSequence: integer(record.manifestSequence, 'MLS manifest sequence', 1),
  };
};

const parseReceivedSecurity = (value: unknown): MlsReceivedSecurity => {
  const evidence = parseManifestEvidence(value);
  const record = value as Record<string, unknown>;
  return {
    ...evidence,
    memberDeviceCount: integer(record.memberDeviceCount, 'MLS member count', 1),
    receivedAt: integer(record.receivedAt, 'MLS receipt timestamp'),
  };
};

const parseReceived = (bytes: Uint8Array): MlsReceivedMessage => {
  const value = decodeRecord<unknown>(bytes, 'saved MLS message');
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The saved MLS message is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.messageId !== 'string' || !record.messageId ||
    typeof record.userId !== 'string' || !record.userId ||
    typeof record.deviceId !== 'string' || !record.deviceId ||
    typeof record.body !== 'string' || !record.body.trim() ||
    typeof record.senderFingerprint !== 'string' ||
    !/^[0-9a-f]{64}$/.test(record.senderFingerprint) ||
    (record.replyTo !== undefined &&
      (typeof record.replyTo !== 'string' || !record.replyTo))
  ) {
    throw new Error('The saved MLS message is invalid.');
  }
  return {
    messageId: record.messageId,
    userId: record.userId,
    deviceId: record.deviceId,
    body: record.body,
    createdAt: integer(record.createdAt, 'saved MLS message timestamp'),
    epoch: integer(record.epoch, 'saved MLS message epoch'),
    serverSeq: integer(record.serverSeq, 'saved MLS message sequence', 1),
    senderFingerprint: record.senderFingerprint,
    ...(record.security === undefined
      ? {}
      : { security: parseReceivedSecurity(record.security) }),
    ...(typeof record.replyTo === 'string' ? { replyTo: record.replyTo } : {}),
  };
};

const parseGap = (bytes: Uint8Array): StoredMlsMessageGap => {
  const value = decodeRecord<unknown>(bytes, 'saved MLS gap');
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The saved MLS gap is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.userId !== 'string' || !record.userId ||
    typeof record.deviceId !== 'string' || !record.deviceId
  ) {
    throw new Error('The saved MLS gap is invalid.');
  }
  const expectedCounter = integer(record.expectedCounter, 'saved MLS gap counter', 1);
  const receivedCounter = integer(record.receivedCounter, 'saved MLS gap counter', 1);
  if (receivedCounter <= expectedCounter) {
    throw new Error('The saved MLS gap is invalid.');
  }
  return {
    userId: record.userId,
    deviceId: record.deviceId,
    ...(record.epoch === undefined
      ? {}
      : { epoch: integer(record.epoch, 'saved MLS gap epoch') }),
    expectedCounter,
    receivedCounter,
    serverSeq: integer(record.serverSeq, 'saved MLS gap sequence', 1),
  };
};

const parseSeenDiscrepancy = (bytes: Uint8Array): MlsSeenDiscrepancy => {
  const value = decodeRecord<unknown>(bytes, 'saved MLS seen discrepancy');
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The saved MLS seen discrepancy is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.userId !== 'string' || !record.userId ||
    typeof record.deviceId !== 'string' || !record.deviceId ||
    typeof record.reporterUserId !== 'string' || !record.reporterUserId ||
    typeof record.reporterDeviceId !== 'string' || !record.reporterDeviceId
  ) {
    throw new Error('The saved MLS seen discrepancy is invalid.');
  }
  const expectedCounter = integer(record.expectedCounter, 'saved MLS seen counter', 1);
  const reportedCounter = integer(record.reportedCounter, 'saved MLS seen counter', 1);
  if (reportedCounter < expectedCounter) {
    throw new Error('The saved MLS seen discrepancy is invalid.');
  }
  return {
    userId: record.userId,
    deviceId: record.deviceId,
    epoch: integer(record.epoch, 'saved MLS seen epoch'),
    expectedCounter,
    reportedCounter,
    reporterUserId: record.reporterUserId,
    reporterDeviceId: record.reporterDeviceId,
    serverSeq: integer(record.serverSeq, 'saved MLS seen sequence', 1),
  };
};

const loadSavedDmHistory = async (
  session: MlsOwnedDeviceSession,
  groupId: string,
  context: DmGroupContext,
): Promise<{
  messages: MlsReceivedMessage[];
  gaps: Array<{ key: Uint8Array; gap: MlsMessageGap }>;
  seenDiscrepancies: MlsSeenDiscrepancy[];
}> => {
  const messagePrefix = `dm-received:v1:${groupId}:`;
  const gapPrefix = `dm-gap:v1:${groupId}:`;
  const seenPrefix = `dm-seen-gap:v1:${groupId}:`;
  const messages: MlsReceivedMessage[] = [];
  const storedGaps: Array<{ key: Uint8Array; gap: StoredMlsMessageGap }> = [];
  const seenDiscrepancies: MlsSeenDiscrepancy[] = [];
  for (const { key, value } of await session.store.loadApplication()) {
    const name = decoder.decode(key);
    if (name.startsWith(messagePrefix)) {
      const message = parseReceived(value);
      if (name !== `${messagePrefix}${message.messageId}` ||
          !context.participants.includes(message.userId)) {
        throw new Error('The saved MLS message does not match this DM.');
      }
      messages.push(message);
    } else if (name.startsWith(gapPrefix)) {
      const gap = parseGap(value);
      if (
        (name !== `${gapPrefix}${gap.serverSeq}` &&
         name !== `${gapPrefix}${gap.serverSeq}:${gap.expectedCounter}`) ||
        !context.participants.includes(gap.userId)
      ) {
        throw new Error('The saved MLS gap does not match this DM.');
      }
      storedGaps.push({ key, gap });
    } else if (name.startsWith(seenPrefix)) {
      const discrepancy = parseSeenDiscrepancy(value);
      if (
        name !== decoder.decode(seenDiscrepancyKey(
          groupId, discrepancy.epoch, discrepancy.userId, discrepancy.deviceId,
        )) ||
        !context.participants.includes(discrepancy.userId) ||
        !context.participants.includes(discrepancy.reporterUserId)
      ) {
        throw new Error('The saved MLS seen discrepancy does not match this DM.');
      }
      seenDiscrepancies.push(discrepancy);
    }
  }
  const messagesBySequence = new Map(messages.map((message) => [message.serverSeq, message]));
  const gaps = storedGaps.map(({ key, gap }) => {
    const anchor = messagesBySequence.get(gap.serverSeq);
    if (!anchor || anchor.userId !== gap.userId || anchor.deviceId !== gap.deviceId ||
        (gap.epoch !== undefined && gap.epoch !== anchor.epoch)) {
      throw new Error('The saved MLS gap does not match its anchor message.');
    }
    return { key, gap: { ...gap, epoch: anchor.epoch } };
  });
  for (const discrepancy of seenDiscrepancies) {
    const anchor = messagesBySequence.get(discrepancy.serverSeq);
    if (!anchor || anchor.epoch !== discrepancy.epoch ||
        anchor.userId !== discrepancy.reporterUserId ||
        anchor.deviceId !== discrepancy.reporterDeviceId) {
      throw new Error('The saved MLS seen discrepancy does not match its anchor message.');
    }
  }
  messages.sort((left, right) => left.serverSeq - right.serverSeq);
  gaps.sort((left, right) =>
    left.gap.serverSeq - right.gap.serverSeq ||
    left.gap.expectedCounter - right.gap.expectedCounter,
  );
  seenDiscrepancies.sort((left, right) => left.serverSeq - right.serverSeq);
  return { messages, gaps, seenDiscrepancies };
};

const parseInvitation = (bytes: Uint8Array, groupId: string): PendingInvitation => {
  const value = decodeRecord<unknown>(bytes, 'MLS invitation');
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The saved MLS invitation is invalid.');
  }
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 || record.groupId !== groupId ||
    typeof record.operationId !== 'string' || !record.operationId.trim() ||
    typeof record.commit !== 'string' || typeof record.welcome !== 'string' ||
    !Array.isArray(record.recipients) || record.recipients.length === 0 ||
    (record.errorCode !== undefined && typeof record.errorCode !== 'string')
  ) {
    throw new Error('The saved MLS invitation is invalid.');
  }
  decodeBase64(record.commit, 'saved MLS invitation commit');
  decodeBase64(record.welcome, 'saved MLS invitation Welcome');
  const recipients = record.recipients.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error('The saved MLS invitation recipient is invalid.');
    }
    const recipient = item as Record<string, unknown>;
    if (typeof recipient.userId !== 'string' || !recipient.userId ||
        typeof recipient.deviceId !== 'string' || !recipient.deviceId ||
        typeof recipient.signatureKey !== 'string' || !recipient.signatureKey) {
      throw new Error('The saved MLS invitation recipient is invalid.');
    }
    return {
      userId: recipient.userId,
      deviceId: recipient.deviceId,
      signatureKey: recipient.signatureKey,
    };
  });
  return {
    version: 1,
    groupId,
    epoch: integer(record.epoch, 'saved MLS invitation epoch'),
    expectedLastSeq: integer(record.expectedLastSeq, 'saved MLS invitation sequence'),
    operationId: record.operationId,
    lease: integer(record.lease, 'saved MLS invitation lease', 1),
    commit: record.commit,
    welcome: record.welcome,
    recipients,
    ...(typeof record.errorCode === 'string' ? { errorCode: record.errorCode } : {}),
  };
};

const authenticatedSender = (
  processed: MlsWasmProcessed,
): MlsSender => {
  if (
    typeof processed.identity !== 'string' ||
    !(processed.signature_key instanceof Uint8Array) ||
    typeof processed.sender_leaf !== 'number' ||
    !Number.isSafeInteger(processed.sender_leaf) ||
    processed.sender_leaf < 0
  ) {
    throw new Error('MLS did not return authenticated sender information.');
  }
  return parseSenderIdentity(
    processed.identity,
    processed.signature_key,
    processed.sender_leaf,
  );
};

const parseSenderIdentity = (
  identityJson: string,
  signatureKey: Uint8Array,
  senderLeaf: number,
): MlsSender => {
  if (signatureKey.length !== 32) {
    throw new Error('MLS returned an invalid sender signature key.');
  }
  let identity: unknown;
  try {
    identity = JSON.parse(identityJson);
  } catch {
    throw new Error('MLS returned an invalid sender identity.');
  }
  if (
    typeof identity !== 'object' ||
    identity === null ||
    Array.isArray(identity) ||
    Object.keys(identity).sort().join(',') !== 'deviceId,userId'
  ) {
    throw new Error('MLS returned an invalid sender identity.');
  }
  const { userId, deviceId } = identity as Record<string, unknown>;
  if (
    typeof userId !== 'string' ||
    !userId.trim() ||
    typeof deviceId !== 'string' ||
    !deviceId.trim()
  ) {
    throw new Error('MLS returned an invalid sender identity.');
  }
  return {
    userId,
    deviceId,
    senderLeaf,
    signatureKey,
    fingerprint: '',
  };
};

const verifySender = async (
  context: DmGroupContext,
  verifier: DmSenderVerifier,
  sender: MlsSender,
): Promise<MlsSender> => {
  if (!context.participants.includes(sender.userId)) {
    throw new Error('The MLS message sender is outside this DM.');
  }
  const keyBytes = new Uint8Array(sender.signatureKey.length);
  keyBytes.set(sender.signatureKey);
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', keyBytes.buffer),
  );
  const fingerprint = Array.from(digest, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const verified = { ...sender, fingerprint };
  const evidence = await verifier({ ...verified, serverAudience: context.serverAudience });
  return evidence === undefined
    ? verified
    : { ...verified, manifestEvidence: parseManifestEvidence(evidence) };
};

const parseSyncEntry = (value: unknown) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The server returned an invalid MLS delivery entry.');
  }
  const entry = value as Record<string, unknown>;
  return {
    serverSeq: integer(entry.serverSeq, 'MLS delivery sequence', 1),
    epoch: integer(entry.epoch, 'MLS entry epoch'),
    kind: entry.kind,
    senderUserId: entry.senderUserId,
    senderDeviceId: entry.senderDeviceId,
    payload: decodeBase64(entry.payload, 'MLS message'),
  };
};

const hexBytes = (value: unknown, description: string) => {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(value)) {
    throw new Error(`The MLS ${description} is invalid.`);
  }
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
};

const parseWelcomeMember = (value: unknown, description: string): MlsSender => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`The MLS Welcome ${description} is invalid.`);
  }
  const member = value as Record<string, unknown>;
  if (
    Object.keys(member).sort().join(',') !== 'identity,leaf,signatureKey' ||
    typeof member.identity !== 'string' ||
    typeof member.leaf !== 'number' ||
    !Number.isSafeInteger(member.leaf) ||
    member.leaf < 0
  ) {
    throw new Error(`The MLS Welcome ${description} is invalid.`);
  }
  return parseSenderIdentity(
    member.identity,
    hexBytes(member.signatureKey, `${description} signature key`),
    member.leaf,
  );
};

const verifyDmRoster = async (
  session: MlsOwnedDeviceSession,
  context: DmGroupContext,
  group: Uint8Array,
  epoch?: number,
): Promise<Set<string>> => {
  const rawMembers: unknown = JSON.parse(
    epoch === undefined
      ? session.identity.members(group)
      : session.identity.members_at_epoch(group, BigInt(epoch)),
  );
  if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
    throw new Error('The MLS group membership is invalid.');
  }
  const members = new Set<string>();
  for (const raw of rawMembers) {
    const member = await verifySender(
      context, verifyManifestSender, parseWelcomeMember(raw, 'member'),
    );
    const identity = JSON.stringify([member.userId, member.deviceId]);
    if (members.has(identity)) {
      throw new Error('The MLS group membership contains duplicate devices.');
    }
    members.add(identity);
  }
  return members;
};

const acceptDmWelcomeInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  input: { groupId: string; serverSeq: number; payload: string },
  verify: DmSenderVerifier,
  mutation: Mutation,
): Promise<{
  groupId: string;
  epoch: number;
  serverSeq: number;
  trustedMembers: Array<{ userId: string; deviceId: string; fingerprint: string }>;
}> => {
  if (!context.participants.includes(session.userId)) {
    throw new Error('The local user is not a participant in this MLS DM.');
  }
  const serverSeq = integer(input.serverSeq, 'MLS Welcome sequence', 1);
  const group = groupBytes(input.groupId);
  await verifyDmWelcomeRegistration(session, request, context, input.groupId, mutation);
  if (session.identity.has_group(group)) {
    group.fill(0);
    throw new Error('The MLS Welcome group already exists locally.');
  }
  const welcome = decodeBase64(input.payload, 'MLS Welcome');
  const [first, second] = context.participants[0] < context.participants[1]
    ? context.participants
    : [context.participants[1], context.participants[0]];
  try {
    mutation.started();
    const rawSummary = session.identity.stage_dm_welcome(
      welcome,
      group,
      context.serverAudience,
      context.roomId,
      first,
      second,
    );
    const summary: unknown = JSON.parse(rawSummary);
    if (
      typeof summary !== 'object' ||
      summary === null ||
      Array.isArray(summary) ||
      Object.keys(summary).sort().join(',') !==
        'epoch,groupId,members,ownLeaf,sender'
    ) {
      throw new Error('The MLS Welcome summary is invalid.');
    }
    const details = summary as Record<string, unknown>;
    const summaryGroup = hexBytes(details.groupId, 'Welcome group ID');
    const epoch = integer(details.epoch, 'Welcome epoch');
    const ownLeaf = integer(details.ownLeaf, 'Welcome local leaf');
    if (
      !sameBytes(summaryGroup, group) ||
      !Array.isArray(details.members) ||
      details.members.length === 0
    ) {
      throw new Error('The MLS Welcome does not match the requested group.');
    }
    const sender = await verifySender(
      context,
      verify,
      parseWelcomeMember(details.sender, 'sender'),
    );
    const members = details.members.map((member) =>
      parseWelcomeMember(member, 'member'),
    );
    const identities = new Set<string>();
    let localLeafFound = false;
    let senderFound = false;
    const trustedMembers = [];
    for (const member of members) {
      const verified = await verifySender(context, verify, member);
      const identity = `${verified.userId}:${verified.deviceId}`;
      if (identities.has(identity)) {
        throw new Error('The MLS Welcome contains a duplicate device.');
      }
      identities.add(identity);
      if (
        verified.userId === sender.userId &&
        verified.deviceId === sender.deviceId &&
        sameBytes(verified.signatureKey, sender.signatureKey) &&
        verified.senderLeaf === sender.senderLeaf
      ) {
        senderFound = true;
      }
      if (
        verified.userId === session.userId &&
        verified.deviceId === session.deviceId &&
        verified.senderLeaf === ownLeaf
      ) {
        localLeafFound = true;
      }
      trustedMembers.push({
        userId: verified.userId,
        deviceId: verified.deviceId,
        fingerprint: verified.fingerprint,
      });
    }
    if (
      !senderFound ||
      !localLeafFound ||
      !context.participants.every((userId) =>
        members.some((member) => member.userId === userId),
      )
    ) {
      throw new Error('The MLS Welcome membership does not match this DM.');
    }
    session.identity.accept_welcome(group);
    session.identity.verify_dm_group(
      group,
      context.serverAudience,
      context.roomId,
      first,
      second,
    );
    if (session.identity.group_epoch(group) !== BigInt(epoch)) {
      throw new Error('The accepted MLS Welcome epoch does not match its summary.');
    }
    const cursor: GroupCursor = {
      version: 1,
      lastProcessedSeq: serverSeq,
      pendingAck: serverSeq,
      highestCounters: {},
    };
    await saveMlsStateChanges(
      session.store,
      session.identity,
      undefined,
      [
        makeDmGroupRegistrationChange(context, input.groupId),
        {
          key: cursorKey(input.groupId, session.deviceId),
          value: encode(cursor),
        },
      ],
    );
    mutation.saved();
    await acknowledge(session, request, input.groupId, cursor);
    return {
      groupId: input.groupId,
      epoch,
      serverSeq,
      trustedMembers,
    };
  } finally {
    welcome.fill(0);
    group.fill(0);
  }
};

const messageAad = (roomId: string, epoch: number) =>
  encoder.encode(
    JSON.stringify({ version: 1, serverRoomId: roomId, epoch }),
  );

const sameBytes = (left: Uint8Array, right: Uint8Array) =>
  left.length === right.length && left.every((byte, index) => byte === right[index]);

const verifyInvitationTrust = async (
  session: MlsOwnedDeviceSession,
  context: DmGroupContext,
  group: Uint8Array,
  invitation: PendingInvitation,
) => {
  await verifyDmRoster(session, context, group);
  for (const recipient of invitation.recipients) {
    if (!context.participants.includes(recipient.userId) ||
        !isLeafTrusted(context.serverAudience, recipient)) {
      throw new Error('An MLS invitation recipient is no longer trusted.');
    }
  }
};

const sendPendingInvitation = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  invitation: PendingInvitation,
  mutation: Mutation,
): Promise<{ serverSeq: number }> => {
  const group = groupBytes(invitation.groupId);
  try {
    await verifyInvitationTrust(session, context, group, invitation);
    let result: Record<string, unknown>;
    try {
      result = await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_COMMIT, {
        groupId: invitation.groupId,
        epoch: invitation.epoch,
        expectedLastSeq: invitation.expectedLastSeq,
        payload: invitation.commit,
        welcome: invitation.welcome,
        welcomeRecipients: invitation.recipients.map(({ userId, deviceId }) => ({
          userId, deviceId,
        })),
        deviceId: session.deviceId,
        lease: invitation.lease,
      }, { operationId: invitation.operationId });
    } catch (error) {
      if (error instanceof MlsRequestError &&
          (error.code === 'stale_epoch' || error.code === 'stale_sequence')) {
        mutation.started();
        session.identity.clear_pending_commit(group);
        await saveMlsStateChanges(session.store, session.identity, undefined, [
          { key: invitationKey(invitation.groupId), value: null },
        ]);
        mutation.saved();
      } else if (error instanceof MlsRequestError) {
        await saveApplicationRecords(session, [{
          key: invitationKey(invitation.groupId),
          value: encode({ ...invitation, errorCode: error.code }),
        }]);
      }
      throw error;
    }
    if (
      result.groupId !== invitation.groupId ||
      result.epoch !== invitation.epoch ||
      result.serverSeq !== invitation.expectedLastSeq + 1
    ) {
      throw new Error('The server returned a mismatched MLS invitation result.');
    }
    await verifyInvitationTrust(session, context, group, invitation);
    const cursor = await readCursor(session, invitation.groupId);
    if (cursor.lastProcessedSeq !== invitation.expectedLastSeq || cursor.pendingAck !== null) {
      throw new Error('The MLS delivery cursor changed during invitation.');
    }
    const updated = {
      ...cursor,
      lastProcessedSeq: invitation.expectedLastSeq + 1,
      pendingAck: invitation.expectedLastSeq + 1,
    };
    mutation.started();
    session.identity.merge_pending_commit(group);
    await saveMlsStateChanges(session.store, session.identity, undefined, [
      { key: invitationKey(invitation.groupId), value: null },
      { key: cursorKey(invitation.groupId, session.deviceId), value: encode(updated) },
    ]);
    mutation.saved();
    await acknowledge(session, request, invitation.groupId, updated);
    return { serverSeq: updated.lastProcessedSeq };
  } finally {
    group.fill(0);
  }
};

const inviteDmDevicesInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  targetUserId: string,
  mutation: Mutation,
): Promise<{ serverSeq: number }> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline. Reconnect before inviting devices.');
  }
  if (!session.durableCommitRefs) {
    throw new Error('The server cannot safely recover MLS invitations.');
  }
  if (!session.targetedKeyPackageClaims) {
    throw new Error('The server cannot safely claim targeted MLS KeyPackages.');
  }
  const groupId = await loadRegisteredDmGroupId(session, context);
  if (!groupId || !context.participants.includes(targetUserId)) {
    throw new Error('The MLS invitation does not match this DM.');
  }
  if (await session.store.getApplication(invitationKey(groupId))) {
    throw new Error('An MLS invitation is already pending.');
  }
  const group = groupBytes(groupId);
  try {
    const manifest = loadTrustedManifest(context.serverAudience, targetUserId);
    if (!manifest) {
      throw new Error('The target device manifest is not trusted.');
    }
    const active = manifest.manifest.devices.filter((device) => device.status === 'active');
    if (active.length === 0) throw new Error('The target has no active MLS devices.');
    const existing = await verifyDmRoster(session, context, group);
    const needed = active.filter((device) =>
      !existing.has(JSON.stringify([targetUserId, device.deviceId])),
    );
    if (needed.length === 0) {
      throw new Error('All trusted target devices are already in this MLS group.');
    }
    const cursor = await acknowledge(session, request, groupId, await readCursor(session, groupId));
    if (cursor.lastProcessedSeq >= Number.MAX_SAFE_INTEGER) {
      throw new Error('The MLS delivery sequence is exhausted.');
    }
    const result = await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_CLAIM_KEY_PACKAGES, {
      groupId, targetUserId, minimumCapabilityVersion: 2,
      deviceIds: needed.map((device) => device.deviceId),
    });
    if (result.targetUserId !== targetUserId || result.minimumCapabilityVersion !== 2 ||
        result.targetedKeyPackageClaimsVersion !== 1 ||
        !Array.isArray(result.keyPackages) || !Array.isArray(result.missingDevices)) {
      throw new Error('The server returned invalid MLS KeyPackages.');
    }
    const neededIds = new Set(needed.map((device) => device.deviceId));
    const missingIds = new Set<string>();
    for (const deviceId of result.missingDevices) {
      if (typeof deviceId !== 'string' || !neededIds.has(deviceId) || missingIds.has(deviceId)) {
        throw new Error('The server returned invalid missing MLS devices.');
      }
      missingIds.add(deviceId);
    }
    if (missingIds.size > 0) {
      if (result.keyPackages.length > 0) {
        throw new Error('The server returned a partial MLS KeyPackage claim.');
      }
      throw new Error('A trusted target device has no compatible MLS KeyPackage.');
    }
    const wasm = await loadMlsWasm();
    const packages = new Map<string, Uint8Array>();
    for (const raw of result.keyPackages) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new Error('The server returned an invalid MLS KeyPackage.');
      }
      const item = raw as Record<string, unknown>;
      if (typeof item.deviceId !== 'string' || !neededIds.has(item.deviceId) ||
          packages.has(item.deviceId)) {
        throw new Error('The server returned an unexpected or duplicate MLS KeyPackage.');
      }
      const bytes = decodeBase64(item.keyPackage, 'MLS KeyPackage');
      const info = wasm.inspect_key_package(bytes);
      try {
        const sender = parseSenderIdentity(
          decoder.decode(info.credential), info.signature_public_key, 0,
        );
        if (!info.supports_dm_binding || sender.userId !== targetUserId ||
            sender.deviceId !== item.deviceId) {
          throw new Error('The MLS KeyPackage does not match the target device.');
        }
        await verifySender(context, verifyManifestSender, sender);
        packages.set(item.deviceId, bytes);
      } finally {
        info.free();
      }
    }
    const selected = needed.map((device) => {
      const keyPackage = packages.get(device.deviceId);
      if (!keyPackage) {
        throw new Error('A trusted target device has no compatible MLS KeyPackage.');
      }
      return keyPackage;
    });
    const concatenated = new Uint8Array(selected.reduce((total, item) => total + item.length, 0));
    let offset = 0;
    for (const item of selected) {
      concatenated.set(item, offset);
      offset += item.length;
    }
    const epoch = integer(Number(session.identity.group_epoch(group)), 'MLS group epoch');
    mutation.started();
    const output = session.identity.add_members(group, concatenated);
    try {
      if (!output.welcome) throw new Error('MLS did not create an invitation Welcome.');
      const invitation: PendingInvitation = {
        version: 1, groupId, epoch, expectedLastSeq: cursor.lastProcessedSeq,
        operationId: crypto.randomUUID(), lease: session.lease,
        commit: bytesToBase64(output.commit), welcome: bytesToBase64(output.welcome),
        recipients: needed.map((device) => ({
          userId: targetUserId,
          deviceId: device.deviceId,
          signatureKey: device.mlsSignatureKey,
        })),
      };
      await saveMlsStateChanges(session.store, session.identity, undefined, [
        { key: invitationKey(groupId), value: encode(invitation) },
      ]);
      mutation.saved();
      return await sendPendingInvitation(session, request, context, invitation, mutation);
    } finally {
      output.free();
      concatenated.fill(0);
    }
  } finally {
    group.fill(0);
  }
};

export const inviteDmDevices = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  targetUserId: string,
) => runMlsOwnedOperation(session, (mutation) =>
  withManifestLock(context.serverAudience, () =>
    inviteDmDevicesInternal(session, request, context, targetUserId, mutation),
  ),
);

export const retryDmInvitation = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
) => runMlsOwnedOperation(session, (mutation) =>
  withManifestLock(context.serverAudience, async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('You are offline. Reconnect before retrying the invitation.');
    }
    if (!session.durableCommitRefs) {
      throw new Error('The server cannot safely recover MLS invitations.');
    }
    const groupId = await loadRegisteredDmGroupId(session, context);
    if (!groupId) throw new Error('The MLS DM group is not registered.');
    const stored = await session.store.getApplication(invitationKey(groupId));
    if (!stored) throw new Error('The pending MLS invitation was not found.');
    let invitation = parseInvitation(stored, groupId);
    if (invitation.errorCode === 'lease_superseded' ||
        invitation.errorCode === 'welcome_pending' ||
        invitation.errorCode === 'outcome_unknown' ||
        invitation.errorCode === 'missing_result' ||
        invitation.errorCode === 'persistence_failed') {
      if (invitation.errorCode === 'lease_superseded' && invitation.lease === session.lease) {
        throw new Error('The MLS device lease is no longer valid.');
      }
      invitation = {
        ...invitation, operationId: crypto.randomUUID(), lease: session.lease, errorCode: undefined,
      };
      await saveApplicationRecords(session, [
        { key: invitationKey(groupId), value: encode(invitation) },
      ]);
    }
    return sendPendingInvitation(session, request, context, invitation, mutation);
  }),
);

export const cancelRejectedDmInvitation = (
  session: MlsOwnedDeviceSession,
  context: DmGroupContext,
) => runMlsOwnedOperation(session, async (mutation) => {
  const groupId = await loadRegisteredDmGroupId(session, context);
  if (!groupId) throw new Error('The MLS DM group is not registered.');
  const stored = await session.store.getApplication(invitationKey(groupId));
  if (!stored) throw new Error('The pending MLS invitation was not found.');
  const invitation = parseInvitation(stored, groupId);
  // The server checks durable commit references before returning welcome_pending.
  // Other rejections can occur before that check and do not prove non-delivery.
  if (invitation.errorCode !== 'welcome_pending') {
    throw new Error('An invitation without a confirmed non-delivery outcome cannot be cancelled.');
  }
  const group = groupBytes(groupId);
  try {
    mutation.started();
    session.identity.clear_pending_commit(group);
    await saveMlsStateChanges(session.store, session.identity, undefined, [
      { key: invitationKey(groupId), value: null },
    ]);
    mutation.saved();
  } finally {
    group.fill(0);
  }
});

const requireNoPendingInvitation = async (
  session: MlsOwnedDeviceSession,
  groupId: string,
): Promise<void> => {
  if (await session.store.getApplication(invitationKey(groupId))) {
    throw new Error('Resolve the pending MLS invitation before using this group.');
  }
};

const legacyMessageId = (deviceId: string, epoch: number, counter: number) =>
  `${deviceId}:${epoch}:${counter}`;
const makeMessageId = (userId: string, deviceId: string, epoch: number, counter: number) =>
  `v2:${JSON.stringify(userId)}:${legacyMessageId(deviceId, epoch, counter)}`;

const sendEnvelope = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  groupId: string,
  envelope: DmMessageEnvelope,
  storedOutgoing?: OutgoingMessage,
): Promise<OutgoingMessage> => {
  const outgoing =
    storedOutgoing ??
    (() => {
      throw new Error('The pending MLS message is missing.');
    })();
  try {
    const result = await mlsRequest(
      request,
      SOCKET_EVENTS.CLIENT_MLS_SEND,
      {
        groupId,
        epoch: outgoing.epoch,
        payload: outgoing.ciphertext,
        deviceId: session.deviceId,
        lease: outgoing.lease,
      },
      { operationId: outgoing.operationId },
    );
    if (
      result.groupId !== groupId ||
      typeof result.serverSeq !== 'number' ||
      !Number.isSafeInteger(result.serverSeq) ||
      result.serverSeq < 1 ||
      result.epoch !== outgoing.epoch
    ) {
      throw new Error('The server returned a mismatched MLS send result.');
    }
    const sent: OutgoingMessage = {
      ...outgoing,
      status: 'sent',
      errorCode: undefined,
      serverSeq: result.serverSeq,
    };
    await saveApplicationRecords(session, [
      { key: outgoingKey(groupId, envelope.messageId), value: encode(sent) },
    ]);
    return sent;
  } catch (error) {
    const failed: OutgoingMessage = {
      ...outgoing,
      status: 'failed',
      errorCode: error instanceof MlsRequestError ? error.code : 'transport',
    };
    await saveApplicationRecords(session, [
      { key: outgoingKey(groupId, envelope.messageId), value: encode(failed) },
    ]);
    throw error;
  }
};

const sendDmMessageInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  body: string,
  replyTo?: string,
  superseded?: OutgoingMessage,
  mutation?: Mutation,
): Promise<{ messageId: string; epoch: number }> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline. Reconnect and retry this message.');
  }
  const groupId = await loadRegisteredDmGroupId(session, context);
  if (!groupId) throw new Error('The MLS DM group is not registered.');
  await requireNoPendingInvitation(session, groupId);
  const group = groupBytes(groupId);
  if (!body.trim()) throw new Error('Message content is required.');
  if (encoder.encode(body).length > MESSAGE_LIMITS.MAX_TEXT_BYTES) {
    throw new Error('The message exceeds the supported size limit.');
  }
  const prior = await session.store.loadApplication();
  const epochBigInt = session.identity.group_epoch(group);
  if (epochBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('The MLS group epoch is too large.');
  }
  const epoch = Number(epochBigInt);
  if (superseded && epoch <= superseded.epoch) {
    throw new Error('Catch up with the current MLS epoch before retrying.');
  }
  await verifyDmRoster(session, context, group);
  const counterRecord = await session.store.getApplication(
    counterKey(groupId, session.deviceId, epoch),
  );
  let counter = 0;
  if (counterRecord) {
    const saved = decodeRecord<{ version: number; counter: number }>(
      counterRecord,
      'MLS message counter',
    );
    if (
      saved.version !== 1 ||
      !Number.isSafeInteger(saved.counter) ||
      saved.counter < 0
    ) {
      throw new Error('The saved MLS message counter is invalid.');
    }
    counter = saved.counter;
  }
  if (counter >= Number.MAX_SAFE_INTEGER) {
    throw new Error('The MLS message counter is exhausted for this group.');
  }
  const messageId = makeMessageId(session.userId, session.deviceId, epoch, counter + 1);
  const cursor = await readCursor(session, groupId);
  const envelope: DmMessageEnvelope = {
    version: 1,
    type: 'message',
    messageId,
    counter: counter + 1,
    createdAt: Date.now(),
    body,
    seen: buildSeenVector(cursor.highestCounters, context.participants, epoch, session),
    ...(replyTo ? { replyTo } : {}),
  };
  const pendingMessages = prior.filter(({ key }) =>
    decoder.decode(key).startsWith(`dm-outgoing:v1:${groupId}:`),
  );
  for (const { value } of pendingMessages) {
    const pending = parseOutgoing(value);
    if (
      (pending.status === 'pending' || pending.status === 'failed') &&
      pending.envelope.messageId !== superseded?.envelope.messageId
    ) {
      throw new Error('Retry or resolve the pending MLS message before sending another.');
    }
  }
  if (!mutation) throw new Error('MLS message operation is not owned.');
  mutation.started();
  const ciphertext = session.identity.encrypt(
    group,
    encode(envelope),
    messageAad(context.roomId, epoch),
  );
  if (ciphertext.length > MAX_MLS_CIPHERTEXT_BYTES) {
    ciphertext.fill(0);
    throw new Error('The encrypted MLS message exceeds the server limit.');
  }
  const outgoing: OutgoingMessage = {
    version: 1,
    operationId: crypto.randomUUID(),
    lease: session.lease,
    durableMessageRefs: session.durableMessageRefs,
    ciphertext: bytesToBase64(ciphertext),
    epoch,
    envelope,
    status: 'pending',
  };
  try {
    try {
      await saveMlsStateChanges(session.store, session.identity, undefined, [
        {
          key: counterKey(groupId, session.deviceId, epoch),
          value: encode({ version: 1, counter: counter + 1 }),
        },
        { key: outgoingKey(groupId, messageId), value: encode(outgoing) },
        ...(superseded
          ? [{
              key: outgoingKey(groupId, superseded.envelope.messageId),
              value: encode({ ...superseded, status: 'superseded' }),
            }]
          : []),
      ]);
      mutation.saved();
    } catch (error) {
      throw new Error(
        'MLS message encryption could not be saved safely; restore the device session before retrying.',
        { cause: error },
      );
    }
    await sendEnvelope(session, request, groupId, envelope, outgoing);
  } finally {
    ciphertext.fill(0);
  }
  return { messageId, epoch };
};

export const sendDmMessage = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  body: string,
  replyTo?: string,
): Promise<{ messageId: string; epoch: number }> =>
  runMlsOwnedOperation(session, (mutation) =>
    withManifestLock(context.serverAudience, () =>
      sendDmMessageInternal(session, request, context, body, replyTo, undefined, mutation),
    ),
  );

const retryPendingDmMessageInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  messageId: string,
): Promise<void> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline. Reconnect before retrying this message.');
  }
  const groupId = await loadRegisteredDmGroupId(session, context);
  if (!groupId) throw new Error('The MLS DM group is not registered.');
  await requireNoPendingInvitation(session, groupId);
  const stored = await session.store.getApplication(
    outgoingKey(groupId, messageId),
  );
  if (!stored) throw new Error('The pending MLS message was not found.');
  const outgoing = parseOutgoing(stored);
  if (
    outgoing.version !== 1 ||
    outgoing.envelope.messageId !== messageId ||
    (outgoing.status !== 'pending' && outgoing.status !== 'failed') ||
    outgoing.errorCode === 'stale_epoch'
  ) {
    throw new Error('The MLS message is not eligible for retry.');
  }
  const group = groupBytes(groupId);
  try {
    await verifyDmRoster(session, context, group);
    if (session.identity.group_epoch(group) !== BigInt(outgoing.epoch)) {
      await verifyDmRoster(session, context, group, outgoing.epoch);
    }
  } finally {
    group.fill(0);
  }
  let retry = outgoing;
  if (outgoing.errorCode === 'lease_superseded' ||
      (outgoing.errorCode === 'outcome_unknown' &&
       outgoing.durableMessageRefs && session.durableMessageRefs)) {
    if (outgoing.errorCode === 'lease_superseded' && outgoing.lease === session.lease) {
      throw new Error('The MLS device lease is no longer valid.');
    }
    if (!outgoing.durableMessageRefs || !session.durableMessageRefs) {
      throw new Error('This MLS message cannot be safely retried with a new lease.');
    }
    retry = {
      ...outgoing,
      lease: session.lease,
      operationId: crypto.randomUUID(),
      status: 'pending',
      errorCode: undefined,
    };
    await saveApplicationRecords(session, [
      { key: outgoingKey(groupId, messageId), value: encode(retry) },
    ]);
  }
  await sendEnvelope(
    session,
    request,
    groupId,
    outgoing.envelope,
    { ...retry, status: 'pending' },
  );
};

const retryStaleDmMessageInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  messageId: string,
  mutation: Mutation,
): Promise<{ messageId: string; epoch: number }> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline. Reconnect before retrying this message.');
  }
  const groupId = await loadRegisteredDmGroupId(session, context);
  if (!groupId) throw new Error('The MLS DM group is not registered.');
  const stored = await session.store.getApplication(
    outgoingKey(groupId, messageId),
  );
  if (!stored) throw new Error('The MLS message was not found.');
  const old = parseOutgoing(stored);
  if (old.status !== 'failed' || old.errorCode !== 'stale_epoch') {
    throw new Error('Only a message rejected for a stale epoch can be re-encrypted.');
  }
  return sendDmMessageInternal(
    session,
    request,
    context,
    old.envelope.body,
    old.envelope.replyTo,
    old,
    mutation,
  );
};

const ensureLogSender = (
  entry: ReturnType<typeof parseSyncEntry>,
  sender: MlsSender,
) => {
  if (
    entry.senderUserId !== sender.userId ||
    entry.senderDeviceId !== sender.deviceId
  ) {
    throw new Error('The MLS sender does not match the authenticated delivery log.');
  }
};

const syncDmMessagesInternal = async (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  verify: DmSenderVerifier,
  validateCommit: DmCommitValidator | undefined,
  mutation: Mutation,
): Promise<DmSyncResult> => {
  const groupId = await loadRegisteredDmGroupId(session, context);
  if (!groupId) throw new Error('The MLS DM group is not registered.');
  await requireNoPendingInvitation(session, groupId);
  const group = groupBytes(groupId);
  const messages: MlsReceivedMessage[] = [];
  let hasMore = true;
  try {
    let cursor = await readCursor(session, groupId);
    cursor = await acknowledge(session, request, groupId, cursor);
    while (hasMore) {
      const page = await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_FETCH, {
        groupId,
        afterSeq: cursor.lastProcessedSeq,
      });
      if (page.groupId !== groupId || !Array.isArray(page.entries)) {
        throw new Error('The server returned an invalid MLS delivery page.');
      }
      const firstSeq = integer(page.firstSeq, 'first MLS delivery sequence');
      const lastSeq = integer(page.lastSeq, 'last MLS delivery sequence');
      if (lastSeq < cursor.lastProcessedSeq) {
        throw new Error('The server MLS delivery log moved backwards.');
      }
      if (firstSeq > 0 && cursor.lastProcessedSeq < firstSeq - 1) {
        throw new Error(
          `MLS delivery gap: sequence ${cursor.lastProcessedSeq + 1} is no longer available.`,
        );
      }
      hasMore = page.hasMore === true;
      if (page.hasMore !== true && page.hasMore !== false) {
        throw new Error('The server returned invalid MLS pagination state.');
      }
      if (page.entries.length > MAX_PAGE_SIZE) {
        throw new Error('The server returned an oversized MLS delivery page.');
      }
      for (const rawEntry of page.entries) {
        const entry = parseSyncEntry(rawEntry);
        if (
          entry.serverSeq !== cursor.lastProcessedSeq + 1 ||
          entry.serverSeq > lastSeq
        ) {
          throw new Error('The MLS delivery log contains a sequence gap.');
        }
        mutation.started();
        const processed = session.identity.process(group, entry.payload);
        const extraRecords: Array<{
          key: Uint8Array;
          value: Uint8Array | null;
        }> = [];
        try {
          if (processed.epoch !== BigInt(entry.epoch)) {
            throw new Error('The MLS message epoch does not match its delivery record.');
          }
          if (processed.kind === 'application') {
            if (entry.kind !== 'app' || !processed.plaintext) {
              throw new Error('The server MLS message kind does not match its content.');
            }
            if (
              !sameBytes(processed.aad, messageAad(context.roomId, entry.epoch))
            ) {
              throw new Error('The MLS message is bound to a different room or epoch.');
            }
            const sender = await verifySender(
              context,
              verify,
              authenticatedSender(processed),
            );
            ensureLogSender(entry, sender);
            const envelope = validateEnvelope(
              JSON.parse(decoder.decode(processed.plaintext)),
            );
            if (
              envelope.messageId !==
                makeMessageId(sender.userId, sender.deviceId, entry.epoch, envelope.counter) &&
              envelope.messageId !==
                legacyMessageId(sender.deviceId, entry.epoch, envelope.counter)
            ) {
              throw new Error('The MLS message counter does not match its identity.');
            }
            const highwaterKey = `${sender.userId}:${sender.deviceId}:${entry.epoch}`;
            const highest = cursor.highestCounters[highwaterKey] ?? 0;
            const dedupeKey = receivedKey(groupId, envelope.messageId);
            const duplicate = await session.store.getApplication(dedupeKey);
            if (envelope.counter <= highest && !duplicate) {
              const history = await loadSavedDmHistory(session, groupId, context);
              const matching = history.gaps.filter(({ gap }) =>
                gap.userId === sender.userId &&
                gap.deviceId === sender.deviceId &&
                gap.epoch === entry.epoch &&
                envelope.counter >= gap.expectedCounter &&
                envelope.counter < gap.receivedCounter,
              );
              if (matching.length !== 1) {
                throw new Error('The MLS sender reused a message counter.');
              }
              const { key, gap } = matching[0];
              extraRecords.push({ key, value: null });
              if (gap.expectedCounter < envelope.counter) {
                const earlier = { ...gap, receivedCounter: envelope.counter };
                extraRecords.push({
                  key: gapKey(groupId, earlier.serverSeq, earlier.expectedCounter),
                  value: encode(earlier),
                });
              }
              if (envelope.counter + 1 < gap.receivedCounter) {
                const later = { ...gap, expectedCounter: envelope.counter + 1 };
                extraRecords.push({
                  key: gapKey(groupId, later.serverSeq, later.expectedCounter),
                  value: encode(later),
                });
              }
            }
            if (duplicate) {
              const prior = parseReceived(duplicate);
              if (
                prior.userId !== sender.userId ||
                prior.deviceId !== sender.deviceId ||
                prior.body !== envelope.body ||
                prior.createdAt !== envelope.createdAt ||
                prior.replyTo !== envelope.replyTo
              ) {
                throw new Error('The MLS sender reused a message identity.');
              }
            }
            if (envelope.counter > highest + 1) {
              const gap: MlsMessageGap = {
                userId: sender.userId,
                deviceId: sender.deviceId,
                epoch: entry.epoch,
                expectedCounter: highest + 1,
                receivedCounter: envelope.counter,
                serverSeq: entry.serverSeq,
              };
              extraRecords.push({
                key: gapKey(groupId, entry.serverSeq),
                value: encode(gap),
              });
            }
            if (envelope.counter > highest) {
              cursor.highestCounters = {
                ...cursor.highestCounters,
                [highwaterKey]: envelope.counter,
              };
            }
            const senderSeenKey = seenDiscrepancyKey(
              groupId, entry.epoch, sender.userId, sender.deviceId,
            );
            const previousSeenBytes = await session.store.getApplication(senderSeenKey);
            if (previousSeenBytes) {
              const previous = parseSeenDiscrepancy(previousSeenBytes);
              if (previous.userId !== sender.userId ||
                  previous.deviceId !== sender.deviceId || previous.epoch !== entry.epoch) {
                throw new Error('The saved MLS seen discrepancy does not match its device.');
              }
              const observed = Math.max(highest, envelope.counter);
              if (observed >= previous.reportedCounter) {
                extraRecords.push({ key: senderSeenKey, value: null });
              } else if (observed + 1 > previous.expectedCounter) {
                extraRecords.push({
                  key: senderSeenKey,
                  value: encode({ ...previous, expectedCounter: observed + 1 }),
                });
              }
            }
            if (!duplicate) {
              let members: Set<string> | undefined;
              if (sender.manifestEvidence || envelope.seen?.length) {
                const rawMembers: unknown = JSON.parse(
                  session.identity.members_at_epoch(group, BigInt(entry.epoch)),
                );
                if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
                  throw new Error('The MLS epoch membership is invalid.');
                }
                members = new Set(rawMembers.map((raw) => {
                  const member = parseWelcomeMember(raw, 'epoch member');
                  return JSON.stringify([member.userId, member.deviceId]);
                }));
                if (members.size !== rawMembers.length) {
                  throw new Error('The MLS epoch membership contains duplicate devices.');
                }
              }
              const received: MlsReceivedMessage = {
                messageId: envelope.messageId,
                userId: sender.userId,
                deviceId: sender.deviceId,
                body: envelope.body,
                createdAt: envelope.createdAt,
                epoch: entry.epoch,
                serverSeq: entry.serverSeq,
                senderFingerprint: sender.fingerprint,
                ...(sender.manifestEvidence && members
                  ? {
                      security: {
                        ...sender.manifestEvidence,
                        memberDeviceCount: members.size,
                        receivedAt: Date.now(),
                      },
                    }
                  : {}),
                ...(envelope.replyTo ? { replyTo: envelope.replyTo } : {}),
              };
              extraRecords.push({
                key: dedupeKey,
                value: encode(received),
              });
              messages.push(received);
              if (envelope.seen?.length) {
                if (!members) throw new Error('The MLS epoch membership is unavailable.');
                const participants = [...context.participants].sort();
                for (const [participant, deviceId, reportedCounter] of envelope.seen) {
                  const userId = participants[participant];
                  if (!members.has(JSON.stringify([userId, deviceId]))) {
                    throw new Error('The MLS seen vector references a device outside its epoch.');
                  }
                  if ((userId === sender.userId && deviceId === sender.deviceId) ||
                      (userId === session.userId && deviceId === session.deviceId)) continue;
                  const observed = cursor.highestCounters[`${userId}:${deviceId}:${entry.epoch}`] ?? 0;
                  if (reportedCounter <= observed) continue;
                  const key = seenDiscrepancyKey(groupId, entry.epoch, userId, deviceId);
                  const stored = await session.store.getApplication(key);
                  const prior = stored ? parseSeenDiscrepancy(stored) : null;
                  if (prior && (prior.userId !== userId || prior.deviceId !== deviceId ||
                      prior.epoch !== entry.epoch)) {
                    throw new Error('The saved MLS seen discrepancy does not match its device.');
                  }
                  if (prior && prior.reportedCounter >= reportedCounter) continue;
                  const discrepancy: MlsSeenDiscrepancy = {
                    userId, deviceId, epoch: entry.epoch,
                    expectedCounter: observed + 1, reportedCounter,
                    reporterUserId: sender.userId, reporterDeviceId: sender.deviceId,
                    serverSeq: entry.serverSeq,
                  };
                  extraRecords.push({ key, value: encode(discrepancy) });
                }
              }
            }
          } else if (processed.kind === 'commit') {
            if (entry.kind !== 'commit' || !processed.commit || !validateCommit) {
              throw new Error('The MLS DM commit cannot be safely validated.');
            }
            const sender = await verifySender(
              context,
              verify,
              authenticatedSender(processed),
            );
            ensureLogSender(entry, sender);
            const summary: unknown = JSON.parse(processed.commit);
            if (
              !(await validateCommit({ context, sender, summary }))
            ) {
              throw new Error('The MLS DM commit violates the membership policy.');
            }
            session.identity.accept_staged_commit(group);
          } else if (processed.kind === 'own') {
            if (
              entry.kind !== 'app' ||
              entry.senderUserId !== session.userId ||
              entry.senderDeviceId !== session.deviceId
            ) {
              throw new Error('An MLS own-message echo has a mismatched sender.');
            }
            if (
              !sameBytes(processed.aad, messageAad(context.roomId, entry.epoch))
            ) {
              throw new Error('The MLS message is bound to a different room or epoch.');
            }
          } else {
            throw new Error('The MLS message type is not supported.');
          }
          cursor = {
            ...cursor,
            lastProcessedSeq: entry.serverSeq,
            pendingAck: entry.serverSeq,
          };
          extraRecords.push({
            key: cursorKey(groupId, session.deviceId),
            value: encode(cursor),
          });
          await saveMlsStateChanges(
            session.store,
            session.identity,
            undefined,
            extraRecords,
          );
          mutation.saved();
        } finally {
          processed.free();
        }
        cursor = await acknowledge(session, request, groupId, cursor);
      }
      if (page.entries.length === 0 && hasMore) {
        throw new Error('The server returned an empty MLS page with more entries.');
      }
      if (
        (!hasMore && cursor.lastProcessedSeq !== lastSeq) ||
        (hasMore && cursor.lastProcessedSeq >= lastSeq)
      ) {
        throw new Error('The server returned inconsistent MLS pagination metadata.');
      }
    }
    const history = await loadSavedDmHistory(session, groupId, context);
    return {
      messages,
      gaps: history.gaps.map(({ gap }) => gap),
      seenDiscrepancies: history.seenDiscrepancies,
      lastProcessedSeq: cursor.lastProcessedSeq,
      hasMore,
    };
  } finally {
    group.fill(0);
  }
};

export const acceptDmWelcome = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  input: { groupId: string; serverSeq: number; payload: string },
  verify: DmSenderVerifier,
) =>
  runMlsOwnedOperation(session, (mutation) =>
    acceptDmWelcomeInternal(session, request, context, input, verify, mutation),
  );

export const retryPendingDmMessage = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  messageId: string,
) =>
  runMlsOwnedOperation(session, () =>
    withManifestLock(context.serverAudience, () =>
      retryPendingDmMessageInternal(session, request, context, messageId),
    ),
  );

export const retryStaleDmMessage = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  messageId: string,
) =>
  runMlsOwnedOperation(session, (mutation) =>
    withManifestLock(context.serverAudience, () =>
      retryStaleDmMessageInternal(session, request, context, messageId, mutation),
    ),
  );

export const syncDmMessages = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
  context: DmGroupContext,
  verify: DmSenderVerifier,
  validateCommit?: DmCommitValidator,
) =>
  runMlsOwnedOperation(session, (mutation) =>
    syncDmMessagesInternal(session, request, context, verify, validateCommit, mutation),
  );

export const loadReceivedDmHistory = (
  session: MlsOwnedDeviceSession,
  context: DmGroupContext,
): Promise<{
  messages: MlsReceivedMessage[];
  gaps: MlsMessageGap[];
  seenDiscrepancies: MlsSeenDiscrepancy[];
}> =>
  runMlsOwnedOperation(session, async () => {
    const groupId = await loadRegisteredDmGroupId(session, context);
    if (!groupId) throw new Error('The MLS DM group is not registered.');
    const history = await loadSavedDmHistory(session, groupId, context);
    return {
      messages: history.messages,
      gaps: history.gaps.map(({ gap }) => gap),
      seenDiscrepancies: history.seenDiscrepancies,
    };
  });

export const loadDmOutbox = (
  session: MlsOwnedDeviceSession,
  context: DmGroupContext,
): Promise<MlsOutgoingMessage[]> =>
  runMlsOwnedOperation(session, async () => {
    const groupId = await loadRegisteredDmGroupId(session, context);
    if (!groupId) throw new Error('The MLS DM group is not registered.');
    const prefix = `dm-outgoing:v1:${groupId}:`;
    const messages: MlsOutgoingMessage[] = [];
    for (const { key, value } of await session.store.loadApplication()) {
      const name = decoder.decode(key);
      if (!name.startsWith(prefix)) continue;
      const outgoing = parseOutgoing(value);
      if (name !== `${prefix}${outgoing.envelope.messageId}`) {
        throw new Error('The saved MLS message does not match its identity.');
      }
      if (outgoing.status === 'superseded') continue;
      messages.push({
        messageId: outgoing.envelope.messageId,
        body: outgoing.envelope.body,
        createdAt: outgoing.envelope.createdAt,
        epoch: outgoing.epoch,
        status: outgoing.status,
        ...(outgoing.envelope.replyTo ? { replyTo: outgoing.envelope.replyTo } : {}),
        ...(outgoing.status === 'failed' && outgoing.errorCode
          ? { errorCode: outgoing.errorCode } : {}),
        ...(outgoing.serverSeq !== undefined ? { serverSeq: outgoing.serverSeq } : {}),
      });
    }
    return messages.sort((left, right) =>
      left.createdAt - right.createdAt || left.messageId.localeCompare(right.messageId),
    );
  });
