import { withBasePath } from '@/utils/appPaths';
import {
  buildOpaqueUsernameEnvelope,
  loadKeysAsync,
  signDetachedText,
  updateStoredSessionForUser,
} from './gpg';
import { upsertServerMembership } from './serverRegistry';
import { requireValidNameLength } from './nameValidation';
import { countUnicodeCodePoints } from './unicode';
import { normalizeUsername, serverCreationSigningText } from './usernameIdentity';

export type CreatedServer = {
  serverId: string;
  alias: string;
  label: string;
  username: string;
  userId: string;
  sessionId: string;
};

export class ServerCreationError extends Error {}

/**
 * Provisions a new tenant with a single-use, public-key-bound capability and
 * records it in the local encrypted server registry.
 */
export const createServerForCurrentUser = async (
  requestedLabel: string,
): Promise<CreatedServer> => {
  requireValidNameLength(requestedLabel, 'Server name');
  const keys = await loadKeysAsync();
  if (!keys?.privateKey || !keys.publicKey || !keys.userId) {
    throw new ServerCreationError(
      'Unlock your account before creating a server.',
    );
  }

  const capabilityResponse = await fetch(
    withBasePath('/api/server-creation-capability'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicKey: keys.publicKey }),
    },
  );
  const capabilityData = (await capabilityResponse.json()) as {
    capability?: string;
    serverPublicKey?: string;
    usernameNamespace?: string;
    usernamePolicyVersion?: number;
  };
  if (
    !capabilityResponse.ok ||
    !capabilityData.capability ||
    !capabilityData.serverPublicKey ||
    !capabilityData.usernameNamespace ||
    capabilityData.usernamePolicyVersion !== 1
  ) {
    throw new ServerCreationError(
      'Failed to obtain a server creation capability.',
    );
  }

  const userId = keys.userId;
  const usernameLength = countUnicodeCodePoints(normalizeUsername(keys.username));
  const serverNameLength = countUnicodeCodePoints(requestedLabel.trim());
  const opaqueIdentity = await buildOpaqueUsernameEnvelope(
    keys.username,
    capabilityData.serverPublicKey,
    capabilityData.usernameNamespace,
  );
  const signature = await signDetachedText(
    serverCreationSigningText(
      capabilityData.capability,
      userId,
      opaqueIdentity.usernameHash,
      opaqueIdentity.usernameCiphertext,
      capabilityData.usernamePolicyVersion,
      usernameLength,
      serverNameLength,
    ),
    keys.privateKey,
  );

  const response = await fetch(withBasePath('/api/servers'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      capability: capabilityData.capability,
      publicKey: keys.publicKey,
      signature,
      userId,
      usernameHash: opaqueIdentity.usernameHash,
      usernameCiphertext: opaqueIdentity.usernameCiphertext,
      usernamePolicyVersion: capabilityData.usernamePolicyVersion,
      usernameLength,
      serverNameLength,
    }),
  });
  const data = (await response.json()) as {
    serverId?: string;
    alias?: string;
    sessionId?: string;
    serverPublicKey?: string;
    userId?: string;
    error?: string;
  };
  if (
    !response.ok ||
    !data.serverId ||
    !data.sessionId ||
    !data.serverPublicKey ||
    (data.userId && data.userId !== userId)
  ) {
    throw new ServerCreationError(data.error || 'Failed to create the server.');
  }

  await updateStoredSessionForUser({
    username: keys.username,
    sessionId: data.sessionId,
    userId: data.userId || userId,
    serverPublicKey: data.serverPublicKey,
    serverId: data.serverId,
  });

  const label = requestedLabel.trim() || data.alias || data.serverId;
  upsertServerMembership({
    serverId: data.serverId,
    label,
    alias: data.alias,
    username: keys.username,
    displayName: keys.username,
    userId: data.userId || userId,
  });

  return {
    serverId: data.serverId,
    alias: data.alias || data.serverId,
    label,
    username: keys.username,
    userId: data.userId || userId,
    sessionId: data.sessionId,
  };
};
