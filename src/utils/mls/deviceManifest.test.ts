import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  signDetachedText: vi.fn(),
  verifyDetachedTextSignature: vi.fn(),
}));

vi.mock('../gpg', () => mocks);

import {
  approveIdentityFingerprintChange,
  observeIdentityFingerprint,
  signDeviceManifest,
  validateDeviceManifest,
  verifyDeviceManifest,
  type DeviceManifest,
} from './deviceManifest';

const manifest: DeviceManifest = {
  version: 1,
  userId: 'user-1',
  serverAudience: 'server-1',
  sequence: 1,
  previousHash: null,
  devices: [
    {
      deviceId: 'device-1',
      mlsSignatureKey: `${'A'.repeat(43)}=`,
      addedAt: 1_700_000_000_000,
      authority: 0,
      status: 'active',
    },
  ],
};

describe('device manifests and TOFU trust', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
  });

  it('signs the validated manifest in deterministic canonical JSON', async () => {
    mocks.signDetachedText.mockResolvedValue('signature');

    await expect(
      signDeviceManifest(manifest, 'private-key'),
    ).resolves.toEqual({ manifest, signature: 'signature' });
    expect(mocks.signDetachedText).toHaveBeenCalledWith(
      `{"devices":[{"addedAt":1700000000000,"authority":0,"deviceId":"device-1","mlsSignatureKey":"${'A'.repeat(43)}=","status":"active"}],"previousHash":null,"sequence":1,"serverAudience":"server-1","userId":"user-1","version":1}`,
      'private-key',
    );
  });

  it('rejects duplicate device IDs and unknown manifest fields', () => {
    expect(validateDeviceManifest(manifest)).toBe(true);
    expect(
      validateDeviceManifest({
        ...manifest,
        extra: 'ambiguous field',
      }),
    ).toBe(false);
    expect(
      validateDeviceManifest({
        ...manifest,
        devices: [manifest.devices[0], manifest.devices[0]],
      }),
    ).toBe(false);
  });

  it('checks signature, identity, audience, hash chain, and sequence', async () => {
    mocks.verifyDetachedTextSignature.mockResolvedValue(true);
    const signedManifest = { manifest, signature: 'signature' };

    await expect(
      verifyDeviceManifest({
        signedManifest,
        publicKey: 'public-key',
        expectedUserId: 'user-1',
        expectedServerAudience: 'server-1',
        previousManifestHash: null,
        previousManifestSequence: 0,
      }),
    ).resolves.toEqual(manifest);

    await expect(
      verifyDeviceManifest({
        signedManifest,
        publicKey: 'public-key',
        expectedUserId: 'other-user',
        expectedServerAudience: 'server-1',
      }),
    ).rejects.toThrow('identity or server');
    await expect(
      verifyDeviceManifest({
        signedManifest,
        publicKey: 'public-key',
        expectedUserId: 'user-1',
        expectedServerAudience: 'server-1',
        previousManifestHash: '0'.repeat(64),
      }),
    ).rejects.toThrow('chain');
    await expect(
      verifyDeviceManifest({
        signedManifest,
        publicKey: 'public-key',
        expectedUserId: 'user-1',
        expectedServerAudience: 'server-1',
        previousManifestSequence: 2,
      }),
    ).rejects.toThrow('not consecutive');

    mocks.verifyDetachedTextSignature.mockResolvedValue(false);
    await expect(
      verifyDeviceManifest({
        signedManifest,
        publicKey: 'public-key',
        expectedUserId: 'user-1',
        expectedServerAudience: 'server-1',
      }),
    ).rejects.toThrow('signature is invalid');
  });

  it('pins first use, reports changed keys without replacing the pin, and requires explicit approval', () => {
    const firstFingerprint = 'A'.repeat(40);
    const changedFingerprint = 'C'.repeat(40);
    expect(
      observeIdentityFingerprint(
        'server-1',
        'user-1',
        `${firstFingerprint.slice(0, 2)} ${firstFingerprint.slice(2)}`,
      ),
    ).toEqual({
      status: 'first-use',
      fingerprint: firstFingerprint,
    });
    expect(
      observeIdentityFingerprint('server-1', 'user-1', firstFingerprint),
    ).toEqual({
      status: 'trusted',
      fingerprint: firstFingerprint,
    });
    expect(
      observeIdentityFingerprint('server-1', 'user-1', changedFingerprint),
    ).toEqual({
      status: 'changed',
      previousFingerprint: firstFingerprint,
      fingerprint: changedFingerprint,
    });
    expect(
      observeIdentityFingerprint(
        'server-2',
        'user-1',
        changedFingerprint,
      ).status,
    ).toBe('first-use');

    approveIdentityFingerprintChange(
      'server-1',
      'user-1',
      firstFingerprint,
      changedFingerprint,
    );
    expect(
      observeIdentityFingerprint(
        'server-1',
        'user-1',
        changedFingerprint,
      ),
    ).toEqual({
      status: 'trusted',
      fingerprint: changedFingerprint,
    });
  });

  it('refuses approval if the pinned key changed after the prompt was shown', () => {
    const originalFingerprint = 'A'.repeat(40);
    observeIdentityFingerprint('server-1', 'user-1', originalFingerprint);

    expect(() =>
      approveIdentityFingerprintChange(
        'server-1',
        'user-1',
        'D'.repeat(40),
        'C'.repeat(40),
      ),
    ).toThrow('changed before approval');
  });
});
