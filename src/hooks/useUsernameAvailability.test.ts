import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signDetachedText } from '../utils/gpg';
import { useUsernameAvailability } from './useUsernameAvailability';

vi.mock('../utils/gpg', async (importOriginal) => ({
  signDetachedText: vi.fn(),
}));

const context = {
  serverId: 'tenant-42',
  usernameNamespace: 'tenant-namespace',
  usernamePolicyVersion: 1 as const,
};

describe('useUsernameAvailability', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ available: true }),
    });
    vi.mocked(signDetachedText).mockResolvedValue('signed-proof');
  });

  it('checks new members using their invite without an unregistered self proof', async () => {
    const { result } = renderHook(() =>
      useUsernameAvailability({
        username: 'aliceuser',
        context,
        inviteCode: 'invite-code',
        userId: 'local-user-id',
        privateKey: 'local-private-key',
      }),
    );

    await waitFor(() => expect(result.current.state).toBe('available'));

    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request).toMatchObject({ inviteCode: 'invite-code' });
    expect(request).not.toHaveProperty('userId');
    expect(request).not.toHaveProperty('signature');
    expect(signDetachedText).not.toHaveBeenCalled();
  });

  it('signs self-exclusion checks for an existing target-server member', async () => {
    const { result } = renderHook(() =>
      useUsernameAvailability({
        username: 'aliceuser',
        context,
        userId: 'local-user-id',
        privateKey: 'local-private-key',
        excludeSelf: true,
      }),
    );

    await waitFor(() => expect(result.current.state).toBe('available'));

    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request).toMatchObject({
      userId: 'local-user-id',
      signature: 'signed-proof',
    });
    expect(signDetachedText).toHaveBeenCalledOnce();
  });
});
