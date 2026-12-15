import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pluginArtifactDigest } from './artifact';
import {
  artifactSigningInput,
  loadApprovedPlugin,
  publishPlugin,
} from './catalog';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  sign: vi.fn(async () => 'signature'),
  verify: vi.fn(async () => true),
  keys: vi.fn(async () => ({
    userId: 'publisher',
    privateKey: 'secret',
    publicKey: 'known-key',
  })),
  entries: vi.fn(() => ({ publisher: { publicKey: 'known-key' } })),
}));
vi.mock('../utils/authenticatedTransport', () => ({
  authenticatedFetch: mocks.fetch,
}));
vi.mock('../utils/gpg', () => ({
  loadKeysAsync: mocks.keys,
  loadUserPublicKeyEntries: mocks.entries,
  signDetachedText: mocks.sign,
  verifyDetachedTextSignature: mocks.verify,
}));
vi.mock('../utils/mls/deviceManifest', () => ({
  getOpenPgpFingerprint: async (key: string) => key,
}));

const artifact = new Uint8Array(
  gzipSync('export default () => ({type:"text",text:"ok"});'),
);
const digest = pluginArtifactDigest(artifact);
const manifest = JSON.stringify({
  specVersion: 1,
  id: 'custom-display@1',
  kind: 'display',
  displayName: 'Custom',
  artifactDigest: digest,
  artifactEncoding: 'gzip',
  permissions: ['message:read'],
  externalChat: 'visible',
});
const entry = {
  manifest,
  digest,
  publisherUserId: 'publisher',
  publisherPublicKey: 'known-key',
  signature: 'signature',
  status: 'approved',
  uploadedAt: 1,
};

describe('authenticated plugin catalog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockResolvedValue(true);
    mocks.fetch.mockImplementation(async (url: string) =>
      url.includes('/artifacts/')
        ? { ok: true, arrayBuffer: async () => artifact.buffer }
        : {
            ok: true,
            json: async () => ({
              plugins: [entry],
              tenantId: 'tenant',
              canPublish: true,
              canModerate: false,
            }),
          },
    );
  });

  it('binds portable signatures to tenant, publisher, manifest and bytes', () => {
    expect(
      JSON.parse(artifactSigningInput('tenant', 'publisher', manifest, digest)),
    ).toEqual([
      'plugin-artifact:v1',
      'tenant',
      'publisher',
      pluginArtifactDigest(new TextEncoder().encode(manifest)),
      digest,
    ]);
  });

  it('verifies approval, known publisher key, signature and compressed digest before loading', async () => {
    const release = await loadApprovedPlugin('custom-display@1', digest);
    expect(release.trust).toBe('third-party');
    expect(release.source).toContain('export default');
    expect(mocks.verify).toHaveBeenCalledWith(
      artifactSigningInput('tenant', 'publisher', manifest, digest),
      'signature',
      'known-key',
    );
  });

  it('rejects a forged publisher signature before downloading bytes', async () => {
    mocks.verify.mockResolvedValue(false);
    await expect(
      loadApprovedPlugin('custom-display@1', digest),
    ).rejects.toThrow('verification failed');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects revoked or unknown digests', async () => {
    await expect(
      loadApprovedPlugin('custom-display@1', 'a'.repeat(64)),
    ).rejects.toThrow('revoked');
  });

  it('signs publication through the host and never accepts a supplied uploader identity', async () => {
    await publishPlugin(manifest, artifact);
    expect(mocks.sign).toHaveBeenCalledWith(
      artifactSigningInput('tenant', 'publisher', manifest, digest),
      'secret',
    );
    const request = mocks.fetch.mock.calls.find(
      ([, init]) => init?.method === 'POST',
    );
    expect(JSON.parse(request![1].body).publisherUserId).toBeUndefined();
    expect(JSON.parse(request![1].body).signature).toBe('signature');
  });
});
