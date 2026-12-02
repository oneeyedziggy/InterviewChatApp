import { bytesToBase64 } from '../crypto/base64';
import { sha256Hex } from '../crypto/sha256';
import { SOCKET_EVENTS } from '../../constants';
import {
  createDeviceId,
  loadVerifiedManifest,
  mlsRequest,
  publishOwnDevice,
  syncManifests,
  type IdentityKey,
  type MlsRequester,
} from './manifestClient';
import {
  mlsStateDbName,
  openMlsStateStore,
  packMlsState,
  writeMlsMetadata,
  type DataKeyWrapper,
  type MlsStateChange,
  type MlsStateStore,
} from './stateStore';
import { tryRunAsMlsOwner } from './owner';
import { getTrustIssue } from './trustState';
import { loadMlsWasm, type MlsWasmIdentity } from './wasm';

const KEY_PACKAGE_COUNT = 20;
const KEY_PACKAGE_LOW_WATERMARK = 10;
const KEY_PACKAGE_CAPABILITY_VERSION = 2;
const KEY_PACKAGE_BATCH_METADATA = 'keypackage-batch-v2';
const KEY_PACKAGE_SEEDED_METADATA = 'keypackage-seeded-v2';
const LEGACY_KEY_PACKAGE_BATCH_METADATA = 'keypackage-batch-v1';
const LEGACY_KEY_PACKAGE_SEEDED_METADATA = 'keypackage-seeded-v1';
const DEVICE_ID_STORAGE_PREFIX = 'mls-device-id-v1:';

type PendingKeyPackageBatch = {
  version: 2;
  deviceId: string;
  packages: string[];
};

type DeviceIdentityInput = {
  privateKey: string;
  identity: IdentityKey;
};

export type EnsureMlsDeviceInput = {
  serverAudience: string;
  userId: string;
  device: DeviceIdentityInput;
  wrapper: DataKeyWrapper;
  request: MlsRequester;
  publishDevice?: typeof publishOwnDevice;
};

export type MlsOwnedDeviceSession = {
  serverAudience: string;
  userId: string;
  deviceId: string;
  lease: number;
  durableMessageRefs: boolean;
  durableCommitRefs: boolean;
  targetedKeyPackageClaims: boolean;
  identity: MlsWasmIdentity;
  store: MlsStateStore;
};

type MlsOperationState = { busy: boolean; unusable: boolean };
const operationStates = new WeakMap<MlsWasmIdentity, MlsOperationState>();

export const runMlsOwnedOperation = async <T>(
  session: MlsOwnedDeviceSession,
  run: (mutation: { started: () => void; saved: () => void }) => Promise<T>,
): Promise<T> => {
  let state = operationStates.get(session.identity);
  if (!state) {
    state = { busy: false, unusable: false };
    operationStates.set(session.identity, state);
  }
  if (state.unusable) {
    throw new Error('The MLS device session must be restored before further use.');
  }
  if (state.busy) {
    throw new Error('Another MLS device operation is already in progress.');
  }
  state.busy = true;
  let dirty = false;
  try {
    return await run({
      started: () => { dirty = true; },
      saved: () => { dirty = false; },
    });
  } catch (error) {
    if (dirty) state.unusable = true;
    throw error;
  } finally {
    state.busy = false;
  }
};

const isPendingBatch = (value: unknown): value is PendingKeyPackageBatch => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.version === 2 &&
    typeof record.deviceId === 'string' &&
    Array.isArray(record.packages) &&
    record.packages.every(
      (item: unknown) => typeof item === 'string' && item.length > 0,
    )
  );
};

const getOrCreateDeviceId = async (
  serverAudience: string,
  userId: string,
): Promise<string> => {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    throw new Error('MLS device setup requires browser lock support.');
  }
  const key = `${DEVICE_ID_STORAGE_PREFIX}${JSON.stringify([
    serverAudience,
    userId,
  ])}`;
  const lockKey = `mls-device-id-lock:v1:${await sha256Hex(
    JSON.stringify([serverAudience, userId]),
  )}`;
  return navigator.locks.request(lockKey, { mode: 'exclusive' }, () => {
    const stored = localStorage.getItem(key);
    if (stored) {
      if (!/^[A-Za-z0-9_=-]{1,128}$/.test(stored)) {
        throw new Error('The saved MLS device ID is invalid.');
      }
      return stored;
    }
    const deviceId = createDeviceId();
    localStorage.setItem(key, deviceId);
    return deviceId;
  });
};

const changesOf = (identity: MlsWasmIdentity): MlsStateChange[] => {
  const changes = identity.take_changes();
  try {
    return Array.from({ length: changes.len() }, (_, index) => ({
      key: changes.key(index),
      value: changes.value(index) ?? null,
    }));
  } finally {
    changes.free();
  }
};

export const saveMlsStateChanges = async (
  store: MlsStateStore,
  identity: MlsWasmIdentity,
  writeExtra?: (transaction: IDBTransaction) => void,
  applicationChanges?: MlsStateChange[],
): Promise<void> => {
  await store.commit(changesOf(identity), writeExtra, applicationChanges);
  identity.confirm_changes();
};

const parsePendingBatch = (
  value: string | undefined,
  deviceId: string,
): PendingKeyPackageBatch | null => {
  if (value === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('The saved MLS KeyPackage upload is corrupt.');
  }
  if (
    !isPendingBatch(parsed) ||
    parsed.deviceId !== deviceId ||
    parsed.packages.length === 0 ||
    parsed.packages.length > 50
  ) {
    throw new Error('The saved MLS KeyPackage upload is invalid.');
  }
  return parsed;
};

const compatibleKeyPackageCount = (result: Record<string, unknown>): number => {
  if (result.keyPackageCapabilityVersion !== KEY_PACKAGE_CAPABILITY_VERSION) {
    throw new Error('The server does not support MLS KeyPackage capabilities.');
  }
  const available = result.compatibleKeyPackages;
  if (
    typeof available !== 'number' ||
    !Number.isSafeInteger(available) ||
    available < 0 ||
    available > 100
  ) {
    throw new Error('The server returned an invalid MLS KeyPackage count.');
  }
  return available;
};

const prepareKeyPackageBatch = async (
  store: MlsStateStore,
  identity: MlsWasmIdentity,
  deviceId: string,
  count: number,
  mutation?: { started: () => void; saved: () => void },
): Promise<PendingKeyPackageBatch> => {
  mutation?.started();
  const packages = Array.from({ length: count }, () =>
    bytesToBase64(identity.create_key_package()),
  );
  const batch: PendingKeyPackageBatch = { version: 2, deviceId, packages };
  await saveMlsStateChanges(store, identity, (transaction) => {
    writeMlsMetadata(transaction, KEY_PACKAGE_SEEDED_METADATA, '1');
    writeMlsMetadata(transaction, KEY_PACKAGE_BATCH_METADATA, JSON.stringify(batch));
  });
  mutation?.saved();
  return batch;
};

const uploadKeyPackageBatch = async (
  store: MlsStateStore,
  request: MlsRequester,
  deviceId: string,
  lease: number,
  batch: PendingKeyPackageBatch,
): Promise<void> => {
  const upload = await mlsRequest(
    request,
    SOCKET_EVENTS.CLIENT_MLS_UPLOAD_KEY_PACKAGES,
    {
      deviceId,
      lease,
      keyPackages: batch.packages,
      capabilityVersion: KEY_PACKAGE_CAPABILITY_VERSION,
    },
  );
  if (upload.capabilityVersion !== KEY_PACKAGE_CAPABILITY_VERSION) {
    throw new Error('The server cannot confirm MLS KeyPackage capability support.');
  }
  await store.commit([], (transaction) =>
    writeMlsMetadata(transaction, KEY_PACKAGE_BATCH_METADATA, null),
  );
};

/** Call periodically while holding a long-lived MLS owner session. */
export const replenishMlsKeyPackages = (
  session: MlsOwnedDeviceSession,
  request: MlsRequester,
): Promise<void> =>
  runMlsOwnedOperation(session, async (mutation) => {
    let batch = parsePendingBatch(
      await session.store.getMetadata(KEY_PACKAGE_BATCH_METADATA),
      session.deviceId,
    );
    const inventory = await mlsRequest(
      request,
      SOCKET_EVENTS.CLIENT_MLS_KEY_PACKAGE_INVENTORY,
      { deviceId: session.deviceId, lease: session.lease },
    );
    if (inventory.deviceId !== session.deviceId) {
      throw new Error('The server returned an incorrect MLS KeyPackage device.');
    }
    const available = compatibleKeyPackageCount(inventory);
    if (!batch && available < KEY_PACKAGE_LOW_WATERMARK) {
      batch = await prepareKeyPackageBatch(
        session.store,
        session.identity,
        session.deviceId,
        KEY_PACKAGE_COUNT - available,
        mutation,
      );
    }
    if (batch) {
      await uploadKeyPackageBatch(
        session.store, request, session.deviceId, session.lease, batch,
      );
    }
  });

const ensureMlsDeviceOwned = async <T>(
  {
    serverAudience,
    userId,
    device,
    wrapper,
    request,
    publishDevice = publishOwnDevice,
  }: EnsureMlsDeviceInput,
  deviceId: string,
  run: (session: MlsOwnedDeviceSession) => Promise<T>,
): Promise<T> => {
  const wasm = await loadMlsWasm();
  const dbName = await mlsStateDbName({ serverAudience, userId, deviceId });
  const store = await openMlsStateStore({ name: dbName, wrapper });
  let identity: MlsWasmIdentity | null = null;
  try {
    const entries = await store.load();
    const pendingBatchMetadata = await store.getMetadata(
      KEY_PACKAGE_BATCH_METADATA,
    );
    const seededMetadata = await store.getMetadata(
      KEY_PACKAGE_SEEDED_METADATA,
    );
    const legacyPendingBatch = await store.getMetadata(
      LEGACY_KEY_PACKAGE_BATCH_METADATA,
    );
    const legacySeeded = await store.getMetadata(
      LEGACY_KEY_PACKAGE_SEEDED_METADATA,
    );
    if (
      entries.length === 0 &&
      (pendingBatchMetadata !== undefined ||
        seededMetadata !== undefined ||
        legacyPendingBatch !== undefined ||
        legacySeeded !== undefined)
    ) {
      throw new Error(
        'MLS identity state is missing for this device. Do not generate replacement keys under the same device ID.',
      );
    }
    if (seededMetadata !== undefined && seededMetadata !== '1') {
      throw new Error('The saved MLS KeyPackage state marker is invalid.');
    }
    if (legacySeeded !== undefined && legacySeeded !== '1') {
      throw new Error('The saved legacy MLS KeyPackage state marker is invalid.');
    }
    const storedManifest = loadVerifiedManifest(serverAudience, userId);
    const currentManifestDevice = storedManifest?.manifest.devices.find(
      (item) => item.deviceId === deviceId,
    );
    if (entries.length === 0 && currentManifestDevice) {
      throw new Error(
        'MLS state for this registered device is missing. Do not reuse this device ID; revoke it and register a new device.',
      );
    }
    identity =
      entries.length > 0
        ? wasm.MlsIdentity.restore(packMlsState(entries))
        : new wasm.MlsIdentity(userId, deviceId);

    const signatureKey = bytesToBase64(identity.signature_public_key());
    let statuses = await syncManifests({
      request,
      serverAudience,
      userIds: [userId],
      getIdentity: async () => device.identity,
    });
    if (
      statuses.get(userId)?.status === 'blocked' &&
      getTrustIssue(serverAudience, userId)?.kind === 'manifest-key-pending' &&
      storedManifest?.identityFingerprint
    ) {
      await publishDevice({
        request, serverAudience, userId, identity: device.identity,
        privateKey: device.privateKey, deviceId, mlsSignatureKey: signatureKey,
      });
      statuses = await syncManifests({
        request, serverAudience, userIds: [userId],
        getIdentity: async () => device.identity,
      });
    }
    const manifestStatus = statuses.get(userId);
    if (
      manifestStatus?.status !== 'trusted' &&
      manifestStatus?.status !== 'no-manifest'
    ) {
      throw new Error('Your device list could not be verified.');
    }
    const verifiedManifest =
      manifestStatus.status === 'trusted' ? manifestStatus.state.manifest : null;
    if (
      entries.length === 0 &&
      verifiedManifest?.devices.some((item) => item.deviceId === deviceId)
    ) {
      throw new Error(
        'MLS state for this registered device is missing. Do not reuse this device ID; revoke it and register a new device.',
      );
    }

    let pendingBatch = parsePendingBatch(pendingBatchMetadata, deviceId);
    const seeded = seededMetadata === '1';
    if (!seeded && !pendingBatch) {
      pendingBatch = await prepareKeyPackageBatch(store, identity, deviceId, KEY_PACKAGE_COUNT);
    } else if (!seeded) {
      await store.commit([], (transaction) =>
        writeMlsMetadata(transaction, KEY_PACKAGE_SEEDED_METADATA, '1'),
      );
    }

    await publishDevice({
      request,
      serverAudience,
      userId,
      identity: device.identity,
      privateKey: device.privateKey,
      deviceId,
      mlsSignatureKey: signatureKey,
    });
    const leaseResult = await mlsRequest(
      request,
      SOCKET_EVENTS.CLIENT_MLS_ACQUIRE_LEASE,
      { deviceId },
    );
    const lease = leaseResult.lease;
    if (typeof lease !== 'number' || !Number.isSafeInteger(lease) || lease < 1) {
      throw new Error('The server returned an invalid MLS device lease.');
    }
    const available = compatibleKeyPackageCount(leaseResult);
    if (!pendingBatch && available < KEY_PACKAGE_LOW_WATERMARK) {
      pendingBatch = await prepareKeyPackageBatch(store, identity, deviceId, KEY_PACKAGE_COUNT - available);
    }

    if (pendingBatch) {
      await uploadKeyPackageBatch(store, request, deviceId, lease, pendingBatch);
    }
    return await run({
      serverAudience, userId, deviceId, lease, identity, store,
      durableMessageRefs: leaseResult.durableMessageRefsVersion === 1,
      durableCommitRefs: leaseResult.durableCommitRefsVersion === 1,
      targetedKeyPackageClaims: leaseResult.targetedKeyPackageClaimsVersion === 1,
    });
  } finally {
    identity?.free();
    store.close();
  }
};

/** The session and its handles are valid only until the callback settles. */
export const runAsMlsDeviceOwner = async <T>(
  input: EnsureMlsDeviceInput,
  run: (session: MlsOwnedDeviceSession) => Promise<T>,
): Promise<{ acquired: false } | { acquired: true; value: T }> => {
  const { serverAudience, userId } = input;
  if (!serverAudience.trim() || !userId.trim()) {
    throw new Error('Missing MLS device account context.');
  }
  if (
    !input.device.privateKey.trim() ||
    !input.device.identity.publicKey.trim() ||
    !input.device.identity.fingerprint.trim()
  ) {
    throw new Error('The unlocked account identity is incomplete.');
  }
  const deviceId = await getOrCreateDeviceId(serverAudience, userId);
  return tryRunAsMlsOwner(
    { serverAudience, userId, deviceId },
    () => ensureMlsDeviceOwned(input, deviceId, run),
  );
};

export const ensureMlsDevice = async (
  input: EnsureMlsDeviceInput,
): Promise<
  | { acquired: false }
  | {
      acquired: true;
      deviceId: string;
      lease: number;
    }
> => {
  const owner = await runAsMlsDeviceOwner(input, async ({ deviceId, lease }) => ({
    deviceId,
    lease,
  }));
  return owner.acquired
    ? { acquired: true, ...owner.value }
    : { acquired: false };
};
