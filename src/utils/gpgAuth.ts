import { apiPath, apiPathForServer, withBasePath } from './appPaths';
import { validateLoginChallenge } from './requestAuth';
import { normalizeUsername, parseUsernameContext, usernameHash } from './usernameIdentity';
import { getUserIdByUsername } from './identityMap';
import * as openpgp from 'openpgp';
import {
  activeServerId,
  clearSession,
  loadKeysAsync,
  updateStoredSessionForUser,
} from './gpgStorage';
import {
  encryptForServer,
  signDetachedText,
} from './gpgCrypto';

export const redirectToLogout = (): void => {
  if (typeof window === 'undefined') return;
  const serverId = activeServerId();
  const logoutPath = withBasePath('/logout/');
  window.location.href = serverId
    ? `${logoutPath}?server=${encodeURIComponent(serverId)}`
    : logoutPath;
};

export const forceReauthToLogin = (): void => {
  if (typeof window === 'undefined') return;
  const loginPath = withBasePath('/login/').replace(/\/+$/, '');
  const currentPath = window.location.pathname.replace(/\/+$/, '');
  const serverId = activeServerId();
  clearSession();
  if (currentPath === loginPath) return;
  window.location.href = serverId
    ? `${withBasePath('/login/')}?server=${encodeURIComponent(serverId)}`
    : withBasePath('/login/');
};

export const fetchServerPublicKey = async (
  serverId?: string,
): Promise<string> => {
  const response = await fetch(
    serverId === undefined
      ? apiPath('/api/server-public-key')
      : apiPathForServer('/api/server-public-key', serverId),
  );
  if (!response.ok) throw new Error('Failed to fetch server public key');
  const data = await response.json();
  return data.publicKey;
};

export const fetchUsernameNamespace = async (
  serverId?: string,
): Promise<string | null> => {
  try {
    const response = await fetch(
      serverId === undefined
        ? apiPath('/api/server-status')
        : apiPathForServer('/api/server-status', serverId),
    );
    if (!response.ok) return null;
    const context = parseUsernameContext(await response.json());
    return context.usernameNamespace;
  } catch {
    return null;
  }
};

export const buildOpaqueUsernameEnvelope = async (
  username: string,
  recipientPublicKey: string,
  usernameNamespace?: string,
): Promise<{ usernameHash: string; usernameCiphertext: string }> => {
  if (!usernameNamespace) {
    throw new Error('Server username namespace is required.');
  }
  const hash = await usernameHash(usernameNamespace, username);
  const usernameCiphertext = await encryptForServer(
    normalizeUsername(username),
    recipientPublicKey,
  );
  return { usernameHash: hash, usernameCiphertext };
};

export const verifyPublicLoginChallenge = async (params: {
  userId: string;
  challenge: string;
  privateKey: string;
  serverPublicKey: string;
  serverId?: string;
}): Promise<{
  sessionId?: string;
  userId: string;
  error?: string;
  serverPublicKey: string;
}> => {
  const path = (route: string) =>
    params.serverId === undefined
      ? apiPath(route)
      : apiPathForServer(route, params.serverId);
  try {
    const statusResponse = await fetch(path('/api/server-status'));
    if (!statusResponse.ok) throw new Error('Unable to verify login server.');
    const status = await statusResponse.json();
    if (typeof status.serverId !== 'string') {
      throw new Error('Missing login server identity.');
    }
    const challenge = validateLoginChallenge(
      params.challenge,
      status.serverId,
      params.userId,
    );
    const signature = await signDetachedText(challenge, params.privateKey);
    const response = await fetch(path('/api/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: params.userId, challenge, signature }),
    });
    const result = await response.json();
    if (
      !response.ok ||
      result.error ||
      result.userId !== params.userId ||
      !result.sessionId
    ) {
      throw new Error(
        result.error || 'Login proof rejected. Please try signing in again.',
      );
    }
    return {
      sessionId: result.sessionId,
      userId: result.userId,
      serverPublicKey: params.serverPublicKey,
    };
  } catch (error) {
    return {
      error: error instanceof Error
        ? error.message
        : 'Login proof failed. Please try again.',
      userId: params.userId,
      serverPublicKey: params.serverPublicKey,
    };
  }
};

let autoReloginInFlight: Promise<string | null> | null = null;

const attemptAutoReloginInternal = async (): Promise<string | null> => {
  try {
    const keys = await loadKeysAsync();
    if (!keys) {
      console.warn('[GPG] No stored keys available for auto-relogin');
      return null;
    }
    console.log('[GPG] Attempting auto-relogin for user:', keys.username);
    // The local identity map must never replace the authoritative stored userId.
    const locallyMappedUserId = getUserIdByUsername(keys.username);
    if (
      keys.userId &&
      locallyMappedUserId &&
      locallyMappedUserId !== keys.userId
    ) {
      console.warn(
        '[GPG] Auto-relogin: local identity map disagrees with stored keys.userId; using keys.userId as authoritative',
        { 'keys.userId': keys.userId, locallyMappedUserId },
      );
    }
    const userId = keys.userId;
    if (!userId) {
      console.warn('[GPG] Auto-relogin requires an authoritative stored userId');
      return null;
    }
    const serverId = activeServerId() || undefined;
    let serverPublicKey = keys.serverPublicKey;
    try {
      serverPublicKey =
        (await fetchServerPublicKey(serverId)) || serverPublicKey;
    } catch {
      // Keep the stored key as a fallback for legacy/offline recovery.
    }
    const usernameNamespace = await fetchUsernameNamespace(serverId);
    if (!usernameNamespace) {
      console.warn(
        '[GPG] Auto-relogin: server did not provide a username namespace; falling back to re-auth',
      );
      return null;
    }
    const opaqueIdentity = await buildOpaqueUsernameEnvelope(
      keys.username,
      serverPublicKey,
      usernameNamespace,
    );
    const loginResponse = await fetch(
      serverId
        ? apiPathForServer('/api/login', serverId)
        : apiPath('/api/login'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          usernameHash: opaqueIdentity.usernameHash,
          usernameCiphertext: opaqueIdentity.usernameCiphertext,
          publicKey: keys.publicKey,
        }),
      },
    );
    if (!loginResponse.ok) {
      console.warn('[GPG] Auto-relogin: initial login request failed');
      return null;
    }
    const loginData = await loginResponse.json();
    if (loginData.error) {
      console.warn(
        '[GPG] Auto-relogin: server returned error:',
        loginData.error,
        { userIdSent: userId },
      );
      return null;
    }
    if (loginData.sessionId && !loginData.challenge) {
      console.log('[GPG] ✓ Auto-relogin successful (new registration)');
      await updateStoredSessionForUser({
        username: keys.username,
        sessionId: loginData.sessionId,
        userId: loginData.userId || userId,
        serverPublicKey,
      });
      return loginData.sessionId;
    }
    if (loginData.challenge) {
      console.log(
        '[GPG] Received challenge, performing challenge-response for auto-relogin',
      );
      try {
        const verifyData = await verifyPublicLoginChallenge({
          userId,
          challenge: loginData.challenge,
          privateKey: keys.privateKey,
          serverPublicKey,
          serverId,
        });
        if (verifyData.error) {
          console.warn(
            '[GPG] Auto-relogin: challenge-response rejected:',
            verifyData.error,
          );
          return null;
        }
        if (verifyData.sessionId) {
          console.log('[GPG] ✓ Auto-relogin successful (challenge-response)');
          await updateStoredSessionForUser({
            username: keys.username,
            serverPublicKey: verifyData.serverPublicKey,
            sessionId: verifyData.sessionId,
            userId: verifyData.userId || userId,
          });
          return verifyData.sessionId;
        }
        console.warn('[GPG] Auto-relogin: no sessionId in challenge-response');
        return null;
      } catch (error) {
        console.error('[GPG] Auto-relogin: failed during challenge-response:', error);
        return null;
      }
    }
    console.warn('[GPG] Auto-relogin: unexpected response from server');
    return null;
  } catch (error) {
    console.error('[GPG] Auto-relogin failed:', error);
    return null;
  }
};

export const attemptAutoRelogin = (): Promise<string | null> => {
  if (autoReloginInFlight) {
    console.log('[GPG] Reusing in-flight auto-relogin attempt');
    return autoReloginInFlight;
  }
  autoReloginInFlight = attemptAutoReloginInternal().finally(() => {
    autoReloginInFlight = null;
  });
  return autoReloginInFlight;
};

export const isValidPrivateKey = async (
  privateKeyArmored: string,
): Promise<boolean> => {
  if (!privateKeyArmored?.trim()) return false;
  try {
    await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
    return true;
  } catch {
    return false;
  }
};

export const hasValidStoredKeys = async (): Promise<boolean> => {
  const keys = await loadKeysAsync();
  if (!keys) return false;
  return isValidPrivateKey(keys.privateKey);
};
