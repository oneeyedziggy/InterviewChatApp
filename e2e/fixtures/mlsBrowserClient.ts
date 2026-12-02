import { SOCKET_EVENTS } from '../../src/constants';
import { loadKeysAsync } from '../../src/utils/gpg';
import { captureIdentityScope } from '../../src/utils/identityMap';
import { createAccountKeyWrapper } from '../../src/utils/mls/accountKeyWrapper';
import { ensureMlsDevice, runAsMlsDeviceOwner } from '../../src/utils/mls/deviceSession';
import { getOpenPgpFingerprint } from '../../src/utils/mls/deviceManifest';
import { registerDmGroup } from '../../src/utils/mls/groupRegistration';
import { isLeafTrusted, mlsRequest, syncManifests } from '../../src/utils/mls/manifestClient';
import {
  acceptDmWelcome,
  inviteDmDevices,
  loadDmOutbox,
  loadReceivedDmHistory,
  retryPendingDmMessage,
  sendDmMessage,
  syncDmMessages,
  verifyManifestSender,
} from '../../src/utils/mls/messageSession';
import { getMlsMessageSecurityInfo } from '../../src/utils/mls/messageSecurityInfo';
import { buildMlsTimeline } from '../../src/utils/mls/messageTimeline';
import type { Socket } from '../../src/utils/websocketClient';

let input: Parameters<typeof ensureMlsDevice>[0];
let context: Parameters<typeof registerDmGroup>[2];
let publicKeys: Record<string, string>;

export async function initialize(
  roomId: string,
  participants: [string, string],
  keys: Record<string, string>,
  existingDeviceId?: string,
) {
  const account = await loadKeysAsync();
  const socket = (window as Window & { __socket?: Socket }).__socket;
  const serverAudience = captureIdentityScope().serverId;
  if (!account?.userId || !account.privateKey || !socket?.connected ||
      !socket.request || !serverAudience) {
    throw new Error('Authenticated browser session is unavailable');
  }
  const deviceKey = `mls-device-id-v1:${JSON.stringify([serverAudience, account.userId])}`;
  const previousDeviceId = localStorage.getItem(deviceKey);
  localStorage.setItem(deviceKey, existingDeviceId ?? `test-${crypto.randomUUID()}`);
  const request = socket.request.bind(socket);
  input = {
    serverAudience,
    userId: account.userId,
    device: {
      privateKey: account.privateKey,
      identity: {
        publicKey: account.publicKey,
        fingerprint: await getOpenPgpFingerprint(account.publicKey),
      },
    },
    wrapper: createAccountKeyWrapper({
      privateKeyArmored: account.privateKey,
      publicKeyArmored: account.publicKey,
    }),
    request,
  };
  context = { serverAudience, roomId, participants };
  publicKeys = keys;
  const result = await ensureMlsDevice(input);
  if (!result.acquired) throw new Error('Could not acquire test MLS device');
  return { deviceId: result.deviceId, previousDeviceId, serverAudience, userId: account.userId };
}

async function syncTrust() {
  const statuses = await syncManifests({
    request: input.request,
    serverAudience: input.serverAudience,
    userIds: context.participants,
    getIdentity: async (id) => {
      const publicKey = publicKeys[id];
      return publicKey
        ? { publicKey, fingerprint: await getOpenPgpFingerprint(publicKey) }
        : null;
    },
  });
  for (const id of context.participants) {
    if (statuses.get(id)?.status !== 'trusted') {
      throw new Error(`Untrusted manifest: ${id}`);
    }
  }
}

async function owned<T>(operation: Parameters<typeof runAsMlsDeviceOwner<T>>[1]) {
  const result = await runAsMlsDeviceOwner(input, operation);
  if (!result.acquired) throw new Error('Could not acquire test MLS device');
  return result.value;
}

export async function createGroup() {
  await syncTrust();
  return owned((session) => registerDmGroup(session, input.request, context));
}

export async function invite(userId: string) {
  await syncTrust();
  return owned((session) => inviteDmDevices(session, input.request, context, userId));
}

export async function acceptWelcome() {
  await syncTrust();
  return owned(async (session) => {
    const response = await mlsRequest(input.request, SOCKET_EVENTS.CLIENT_MLS_FETCH_WELCOMES, {
      deviceId: session.deviceId,
    });
    if (!Array.isArray(response.welcomes)) throw new Error('Missing welcomes');
    const welcome = response.welcomes.find((item) => item.roomId === context.roomId);
    if (!welcome) throw new Error('No matching welcome');
    return acceptDmWelcome(session, input.request, context, welcome, verifyManifestSender);
  });
}

export async function send(body: string) {
  await syncTrust();
  return owned((session) => sendDmMessage(session, input.request, context, body));
}

export async function sendWhenOffline(body: string) {
  await syncTrust();
  return owned(async (session) => {
    const before = await loadDmOutbox(session, context);
    const offline = new Promise<void>((resolve) =>
      window.addEventListener('offline', () => resolve(), { once: true }),
    );
    document.documentElement.dataset.mlsTestOwnerReady = 'true';
    await offline;
    let error = '';
    try {
      await sendDmMessage(session, input.request, context, body);
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      error = cause.message;
    }
    const after = await loadDmOutbox(session, context);
    delete document.documentElement.dataset.mlsTestOwnerReady;
    return { error, before: before.length, after: after.length };
  });
}

export async function checkRevokedSend(peerUserId: string, peerDeviceId: string) {
  await syncTrust();
  return owned(async (session) => {
    const key = `mls-manifest-state-v1:${JSON.stringify([context.serverAudience, peerUserId])}`;
    const saved = localStorage.getItem(key);
    if (!saved) throw new Error('Missing test peer manifest');
    const manifest = JSON.parse(saved);
    const device = manifest.manifest.devices.find(
      (item: { deviceId: string }) => item.deviceId === peerDeviceId,
    );
    if (!device) throw new Error('Missing test peer device');
    device.status = 'revoked';
    const revoke = () => localStorage.setItem(key, JSON.stringify(manifest));
    let sendError = '';
    revoke();
    try {
      await sendDmMessage(session, input.request, context, 'revoked fresh send');
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      sendError = error.message;
    } finally {
      localStorage.setItem(key, saved);
    }

    const failingRequest: typeof input.request = async (event, payload, options) => {
      if (event === SOCKET_EVENTS.CLIENT_MLS_SEND) throw new Error('Simulated transport failure');
      return input.request(event, payload, options);
    };
    try {
      await sendDmMessage(session, failingRequest, context, 'revoked retry');
      throw new Error('The simulated send unexpectedly succeeded');
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'Simulated transport failure') throw error;
    }
    const pending = (await loadDmOutbox(session, context)).find(
      (message) => message.body === 'revoked retry' && message.status === 'failed',
    );
    if (!pending) throw new Error('Missing failed test message');
    let retryError = '';
    revoke();
    try {
      await retryPendingDmMessage(session, input.request, context, pending.messageId);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      retryError = error.message;
    } finally {
      localStorage.setItem(key, saved);
    }
    if (retryError) {
      await retryPendingDmMessage(session, input.request, context, pending.messageId);
    }
    return { sendError, retryError };
  });
}

export async function sync(expectedAddedUser?: string, expectedAddedDevice?: string) {
  await syncTrust();
  return owned(async (session) => {
    await syncDmMessages(
      session, input.request, context, verifyManifestSender,
      expectedAddedUser
        ? async ({ sender, summary }) => {
            if (sender.userId !== expectedAddedUser || typeof summary !== 'object' ||
                summary === null || Array.isArray(summary)) return false;
            const commit = summary as Record<string, unknown>;
            if (!Array.isArray(commit.added) || commit.added.length !== 1 ||
                !Array.isArray(commit.removed) || commit.removed.length !== 0 ||
                !Array.isArray(commit.updated) || commit.updated.length !== 1 ||
                commit.committerLeaf !== sender.senderLeaf ||
                commit.selfRemoved !== false) return false;
            const updated = commit.updated[0];
            if (typeof updated !== 'object' || updated === null ||
                updated.leaf !== sender.senderLeaf ||
                typeof updated.identity !== 'string' ||
                typeof updated.signatureKey !== 'string') return false;
            const updatedIdentity: unknown = JSON.parse(updated.identity);
            if (typeof updatedIdentity !== 'object' || updatedIdentity === null ||
                !('userId' in updatedIdentity) || !('deviceId' in updatedIdentity) ||
                updatedIdentity.userId !== sender.userId ||
                updatedIdentity.deviceId !== sender.deviceId ||
                updated.signatureKey !== Array.from(sender.signatureKey, (byte) =>
                  byte.toString(16).padStart(2, '0')).join('')) return false;
            const added = commit.added[0];
            if (typeof added !== 'object' || added === null ||
                typeof added.identity !== 'string' ||
                typeof added.signatureKey !== 'string' ||
                !/^[0-9a-f]{64}$/.test(added.signatureKey)) return false;
            const identity: unknown = JSON.parse(added.identity);
            if (typeof identity !== 'object' || identity === null ||
                !('userId' in identity) || !('deviceId' in identity) ||
                identity.userId !== expectedAddedUser ||
                typeof identity.deviceId !== 'string' ||
                identity.deviceId !== expectedAddedDevice) return false;
            const bytes = Uint8Array.from(
              added.signatureKey.match(/../g) ?? [],
              (byte: string) => Number.parseInt(byte, 16),
            );
            return isLeafTrusted(context.serverAudience, {
              userId: expectedAddedUser,
              deviceId: identity.deviceId,
              signatureKey: btoa(String.fromCharCode(...bytes)),
            });
          }
        : undefined,
    );
    return loadReceivedDmHistory(session, context);
  });
}

export async function timeline(groupId: string) {
  return owned(async (session) => {
    const history = await loadReceivedDmHistory(session, context);
    const outgoing = await loadDmOutbox(session, context);
    return {
      items: buildMlsTimeline({ ...history, outgoing }),
      security: history.messages.map((message) =>
        getMlsMessageSecurityInfo(groupId, message, history.gaps),
      ),
    };
  });
}
