import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gpgMock = vi.hoisted(() => ({
  attemptAutoRelogin: vi.fn(),
  hasValidStoredKeys: vi.fn(),
  loadKeys: vi.fn(),
  loadKeysAsync: vi.fn(),
  updateStoredSessionForUser: vi.fn(),
  fetchServerPublicKey: vi.fn(),
}));

const identityMapMock = vi.hoisted(() => ({
  storeIdentityDirectories: vi.fn(),
}));

vi.mock('./gpg', () => gpgMock);
vi.mock('./authenticatedTransport', () => ({
  authenticatedFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
vi.mock('./identityMap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./identityMap')>()),
  ...identityMapMock,
}));

import { apiPath } from './appPaths';
import {
  restoreSession,
  revalidateSessionIfStale,
  sessionIdPreview,
} from './homeSession';

describe('homeSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    gpgMock.loadKeysAsync.mockImplementation(async () => ({
      userId: 'user-a',
      ...gpgMock.loadKeys(),
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forces reauth when stored keys are invalid', async () => {
    gpgMock.loadKeys.mockReturnValue({ sessionId: 'session-a' });
    gpgMock.hasValidStoredKeys.mockResolvedValue(false);
    const onForceReauth = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession: vi.fn(),
      onForceReauth,
    });

    expect(onForceReauth).toHaveBeenCalledTimes(1);
  });

  it('restores the session after a successful verification', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'user-a' }),
    }) as any;

    const initializeSession = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth: vi.fn(),
    });

    expect(global.fetch).toHaveBeenCalledWith(apiPath('/api/auth'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-a' }),
    });
    expect(identityMapMock.storeIdentityDirectories).toHaveBeenCalledWith(
      {
        userDirectory: { 'user-a': 'alice' },
        currentUserId: 'user-a',
      },
      expect.any(Object),
    );
    expect(initializeSession).toHaveBeenCalledWith('session-a', 'alice');
  });

  it('falls back to auto relogin when server verification fails', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    gpgMock.attemptAutoRelogin.mockResolvedValue('session-b');
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({}),
    }) as any;

    const initializeSession = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth: vi.fn(),
    });

    expect(gpgMock.attemptAutoRelogin).toHaveBeenCalledTimes(1);
    expect(initializeSession).toHaveBeenCalledWith('session-b', 'alice');
  });

  it('forces reauth when the server response is not ok and auto relogin does not recover', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    gpgMock.attemptAutoRelogin.mockResolvedValue(undefined);
    global.fetch = vi.fn().mockResolvedValue({ ok: false }) as any;
    const onForceReauth = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession: vi.fn(),
      onForceReauth,
    });

    expect(onForceReauth).toHaveBeenCalledTimes(1);
  });

  it('forces reauth when invalid payloads cannot be recovered', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    gpgMock.attemptAutoRelogin.mockResolvedValue(undefined);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: false }),
    }) as any;
    const onForceReauth = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession: vi.fn(),
      onForceReauth,
    });

    expect(onForceReauth).toHaveBeenCalledTimes(1);
  });

  it('falls back to auto relogin from the catch path when verification throws', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    gpgMock.attemptAutoRelogin.mockResolvedValue('session-b');
    global.fetch = vi.fn().mockRejectedValue(new Error('offline')) as any;

    const initializeSession = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth: vi.fn(),
    });

    expect(initializeSession).toHaveBeenCalledWith('session-b', 'alice');
  });

  it('skips initialization when the restore operation is cancelled', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'user-a' }),
    }) as any;

    const initializeSession = vi.fn();
    const onForceReauth = vi.fn();

    await restoreSession({
      isCancelled: () => true,
      initializeSession,
      onForceReauth,
    });

    expect(initializeSession).not.toHaveBeenCalled();
    expect(onForceReauth).not.toHaveBeenCalled();
  });

  it('handles invalid server payloads without crashing', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: false }),
    }) as any;
    gpgMock.attemptAutoRelogin.mockResolvedValue('session-b');

    const initializeSession = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth: vi.fn(),
    });

    expect(initializeSession).toHaveBeenCalledWith('session-b', 'alice');
  });

  it('uses the stored session id when the response has no user id', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true }),
    }) as any;

    const initializeSession = vi.fn();

    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth: vi.fn(),
    });

    expect(initializeSession).toHaveBeenCalledWith('session-a', 'alice');
    expect(identityMapMock.storeIdentityDirectories).toHaveBeenCalled();
  });

  it('uses the selected membership name without changing the unlock label', async () => {
    localStorage.setItem('gpg_user_id', 'user-a');
    localStorage.setItem(
      'chat_server_memberships_v1',
      JSON.stringify([
        {
          serverId: '',
          userId: 'user-a',
          username: 'legacy-name',
          displayName: 'Server Alice',
        },
      ]),
    );
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'unlock-alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'user-a' }),
    });
    const initializeSession = vi.fn();
    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth: vi.fn(),
    });
    expect(initializeSession).toHaveBeenCalledWith('session-a', 'Server Alice');
    expect(gpgMock.updateStoredSessionForUser).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'unlock-alice', userId: 'user-a' }),
    );
  });

  it('does not replace authoritative account identity with a server response', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'session-a',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'other-account' }),
    });
    const initializeSession = vi.fn();
    const onForceReauth = vi.fn();
    await restoreSession({
      isCancelled: () => false,
      initializeSession,
      onForceReauth,
    });
    expect(initializeSession).not.toHaveBeenCalled();
    expect(onForceReauth).toHaveBeenCalledOnce();
  });

  it('only exposes a bounded preview of session IDs', () => {
    expect(sessionIdPreview()).toBe('(none)');
    expect(sessionIdPreview('')).toBe('(none)');
    expect(sessionIdPreview('secret-session-token')).toBe('secr... (20 chars)');
  });

  it('skips fresh foreground verification and rechecks after one minute', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'foreground-session',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'user-a' }),
    });
    const options = {
      isCancelled: () => false,
      initializeSession: vi.fn(),
      onForceReauth: vi.fn(),
    };

    await restoreSession(options);
    await revalidateSessionIfStale(options);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    now.mockReturnValue(160_000);
    await revalidateSessionIfStale(options);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(options.onForceReauth).not.toHaveBeenCalled();
  });

  it('revalidates when the active server changes even for a fresh session', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'tenant-foreground-session',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'user-a' }),
    });
    const options = {
      isCancelled: () => false,
      initializeSession: vi.fn(),
      onForceReauth: vi.fn(),
    };
    const originalUrl = window.location.href;
    try {
      await restoreSession(options);
      window.history.replaceState({}, '', '?server=other');
      await revalidateSessionIfStale(options);
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(global.fetch).toHaveBeenLastCalledWith(
        apiPath('/api/auth'),
        expect.any(Object),
      );
    } finally {
      window.history.replaceState({}, '', originalUrl);
    }
  });

  it('coalesces overlapping foreground checks for the same session', async () => {
    gpgMock.loadKeys.mockReturnValue({
      sessionId: 'concurrent-foreground-session',
      username: 'alice',
    });
    gpgMock.hasValidStoredKeys.mockResolvedValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: 'user-a' }),
    });
    const options = {
      isCancelled: () => false,
      initializeSession: vi.fn(),
      onForceReauth: vi.fn(),
    };
    await Promise.all([
      revalidateSessionIfStale(options),
      revalidateSessionIfStale(options),
    ]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(options.initializeSession).toHaveBeenCalledTimes(1);
  });

  it('does not verify a cancelled foreground request', async () => {
    global.fetch = vi.fn();
    await revalidateSessionIfStale({
      isCancelled: () => true,
      initializeSession: vi.fn(),
      onForceReauth: vi.fn(),
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
