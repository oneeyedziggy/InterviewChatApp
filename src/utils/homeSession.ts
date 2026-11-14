import { apiPath } from '@/utils/appPaths';
import { authenticatedFetch } from './authenticatedTransport';
import {
  attemptAutoRelogin,
  hasValidStoredKeys,
  loadKeysAsync,
  updateStoredSessionForUser,
} from './gpg';
import {
  captureIdentityScope,
  getServerDisplayName,
  storeIdentityDirectories,
} from './identityMap';
import { loadServerMembershipsAsync } from './serverRegistry';

type InitializeSession = (
  sessionIdToVerify: string,
  usernameToSet: string,
) => void;

type RestoreSessionOptions = {
  isCancelled: () => boolean;
  initializeSession: InitializeSession;
  onForceReauth: () => void;
};

const SESSION_REVALIDATION_INTERVAL_MS = 60_000;
let lastVerifiedSession:
  | { authPath: string; sessionId: string; at: number }
  | undefined;
const foregroundVerifications = new Map<string, Promise<void>>();

export const sessionIdPreview = (sessionId?: string): string =>
  sessionId
    ? `${sessionId.slice(0, 4)}... (${sessionId.length} chars)`
    : '(none)';

export const revalidateSessionIfStale = async (
  options: RestoreSessionOptions,
): Promise<void> => {
  const keys = await loadKeysAsync();
  if (options.isCancelled()) return;
  if (
    lastVerifiedSession?.authPath === apiPath('/api/auth') &&
    lastVerifiedSession.sessionId === keys?.sessionId &&
    Date.now() - lastVerifiedSession.at < SESSION_REVALIDATION_INTERVAL_MS
  ) {
    return;
  }
  const verificationKey = JSON.stringify([
    apiPath('/api/auth'),
    keys?.sessionId,
  ]);
  const pendingVerification = foregroundVerifications.get(verificationKey);
  if (pendingVerification) return pendingVerification;
  const foregroundVerification = restoreSession(options);
  foregroundVerifications.set(verificationKey, foregroundVerification);
  try {
    await foregroundVerification;
  } finally {
    foregroundVerifications.delete(verificationKey);
  }
};

export const restoreSession = async ({
  isCancelled,
  initializeSession,
  onForceReauth,
}: RestoreSessionOptions): Promise<void> => {
  const storedKeys = await loadKeysAsync();
  const keysValid = await hasValidStoredKeys();
  const authPath = apiPath('/api/auth');
  const identityScope = {
    ...captureIdentityScope(),
    accountUserId: storedKeys?.userId || '',
  };
  const cancelled = () => isCancelled() || authPath !== apiPath('/api/auth');
  if (cancelled()) return;

  if (!keysValid) {
    onForceReauth();
    return;
  }

  if (!storedKeys?.sessionId) {
    // An unlocked account with no server memberships stays on the home shell
    // so the user can create or join a server.
    const memberships = await loadServerMembershipsAsync();
    if (memberships.length === 0) {
      return;
    }
    onForceReauth();
    return;
  }

  const displayName = getServerDisplayName(storedKeys.username, identityScope);

  try {
    const resp = await authenticatedFetch(
      authPath,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: storedKeys.sessionId }),
      },
      storedKeys,
    );

    if (!resp.ok) {
      console.warn('[Home] /api/auth request failed; attempting auto-relogin');
      const newSessionId = await attemptAutoRelogin();
      if (cancelled()) return;
      if (newSessionId) {
        initializeSession(newSessionId, displayName);
      } else {
        onForceReauth();
      }
      return;
    }

    const data = await resp.json();
    if (!data || !data.valid) {
      console.warn('[Home] Session invalid on server; attempting auto-relogin');
      const newSessionId = await attemptAutoRelogin();
      if (cancelled()) return;
      if (newSessionId) {
        initializeSession(newSessionId, displayName);
      } else {
        console.warn('[Home] Auto-relogin failed; forcing manual re-login');
        onForceReauth();
      }
      return;
    }

    if (!cancelled()) {
      if (
        !storedKeys.userId ||
        (data.userId && data.userId !== storedKeys.userId)
      ) {
        onForceReauth();
        return;
      }
      await updateStoredSessionForUser({
        username: storedKeys.username,
        sessionId: storedKeys.sessionId,
        userId: storedKeys.userId,
        serverPublicKey: storedKeys.serverPublicKey,
        serverId: identityScope.serverId,
      });
      if (cancelled()) return;
      lastVerifiedSession = {
        authPath,
        sessionId: storedKeys.sessionId,
        at: Date.now(),
      };
      storeIdentityDirectories(
        {
          userDirectory: { [storedKeys.userId]: displayName },
          currentUserId: storedKeys.userId,
        },
        identityScope,
      );
      initializeSession(storedKeys.sessionId, displayName);
    }
  } catch (err) {
    console.error('[Home] Failed to verify session with server:', err);
    const newSessionId = await attemptAutoRelogin();
    if (cancelled()) return;
    if (newSessionId) {
      initializeSession(newSessionId, displayName);
    } else {
      onForceReauth();
    }
  }
};
