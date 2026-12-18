import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '../pages/login';
import { authenticatedFetch } from '../utils/authenticatedTransport';
import {
  buildOpaqueUsernameEnvelope,
  fetchUsernameNamespace,
  generateKeyPair,
  getAllLocalUsers,
  deleteUserKeys,
  loadKeysForUserAsync,
  loadStoredKeyMetadataForUser,
  storeKeys,
  signDetachedText,
  verifyPublicLoginChallenge,
} from '../utils/gpg';
import {
  createAccountUserId,
  requireUserIdByUsername,
} from '../utils/identityMap';
import { upsertServerMembership } from '../utils/serverRegistry';

vi.mock('../utils/gpg', () => ({
  generateKeyPair: vi.fn(),
  storeKeys: vi.fn(),
  loadKeysAsync: vi.fn().mockResolvedValue(null),
  loadKeysForUserAsync: vi.fn(),
  loadStoredKeyMetadataForUser: vi.fn(),
  hasValidStoredKeys: vi.fn().mockResolvedValue(false),
  forceReauthToLogin: vi.fn(),
  getAllLocalUsers: vi.fn().mockReturnValue([]),
  clearKeys: vi.fn(),
  deleteUserKeys: vi.fn(),
  fetchServerPublicKey: vi.fn().mockResolvedValue('server-key'),
  decryptMessage: vi.fn(),
  verifyPublicLoginChallenge: vi.fn(),
  signDetachedText: vi.fn().mockResolvedValue('registration-signature'),
  unlockStoredPrivateKeyForUser: vi.fn().mockResolvedValue(true),
  updateStoredSessionForUser: vi.fn(),
  buildOpaqueUsernameEnvelope: vi.fn(),
  fetchUsernameNamespace: vi.fn().mockResolvedValue('tenant-namespace'),
}));

vi.mock('../utils/authenticatedTransport', () => ({
  authenticatedFetch: vi.fn(),
}));

vi.mock('../utils/identityMap', () => ({
  createAccountUserId: vi.fn().mockReturnValue('new-account-id'),
  requireUserIdByUsername: vi.fn(() => {
    throw new Error('Identity directory must not be used for login');
  }),
  storeIdentityDirectories: vi.fn(),
}));

vi.mock('../utils/serverRegistry', async () => ({
  loadServerMembershipsAsync: vi.fn().mockResolvedValue([]),
  upsertServerMembership: vi.fn(),
  withServerQuery: (await import('../utils/appPaths')).withServerQuery,
}));

const submitCredentials = async () => {
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('username:'), {
    target: { value: 'firstUser' },
  });
  fireEvent.change(screen.getByLabelText('password:'), {
    target: { value: 'StrongPassword123!' },
  });
  fireEvent.change(screen.getByLabelText('confirm password:'), {
    target: { value: 'StrongPassword123!' },
  });
  const submit = screen.getByRole('button', { name: 'Login / Create User' });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.submit(submit.closest('form')!);
};

describe('login account identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAllLocalUsers).mockReturnValue([]);
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    vi.mocked(loadStoredKeyMetadataForUser).mockReturnValue(null);
    vi.mocked(generateKeyPair).mockResolvedValue({
      privateKey: 'private-key',
      publicKey: 'public-key',
    });
    vi.mocked(storeKeys).mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('requires confirmation before deleting a local account and permits dismissal', async () => {
    vi.mocked(getAllLocalUsers).mockReturnValue(['localUser']);
    render(<LoginPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete account?' });
    expect(dialog).toHaveTextContent('localUser');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(dialog).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
    fireEvent(dialog, new Event('cancel', { bubbles: true, cancelable: true }));
    expect(dialog).not.toBeVisible();
    expect(deleteUserKeys).not.toHaveBeenCalled();
  });

  it('does not delete local keys when the account keys cannot be loaded', async () => {
    vi.mocked(getAllLocalUsers).mockReturnValue(['localUser']);
    vi.mocked(loadKeysForUserAsync).mockResolvedValueOnce(null);
    render(<LoginPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete account?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Account' }));
    expect(await screen.findByText('Cannot find keys for this user')).toBeVisible();
    expect(loadKeysForUserAsync).toHaveBeenCalledWith('localUser');
    expect(deleteUserKeys).not.toHaveBeenCalled();
  });

  it('keeps local keys when the authenticated deletion request is denied', async () => {
    vi.mocked(getAllLocalUsers).mockReturnValue(['localUser']);
    vi.mocked(loadKeysForUserAsync).mockResolvedValueOnce({
      username: 'localUser',
      userId: 'account-id',
      privateKey: 'private-key',
      publicKey: 'public-key',
      serverPublicKey: 'server-key',
    });
    vi.mocked(requireUserIdByUsername).mockReturnValueOnce('account-id');
    vi.mocked(buildOpaqueUsernameEnvelope).mockResolvedValueOnce({
      usernameHash: 'hash',
      usernameCiphertext: 'ciphertext',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: async () => ({ sessionId: 'session-id' }),
      }),
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Deletion denied' })),
    );

    render(<LoginPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Account' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete account?' })).getByRole(
        'button',
        { name: 'Delete Account' },
      ),
    );
    expect(await screen.findByText('Deletion denied')).toBeVisible();
    expect(authenticatedFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/delete-user'),
      expect.objectContaining({ method: 'POST' }),
      expect.objectContaining({ userId: 'account-id', sessionId: 'session-id' }),
    );
    expect(deleteUserKeys).not.toHaveBeenCalled();
  });

  it('shows the username limit and blocks account creation before key generation', async () => {
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('username:'), { target: { value: '😀'.repeat(101) } });
    fireEvent.change(screen.getByLabelText('password:'), { target: { value: 'StrongPassword123!' } });
    fireEvent.change(screen.getByLabelText('confirm password:'), { target: { value: 'StrongPassword123!' } });
    await waitFor(() => expect(screen.getByText('Username must be at most 100 characters.')).toBeVisible());
    const submit = screen.getByRole('button', { name: 'Login / Create User' });
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest('form')!);
    expect(generateKeyPair).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('username:'), { target: { value: '😀'.repeat(100) } });
    await waitFor(() => expect(submit).toBeEnabled());
  });

  it('creates and stores a new account ID with no local data or identity mapping', async () => {
    await submitCredentials();
    await waitFor(() =>
      expect(storeKeys).toHaveBeenCalledWith(
        expect.objectContaining({
          username: 'firstUser',
          userId: 'new-account-id',
        }),
        'StrongPassword123!',
      ),
    );
    expect(createAccountUserId).toHaveBeenCalledOnce();
    expect(requireUserIdByUsername).not.toHaveBeenCalled();
  });

  it('retains the authoritative stored ID when unlocking an existing account', async () => {
    const keys = {
      username: 'firstUser',
      userId: 'existing-account-id',
      privateKey: 'private-key',
      publicKey: 'public-key',
      serverPublicKey: 'server-key',
    };
    vi.mocked(loadStoredKeyMetadataForUser).mockReturnValue({
      ...keys,
      privateKeyEncrypted: 'encrypted-private-key',
    });
    vi.mocked(loadKeysForUserAsync).mockResolvedValue(keys);
    await submitCredentials();
    await waitFor(() =>
      expect(storeKeys).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'existing-account-id' }),
        'StrongPassword123!',
      ),
    );
    expect(createAccountUserId).not.toHaveBeenCalled();
    expect(requireUserIdByUsername).not.toHaveBeenCalled();
  });

  it('does not mint or look up an identity when existing keys have no account ID', async () => {
    const keys = {
      username: 'firstUser',
      privateKey: 'private-key',
      publicKey: 'public-key',
      serverPublicKey: 'server-key',
    };
    vi.mocked(loadStoredKeyMetadataForUser).mockReturnValue({
      ...keys,
      privateKeyEncrypted: 'encrypted-private-key',
    });
    vi.mocked(loadKeysForUserAsync).mockResolvedValue(keys);
    await submitCredentials();
    await waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        '[LoginPage] Login error:',
        expect.objectContaining({
          message: 'Missing authoritative account userId',
        }),
      ),
    );
    expect(storeKeys).not.toHaveBeenCalled();
    expect(createAccountUserId).not.toHaveBeenCalled();
    expect(requireUserIdByUsername).not.toHaveBeenCalled();
  });

  it('passes the server username namespace when logging into a server', async () => {
    window.history.replaceState({}, '', '/login?server=srv');
    const keys = {
      username: 'firstUser',
      userId: 'existing-account-id',
      privateKey: 'private-key',
      publicKey: 'public-key',
      serverPublicKey: 'server-key',
    };
    vi.mocked(loadStoredKeyMetadataForUser).mockReturnValue({
      ...keys,
      privateKeyEncrypted: 'encrypted-private-key',
    });

    vi.mocked(loadKeysForUserAsync).mockResolvedValue(keys);
    vi.mocked(buildOpaqueUsernameEnvelope).mockResolvedValue({
      usernameHash: 'hash',
      usernameCiphertext: 'ciphertext',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ error: 'stop here' }),
      }),
    );
    await submitCredentials();
    await waitFor(() =>
      expect(buildOpaqueUsernameEnvelope).toHaveBeenCalledWith(
        'firstUser',
        'server-key',
        'tenant-namespace',
      ),
    );
    expect(fetchUsernameNamespace).toHaveBeenCalledWith('srv');
    await waitFor(() =>
      expect(signDetachedText).toHaveBeenCalledWith(
        expect.stringContaining('username-register:v2'),
        'private-key',
      ),
    );
    const requests = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).includes('/api/login'));
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(JSON.parse(requests[0][1]?.body as string)).toMatchObject({
      userId: 'existing-account-id',
      usernamePolicyVersion: 1,
      signature: 'registration-signature',
      timestamp: expect.any(Number),
      nonce: expect.any(String),
    });
    vi.unstubAllGlobals();
  });

  it('keeps the invite fragment server label on first registration', async () => {
    window.history.replaceState({}, '', '/login?server=srv&invite=code#serverLabel=Private%20Server');
    vi.mocked(buildOpaqueUsernameEnvelope).mockResolvedValue({
      usernameHash: 'hash',
      usernameCiphertext: 'ciphertext',
    });

    vi.mocked(upsertServerMembership).mockReturnValue([]);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true,
      json: async () => String(url).includes('/api/login')
        ? { sessionId: 'session', userId: 'new-account-id' }
        : { serverId: 'srv', alias: 'opaque-alias' },
    })));
    await submitCredentials();
    await waitFor(() => expect(upsertServerMembership).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: 'srv', label: 'Private Server' }),
    ));
  });

  it('keeps the invite label after an existing-account challenge', async () => {
    window.history.replaceState({}, '', '/login?server=srv&invite=code#serverLabel=Private%20Server');
    const keys = {
      username: 'firstUser',
      userId: 'existing-account-id',
      privateKey: 'private-key',
      publicKey: 'public-key',
      serverPublicKey: 'server-key',
    };
    vi.mocked(loadStoredKeyMetadataForUser).mockReturnValue({
      ...keys,
      privateKeyEncrypted: 'encrypted-private-key',
    });
    vi.mocked(loadKeysForUserAsync).mockResolvedValue(keys);
    vi.mocked(buildOpaqueUsernameEnvelope).mockResolvedValue({
      usernameHash: 'hash',
      usernameCiphertext: 'ciphertext',
    });
    vi.mocked(verifyPublicLoginChallenge).mockResolvedValue({
      sessionId: 'session',
      userId: 'existing-account-id',
      serverPublicKey: 'server-key',
    });
    vi.mocked(upsertServerMembership).mockReturnValue([]);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true,
      json: async () => String(url).includes('/api/login')
        ? { challenge: 'challenge' }
        : { alias: 'opaque-alias' },
    })));
    await submitCredentials();
    await waitFor(() => expect(upsertServerMembership).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: 'srv', label: 'Private Server' }),
    ));
  });

  it('preserves a new account key before a registration response can be lost', async () => {
    window.history.replaceState({}, '', '/login?server=srv');
    vi.mocked(buildOpaqueUsernameEnvelope).mockResolvedValue({
      usernameHash: 'hash',
      usernameCiphertext: 'ciphertext',
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/api/login')) {
        expect(storeKeys).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: 'new-account-id',
            privateKey: 'private-key',
          }),
          'StrongPassword123!',
        );
        throw new Error('Response lost');
      }
      return {
        ok: true,
        json: async () => ({
          serverId: 'srv',
          usernameNamespace: 'tenant-namespace',
          usernamePolicyVersion: 1,
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    await submitCredentials();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes('/api/login'),
        ),
      ).toBe(true),
    );
    expect(storeKeys).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
