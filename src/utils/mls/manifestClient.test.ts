import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../gpg', () => ({
  signDetachedText: vi.fn(
    async (text: string, privateKey: string) => `sig:${privateKey}:${text}`,
  ),
  verifyDetachedTextSignature: vi.fn(
    async (text: string, signature: string, publicKey: string) => {
      if (signature !== `sig:${publicKey.replace('public', 'private')}:${text}`) {
        throw new Error('Signature verification failed');
      }
      return true;
    },
  ),
}));

import { SOCKET_EVENTS } from '../../constants';
import { verifyDetachedTextSignature } from '../gpg';
import {
  isLeafTrusted,
  loadVerifiedManifest,
  mlsRequest,
  MlsRequestError,
  publishOwnDevice,
  syncManifests,
  type MlsRequester,
} from './manifestClient';
import { approveIdentityFingerprintChange, signDeviceManifest } from './deviceManifest';
import { MlsDisconnectedError } from './errors';
import {
  approveKeyChange,
  getTrustIssues,
  isSendBlocked,
  reportTrustIssue,
  resetTrustIssuesForTests,
} from './trustState';

const AUDIENCE = 'server-1';
const FINGERPRINT = 'A'.repeat(40);
const identity = { publicKey: 'public-key', fingerprint: FINGERPRINT };
const signatureKey = (n: number) =>
  btoa(String.fromCharCode(...new Uint8Array(32).fill(n)));

const fakeServer = () => {
  const manifests = new Map<string, string[]>();
  let staleOnce = false;
  const request = vi.fn<MlsRequester>(async (event, payload) => {
    const action = { action: event, success: true };
    if (event === SOCKET_EVENTS.CLIENT_MLS_PUBLISH_MANIFEST) {
      const text = String(payload.signedManifest);
      const { manifest } = JSON.parse(text);
      const list = manifests.get(manifest.userId) ?? [];
      if (staleOnce || manifest.sequence !== list.length + 1) {
        staleOnce = false;
        return {
          outcome: { success: false, code: 'stale_manifest' },
          result: { ...action, success: false, code: 'stale_manifest' },
        };
      }
      manifests.set(manifest.userId, [...list, text]);
      return { outcome: { success: true }, result: action };
    }
    const after = payload.afterSequence as Record<string, number>;
    const result: Record<string, string[]> = {};
    for (const userId of payload.userIds as string[]) {
      result[userId] = (manifests.get(userId) ?? [])
        .slice(after[userId] ?? 0)
        .slice(0, 20);
    }
    return {
      outcome: { success: true },
      result: { ...action, manifests: result },
    };
  });
  return {
    request,
    manifests,
    failNextPublishAsStale: () => {
      staleOnce = true;
    },
  };
};

const publish = (
  server: ReturnType<typeof fakeServer>,
  deviceId: string,
  key: string,
) =>
  publishOwnDevice({
    request: server.request,
    serverAudience: AUDIENCE,
    userId: 'alice',
    identity,
    privateKey: 'private-key',
    deviceId,
    mlsSignatureKey: key,
    now: () => 1,
  });

describe('MLS manifest client', () => {
  beforeEach(() => {
    localStorage.clear();
    resetTrustIssuesForTests();
    let tail: Promise<unknown> = Promise.resolve();
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
          const result = tail.then(callback);
          tail = result.then(() => undefined, () => undefined);
          return result;
        },
      },
    });
  });

  it('does not automatically retry a disconnected MLS send', async () => {
    const request = vi.fn<MlsRequester>(async () => {
      throw new MlsDisconnectedError();
    });
    await expect(
      mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_SEND, {}),
    ).rejects.toBeInstanceOf(MlsDisconnectedError);
    expect(request).toHaveBeenCalledOnce();
  });

  it('fails closed when cross-tab manifest coordination is unavailable', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const server = fakeServer();
    await expect(syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => identity,
    })).rejects.toThrow('cross-tab coordination is unavailable');
    expect(server.request).not.toHaveBeenCalled();
  });

  it('does not trust an early action result when the signed outcome is unknown', async () => {
    const request = vi.fn<MlsRequester>(async () => ({
      outcome: {
        success: false,
        code: 'outcome_unknown',
        message: 'Operation outcome could not be confirmed',
      },
      result: { action: SOCKET_EVENTS.CLIENT_MLS_SEND, success: true, serverSeq: 1 },
    }));

    await expect(
      mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_SEND, {}),
    ).rejects.toMatchObject({ code: 'outcome_unknown' });
  });

  it('preserves confirmed rejection details only when they match the signed outcome', async () => {
    const request = vi.fn<MlsRequester>(async () => ({
      outcome: { success: false, code: 'group_exists' },
      result: {
        action: SOCKET_EVENTS.CLIENT_MLS_CREATE_GROUP,
        success: false,
        code: 'group_exists',
        groupId: 'winning-group',
      },
    }));
    try {
      await mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_CREATE_GROUP, {});
      throw new Error('Expected request to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(MlsRequestError);
      expect(error).toMatchObject({
        code: 'group_exists',
        result: { groupId: 'winning-group' },
      });
    }

    request.mockResolvedValueOnce({
      outcome: { success: false, code: 'outcome_unknown' },
      result: {
        action: SOCKET_EVENTS.CLIENT_MLS_CREATE_GROUP,
        success: false,
        code: 'group_exists',
        groupId: 'winning-group',
      },
    });
    await expect(
      mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_CREATE_GROUP, {}),
    ).rejects.toMatchObject({ code: 'outcome_unknown', result: undefined });
  });

  it('rejects a successful outcome without a matching action result', async () => {
    const request = vi.fn<MlsRequester>(async () => ({
      outcome: { success: true },
      result: { action: 'differentAction', success: true },
    }));
    await expect(
      mlsRequest(request, SOCKET_EVENTS.CLIENT_MLS_SEND, {}),
    ).rejects.toMatchObject({ code: 'missing_result' });
  });

  it('extends the chain across pages and trusts only active manifest leaves', async () => {
    const server = fakeServer();
    for (let n = 1; n <= 21; n += 1) {
      await publish(server, `device-${n}`, signatureKey(n));
    }
    expect(server.manifests.get('alice')).toHaveLength(21);

    localStorage.clear();
    const statuses = await syncManifests({
      request: server.request,
      serverAudience: AUDIENCE,
      userIds: ['alice'],
      getIdentity: async () => identity,
    });

    expect(statuses.get('alice')).toMatchObject({
      status: 'trusted',
      state: { sequence: 21 },
    });
    const leaf = { userId: 'alice', deviceId: 'device-21' };
    expect(
      isLeafTrusted(AUDIENCE, { ...leaf, signatureKey: signatureKey(21) }),
    ).toBe(true);
    expect(
      isLeafTrusted(AUDIENCE, { ...leaf, signatureKey: signatureKey(1) }),
    ).toBe(false);
  });

  it('rebuilds the next manifest after a stale publish', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    server.failNextPublishAsStale();

    const state = await publish(server, 'device-2', signatureKey(2));

    expect(state.sequence).toBe(2);
    expect(state.manifest.devices.map((device) => device.deviceId)).toEqual([
      'device-1',
      'device-2',
    ]);
  });

  it('blocks sending after a key change until it is approved', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    const changed = { ...identity, fingerprint: 'B'.repeat(40) };

    const statuses = await syncManifests({
      request: server.request,
      serverAudience: AUDIENCE,
      userIds: ['alice'],
      getIdentity: async () => changed,
    });

    expect(statuses.get('alice')).toEqual({ status: 'blocked' });
    expect(isSendBlocked(AUDIENCE, ['bob', 'alice'])).toBe(true);
    expect(
      isLeafTrusted(AUDIENCE, {
        userId: 'alice',
        deviceId: 'device-1',
        signatureKey: signatureKey(1),
      }),
    ).toBe(false);

    approveKeyChange(AUDIENCE, 'alice');
    expect(isSendBlocked(AUDIENCE, ['alice'])).toBe(true);
  });

  it('does not trust an old manifest after approval until the new key signs the next link', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    const changed = { publicKey: 'public-key-new', fingerprint: 'B'.repeat(40) };
    const sync = () => syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => changed,
    });
    const leaf = { userId: 'alice', deviceId: 'device-1', signatureKey: signatureKey(1) };
    await sync();
    approveKeyChange(AUDIENCE, 'alice');
    expect(isLeafTrusted(AUDIENCE, leaf)).toBe(false);
    expect((await sync()).get('alice')).toEqual({ status: 'blocked' });
    expect(isLeafTrusted(AUDIENCE, leaf)).toBe(false);
    expect(getTrustIssues()).toEqual([
      expect.objectContaining({ kind: 'manifest-key-pending', userId: 'alice' }),
    ]);

    const previous = loadVerifiedManifest(AUDIENCE, 'alice')!;
    const signed = await signDeviceManifest({
      ...previous.manifest, sequence: previous.sequence + 1, previousHash: previous.hash,
    }, 'private-key-new');
      server.manifests.get('alice')!.push(JSON.stringify(signed));

      expect((await sync()).get('alice')).toMatchObject({ status: 'trusted' });
      expect(isLeafTrusted(AUDIENCE, leaf)).toBe(true);
      expect(getTrustIssues()).toEqual([]);
  });

  it('reverifies legacy cached manifests before trusting them', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    const storageKey = `mls-manifest-state-v1:${JSON.stringify([AUDIENCE, 'alice'])}`;
    const state = JSON.parse(localStorage.getItem(storageKey)!);
    delete state.identityFingerprint;
    localStorage.setItem(storageKey, JSON.stringify(state));
    const leaf = { userId: 'alice', deviceId: 'device-1', signatureKey: signatureKey(1) };
    expect(isLeafTrusted(AUDIENCE, leaf)).toBe(false);

    const sync = () => syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => identity,
    });
    const original = server.manifests.get('alice')![0];
    const tampered = JSON.parse(original);
    tampered.signature = 'invalid';
    server.manifests.set('alice', [JSON.stringify(tampered)]);
    expect((await sync()).get('alice')).toEqual({ status: 'blocked' });
    expect(isLeafTrusted(AUDIENCE, leaf)).toBe(false);

    server.manifests.set('alice', [original]);
    expect((await sync()).get('alice')).toMatchObject({ status: 'trusted' });
    expect(loadVerifiedManifest(AUDIENCE, 'alice')?.identityFingerprint).toBe(FINGERPRINT);
    expect(isLeafTrusted(AUDIENCE, leaf)).toBe(true);
  });

  it('rejects a differently signed legacy manifest at the cached sequence', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    const storageKey = `mls-manifest-state-v1:${JSON.stringify([AUDIENCE, 'alice'])}`;
    const state = JSON.parse(localStorage.getItem(storageKey)!);
    delete state.identityFingerprint;
    localStorage.setItem(storageKey, JSON.stringify(state));
    const original = JSON.parse(server.manifests.get('alice')![0]);
    original.manifest.devices[0].mlsSignatureKey = signatureKey(2);
    const replacement = await signDeviceManifest(original.manifest, 'private-key');
    server.manifests.set('alice', [JSON.stringify(replacement)]);

    const statuses = await syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => identity,
    });
    expect(statuses.get('alice')).toEqual({ status: 'blocked' });
    expect(getTrustIssues()).toEqual([
      expect.objectContaining({ kind: 'manifest-conflict' }),
    ]);
  });

  it('does not restore old-key trust when approval happens during a sync', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetching = new Promise<void>((resolve) => { started = resolve; });
    const delayedRequest: MlsRequester = async (event, payload, options) => {
      started();
      await gate;
      return server.request(event, payload, options);
    };
    const delayed = syncManifests({
      request: delayedRequest, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => identity,
    });
    await fetching;
    reportTrustIssue({
      kind: 'key-change', serverAudience: AUDIENCE, userId: 'alice',
      previousFingerprint: FINGERPRINT, fingerprint: 'B'.repeat(40), rejected: false,
    });
    approveKeyChange(AUDIENCE, 'alice');
    release();

    expect((await delayed).get('alice')).toEqual({ status: 'blocked' });
    expect(getTrustIssues()).toEqual([
      expect.objectContaining({ kind: 'manifest-key-pending' }),
    ]);
    expect(isLeafTrusted(AUDIENCE, {
      userId: 'alice', deviceId: 'device-1', signatureKey: signatureKey(1),
    })).toBe(false);
  });

  it('recognizes a key change approved in another tab without trusting the old manifest', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    const changed = { publicKey: 'public-key-new', fingerprint: 'B'.repeat(40) };
    const sync = () => syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => changed,
    });
    await sync();
    approveIdentityFingerprintChange(AUDIENCE, 'alice', FINGERPRINT, changed.fingerprint);
    expect((await sync()).get('alice')).toEqual({ status: 'blocked' });
    expect(getTrustIssues()).toEqual([
      expect.objectContaining({ kind: 'manifest-key-pending' }),
    ]);
    expect(isLeafTrusted(AUDIENCE, {
      userId: 'alice', deviceId: 'device-1', signatureKey: signatureKey(1),
    })).toBe(false);
  });

  it('does not roll back a newer manifest saved by a concurrent sync', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    await publish(server, 'device-2', signatureKey(2));
    localStorage.clear();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const verifying = new Promise<void>((resolve) => { started = resolve; });
    vi.mocked(verifyDetachedTextSignature).mockImplementationOnce(async () => {
      started();
      await gate;
      return true;
    });
    const onePage: MlsRequester = async (event) => ({
      outcome: { success: true },
      result: {
        action: event, success: true,
        manifests: { alice: server.manifests.get('alice')!.slice(0, 1) },
      },
    });
    const slow = syncManifests({
      request: onePage, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => identity,
    });
    await verifying;
    let laterFinished = false;
    const later = syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => identity,
    }).then((result) => {
      laterFinished = true;
      return result;
    });
    await Promise.resolve();
    expect(laterFinished).toBe(false);
    release();

    expect((await slow).get('alice')).toMatchObject({
      status: 'trusted', state: { sequence: 1 },
    });
    expect((await later).get('alice')).toMatchObject({
      status: 'trusted', state: { sequence: 2 },
    });
    expect(loadVerifiedManifest(AUDIENCE, 'alice')?.sequence).toBe(2);
  });

  it('serializes own-manifest publication with synchronization', async () => {
    const server = fakeServer();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetching = new Promise<void>((resolve) => { started = resolve; });
    const slow = syncManifests({
      request: async (event, payload, options) => {
        started();
        await gate;
        return server.request(event, payload, options);
      },
      serverAudience: AUDIENCE, userIds: ['alice'], getIdentity: async () => identity,
    });
    await fetching;
    const publication = publish(server, 'device-1', signatureKey(1));
    await Promise.resolve();
    expect(server.manifests.get('alice')).toBeUndefined();
    release();
    await slow;
    expect((await publication).sequence).toBe(1);
  });

  it('re-signs an existing own manifest after an approved identity change', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    const changed = { publicKey: 'public-key-new', fingerprint: 'B'.repeat(40) };
    await syncManifests({
      request: server.request, serverAudience: AUDIENCE, userIds: ['alice'],
      getIdentity: async () => changed,
    });
    approveKeyChange(AUDIENCE, 'alice');

    const state = await publishOwnDevice({
      request: server.request, serverAudience: AUDIENCE, userId: 'alice',
      identity: changed, privateKey: 'private-key-new', deviceId: 'device-1',
      mlsSignatureKey: signatureKey(1), now: () => 1,
    });
    expect(state.sequence).toBe(2);
    expect(state.manifest.devices).toHaveLength(1);
    expect(state.identityFingerprint).toBe(changed.fingerprint);
    expect(isLeafTrusted(AUDIENCE, {
      userId: 'alice', deviceId: 'device-1', signatureKey: signatureKey(1),
    })).toBe(true);
  });

  it('reports a forked manifest chain as a trust issue', async () => {
    const server = fakeServer();
    await publish(server, 'device-1', signatureKey(1));
    await publish(server, 'device-2', signatureKey(2));
    localStorage.clear();
    await syncManifests({
      request: server.request,
      serverAudience: AUDIENCE,
      userIds: ['alice'],
      getIdentity: async () => identity,
    });

    const [first] = server.manifests.get('alice')!;
    const fork = JSON.parse(first);
    fork.manifest.sequence = 3;
    fork.manifest.previousHash = 'f'.repeat(64);
    fork.signature = `sig:${JSON.stringify(fork.manifest)}`;
    server.manifests.get('alice')!.push(JSON.stringify(fork));

    const statuses = await syncManifests({
      request: server.request,
      serverAudience: AUDIENCE,
      userIds: ['alice'],
      getIdentity: async () => identity,
    });

    expect(statuses.get('alice')).toEqual({ status: 'blocked' });
    expect(getTrustIssues()).toEqual([
      expect.objectContaining({ kind: 'manifest-conflict', userId: 'alice' }),
    ]);
  });
});
