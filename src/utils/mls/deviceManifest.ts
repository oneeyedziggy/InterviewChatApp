import { sha256Hex } from '../crypto/sha256';

// MLS-only manifest and TOFU helpers, except the shared OpenPGP fingerprint reader below.
export type ManifestDevice = {
  deviceId: string;
  mlsSignatureKey: string;
  addedAt: number;
  authority: number;
  status: 'active' | 'revoked';
};

export type DeviceManifest = {
  version: 1;
  userId: string;
  serverAudience: string;
  sequence: number;
  previousHash: string | null;
  devices: ManifestDevice[];
};

export type SignedDeviceManifest = {
  manifest: DeviceManifest;
  signature: string;
};

export type ManifestTrust =
  | { status: 'first-use'; fingerprint: string }
  | { status: 'trusted'; fingerprint: string }
  | { status: 'changed'; previousFingerprint: string; fingerprint: string };

export class DeviceManifestSignatureError extends Error {
  constructor(cause?: unknown) {
    super('Device manifest signature is invalid', { cause });
    this.name = 'DeviceManifestSignatureError';
  }
}

const TRUST_KEY_PREFIX = 'mls-identity-trust-v1:';

const hasExactKeys = (value: Record<string, unknown>, expected: string[]) => {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
};

const canonicalJson = (value: unknown): string => {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(
        ([key, entry]) =>
          `${JSON.stringify(key)}:${canonicalJson(entry)}`,
      );
    return `{${entries.join(',')}}`;
  }
  throw new Error('Manifest contains an unsupported value');
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isEd25519PublicKey = (value: string): boolean => {
  if (
    value.length !== 44 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)$/.test(
      value,
    )
  ) {
    return false;
  }
  try {
    const decoded = atob(value);
    return decoded.length === 32 && btoa(decoded) === value;
  } catch {
    return false;
  }
};

const normalizeFingerprint = (fingerprint: string): string => {
  const normalized = fingerprint.replace(/\s+/g, '').toUpperCase();
  if (!/^(?:[0-9A-F]{40}|[0-9A-F]{64})$/.test(normalized)) {
    throw new Error('Invalid OpenPGP fingerprint');
  }
  return normalized;
};

/** Check the MLS manifest schema; this does not authenticate the device list. */
export const validateDeviceManifest = (
  value: unknown,
): value is DeviceManifest => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'version',
      'userId',
      'serverAudience',
      'sequence',
      'previousHash',
      'devices',
    ]) ||
    value.version !== 1
  ) {
    return false;
  }
  if (
    typeof value.userId !== 'string' ||
    value.userId.trim() === '' ||
    typeof value.serverAudience !== 'string' ||
    value.serverAudience.trim() === '' ||
    !Number.isSafeInteger(value.sequence) ||
    (value.sequence as number) < 1 ||
    !(value.previousHash === null ||
      (typeof value.previousHash === 'string' &&
        /^[0-9a-f]{64}$/.test(value.previousHash))) ||
    !Array.isArray(value.devices) ||
    value.devices.length === 0
  ) {
    return false;
  }

  const seenDeviceIds = new Set<string>();
  return value.devices.every((device) => {
    if (
      !isRecord(device) ||
      !hasExactKeys(device, [
        'deviceId',
        'mlsSignatureKey',
        'addedAt',
        'authority',
        'status',
      ]) ||
      typeof device.deviceId !== 'string' ||
      device.deviceId.trim() === '' ||
      seenDeviceIds.has(device.deviceId) ||
      typeof device.mlsSignatureKey !== 'string' ||
      !isEd25519PublicKey(device.mlsSignatureKey) ||
      !Number.isSafeInteger(device.addedAt) ||
      !Number.isSafeInteger(device.authority) ||
      (device.authority as number) < 0 ||
      (device.status !== 'active' && device.status !== 'revoked')
    ) {
      return false;
    }
    seenDeviceIds.add(device.deviceId);
    return true;
  });
};

/** Bind the canonical MLS device list to the account's OpenPGP identity. */
export const signDeviceManifest = async (
  manifest: DeviceManifest,
  privateKey: string,
): Promise<SignedDeviceManifest> => {
  if (!validateDeviceManifest(manifest)) {
    throw new Error('Refusing to sign an invalid device manifest');
  }
  const { signDetachedText } = await import('../gpg');
  return {
    manifest,
    signature: await signDetachedText(canonicalJson(manifest), privateKey),
  };
};

/** Verify the account signature, server and user scope, and any supplied chain anchor. */
export const verifyDeviceManifest = async ({
  signedManifest,
  publicKey,
  expectedUserId,
  expectedServerAudience,
  previousManifestHash,
  previousManifestSequence,
}: {
  signedManifest: unknown;
  publicKey: string;
  expectedUserId: string;
  expectedServerAudience: string;
  previousManifestHash?: string | null;
  previousManifestSequence?: number;
}): Promise<DeviceManifest> => {
  if (
    !isRecord(signedManifest) ||
    !hasExactKeys(signedManifest, ['manifest', 'signature']) ||
    !validateDeviceManifest(signedManifest.manifest) ||
    typeof signedManifest.signature !== 'string' ||
    signedManifest.signature.trim() === ''
  ) {
    throw new Error('Invalid signed device manifest');
  }

  const manifest = signedManifest.manifest;
  if (
    manifest.userId !== expectedUserId ||
    manifest.serverAudience !== expectedServerAudience
  ) {
    throw new Error('Device manifest identity or server does not match');
  }

  if (
    previousManifestHash !== undefined &&
    manifest.previousHash !== previousManifestHash
  ) {
    throw new Error('Device manifest chain does not match');
  }
  if (
    previousManifestSequence !== undefined &&
    manifest.sequence !== previousManifestSequence + 1
  ) {
    throw new Error('Device manifest sequence is not consecutive');
  }

  const { verifyDetachedTextSignature } = await import('../gpg');
  let signatureValid: boolean;
  try {
    signatureValid = await verifyDetachedTextSignature(
      canonicalJson(manifest),
      signedManifest.signature,
      publicKey,
    );
  } catch (error) {
    throw new DeviceManifestSignatureError(error);
  }
  if (!signatureValid) {
    throw new DeviceManifestSignatureError();
  }
  return manifest;
};

/** Compute the link for the next manifest over both the list and its signature. */
export const hashDeviceManifest = async (
  signedManifest: SignedDeviceManifest,
): Promise<string> => sha256Hex(canonicalJson(signedManifest));

const trustStorageKey = (serverAudience: string, userId: string) =>
  `${TRUST_KEY_PREFIX}${JSON.stringify([serverAudience, userId])}`;

/** Read the MLS manifest verifier's TOFU pin for this server and user. */
export const getPinnedIdentityFingerprint = (
  serverAudience: string,
  userId: string,
): string | null => localStorage.getItem(trustStorageKey(serverAudience, userId));

/** Pin first use; a different key is reported without replacing the existing pin. */
export const observeIdentityFingerprint = (
  serverAudience: string,
  userId: string,
  fingerprint: string,
): ManifestTrust => {
  if (!serverAudience.trim() || !userId.trim()) {
    throw new Error('Server, user, and fingerprint are required');
  }
  const normalizedFingerprint = normalizeFingerprint(fingerprint);

  const key = trustStorageKey(serverAudience, userId);
  const previousFingerprint = localStorage.getItem(key);
  if (!previousFingerprint) {
    localStorage.setItem(key, normalizedFingerprint);
    return { status: 'first-use', fingerprint: normalizedFingerprint };
  }
  if (previousFingerprint === normalizedFingerprint) {
    return { status: 'trusted', fingerprint: normalizedFingerprint };
  }
  return {
    status: 'changed',
    previousFingerprint,
    fingerprint: normalizedFingerprint,
  };
};

/** Replace the MLS identity pin only if it still matches the value shown for approval. */
export const approveIdentityFingerprintChange = (
  serverAudience: string,
  userId: string,
  expectedPreviousFingerprint: string,
  approvedFingerprint: string,
): void => {
  const key = trustStorageKey(serverAudience, userId);
  const previousFingerprint = localStorage.getItem(key);
  const expected = normalizeFingerprint(expectedPreviousFingerprint);
  const approved = normalizeFingerprint(approvedFingerprint);
  if (!previousFingerprint || previousFingerprint !== expected) {
    throw new Error('Identity fingerprint changed before approval');
  }
  localStorage.setItem(key, approved);
};

/** Shared: fingerprint an OpenPGP identity for manifest or plugin publisher verification. */
export const getOpenPgpFingerprint = async (
  armoredPublicKey: string,
): Promise<string> => {
  const openpgp = await import('openpgp');
  const key = await openpgp.readKey({ armoredKey: armoredPublicKey });
  return key.getFingerprint().toUpperCase();
};
