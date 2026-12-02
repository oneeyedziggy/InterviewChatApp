// @vitest-environment node
import * as openpgp from 'openpgp';
import { beforeEach, expect, it, vi } from 'vitest';
import { SOCKET_EVENTS } from '../../constants';
import {
  getOpenPgpFingerprint,
  hashDeviceManifest,
  observeIdentityFingerprint,
  signDeviceManifest,
  type DeviceManifest,
} from './deviceManifest';
import {
  isLeafTrusted,
  syncManifests,
  type MlsRequester,
} from './manifestClient';
import { approveKeyChange, getTrustIssues, resetTrustIssuesForTests } from './trustState';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  resetTrustIssuesForTests();
  vi.stubGlobal('navigator', {
    locks: { request: (_name: string, _options: unknown, run: () => Promise<unknown>) => run() },
  });
});

it('keeps an old-key legacy cache blocked until a real new-key signature extends it', async () => {
  const oldKey = await openpgp.generateKey({
    type: 'curve25519', userIDs: [{ name: 'Old identity' }],
  });
  const newKey = await openpgp.generateKey({
    type: 'curve25519', userIDs: [{ name: 'New identity' }],
  });
  const oldFingerprint = await getOpenPgpFingerprint(oldKey.publicKey);
  const newFingerprint = await getOpenPgpFingerprint(newKey.publicKey);
  const manifest: DeviceManifest = {
    version: 1, userId: 'alice', serverAudience: 'server-1',
    sequence: 1, previousHash: null,
    devices: [{
      deviceId: 'device-1', mlsSignatureKey: `${'A'.repeat(43)}=`,
      addedAt: 1, authority: 0, status: 'active',
    }],
  };
  const first = await signDeviceManifest(manifest, oldKey.privateKey);
  const firstHash = await hashDeviceManifest(first);
  observeIdentityFingerprint('server-1', 'alice', oldFingerprint);
  localStorage.setItem(
    'mls-manifest-state-v1:["server-1","alice"]',
    JSON.stringify({ sequence: 1, hash: firstHash, manifest }),
  );
  const manifests = [JSON.stringify(first)];
  const request: MlsRequester = async (event, payload) => {
    if (event !== SOCKET_EVENTS.CLIENT_MLS_GET_MANIFESTS) throw new Error('Unexpected request');
    const after = payload.afterSequence as Record<string, number>;
    return {
      outcome: { success: true },
      result: { action: event, success: true, manifests: { alice: manifests.slice(after.alice ?? 0) } },
    };
  };
  const sync = () => syncManifests({
    request, serverAudience: 'server-1', userIds: ['alice'],
    getIdentity: async () => ({ publicKey: newKey.publicKey, fingerprint: newFingerprint }),
  });
  expect((await sync()).get('alice')).toEqual({ status: 'blocked' });
  approveKeyChange('server-1', 'alice');
  expect((await sync()).get('alice')).toEqual({ status: 'blocked' });
  expect(getTrustIssues()).toEqual([expect.objectContaining({ kind: 'manifest-key-pending' })]);

  const next = await signDeviceManifest({
    ...manifest, sequence: 2, previousHash: firstHash,
  }, newKey.privateKey);
  manifests.push(JSON.stringify(next));
  expect((await sync()).get('alice')).toMatchObject({ status: 'trusted' });
  expect(isLeafTrusted('server-1', {
    userId: 'alice', deviceId: 'device-1', signatureKey: manifest.devices[0].mlsSignatureKey,
  })).toBe(true);
});
