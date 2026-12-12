import { apiPathForServer } from './appPaths';
import { authenticatedFetch } from './authenticatedTransport';
import { countUnicodeCodePoints } from './unicode';
import {
  buildOpaqueUsernameEnvelope,
  fetchServerPublicKey,
  loadKeysAsync,
  signDetachedText,
  type StoredKeys,
  updateStoredSessionForUser,
  verifyPublicLoginChallenge,
} from './gpg';
import { storeIdentityDirectories } from './identityMap';
import {
  upsertServerMembership,
  type ServerMembership,
} from './serverRegistry';
import type { ParsedInviteLink } from './inviteLinks';
import {
  normalizeUsername,
  parseUsernameContext,
  registrationSigningText,
  UsernameClaimError,
} from './usernameIdentity';

export type JoinedServer = {
  membership: ServerMembership;
  sessionId: string;
  username: string;
};

export const joinServerFromInvite = async (
  invite: ParsedInviteLink,
  selectedUsername?: string,
  accountKeys?: StoredKeys,
): Promise<JoinedServer> => {
  const keys = accountKeys || (await loadKeysAsync());
  if (!keys?.username || !keys.userId || !keys.privateKey || !keys.publicKey) {
    throw new Error('Unlock your account before joining a server.');
  }

  const [serverPublicKey, statusResponse] = await Promise.all([
    fetchServerPublicKey(invite.serverId),
    fetch(apiPathForServer('/api/server-status', invite.serverId)),
  ]);
  if (!statusResponse.ok) {
    throw new Error('Unable to reach the server in this invite.');
  }
  const status = parseUsernameContext(await statusResponse.json());
  const displayName = normalizeUsername(selectedUsername ?? keys.username);
  const usernameLength = countUnicodeCodePoints(displayName);

  const opaqueIdentity = await buildOpaqueUsernameEnvelope(
    displayName,
    keys.publicKey,
    status.usernameNamespace,
  );
  const timestamp = Date.now();
  const nonce = crypto.randomUUID();
  const signature = await signDetachedText(
    registrationSigningText(
      status.usernameNamespace,
      keys.userId,
      opaqueIdentity.usernameHash,
      opaqueIdentity.usernameCiphertext,
      timestamp,
      nonce,
      usernameLength,
    ),
    keys.privateKey,
  );
  const registrationResponse = await fetch(
    apiPathForServer('/api/login', status.serverId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: keys.userId,
        usernameHash: opaqueIdentity.usernameHash,
        usernameCiphertext: opaqueIdentity.usernameCiphertext,
        usernameLength,
        publicKey: keys.publicKey,
        inviteCode: invite.inviteCode,
        usernamePolicyVersion: 1,
        timestamp,
        nonce,
        signature,
      }),
    },
  );
  const loginData = (await registrationResponse.json()) as {
    challenge?: string;
    sessionId?: string;
    userId?: string;
    error?: string;
    code?: string;
  };
  if (!registrationResponse.ok || loginData.error) {
    throw new UsernameClaimError(
      loginData.code || '',
      loginData.error || 'Unable to join this server.',
    );
  }

  let sessionId = loginData.sessionId;
  let userId = loginData.userId || keys.userId;
  let authenticatedServerPublicKey = serverPublicKey;

  if (loginData.challenge) {
    const verified = await verifyPublicLoginChallenge({
      userId: keys.userId,
      challenge: loginData.challenge,
      privateKey: keys.privateKey,
      serverPublicKey,
      serverId: status.serverId,
    });
    if (verified.error || !verified.sessionId) {
      throw new Error(verified.error || 'Unable to verify your account.');
    }
    sessionId = verified.sessionId;
    userId = verified.userId || keys.userId;
    authenticatedServerPublicKey = verified.serverPublicKey;
    const claimResponse = await authenticatedFetch(
      apiPathForServer('/api/username-claim', status.serverId),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          sessionId,
          ...opaqueIdentity,
          usernameLength,
          usernamePolicyVersion: 1,
        }),
      },
      { ...keys, sessionId },
    );
    const claim = await claimResponse.json();
    if (!claimResponse.ok || claim.error)
      throw new UsernameClaimError(
        claim.code || '',
        claim.error || 'Unable to update your server username.',
      );
  }

  if (!sessionId) {
    throw new Error('The server did not complete the join handshake.');
  }

  await updateStoredSessionForUser({
    username: keys.username,
    userId,
    sessionId,
    serverPublicKey: authenticatedServerPublicKey,
    serverId: status.serverId,
    makeActive: false,
  });
  const directory = {
    serverId: status.serverId,
    accountUserId: keys.userId,
    userDirectory: { [userId]: displayName },
    currentUserId: userId,
  };
  storeIdentityDirectories(directory);

  const membership: ServerMembership = {
    serverId: status.serverId,
    alias: status.alias?.trim() || invite.serverId,
    label: invite.serverLabel || status.alias?.trim() || invite.serverId,
    username: displayName,
    displayName,
    userId,
  };
  const memberships = upsertServerMembership(membership);
  const storedMembership =
    memberships.find(
      (entry) =>
        entry.serverId === membership.serverId && entry.userId === userId,
    ) || membership;

  return { membership: storedMembership, sessionId, username: displayName };
};
