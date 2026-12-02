import { SOCKET_EVENTS } from '../../constants';
import { sha256Hex } from '../crypto/sha256';
import type { SocketRequestResult } from '../websocketClient';
import { MlsDisconnectedError } from './errors';
import {
  DeviceManifestSignatureError,
  hashDeviceManifest,
  getPinnedIdentityFingerprint,
  observeIdentityFingerprint,
  signDeviceManifest,
  verifyDeviceManifest,
  type DeviceManifest,
  type SignedDeviceManifest,
} from './deviceManifest';
import { clearTrustIssue, getTrustIssue, reportTrustIssue } from './trustState';

export type MlsRequester = (
  event: string,
  payload: Record<string, unknown>,
  options?: { operationId?: string },
) => Promise<SocketRequestResult>;

export type IdentityKey = { publicKey: string; fingerprint: string };

export type VerifiedManifestState = {
  sequence: number;
  hash: string;
  manifest: DeviceManifest;
  identityFingerprint?: string;
};

export type ManifestSyncStatus =
  | { status: 'trusted'; state: VerifiedManifestState }
  | { status: 'no-manifest' }
  | { status: 'blocked' }
  | { status: 'unavailable' };

export class MlsRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly result?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MlsRequestError';
  }
}

const MANIFEST_STATE_PREFIX = 'mls-manifest-state-v1:';
const MAX_USERS_PER_REQUEST = 50;
const MANIFESTS_PER_PAGE = 20;
const MAX_PUBLISH_ATTEMPTS = 3;

export const withManifestLock = async <T>(
  serverAudience: string,
  operation: () => Promise<T>,
): Promise<T> => {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    throw new Error('MLS manifest cross-tab coordination is unavailable.');
  }
  const key = `mls-manifests:v1:${await sha256Hex(serverAudience)}`;
  return navigator.locks.request(key, { mode: 'exclusive' }, operation);
};

/**
 * Sends one MLS request. Transport failures are retried once with the same
 * operationId, except disconnected sends, which require a manual retry.
 */
export const mlsRequest = async (
  request: MlsRequester,
  event: string,
  payload: Record<string, unknown>,
  options: { operationId?: string } = {},
): Promise<Record<string, unknown>> => {
  const operationId = options.operationId ?? crypto.randomUUID();
  let response: SocketRequestResult;
  try {
    response = await request(event, payload, { operationId });
  } catch (error) {
    if (error instanceof MlsDisconnectedError) throw error;
    response = await request(event, payload, { operationId });
  }
  const { outcome, result } = response;
  if (!outcome.success) {
    const confirmedFailure =
      result?.action === event &&
      result.success === false &&
      result.code === outcome.code
        ? result
        : undefined;
    throw new MlsRequestError(
      outcome.code ?? 'rejected',
      outcome.message ?? 'The server did not confirm the request',
      confirmedFailure,
    );
  }
  if (result?.action === event && result.success === true) return result;
  throw new MlsRequestError(
    'missing_result',
    'The server did not confirm the request result',
  );
};

export const createDeviceId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

const stateKey = (serverAudience: string, userId: string) =>
  `${MANIFEST_STATE_PREFIX}${JSON.stringify([serverAudience, userId])}`;

export const loadVerifiedManifest = (
  serverAudience: string,
  userId: string,
): VerifiedManifestState | null => {
  const stored = localStorage.getItem(stateKey(serverAudience, userId));
  if (!stored) return null;
  try {
    return JSON.parse(stored) as VerifiedManifestState;
  } catch {
    return null;
  }
};

export const loadTrustedManifest = (
  serverAudience: string,
  userId: string,
): VerifiedManifestState | null => {
  if (getTrustIssue(serverAudience, userId)) return null;
  const state = loadVerifiedManifest(serverAudience, userId);
  const fingerprint = getPinnedIdentityFingerprint(serverAudience, userId);
  return fingerprint && state?.identityFingerprint === fingerprint ? state : null;
};

const saveVerifiedManifest = (
  serverAudience: string,
  userId: string,
  state: VerifiedManifestState,
) => {
  const current = loadVerifiedManifest(serverAudience, userId);
  if (current && current.sequence > state.sequence) return;
  if (current && current.sequence === state.sequence && current.hash !== state.hash) {
    throw new Error('The device manifest conflicts with a concurrently verified chain.');
  }
  localStorage.setItem(
    stateKey(serverAudience, userId),
    JSON.stringify(state),
  );
};

const checkIdentity = (
  serverAudience: string,
  userId: string,
  identity: IdentityKey,
): string | null => {
  const trust = observeIdentityFingerprint(
    serverAudience,
    userId,
    identity.fingerprint,
  );
  if (trust.status !== 'changed') return trust.fingerprint;
  reportTrustIssue({
    kind: 'key-change',
    serverAudience,
    userId,
    previousFingerprint: trust.previousFingerprint,
    fingerprint: trust.fingerprint,
    rejected: false,
  });
  return null;
};

const applyManifests = async (
  serverAudience: string,
  userId: string,
  publicKey: string,
  identityFingerprint: string,
  signedManifests: unknown[],
): Promise<boolean> => {
  let state = loadVerifiedManifest(serverAudience, userId);
  for (const text of signedManifests) {
    try {
      const signedManifest = JSON.parse(String(text)) as SignedDeviceManifest;
      const manifest = await verifyDeviceManifest({
        signedManifest,
        publicKey,
        expectedUserId: userId,
        expectedServerAudience: serverAudience,
        previousManifestHash: state?.hash ?? null,
        previousManifestSequence: state?.sequence ?? 0,
      });
      state = {
        sequence: manifest.sequence,
        hash: await hashDeviceManifest({
          manifest,
          signature: signedManifest.signature,
        }),
        manifest,
        identityFingerprint,
      };
      saveVerifiedManifest(serverAudience, userId, state);
    } catch (error) {
      const issue = getTrustIssue(serverAudience, userId);
      if (
        getPinnedIdentityFingerprint(serverAudience, userId) !== identityFingerprint ||
        (issue && issue.kind !== 'manifest-key-pending')
      ) {
        return false;
      }
      reportTrustIssue({
        kind: 'manifest-conflict',
        serverAudience,
        userId,
        reason: error instanceof Error ? error.message : 'Invalid manifest',
      });
      return false;
    }
  }
  return true;
};

const reverifyLegacyManifest = async (
  request: MlsRequester,
  serverAudience: string,
  userId: string,
  publicKey: string,
  fingerprint: string,
  state: VerifiedManifestState,
): Promise<boolean> => {
  const result = await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_GET_MANIFESTS, {
    userIds: [userId], afterSequence: { [userId]: state.sequence - 1 },
  });
  if (typeof result.manifests !== 'object' || result.manifests === null ||
      Array.isArray(result.manifests)) {
    throw new Error('The server returned invalid device manifests.');
  }
  const pages = result.manifests as Record<string, unknown>;
  const page = pages[userId];
  if (!Array.isArray(page) || page.length === 0) return false;
  const signedManifest: unknown = JSON.parse(String(page[0]));
  let manifest: DeviceManifest;
  try {
    manifest = await verifyDeviceManifest({
      signedManifest, publicKey, expectedUserId: userId, expectedServerAudience: serverAudience,
    });
  } catch (error) {
    if (error instanceof DeviceManifestSignatureError) return false;
    throw error;
  }
  if (manifest.sequence !== state.sequence ||
      await hashDeviceManifest(signedManifest as SignedDeviceManifest) !== state.hash) {
    throw new Error('The cached MLS device manifest does not match the server.');
  }
  saveVerifiedManifest(serverAudience, userId, {
    sequence: manifest.sequence, hash: state.hash, manifest, identityFingerprint: fingerprint,
  });
  return true;
};

/**
 * Fetches and verifies new device manifests for each user, extending the
 * locally verified hash chain. Key changes and chain conflicts are reported
 * as trust issues, which block sending until resolved.
 */
const syncManifestsUnlocked = async ({
  request,
  serverAudience,
  userIds,
  getIdentity,
}: {
  request: MlsRequester;
  serverAudience: string;
  userIds: string[];
  getIdentity: (userId: string) => Promise<IdentityKey | null>;
}): Promise<Map<string, ManifestSyncStatus>> => {
  const statuses = new Map<string, ManifestSyncStatus>();
  const identities = new Map<string, IdentityKey>();
  const fingerprints = new Map<string, string>();
  let pending: string[] = [];
  for (const userId of new Set(userIds)) {
    const identity = await getIdentity(userId);
    const issue = getTrustIssue(serverAudience, userId);
    if (
      identity && issue?.kind === 'key-change' &&
      getPinnedIdentityFingerprint(serverAudience, userId) === issue.fingerprint &&
      identity.fingerprint.replace(/\s+/g, '').toUpperCase() === issue.fingerprint
    ) {
      reportTrustIssue({
        kind: 'manifest-key-pending', serverAudience, userId,
        reason: 'Waiting for a device manifest verified by the approved security key.',
      });
    }
    if (!identity) {
      statuses.set(userId, { status: 'unavailable' });
    } else if (getTrustIssue(serverAudience, userId) &&
      getTrustIssue(serverAudience, userId)?.kind !== 'manifest-key-pending') {
      statuses.set(userId, { status: 'blocked' });
    } else {
      const fingerprint = checkIdentity(serverAudience, userId, identity);
      if (!fingerprint) {
        statuses.set(userId, { status: 'blocked' });
      } else {
        identities.set(userId, identity);
        fingerprints.set(userId, fingerprint);
        pending.push(userId);
      }
    }
  }

  while (pending.length > 0) {
    const batch = pending.slice(0, MAX_USERS_PER_REQUEST);
    pending = pending.slice(MAX_USERS_PER_REQUEST);
    const afterSequence: Record<string, number> = {};
    for (const userId of batch) {
      const state = loadVerifiedManifest(serverAudience, userId);
      if (state) afterSequence[userId] = state.sequence;
    }
    const result = await mlsRequest(
      request,
      SOCKET_EVENTS.CLIENT_MLS_GET_MANIFESTS,
      { userIds: batch, afterSequence },
    );
    const manifests = (result.manifests ?? {}) as Record<string, unknown>;
    for (const userId of batch) {
      if (
        getPinnedIdentityFingerprint(serverAudience, userId) !== fingerprints.get(userId) ||
        (getTrustIssue(serverAudience, userId) &&
          getTrustIssue(serverAudience, userId)?.kind !== 'manifest-key-pending')
      ) {
        statuses.set(userId, { status: 'blocked' });
        continue;
      }
      const page = Array.isArray(manifests[userId])
        ? (manifests[userId] as unknown[])
        : [];
      const valid = await applyManifests(
        serverAudience,
        userId,
        identities.get(userId)!.publicKey,
        fingerprints.get(userId)!,
        page,
      );
      if (!valid) {
        statuses.set(userId, { status: 'blocked' });
      } else if (page.length >= MANIFESTS_PER_PAGE) {
        pending.push(userId);
      } else {
        let state = loadVerifiedManifest(serverAudience, userId);
        const fingerprint = fingerprints.get(userId)!;
        if (state && !state.identityFingerprint) {
          try {
            await reverifyLegacyManifest(
              request, serverAudience, userId, identities.get(userId)!.publicKey,
              fingerprint, state,
            );
            state = loadVerifiedManifest(serverAudience, userId);
          } catch (error) {
            const issue = getTrustIssue(serverAudience, userId);
            if (
              getPinnedIdentityFingerprint(serverAudience, userId) !== fingerprint ||
              (issue && issue.kind !== 'manifest-key-pending')
            ) {
              statuses.set(userId, { status: 'blocked' });
              continue;
            }
            reportTrustIssue({
              kind: 'manifest-conflict', serverAudience, userId,
              reason: error instanceof Error ? error.message : 'Invalid manifest',
            });
            statuses.set(userId, { status: 'blocked' });
            continue;
          }
        }
        if (getPinnedIdentityFingerprint(serverAudience, userId) !== fingerprint) {
          statuses.set(userId, { status: 'blocked' });
          continue;
        }
        const issue = getTrustIssue(serverAudience, userId);
        if (issue && issue.kind !== 'manifest-key-pending') {
          statuses.set(userId, { status: 'blocked' });
          continue;
        }
        if (state && state.identityFingerprint !== fingerprint) {
          reportTrustIssue({
            kind: 'manifest-key-pending', serverAudience, userId,
            reason: 'Waiting for a device manifest verified by the approved security key.',
          });
          statuses.set(userId, { status: 'blocked' });
          continue;
        }
        if (getTrustIssue(serverAudience, userId)?.kind === 'manifest-key-pending') {
          clearTrustIssue(serverAudience, userId);
        }
        statuses.set(
          userId,
          state ? { status: 'trusted', state } : { status: 'no-manifest' },
        );
      }
    }
  }
  return statuses;
};

export const syncManifests = (
  input: Parameters<typeof syncManifestsUnlocked>[0],
): Promise<Map<string, ManifestSyncStatus>> =>
  withManifestLock(input.serverAudience, () => syncManifestsUnlocked(input));

/**
 * Publishes the next own manifest containing this device as active. If
 * another device published first, the chain is re-synced and rebuilt.
 */
const publishOwnDeviceUnlocked = async ({
  request,
  serverAudience,
  userId,
  identity,
  privateKey,
  deviceId,
  mlsSignatureKey,
  now = Date.now,
}: {
  request: MlsRequester;
  serverAudience: string;
  userId: string;
  identity: IdentityKey;
  privateKey: string;
  deviceId: string;
  mlsSignatureKey: string;
  now?: () => number;
}): Promise<VerifiedManifestState> => {
  for (let attempt = 1; ; attempt += 1) {
    const statuses = await syncManifestsUnlocked({
      request,
      serverAudience,
      userIds: [userId],
      getIdentity: async () => identity,
    });
    const status = statuses.get(userId);
    const pinnedFingerprint = getPinnedIdentityFingerprint(serverAudience, userId);
    const cached = loadVerifiedManifest(serverAudience, userId);
    if (
      !pinnedFingerprint ||
      identity.fingerprint.replace(/\s+/g, '').toUpperCase() !== pinnedFingerprint
    ) {
      throw new Error('Your security key changed during device verification.');
    }
    const rebind =
      status?.status === 'blocked' &&
      getTrustIssue(serverAudience, userId)?.kind === 'manifest-key-pending' &&
      !!cached?.identityFingerprint &&
      cached.identityFingerprint !== pinnedFingerprint &&
      identity.fingerprint.replace(/\s+/g, '').toUpperCase() === pinnedFingerprint;
    if (status?.status !== 'trusted' && status?.status !== 'no-manifest' && !rebind) {
      throw new Error('Your device list could not be verified');
    }
    const current = status?.status === 'trusted' ? status.state : rebind ? cached : null;
    const existing = current?.manifest.devices.find(
      (device) => device.deviceId === deviceId,
    );
    if (existing) {
      if (
        existing.status === 'active' &&
        existing.mlsSignatureKey === mlsSignatureKey
      ) {
        if (!rebind) return current!;
      } else {
        throw new Error('This device ID is already used by another key');
      }
    }

    const devices = current?.manifest.devices ?? [];
    const manifest: DeviceManifest = {
      version: 1,
      userId,
      serverAudience,
      sequence: (current?.sequence ?? 0) + 1,
      previousHash: current?.hash ?? null,
      devices: existing ? devices : [
        ...devices,
        {
          deviceId,
          mlsSignatureKey,
          addedAt: now(),
          authority: devices.reduce(
            (max, device) => Math.max(max, device.authority + 1),
            0,
          ),
          status: 'active',
        },
      ],
    };
    const signed = await signDeviceManifest(manifest, privateKey);
    await verifyDeviceManifest({
      signedManifest: signed,
      publicKey: identity.publicKey,
      expectedUserId: userId,
      expectedServerAudience: serverAudience,
      previousManifestHash: current?.hash ?? null,
      previousManifestSequence: current?.sequence ?? 0,
    });
    const issue = getTrustIssue(serverAudience, userId);
    if (
      getPinnedIdentityFingerprint(serverAudience, userId) !== pinnedFingerprint ||
      (issue && issue.kind !== 'manifest-key-pending')
    ) {
      throw new Error('Your security key changed during device publication.');
    }
    try {
      await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_PUBLISH_MANIFEST, {
        signedManifest: JSON.stringify(signed),
      });
    } catch (error) {
      if (
        error instanceof MlsRequestError &&
        error.code === 'stale_manifest' &&
        attempt < MAX_PUBLISH_ATTEMPTS
      ) {
        continue;
      }
      throw error;
    }
    const state = {
      sequence: manifest.sequence,
      hash: await hashDeviceManifest(signed),
      manifest,
      identityFingerprint: pinnedFingerprint,
    };
    saveVerifiedManifest(serverAudience, userId, state);
    if (
      getPinnedIdentityFingerprint(serverAudience, userId) === pinnedFingerprint &&
      getTrustIssue(serverAudience, userId)?.kind === 'manifest-key-pending'
    ) clearTrustIssue(serverAudience, userId);
    const trusted = loadTrustedManifest(serverAudience, userId);
    if (!trusted) {
      throw new Error('Your security key changed during device publication.');
    }
    return trusted;
  }
};

export const publishOwnDevice = (
  input: Parameters<typeof publishOwnDeviceUnlocked>[0],
): Promise<VerifiedManifestState> =>
  withManifestLock(input.serverAudience, () => publishOwnDeviceUnlocked(input));

/** Returns the trusted manifest that binds an active MLS leaf. */
export const trustedLeafManifest = (
  serverAudience: string,
  leaf: { userId: string; deviceId: string; signatureKey: string },
): VerifiedManifestState | null => {
  const state = loadTrustedManifest(serverAudience, leaf.userId);
  return state?.manifest.devices.some(
      (device) =>
        device.deviceId === leaf.deviceId &&
        device.status === 'active' &&
        device.mlsSignatureKey === leaf.signatureKey,
    )
    ? state
    : null;
};

/** Checks an MLS leaf against the verified manifest and trust state. */
export const isLeafTrusted = (
  serverAudience: string,
  leaf: { userId: string; deviceId: string; signatureKey: string },
): boolean => !!trustedLeafManifest(serverAudience, leaf);
