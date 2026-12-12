import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createServerForCurrentUser } from './serverCreation';
import {
  loadKeysAsync,
  signDetachedText,
  updateStoredSessionForUser,
} from './gpg';
import { upsertServerMembership } from './serverRegistry';

vi.mock('./gpg', () => ({
  buildOpaqueUsernameEnvelope: vi.fn(
    async (name: string, _key: string, namespace: string) => ({
      usernameHash: `${namespace}:${name}`,
      usernameCiphertext: 'owner-only-ciphertext',
    }),
  ),
  loadKeysAsync: vi.fn(),
  signDetachedText: vi.fn().mockResolvedValue('creation-signature'),
  updateStoredSessionForUser: vi.fn(),
}));
vi.mock('./serverRegistry', () => ({ upsertServerMembership: vi.fn() }));
vi.mock('@/utils/identityMap', () => ({ getUserIdByUsername: vi.fn() }));

const response = (body: unknown) => ({
  ok: true,
  json: vi.fn().mockResolvedValue(body),
});

describe('createServerForCurrentUser', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(loadKeysAsync).mockResolvedValue({
      username: 'originaluser',
      userId: 'account-id',
      publicKey: 'user-public-key',
      privateKey: 'user-private-key',
      serverPublicKey: '',
    });
    fetchMock
      .mockResolvedValueOnce(
        response({
          capability: 'capability',
          serverPublicKey: 'server-public-key',
          usernameNamespace: 'tenant-namespace',
          usernamePolicyVersion: 1,
        }),
      )
      .mockResolvedValueOnce(
        response({
          serverId: 'tenant-id',
          alias: 'bright-field',
          sessionId: 'tenant-session',
          serverPublicKey: 'server-public-key',
          userId: 'account-id',
        }),
      );
  });

  it('claims the first-user name in the capability namespace and signs all claim fields', async () => {
    const created = await createServerForCurrentUser('Team');

    const request = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(request).toMatchObject({
      userId: 'account-id',
      usernameHash: 'tenant-namespace:originaluser',
      usernameCiphertext: 'owner-only-ciphertext',
      usernamePolicyVersion: 1,
      signature: 'creation-signature',
    });
    const signed = JSON.parse(vi.mocked(signDetachedText).mock.calls[0][0]);
    expect(signed).toEqual([
      'server-create:v3',
      'capability',
      'account-id',
      'tenant-namespace:originaluser',
      'owner-only-ciphertext',
      1,
      12,
      4,
    ]);
    expect(upsertServerMembership).toHaveBeenCalledWith(
      expect.objectContaining({
        serverId: 'tenant-id',
        userId: 'account-id',
        displayName: 'originaluser',
      }),
    );
    expect(updateStoredSessionForUser).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: 'tenant-id' }),
    );
    expect(created.username).toBe('originaluser');
  });

  it('rejects an oversized server label before requesting a capability', async () => {
    await expect(createServerForCurrentUser('😀'.repeat(101))).rejects.toThrow('100 characters');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
