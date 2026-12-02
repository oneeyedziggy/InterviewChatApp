import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import typescript from 'typescript';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '..', '..', '..');
const compile = async (file) =>
  typescript
    .transpileModule(await readFile(file, 'utf8'), {
      compilerOptions: {
        module: typescript.ModuleKind.ES2022,
        target: typescript.ScriptTarget.ES2022,
      },
    })
    .outputText;

const files = {};
const addTypeScript = async (url, file) => {
  let body = await compile(file);
  if (file.endsWith(`${path.sep}wasm.ts`)) {
    body = body.replaceAll(
      'process.env.NEXT_PUBLIC_BASE_PATH',
      JSON.stringify('/chatApp'),
    );
  }
  files[url] = { type: 'text/javascript', body };
};

await addTypeScript(
  '/src/utils/mls/deviceSession.js',
  path.join(directory, 'deviceSession.ts'),
);
await addTypeScript(
  '/src/utils/mls/groupRegistration.js',
  path.join(directory, 'groupRegistration.ts'),
);
await addTypeScript(
  '/src/utils/mls/groupRegistration',
  path.join(directory, 'groupRegistration.ts'),
);
await addTypeScript(
  '/src/utils/mls/messageSession.js',
  path.join(directory, 'messageSession.ts'),
);
await addTypeScript(
  '/src/utils/mls/messageSecurityInfo.js',
  path.join(directory, 'messageSecurityInfo.ts'),
);
await addTypeScript(
  '/src/utils/mls/seenVector',
  path.join(directory, 'seenVector.ts'),
);
await addTypeScript(
  '/src/utils/mls/deviceSession',
  path.join(directory, 'deviceSession.ts'),
);
await addTypeScript(
  '/src/utils/mls/manifestClient',
  path.join(directory, 'manifestClient.ts'),
);
await addTypeScript(
  '/src/utils/mls/errors',
  path.join(directory, 'errors.ts'),
);
await addTypeScript(
  '/src/utils/mls/deviceManifest',
  path.join(directory, 'deviceManifest.ts'),
);
await addTypeScript(
  '/src/utils/mls/trustState',
  path.join(directory, 'trustState.ts'),
);
await addTypeScript(
  '/src/utils/mls/stateStore',
  path.join(directory, 'stateStore.ts'),
);
await addTypeScript(
  '/src/utils/mls/owner',
  path.join(directory, 'owner.ts'),
);
await addTypeScript(
  '/src/utils/mls/wasm',
  path.join(directory, 'wasm.ts'),
);
await addTypeScript(
  '/src/utils/crypto/base64',
  path.join(directory, '..', 'crypto', 'base64.ts'),
);
await addTypeScript(
  '/src/utils/crypto/sha256',
  path.join(directory, '..', 'crypto', 'sha256.ts'),
);
await addTypeScript(
  '/src/constants',
  path.join(root, 'src', 'constants', 'index.ts'),
);
files['/chatApp/mls-wasm/chat_mls_wasm.js'] = {
  type: 'text/javascript',
  body: await readFile(
    path.join(root, 'public', 'mls-wasm', 'chat_mls_wasm.js'),
    'utf8',
  ),
};
files['/chatApp/mls-wasm/chat_mls_wasm_bg.wasm'] = {
  type: 'application/wasm',
  body: await readFile(
    path.join(root, 'public', 'mls-wasm', 'chat_mls_wasm_bg.wasm'),
  ),
};

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  await context.route('http://localhost/**', async (route) => {
    const requestPath = new URL(route.request().url()).pathname;
    if (requestPath === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    } else if (Object.hasOwn(files, requestPath)) {
      const { type, body } = files[requestPath];
      await route.fulfill({ contentType: type, body });
    } else {
      console.error(`Unhandled MLS browser test request: ${requestPath}`);
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });
  const page = await context.newPage();
  await page.goto('http://localhost/');

  const result = await page.evaluate(async () => {
    const { getMlsMessageSecurityInfo } = await import('/src/utils/mls/messageSecurityInfo.js');
    const { ensureMlsDevice, replenishMlsKeyPackages, runAsMlsDeviceOwner, saveMlsStateChanges } = await import(
      '/src/utils/mls/deviceSession.js'
    );
    const encoder = new TextEncoder();
    const server = {
      lease: 0,
      uploads: [],
      attempts: [],
      failNextUpload: false,
      supportsCapabilities: true,
      supportsDurableRefs: true,
      supportsCommitRefs: true,
      supportsTargetedClaims: true,
      packages: new Map(),
      packageRefs: new Map(),
      groups: new Map(),
      lostGroupResponses: 0,
      attemptedGroupIds: [],
      sends: [],
      sendFailures: 0,
      staleNextSend: false,
      sendSeq: 0,
      logs: new Map(),
      request: async (event, payload, options) => {
        const ok = (result = {}) => ({
          outcome: { success: true, code: 'ok' },
          result: { action: event, success: true, ...result },
        });
        if (event === 'clientMlsGetManifests') {
          return ok({ manifests: Object.fromEntries(
            (payload.userIds ?? []).map((userId) => [userId, []]),
          ) });
        }
        if (event === 'clientMlsAcquireLease') {
          server.lease += 1;
          return ok({
            deviceId: payload.deviceId,
            lease: server.lease,
            ...(server.supportsCapabilities
              ? {
                  keyPackageCapabilityVersion: 2,
                  compatibleKeyPackages: server.packages.get(payload.deviceId)?.size ?? 0,
                  ...(server.supportsDurableRefs ? { durableMessageRefsVersion: 1 } : {}),
                  ...(server.supportsCommitRefs ? { durableCommitRefsVersion: 1 } : {}),
                  ...(server.supportsTargetedClaims ? { targetedKeyPackageClaimsVersion: 1 } : {}),
                }
              : {}),
          });
        }
        if (event === 'clientMlsKeyPackageInventory') {
          if (payload.lease !== server.lease) {
            return { outcome: { success: false, code: 'lease_superseded' } };
          }
          return ok({
            deviceId: payload.deviceId,
            keyPackageCapabilityVersion: 2,
            compatibleKeyPackages: server.packages.get(payload.deviceId)?.size ?? 0,
          });
        }
        if (event === 'clientMlsUploadKeyPackages') {
          server.attempts.push([...payload.keyPackages]);
          if (server.failNextUpload) {
            server.failNextUpload = false;
            return {
              outcome: { success: false, code: 'persistence_failed', message: 'Simulated upload failure' },
              result: {
                action: event,
                success: false,
                code: 'persistence_failed',
                message: 'Simulated upload failure',
              },
            };
          }
          server.uploads.push([...payload.keyPackages]);
          const available = server.packages.get(payload.deviceId) ?? new Set();
          const refs = server.packageRefs.get(payload.deviceId) ?? new Set();
          for (const keyPackage of payload.keyPackages) {
            if (!refs.has(keyPackage)) available.add(keyPackage);
            refs.add(keyPackage);
          }
          server.packages.set(payload.deviceId, available);
          server.packageRefs.set(payload.deviceId, refs);
          return ok({
            available: payload.keyPackages.length,
            capabilityVersion: payload.capabilityVersion,
          });
        }
        if (event === 'clientMlsCreateGroup') {
          server.attemptedGroupIds.push(payload.groupId);
          const existing = server.groups.get(payload.roomId);
          if (existing && existing.groupId !== payload.groupId) {
            return {
              outcome: { success: false, code: 'group_exists' },
              result: {
                action: event, success: false, code: 'group_exists',
                roomId: payload.roomId, ...existing,
              },
            };
          }
          const group = existing ?? { groupId: payload.groupId, currentEpoch: 0 };
          server.groups.set(payload.roomId, group);
          if (server.lostGroupResponses > 0) {
            server.lostGroupResponses -= 1;
            throw new Error('Simulated lost group response');
          }
          return ok({ roomId: payload.roomId, ...group });
        }
        if (event === 'clientMlsSend') {
          server.sends.push({ payload: { ...payload }, operationId: options?.operationId });
          if (server.sendFailures > 0) {
            server.sendFailures -= 1;
            throw new Error('Simulated lost message response');
          }
          const registeredGroup = [...server.groups.values()].find(
            (group) => group.groupId === payload.groupId,
          );
          if (server.staleNextSend) {
            server.staleNextSend = false;
            if (registeredGroup) registeredGroup.currentEpoch = payload.epoch + 1;
            return {
              outcome: { success: false, code: 'stale_epoch', message: 'Group epoch changed' },
              result: {
                action: event,
                success: false,
                code: 'stale_epoch',
                message: 'Group epoch changed',
                currentEpoch: payload.epoch + 1,
              },
            };
          }
          if (registeredGroup && registeredGroup.currentEpoch !== payload.epoch) {
            return {
              outcome: { success: false, code: 'stale_epoch', message: 'Group epoch changed' },
              result: {
                action: event,
                success: false,
                code: 'stale_epoch',
                message: 'Group epoch changed',
                currentEpoch: registeredGroup.currentEpoch,
              },
            };
          }
          const serverSeq = ++server.sendSeq;
          const entries = server.logs.get(payload.groupId) ?? [];
          entries.push({
            serverSeq,
            epoch: payload.epoch,
            kind: 'app',
            senderUserId: 'alice',
            senderDeviceId: payload.deviceId,
            payload: payload.payload,
          });
          server.logs.set(payload.groupId, entries);
          return ok({
            groupId: payload.groupId,
            serverSeq,
            epoch: payload.epoch,
          });
        }
        if (event === 'clientMlsFetch') {
          const entries = (server.logs.get(payload.groupId) ?? []).filter(
            (entry) => entry.serverSeq > payload.afterSeq,
          );
          const all = server.logs.get(payload.groupId) ?? [];
          return ok({
            groupId: payload.groupId,
            entries,
            firstSeq: all[0]?.serverSeq ?? server.sendSeq + 1,
            lastSeq: all[all.length - 1]?.serverSeq ?? server.sendSeq,
            hasMore: false,
          });
        }
        if (event === 'clientMlsAck') {
          return ok({ groupId: payload.groupId, deliveredSeq: payload.seq });
        }
        throw new Error(`Unexpected MLS request: ${event}`);
      },
    };
    const wrapper = {
      wrap: async (raw) =>
        btoa(String.fromCharCode(...new Uint8Array(raw))),
      unwrap: async (wrapped) =>
        Uint8Array.from(atob(wrapped), (character) => character.charCodeAt(0)),
    };
    const published = [];
    const publishDevice = async (details) => {
      published.push(details.mlsSignatureKey);
    };
    const baseInput = (userId) => ({
      serverAudience: 'server-1',
      userId,
      device: {
        privateKey: 'private-key',
        identity: {
          publicKey: 'public-key',
          fingerprint: 'A'.repeat(40),
        },
      },
      wrapper,
      request: server.request,
      publishDevice,
    });

    const [first, simultaneous] = await Promise.all([
      ensureMlsDevice(baseInput('alice')),
      ensureMlsDevice(baseInput('alice')),
    ]);
    const initial = first.acquired ? first : simultaneous;
    const firstUploads = server.uploads.length;
    const restarted = await ensureMlsDevice(baseInput('alice'));
    const sameDeviceKey =
      initial.acquired &&
      restarted.acquired &&
      published[0] === published[1];

    server.failNextUpload = true;
    let firstUploadFailed = false;
    try {
      await ensureMlsDevice(baseInput('bob'));
    } catch (error) {
      firstUploadFailed =
        error instanceof Error &&
        error.message.includes('Simulated upload failure');
    }
    const packagesBeforeRetry = server.uploads.length;
    const retry = await ensureMlsDevice(baseInput('bob'));
    localStorage.setItem(
      'mls-device-id-v1:["server-1","charlie"]',
      'known-device',
    );
    localStorage.setItem(
      'mls-manifest-state-v1:["server-1","charlie"]',
      JSON.stringify({
        sequence: 1,
        hash: 'a'.repeat(64),
        manifest: {
          devices: [{ deviceId: 'known-device', status: 'active' }],
        },
      }),
    );
    const publishesBeforeMissingStateCheck = published.length;
    let missingStateRejected = false;
    try {
      await ensureMlsDevice(baseInput('charlie'));
    } catch (error) {
      missingStateRejected =
        error instanceof Error &&
        error.message.includes('registered device') &&
        error.message.includes('state');
    }
    const aliceId = localStorage.getItem(
      'mls-device-id-v1:["server-1","alice"]',
    );
    const bobId = localStorage.getItem(
      'mls-device-id-v1:["server-1","bob"]',
    );
    const basePathAssetLoaded = performance
      .getEntriesByType('resource')
      .some((entry) => entry.name.includes('/chatApp/mls-wasm/chat_mls_wasm.js'));
    const missingStateDidNotPublish =
      published.length === publishesBeforeMissingStateCheck;
    const totalUploads = server.uploads.length;
    const retryPackageBatchMatches =
      server.attempts.length === 3 &&
      server.attempts[1].length === 20 &&
      server.attempts[1].every(
        (item, index) => item === server.attempts[2][index],
      );

    const { mlsStateDbName, openMlsStateStore, writeMlsMetadata } = await import(
      '/src/utils/mls/stateStore'
    );
    const name = await mlsStateDbName({
      serverAudience: 'server-1', userId: 'alice', deviceId: aliceId,
    });
    const legacyStore = await openMlsStateStore({ name, wrapper });
    await legacyStore.commit([], (transaction) => {
      writeMlsMetadata(transaction, 'keypackage-seeded-v2', null);
      writeMlsMetadata(transaction, 'keypackage-seeded-v1', '1');
      writeMlsMetadata(transaction, 'keypackage-batch-v1', JSON.stringify({
        version: 1, deviceId: aliceId, packages: server.uploads[0],
      }));
    });
    legacyStore.close();
    server.packages.delete(aliceId);
    const uploadsBeforeMigration = server.uploads.length;
    const migrated = await ensureMlsDevice(baseInput('alice'));
    const migrationUploaded = server.uploads.length === uploadsBeforeMigration + 1;
    const migrationPreservedIdentity = published[published.length - 1] === published[0];
    const inspectStore = await openMlsStateStore({ name, wrapper });
    const preservedLegacyBatch = await inspectStore.getMetadata('keypackage-batch-v1');
    inspectStore.close();
    const packages = server.packages.get(aliceId);
    for (const value of [...packages].slice(0, 10)) packages.delete(value);
    const uploadsBeforeThreshold = server.uploads.length;
    await ensureMlsDevice(baseInput('alice'));
    const noRefillAtThreshold = server.uploads.length === uploadsBeforeThreshold;
    for (const value of [...packages].slice(0, 5)) packages.delete(value);
    const uploadsBeforeRefill = server.uploads.length;
    await ensureMlsDevice(baseInput('alice'));
    const refillCount = server.uploads[uploadsBeforeRefill]?.length;
    await ensureMlsDevice(baseInput('alice'));
    const refillOnlyOnce = server.uploads.length === uploadsBeforeRefill + 1;
    let liveNoRefillAtThreshold = false;
    let liveUploadFailure = false;
    let liveRetrySameBatch = false;
    let liveLeaseStable = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const currentPackages = server.packages.get(aliceId);
      for (const value of [...currentPackages].slice(0, 10)) currentPackages.delete(value);
      const before = server.uploads.length;
      const lease = server.lease;
      await replenishMlsKeyPackages(owned, server.request);
      liveNoRefillAtThreshold = server.uploads.length === before;
      for (const value of [...currentPackages].slice(0, 5)) currentPackages.delete(value);
      server.failNextUpload = true;
      try {
        await replenishMlsKeyPackages(owned, server.request);
      } catch (error) {
        liveUploadFailure = error instanceof Error && error.message.includes('Simulated upload failure');
      }
      const failedBatch = server.attempts.at(-1);
      await replenishMlsKeyPackages(owned, server.request);
      const retriedBatch = server.attempts.at(-1);
      liveRetrySameBatch = failedBatch.length === 15 &&
        failedBatch.every((item, index) => item === retriedBatch[index]);
      liveLeaseStable = server.lease === lease && owned.lease === lease;
    });
    let liveFailedSaveReported = false;
    let liveFailedSessionRejected = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const currentPackages = server.packages.get(aliceId);
      for (const value of [...currentPackages].slice(0, 15)) currentPackages.delete(value);
      try {
        await replenishMlsKeyPackages({
          ...owned,
          store: {
            ...owned.store,
            commit: async () => { throw new Error('Simulated KeyPackage save failure'); },
          },
        }, server.request);
      } catch (error) {
        liveFailedSaveReported = error instanceof Error && error.message === 'Simulated KeyPackage save failure';
      }
      try {
        await replenishMlsKeyPackages(owned, server.request);
      } catch (error) {
        liveFailedSessionRejected = error instanceof Error && error.message.includes('must be restored');
      }
    });
    await ensureMlsDevice(baseInput('alice'));
    let lostUploadReported = false;
    let consumedPackageStayedConsumed = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const currentPackages = server.packages.get(aliceId);
      for (const value of [...currentPackages].slice(0, 15)) currentPackages.delete(value);
      let lostReplies = 2;
      let consumed;
      const lostReplyRequest = async (event, payload, options) => {
        const response = await server.request(event, payload, options);
        if (event === 'clientMlsUploadKeyPackages' && lostReplies > 0) {
          if (!consumed) {
            consumed = payload.keyPackages[0];
            currentPackages.delete(consumed);
          }
          lostReplies -= 1;
          throw new Error('Simulated lost KeyPackage upload response');
        }
        return response;
      };
      try {
        await replenishMlsKeyPackages(owned, lostReplyRequest);
      } catch (error) {
        lostUploadReported = error instanceof Error && error.message.includes('lost KeyPackage upload');
      }
      await replenishMlsKeyPackages(owned, server.request);
      consumedPackageStayedConsumed = !currentPackages.has(consumed) && currentPackages.size === 19;
    });

    server.supportsCapabilities = false;
    const attemptsBeforeOldServer = server.attempts.length;
    let oldServerRejected = false;
    try {
      await ensureMlsDevice(baseInput('dave'));
    } catch (error) {
      oldServerRejected =
        error instanceof Error && error.message.includes('does not support');
    }
    const oldServerDidNotUpload = server.attempts.length === attemptsBeforeOldServer;
    server.supportsCapabilities = true;
    const retryAfterServerUpgrade = await ensureMlsDevice(baseInput('dave'));
    let releaseSession;
    let signalReady;
    const ready = new Promise((resolve) => { signalReady = resolve; });
    const released = new Promise((resolve) => { releaseSession = resolve; });
    const session = runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const stateEntries = await owned.store.load();
      const keyLength = owned.identity.signature_public_key().length;
      signalReady();
      await released;
      return { stateEntries: stateEntries.length, keyLength };
    });
    await ready;
    const whileOwned = await ensureMlsDevice(baseInput('alice'));
    releaseSession();
    const heldSession = await session;
    const afterRelease = await ensureMlsDevice(baseInput('alice'));
    let callbackFailureReported = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), async () => {
        throw new Error('test session failure');
      });
    } catch (error) {
      callbackFailureReported =
        error instanceof Error && error.message === 'test session failure';
    }
    const afterFailure = await ensureMlsDevice(baseInput('alice'));
    const { registerDmGroup } = await import('/src/utils/mls/groupRegistration.js');
    const {
      acceptDmWelcome,
      cancelRejectedDmInvitation,
      inviteDmDevices,
      loadDmOutbox,
      loadReceivedDmHistory,
      retryDmInvitation,
      retryPendingDmMessage,
      retryStaleDmMessage,
      sendDmMessage,
      syncDmMessages,
      verifyManifestSender,
    } = await import('/src/utils/mls/messageSession.js');
    const groupContext = {
      serverAudience: 'server-1',
      roomId: 'authoritative-room',
      participants: ['alice', 'bob'],
    };
    server.lostGroupResponses = 2;
    let lostGroupResponse = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
        registerDmGroup(owned, server.request, groupContext),
      );
    } catch (error) {
      lostGroupResponse =
        error instanceof Error && error.message === 'Simulated lost group response';
    }
    const registration = await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
      registerDmGroup(owned, server.request, groupContext),
    );
    const sameGroupRetried = server.attemptedGroupIds.length === 3 &&
      server.attemptedGroupIds.every((id) => id === server.attemptedGroupIds[0]);
    const competingRegistration = await runAsMlsDeviceOwner(baseInput('bob'), (owned) =>
      registerDmGroup(owned, server.request, groupContext),
    );
    let wrongGroupContextRejected = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
        registerDmGroup(owned, server.request, {
          ...groupContext, participants: ['alice', 'mallory'],
        }),
      );
    } catch (error) {
      wrongGroupContextRejected =
        error instanceof Error && error.message.includes('does not match');
    }
    server.groups.get(groupContext.roomId).currentEpoch = 1;
    const catchingUp = await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
      registerDmGroup(owned, server.request, groupContext),
    );
    const encodedGroup = registration.value.groupId.replace(/-/g, '+').replace(/_/g, '/') + '=';
    const groupBytes = Uint8Array.from(atob(encodedGroup), (char) => char.charCodeAt(0));
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const update = owned.identity.self_update(groupBytes);
      update.free();
      owned.identity.merge_pending_commit(groupBytes);
      await saveMlsStateChanges(owned.store, owned.identity);
    });
    server.groups.get(groupContext.roomId).currentEpoch = 0;
    let serverRollbackRejected = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
        registerDmGroup(owned, server.request, groupContext),
      );
    } catch (error) {
      serverRollbackRejected =
        error instanceof Error && error.message.includes('moved backwards');
    }
    const attemptsBeforeFailedSave = server.attemptedGroupIds.length;
    let failedSaveReported = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
        registerDmGroup({
          ...owned,
          store: {
            ...owned.store,
            commit: async () => { throw new Error('Simulated state save failure'); },
          },
        }, server.request, { ...groupContext, roomId: 'failed-save-room' }),
      );
    } catch (error) {
      failedSaveReported =
        error instanceof Error && error.message === 'Simulated state save failure';
    }
    const failedSaveDidNotRegister =
      server.attemptedGroupIds.length === attemptsBeforeFailedSave;
    const recoveredFromFailedSave = await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
      registerDmGroup(owned, server.request, { ...groupContext, roomId: 'failed-save-room' }),
    );
    const installMockManifest = (userId, owned) => {
      const mlsSignatureKey = btoa(
        String.fromCharCode(...owned.identity.signature_public_key()),
      );
      localStorage.setItem(
        `mls-manifest-state-v1:${JSON.stringify(['server-1', userId])}`,
        JSON.stringify({
          sequence: 1,
          hash: 'a'.repeat(64),
          identityFingerprint: 'A'.repeat(40),
          manifest: {
            devices: [{ deviceId: owned.deviceId, status: 'active', mlsSignatureKey }],
          },
        }),
      );
    };
    for (const userId of ['alice', 'bob']) {
      await runAsMlsDeviceOwner(baseInput(userId), async (owned) => {
        installMockManifest(userId, owned);
      });
    }
    const messageContext = {
      serverAudience: 'server-1',
      roomId: 'mls-message-room',
      participants: ['alice', 'bob'],
    };
    let messageFirstAttemptFailed = false;
    let offlineSendRejected = false;
    let offlineSendDidNotReachServer = false;
    let messageSendError = '';
    let messageSendResult;
    let secondMessage;
    let failedOutbox;
    let sentOutbox;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const messageGroup = await registerDmGroup(owned, server.request, messageContext);
      const sendsBeforeOffline = server.sends.length;
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: false,
      });
      try {
        await sendDmMessage(
          owned,
          server.request,
          messageContext,
          'must not encrypt offline',
        );
      } catch (error) {
        offlineSendRejected =
          error instanceof Error && error.message.includes('offline');
      } finally {
        delete navigator.onLine;
      }
      offlineSendDidNotReachServer = server.sends.length === sendsBeforeOffline;
      server.sendFailures = 2;
      try {
        await sendDmMessage(owned, server.request, messageContext, 'retry me');
      } catch (error) {
        messageFirstAttemptFailed = true;
        messageSendError = error instanceof Error ? error.message : String(error);
      }
      const failedAttempt = server.sends[0];
      const outboxPrefix = `dm-outgoing:v1:${messageGroup.groupId}:`;
      const outboxEntries = (await owned.store.loadApplication()).filter(
        ({ key }) => new TextDecoder().decode(key).startsWith(outboxPrefix),
      );
      if (outboxEntries.length !== 1) {
        throw new Error(
          `Expected one persisted message after failure; got ${outboxEntries.length}: ${messageSendError}`,
        );
      }
      const messageId = new TextDecoder().decode(outboxEntries[0].key).slice(
        outboxPrefix.length,
      );
      failedOutbox = await loadDmOutbox(owned, messageContext);
      await retryPendingDmMessage(
        owned,
        server.request,
        messageContext,
        messageId,
      );
      messageSendResult = {
        failedAttempt,
        retries: server.sends.slice(1, 3),
      };
      secondMessage = await sendDmMessage(
        owned,
        server.request,
        messageContext,
        'next message',
      );
      sentOutbox = await loadDmOutbox(owned, messageContext);
    });
    const messageRetryUsedSameOperation = messageSendResult.retries.every(
      (attempt) =>
        attempt.operationId === messageSendResult.failedAttempt.operationId &&
        attempt.payload.payload === messageSendResult.failedAttempt.payload.payload,
    );
    const messageIdsDidNotRepeat =
      messageSendResult.failedAttempt.payload.payload !== '' &&
      secondMessage.messageId.endsWith(':2');
    let ownMessageSync;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      ownMessageSync = await syncDmMessages(
        owned,
        server.request,
        messageContext,
        async () => {},
      );
    });
    const losingMessageRegistration = await runAsMlsDeviceOwner(
      baseInput('bob'),
      (owned) => registerDmGroup(owned, server.request, messageContext),
    );
    const bobKeyPackageResult = await runAsMlsDeviceOwner(
      baseInput('bob'),
      async (owned) => {
        const keyPackage = owned.identity.create_key_package();
        await saveMlsStateChanges(owned.store, owned.identity);
        return keyPackage;
      },
    );
    if (!bobKeyPackageResult.acquired) {
      throw new Error('Bob device session is already owned.');
    }
    const bobKeyPackage = bobKeyPackageResult.value;
    const messageGroupBytes = Uint8Array.from(
      atob(messageSendResult.failedAttempt.payload.groupId
        .replace(/-/g, '+')
        .replace(/_/g, '/') + '='),
      (character) => character.charCodeAt(0),
    );
    let welcomeBytes;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const output = owned.identity.add_members(messageGroupBytes, bobKeyPackage);
      welcomeBytes = output.welcome;
      const commit = output.commit;
      const serverSeq = ++server.sendSeq;
      const entries = server.logs.get(messageSendResult.failedAttempt.payload.groupId) ?? [];
      entries.push({
        serverSeq,
        epoch: 0,
        kind: 'commit',
        senderUserId: 'alice',
        senderDeviceId: owned.deviceId,
        payload: btoa(String.fromCharCode(...commit)),
      });
      server.logs.set(messageSendResult.failedAttempt.payload.groupId, entries);
      server.groups.get(messageContext.roomId).currentEpoch = 1;
      owned.identity.merge_pending_commit(messageGroupBytes);
      await saveMlsStateChanges(owned.store, owned.identity);
      output.free();
    });
    let acceptedWelcome;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      acceptedWelcome = await acceptDmWelcome(
        owned,
        server.request,
        messageContext,
        {
          groupId: messageSendResult.failedAttempt.payload.groupId,
          serverSeq: server.sendSeq,
          payload: btoa(String.fromCharCode(...welcomeBytes)),
        },
        verifyManifestSender,
      );
    });
    let receivedMessages;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await sendDmMessage(owned, server.request, messageContext, 'after join');
    });
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      receivedMessages = await syncDmMessages(
        owned,
        server.request,
        messageContext,
        verifyManifestSender,
      );
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const key = encoder.encode(
        `dm-counter:v1:${messageSendResult.failedAttempt.payload.groupId}:${owned.deviceId}:1`,
      );
      await owned.store.commit([], undefined, [{
        key,
        value: encoder.encode(JSON.stringify({ version: 1, counter: 2 })),
      }]);
      await sendDmMessage(owned, server.request, messageContext, 'after a missing message');
    });
    let gapSaveFailureReported = false;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages({
          ...owned,
          store: {
            ...owned.store,
            commit: async () => { throw new Error('Simulated gap save failure'); },
          },
        }, server.request, messageContext, verifyManifestSender);
      } catch (error) {
        gapSaveFailureReported =
          error instanceof Error && error.message === 'Simulated gap save failure';
      }
    });
    let acknowledgementFailureReported = false;
    let historyAfterFailedGapSave;
    let historyAfterFailedAck;
    let failures = 2;
    const failingAckRequest = async (event, payload, options) => {
      if (event === 'clientMlsAck' && failures > 0) {
        failures -= 1;
        throw new Error('Simulated acknowledgement failure');
      }
      return server.request(event, payload, options);
    };
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      historyAfterFailedGapSave = await loadReceivedDmHistory(owned, messageContext);
      try {
        await syncDmMessages(owned, failingAckRequest, messageContext, verifyManifestSender);
      } catch (error) {
        acknowledgementFailureReported =
          error instanceof Error && error.message === 'Simulated acknowledgement failure';
      }
      historyAfterFailedAck = await loadReceivedDmHistory(owned, messageContext);
    });
    let recoveredHistory;
    let syncAfterFailedAck;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      syncAfterFailedAck = await syncDmMessages(
        owned, server.request, messageContext, verifyManifestSender,
      );
      recoveredHistory = await loadReceivedDmHistory(owned, messageContext);
    });
    const lateGroupId = messageSendResult.failedAttempt.payload.groupId;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const gapName = `dm-gap:v1:${lateGroupId}:${recoveredHistory.gaps[0].serverSeq}`;
      const entry = (await owned.store.loadApplication()).find(({ key }) =>
        new TextDecoder().decode(key) === gapName,
      );
      const legacyGap = JSON.parse(new TextDecoder().decode(entry.value));
      delete legacyGap.epoch;
      await owned.store.commit([], undefined, [{
        key: entry.key, value: encoder.encode(JSON.stringify(legacyGap)),
      }]);
    });
    let restoredLegacyGap;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      restoredLegacyGap = await loadReceivedDmHistory(owned, messageContext);
    });
    const lateStart = syncAfterFailedAck.lastProcessedSeq;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      for (const body of ['delayed first', 'delayed second', 'delayed third', 'delivered first']) {
        await sendDmMessage(owned, server.request, messageContext, body);
      }
    });
    const sentEntries = server.logs.get(lateGroupId).filter((entry) => entry.serverSeq > lateStart);
    if (sentEntries.length !== 4) throw new Error('Expected four test messages');
    const reordered = [sentEntries[3], sentEntries[1], sentEntries[0], sentEntries[2]]
      .map((entry, index) => ({ ...entry, serverSeq: lateStart + index + 1 }));
    let deliveredCount = 1;
    const lateRequest = async (event, payload, options) => {
      if (event === 'clientMlsFetch' && payload.groupId === lateGroupId) {
        const entries = reordered.slice(0, deliveredCount)
          .filter((entry) => entry.serverSeq > payload.afterSeq);
        return {
          outcome: { success: true },
          result: {
            action: event, success: true, groupId: lateGroupId, entries,
            firstSeq: server.logs.get(lateGroupId)[0].serverSeq,
            lastSeq: lateStart + deliveredCount, hasMore: false,
          },
        };
      }
      return server.request(event, payload, options);
    };
    let historyAfterNewGap;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, lateRequest, messageContext, verifyManifestSender);
      historyAfterNewGap = await loadReceivedDmHistory(owned, messageContext);
    });
    deliveredCount = 2;
    let savedGapRecord;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const gapName = `dm-gap:v1:${lateGroupId}:${historyAfterNewGap.gaps[1].serverSeq}`;
      const entry = (await owned.store.loadApplication()).find(({ key }) =>
        new TextDecoder().decode(key) === gapName,
      );
      savedGapRecord = entry;
      const forgedGap = JSON.parse(new TextDecoder().decode(entry.value));
      forgedGap.epoch = 0;
      await owned.store.commit([], undefined, [{
        key: entry.key, value: encoder.encode(JSON.stringify(forgedGap)),
      }]);
    });
    let wrongEpochGapRejected = false;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages(owned, lateRequest, messageContext, verifyManifestSender);
      } catch (error) {
        wrongEpochGapRejected =
          error instanceof Error && error.message.includes('anchor message');
      }
    });
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await owned.store.commit([], undefined, [savedGapRecord]);
    });
    let lateSaveFailed = false;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages({
          ...owned,
          store: { ...owned.store, commit: async () => { throw new Error('Late save failure'); } },
        }, lateRequest, messageContext, verifyManifestSender);
      } catch (error) {
        lateSaveFailed = error instanceof Error && error.message === 'Late save failure';
      }
    });
    let historyAfterLateSaveFailure;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      historyAfterLateSaveFailure = await loadReceivedDmHistory(owned, messageContext);
    });
    const lateHistories = [];
    for (deliveredCount = 2; deliveredCount <= 4; deliveredCount += 1) {
      await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
        await syncDmMessages(owned, lateRequest, messageContext, verifyManifestSender);
        lateHistories.push(await loadReceivedDmHistory(owned, messageContext));
      });
    }
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const group = Uint8Array.from(
        atob(lateGroupId.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (character) => character.charCodeAt(0),
      );
      const reused = {
        version: 1, type: 'message', messageId: `v2:${JSON.stringify(owned.userId)}:${owned.deviceId}:1:4`,
        counter: 4, createdAt: Date.now(), body: 'reused counter',
      };
      const aad = encoder.encode(JSON.stringify({
        version: 1, serverRoomId: messageContext.roomId, epoch: 1,
      }));
      const ciphertext = owned.identity.encrypt(group, encoder.encode(JSON.stringify(reused)), aad);
      await saveMlsStateChanges(owned.store, owned.identity);
      reordered.push({
        ...sentEntries[0], serverSeq: lateStart + 5,
        payload: btoa(String.fromCharCode(...ciphertext)),
      });
    });
    let reusedCounterRejected = false;
    deliveredCount = 5;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages(owned, lateRequest, messageContext, verifyManifestSender);
      } catch (error) {
        reusedCounterRejected =
          error instanceof Error && error.message.includes('reused a message identity');
      }
    });
    const bobDeviceKey = 'mls-device-id-v1:["server-1","bob"]';
    const bobSecondDevice = aliceId;
    const alicePackagesForSeen = server.packages.get(aliceId);
    const alicePackageRefsForSeen = server.packageRefs.get(aliceId);
    server.packages.set(aliceId, new Set());
    server.packageRefs.set(aliceId, new Set());
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    await ensureMlsDevice(baseInput('bob'));
    const secondBobSetup = await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await registerDmGroup(owned, server.request, messageContext);
      const signatureKey = btoa(String.fromCharCode(...owned.identity.signature_public_key()));
      const keyPackage = owned.identity.create_key_package();
      await saveMlsStateChanges(owned.store, owned.identity);
      return { signatureKey, keyPackage };
    });
    const bobManifestKeyForSeen = `mls-manifest-state-v1:${JSON.stringify(['server-1', 'bob'])}`;
    const originalBobManifestForSeen = localStorage.getItem(bobManifestKeyForSeen);
    const bobManifestForSeen = JSON.parse(originalBobManifestForSeen);
    bobManifestForSeen.manifest.devices.push({
      ...bobManifestForSeen.manifest.devices[0],
      deviceId: bobSecondDevice,
      mlsSignatureKey: secondBobSetup.value.signatureKey,
    });
    localStorage.setItem(bobManifestKeyForSeen, JSON.stringify(bobManifestForSeen));
    localStorage.setItem(bobDeviceKey, bobId);
    let secondWelcome;
    let seenCommitSeq;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const group = Uint8Array.from(
        atob(lateGroupId.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (character) => character.charCodeAt(0),
      );
      const output = owned.identity.add_members(group, secondBobSetup.value.keyPackage);
      secondWelcome = output.welcome;
      seenCommitSeq = ++server.sendSeq;
      server.logs.get(lateGroupId).push({
        serverSeq: seenCommitSeq, epoch: 1, kind: 'commit',
        senderUserId: 'alice', senderDeviceId: owned.deviceId,
        payload: btoa(String.fromCharCode(...output.commit)),
      });
      server.groups.get(messageContext.roomId).currentEpoch = 2;
      owned.identity.merge_pending_commit(group);
      await saveMlsStateChanges(owned.store, owned.identity);
      output.free();
    });
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(
        owned, server.request, messageContext, verifyManifestSender, async () => true,
      );
    });
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await acceptDmWelcome(owned, server.request, messageContext, {
        groupId: lateGroupId, serverSeq: seenCommitSeq,
        payload: btoa(String.fromCharCode(...secondWelcome)),
      }, verifyManifestSender);
    });
    localStorage.setItem(bobDeviceKey, bobId);
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await sendDmMessage(owned, server.request, messageContext, 'seen target');
    });
    const seenRequest = async (event, payload, options) => {
      const result = await server.request(event, payload, options);
      if (event === 'clientMlsSend' && payload.deviceId === bobId && result.outcome.success) {
        const entries = server.logs.get(payload.groupId);
        entries[entries.length - 1].senderUserId = 'bob';
      }
      return result;
    };
    let sentSeenVector;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, seenRequest, messageContext, verifyManifestSender);
      await sendDmMessage(owned, seenRequest, messageContext, 'seen report');
      const outgoing = (await owned.store.loadApplication()).find(({ key, value }) =>
        new TextDecoder().decode(key).startsWith(`dm-outgoing:v1:${lateGroupId}:`) &&
        JSON.parse(new TextDecoder().decode(value)).envelope.body === 'seen report',
      );
      sentSeenVector = JSON.parse(new TextDecoder().decode(outgoing.value)).envelope.seen;
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await sendDmMessage(owned, server.request, messageContext, 'seen target again');
    });
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, seenRequest, messageContext, verifyManifestSender);
      await sendDmMessage(owned, seenRequest, messageContext, 'seen report again');
    });
    const seenEntries = server.logs.get(lateGroupId)
      .filter((entry) => entry.serverSeq > seenCommitSeq);
    if (seenEntries.length !== 4) throw new Error('Expected seen targets and reports');
    const seenDelivery = [seenEntries[1], seenEntries[3], seenEntries[0], seenEntries[2]]
      .map((entry, index) => ({ ...entry, serverSeq: seenCommitSeq + index + 1 }));
    let seenDelivered = 1;
    const withheldSeenRequest = async (event, payload, options) => {
      if (event === 'clientMlsFetch' && payload.groupId === lateGroupId) {
        return {
          outcome: { success: true },
          result: {
            action: event, success: true, groupId: lateGroupId,
            entries: seenDelivery.slice(0, seenDelivered)
              .filter((entry) => entry.serverSeq > payload.afterSeq),
            firstSeq: 1, lastSeq: seenCommitSeq + seenDelivered, hasMore: false,
          },
        };
      }
      return server.request(event, payload, options);
    };
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    let seenSaveFailed = false;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages({
          ...owned,
          store: { ...owned.store, commit: async () => { throw new Error('Seen save failure'); } },
        }, withheldSeenRequest, messageContext, verifyManifestSender);
      } catch (error) {
        seenSaveFailed = error instanceof Error && error.message === 'Seen save failure';
      }
    });
    let seenBeforeRetry;
    let seenReported;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      seenBeforeRetry = await loadReceivedDmHistory(owned, messageContext);
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
      seenReported = await loadReceivedDmHistory(owned, messageContext);
    });
    let invalidReceiptSecurityRejected = false;
    let legacyReceiptReadable = false;
    let restoredReceiptSecurityInfo;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const key = encoder.encode(
        `dm-received:v1:${lateGroupId}:${seenReported.messages[0].messageId}`,
      );
      const saved = await owned.store.getApplication(key);
      const record = JSON.parse(new TextDecoder().decode(saved));
      record.security.memberDeviceCount = 0;
      await owned.store.commit([], undefined, [{
        key, value: encoder.encode(JSON.stringify(record)),
      }]);
      try {
        await loadReceivedDmHistory(owned, messageContext);
      } catch (error) {
        invalidReceiptSecurityRejected =
          error instanceof Error && error.message.includes('MLS member count');
      }
      delete record.security;
      await owned.store.commit([], undefined, [{
        key, value: encoder.encode(JSON.stringify(record)),
      }]);
      const legacyHistory = await loadReceivedDmHistory(owned, messageContext);
      legacyReceiptReadable = legacyHistory.messages[0].security === undefined;
      await owned.store.commit([], undefined, [{ key, value: saved }]);
      const restored = await loadReceivedDmHistory(owned, messageContext);
      restoredReceiptSecurityInfo = getMlsMessageSecurityInfo(
        lateGroupId, restored.messages[0], restored.gaps,
      );
    });
    seenDelivered = 2;
    let seenReportedAgain;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
      seenReportedAgain = await loadReceivedDmHistory(owned, messageContext);
    });
    seenDelivered = 3;
    let seenClearSaveFailed = false;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages({
          ...owned,
          store: { ...owned.store, commit: async () => { throw new Error('Seen clear failure'); } },
        }, withheldSeenRequest, messageContext, verifyManifestSender);
      } catch (error) {
        seenClearSaveFailed = error instanceof Error && error.message === 'Seen clear failure';
      }
    });
    let seenBeforeClearRetry;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      seenBeforeClearRetry = await loadReceivedDmHistory(owned, messageContext);
    });
    let seenProgress;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
      seenProgress = await loadReceivedDmHistory(owned, messageContext);
    });
    seenDelivered = 4;
    let seenCleared;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
      seenCleared = await loadReceivedDmHistory(owned, messageContext);
    });
    const secondBobRequest = async (event, payload, options) => {
      const result = await server.request(event, payload, options);
      if (event === 'clientMlsSend' && result.outcome.success) {
        server.logs.get(payload.groupId).at(-1).senderUserId = 'bob';
      }
      return result;
    };
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await sendDmMessage(owned, secondBobRequest, messageContext, 'same device ID');
    });
    const sameDeviceEntry = server.logs.get(lateGroupId).at(-1);
    seenDelivery.push({ ...sameDeviceEntry, serverSeq: seenCommitSeq + 5 });
    seenDelivered = 5;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
    });
    localStorage.setItem(bobDeviceKey, bobId);
    let sameDeviceHistory;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, seenRequest, messageContext, verifyManifestSender);
      sameDeviceHistory = await loadReceivedDmHistory(owned, messageContext);
    });
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const group = Uint8Array.from(
        atob(lateGroupId.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (character) => character.charCodeAt(0),
      );
      const legacy = {
        version: 1, type: 'message', messageId: `${owned.deviceId}:2:2`,
        counter: 2, createdAt: Date.now(), body: 'legacy message without seen',
      };
      const aad = encoder.encode(JSON.stringify({
        version: 1, serverRoomId: messageContext.roomId, epoch: 2,
      }));
      const ciphertext = owned.identity.encrypt(group, encoder.encode(JSON.stringify(legacy)), aad);
      await saveMlsStateChanges(owned.store, owned.identity, undefined, [{
        key: encoder.encode(`dm-counter:v1:${lateGroupId}:${owned.deviceId}:2`),
        value: encoder.encode(JSON.stringify({ version: 1, counter: 2 })),
      }]);
      await secondBobRequest('clientMlsSend', {
        groupId: lateGroupId, epoch: 2, deviceId: owned.deviceId, lease: owned.lease,
        payload: btoa(String.fromCharCode(...ciphertext)),
      }, { operationId: crypto.randomUUID() });
    });
    const legacyEntry = server.logs.get(lateGroupId).at(-1);
    seenDelivery.push({ ...legacyEntry, serverSeq: seenCommitSeq + 6 });
    seenDelivered = 6;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
    });
    localStorage.setItem(bobDeviceKey, bobId);
    let legacyMessageHistory;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, seenRequest, messageContext, verifyManifestSender);
      legacyMessageHistory = await loadReceivedDmHistory(owned, messageContext);
    });
    let savedBobCursor;
    const bobCursorKey = encoder.encode(`dm-cursor:v1:${lateGroupId}:${bobId}`);
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      savedBobCursor = await owned.store.getApplication(bobCursorKey);
      const cursor = JSON.parse(new TextDecoder().decode(savedBobCursor));
      cursor.highestCounters[`bob:${bobSecondDevice}:2`] = 9;
      await owned.store.commit([], undefined, [{
        key: bobCursorKey, value: encoder.encode(JSON.stringify(cursor)),
      }]);
      await sendDmMessage(owned, seenRequest, messageContext, 'own-device seen report');
    });
    const ownDeviceSeenEntry = server.logs.get(lateGroupId).at(-1);
    seenDelivery.push({ ...ownDeviceSeenEntry, serverSeq: seenCommitSeq + 7 });
    seenDelivered = 7;
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    let ownDeviceSeenHistory;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
      ownDeviceSeenHistory = await loadReceivedDmHistory(owned, messageContext);
    });
    localStorage.setItem(bobDeviceKey, bobId);
    const invalidSeenPayloads = [];
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const group = Uint8Array.from(
        atob(lateGroupId.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (character) => character.charCodeAt(0),
      );
      const counterBytes = await owned.store.getApplication(
        encoder.encode(`dm-counter:v1:${lateGroupId}:${owned.deviceId}:2`),
      );
      const counter = JSON.parse(new TextDecoder().decode(counterBytes)).counter + 1;
      const aad = encoder.encode(JSON.stringify({
        version: 1, serverRoomId: messageContext.roomId, epoch: 2,
      }));
      for (const seen of [
        [[2, aliceId, 1]],
        [[0, aliceId, 1], [0, aliceId, 2]],
      ]) {
        const envelope = {
          version: 1, type: 'message',
          messageId: `v2:${JSON.stringify(owned.userId)}:${owned.deviceId}:2:${counter}`,
          counter, createdAt: Date.now(), body: 'invalid seen vector', seen,
        };
        const ciphertext = owned.identity.encrypt(
          group, encoder.encode(JSON.stringify(envelope)), aad,
        );
        await saveMlsStateChanges(owned.store, owned.identity);
        invalidSeenPayloads.push(btoa(String.fromCharCode(...ciphertext)));
      }
    });
    const invalidSeenResults = [];
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    for (const payload of invalidSeenPayloads) {
      const invalidRequest = async (event, requestPayload, options) => {
        if (event === 'clientMlsFetch' && requestPayload.groupId === lateGroupId) {
          return {
            outcome: { success: true },
            result: {
              action: event, success: true, groupId: lateGroupId,
              entries: [{
                ...ownDeviceSeenEntry, serverSeq: seenCommitSeq + 8, payload,
              }],
              firstSeq: 1, lastSeq: seenCommitSeq + 8, hasMore: false,
            },
          };
        }
        return server.request(event, requestPayload, options);
      };
      await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
        try {
          await syncDmMessages(owned, invalidRequest, messageContext, verifyManifestSender);
          invalidSeenResults.push(false);
        } catch (error) {
          invalidSeenResults.push(
            error instanceof Error && error.message.includes('MLS seen vector'),
          );
        }
      });
    }
    let historyAfterInvalidSeen;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      historyAfterInvalidSeen = await loadReceivedDmHistory(owned, messageContext);
    });
    localStorage.setItem(bobDeviceKey, bobId);
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const cursor = JSON.parse(new TextDecoder().decode(savedBobCursor));
      cursor.highestCounters['alice:not-a-group-device:2'] = 1;
      await owned.store.commit([], undefined, [{
        key: bobCursorKey, value: encoder.encode(JSON.stringify(cursor)),
      }]);
      await sendDmMessage(owned, seenRequest, messageContext, 'invalid seen member');
    });
    const forgedSeenEntry = server.logs.get(lateGroupId).at(-1);
    seenDelivery.push({ ...forgedSeenEntry, serverSeq: seenCommitSeq + 8 });
    seenDelivered = 8;
    localStorage.setItem(bobDeviceKey, bobSecondDevice);
    let invalidSeenMemberRejected = false;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      try {
        await syncDmMessages(owned, withheldSeenRequest, messageContext, verifyManifestSender);
      } catch (error) {
        invalidSeenMemberRejected =
          error instanceof Error && error.message.includes('outside its epoch');
      }
    });
    localStorage.setItem(bobDeviceKey, bobId);
    let largeSeenCiphertextBytes;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      const cursor = JSON.parse(new TextDecoder().decode(savedBobCursor));
      cursor.highestCounters = {};
      for (const user of ['alice', 'bob']) {
        for (let index = 0; index < 32; index += 1) {
          const device = `${user}-${index}`.padEnd(128, 'a');
          cursor.highestCounters[`${user}:${device}:2`] = Number.MAX_SAFE_INTEGER;
        }
      }
      await owned.store.commit([], undefined, [{
        key: bobCursorKey, value: encoder.encode(JSON.stringify(cursor)),
      }]);
      await sendDmMessage(owned, seenRequest, messageContext, '\u0001'.repeat(1000));
      largeSeenCiphertextBytes = atob(server.sends.at(-1).payload.payload).length;
      await owned.store.commit([], undefined, [{ key: bobCursorKey, value: savedBobCursor }]);
    });
    server.packages.set(aliceId, alicePackagesForSeen);
    server.packageRefs.set(aliceId, alicePackageRefsForSeen);
    let invalidSequenceRejected = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const badSequenceRequest = async (event, payload, options) => {
        if (event === 'clientMlsSend') {
          return {
            outcome: { success: true, code: 'ok' },
            result: {
              action: event, success: true,
              groupId: payload.groupId, epoch: payload.epoch, serverSeq: 0,
            },
          };
        }
        return server.request(event, payload, options);
      };
      try {
        await sendDmMessage(owned, badSequenceRequest, messageContext, 'invalid sequence');
      } catch (error) {
        invalidSequenceRejected =
          error instanceof Error && error.message.includes('mismatched MLS send result');
      }
      const outgoing = (await owned.store.loadApplication()).find(({ key, value }) =>
        new TextDecoder().decode(key).startsWith(
          `dm-outgoing:v1:${messageSendResult.failedAttempt.payload.groupId}:`,
        ) && JSON.parse(new TextDecoder().decode(value)).envelope.body === 'invalid sequence',
      );
      if (!outgoing) throw new Error('Missing send with invalid sequence');
      const saved = JSON.parse(new TextDecoder().decode(outgoing.value));
      if (saved.status !== 'failed') throw new Error('Invalid sequence was marked sent');
      await retryPendingDmMessage(
        owned, server.request, messageContext, saved.envelope.messageId,
      );
    });
    localStorage.setItem(bobManifestKeyForSeen, originalBobManifestForSeen);
    const invitationContext = {
      serverAudience: 'server-1',
      roomId: 'invitation-recovery-room',
      participants: ['alice', 'bob'],
    };
    const invitationRegistration = await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
      registerDmGroup(owned, server.request, invitationContext),
    );
    await runAsMlsDeviceOwner(baseInput('bob'), (owned) =>
      registerDmGroup(owned, server.request, invitationContext),
    );
    const invitationGroupId = invitationRegistration.value.groupId;
    const invitationLog = [];
    const invitationCommits = [];
    let cachedInvitation;
    let lostCommitReplies = 2;
    const invitationRequest = async (event, payload, options) => {
      const ok = (fields) => ({
        outcome: { success: true, code: 'ok' },
        result: { action: event, success: true, ...fields },
      });
      if (event === 'clientMlsClaimKeyPackages') {
        const missingDevices = payload.deviceIds.filter((deviceId) =>
          !server.packages.get(deviceId)?.size,
        );
        const keyPackages = missingDevices.length ? [] : payload.deviceIds.map((deviceId) => {
          const available = server.packages.get(deviceId);
          const keyPackage = available.values().next().value;
          available.delete(keyPackage);
          return { deviceId, keyPackage };
        });
        return ok({
          targetUserId: 'bob', minimumCapabilityVersion: 2,
          targetedKeyPackageClaimsVersion: 1, keyPackages, missingDevices,
        });
      }
      if (event === 'clientMlsCommit') {
        invitationCommits.push({ payload: { ...payload }, operationId: options?.operationId });
        if (!cachedInvitation) {
          if (payload.expectedLastSeq !== invitationLog.length) {
            return { outcome: { success: false, code: 'stale_sequence' } };
          }
          invitationLog.push({
            serverSeq: 1, epoch: payload.epoch, kind: 'commit',
            senderUserId: 'alice', senderDeviceId: payload.deviceId, payload: payload.payload,
          });
          cachedInvitation = { payload: { ...payload }, operationId: options.operationId };
        } else if (options.operationId !== cachedInvitation.operationId ||
            JSON.stringify(payload) !== JSON.stringify(cachedInvitation.payload)) {
          throw new Error('Invitation retry changed its saved request');
        }
        if (lostCommitReplies > 0) {
          lostCommitReplies -= 1;
          throw new Error('Simulated lost invitation response');
        }
        return ok({ groupId: invitationGroupId, epoch: 0, serverSeq: 1 });
      }
      if (event === 'clientMlsSend') {
        const serverSeq = invitationLog.length + 1;
        invitationLog.push({
          serverSeq, epoch: payload.epoch, kind: 'app',
          senderUserId: 'alice', senderDeviceId: payload.deviceId, payload: payload.payload,
        });
        return ok({ groupId: invitationGroupId, epoch: payload.epoch, serverSeq });
      }
      if (event === 'clientMlsFetch') {
        return ok({
          groupId: invitationGroupId,
          entries: invitationLog.filter((entry) => entry.serverSeq > payload.afterSeq),
          firstSeq: 1, lastSeq: invitationLog.length, hasMore: false,
        });
      }
      return server.request(event, payload, options);
    };
    let invitationResponseLost = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, invitationRequest, invitationContext, 'bob');
      } catch (error) {
        invitationResponseLost = error instanceof Error && error.message.includes('lost invitation response');
      }
    });
    let invitationRetried;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      invitationRetried = await retryDmInvitation(owned, invitationRequest, invitationContext);
    });
    let recoveredInvitationWelcome;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      recoveredInvitationWelcome = await acceptDmWelcome(
        owned, invitationRequest, invitationContext,
        { groupId: invitationGroupId, serverSeq: 1, payload: cachedInvitation.payload.welcome },
        verifyManifestSender,
      );
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await sendDmMessage(owned, invitationRequest, invitationContext, 'after recovered invitation');
    });
    let invitationMessage;
    await runAsMlsDeviceOwner(baseInput('bob'), async (owned) => {
      invitationMessage = await syncDmMessages(
        owned, invitationRequest, invitationContext, verifyManifestSender,
      );
    });
    let removedEpochRetryRejected = false;
    let unavailableEpochRetryRejected = false;
    let historicalRetryTransportUsed = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const failedRequest = async (event, payload, options) => {
        if (event === 'clientMlsSend') throw new Error('Simulated lost message');
        return invitationRequest(event, payload, options);
      };
      try {
        await sendDmMessage(owned, failedRequest, invitationContext, 'historical retry');
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Simulated lost message') throw error;
      }
      const pending = (await loadDmOutbox(owned, invitationContext)).find(
        (message) => message.body === 'historical retry' && message.status === 'failed',
      );
      if (!pending) throw new Error('Missing historical retry message');
      const group = Uint8Array.from(
        atob(invitationGroupId.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (character) => character.charCodeAt(0),
      );
      const bob = JSON.parse(owned.identity.members(group)).find(
        (member) => JSON.parse(member.identity).userId === 'bob',
      );
      if (!bob) throw new Error('Missing historical retry member');
      const removal = owned.identity.remove_members(group, new Uint32Array([bob.leaf]));
      removal.free();
      owned.identity.merge_pending_commit(group);
      await saveMlsStateChanges(owned.store, owned.identity);
      const manifestKey = `mls-manifest-state-v1:${JSON.stringify(['server-1', 'bob'])}`;
      const saved = localStorage.getItem(manifestKey);
      const revoked = JSON.parse(saved);
      revoked.manifest.devices[0].status = 'revoked';
      localStorage.setItem(manifestKey, JSON.stringify(revoked));
      const observeRetry = async (event, payload, options) => {
        if (event === 'clientMlsSend') historicalRetryTransportUsed = true;
        return invitationRequest(event, payload, options);
      };
      try {
        await retryPendingDmMessage(owned, observeRetry, invitationContext, pending.messageId);
      } catch (error) {
        removedEpochRetryRejected = error instanceof Error && error.message.includes('not trusted');
      } finally {
        localStorage.setItem(manifestKey, saved);
      }
      for (let index = 0; index < 6; index += 1) {
        const update = owned.identity.self_update(group);
        update.free();
        owned.identity.merge_pending_commit(group);
        await saveMlsStateChanges(owned.store, owned.identity);
      }
      try {
        await retryPendingDmMessage(owned, observeRetry, invitationContext, pending.messageId);
      } catch (error) {
        unavailableEpochRetryRejected =
          error instanceof Error && error.message.includes('Roster for this epoch is unavailable');
      }
    });
    const newInvitationContext = async (roomId) => {
      const context = { ...invitationContext, roomId };
      await runAsMlsDeviceOwner(baseInput('alice'), (owned) =>
        registerDmGroup(owned, server.request, context),
      );
      return context;
    };
    const lockedInvitationContext = await newInvitationContext('invitation-manifest-lock');
    let invitationWaitedForManifestLock = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const digest = new Uint8Array(await crypto.subtle.digest(
        'SHA-256', encoder.encode(lockedInvitationContext.serverAudience),
      ));
      const lockName = `mls-manifests:v1:${Array.from(digest, (byte) =>
        byte.toString(16).padStart(2, '0')).join('')}`;
      let releaseLock;
      let notifyLock;
      const lockHeld = new Promise((resolve) => { notifyLock = resolve; });
      const lockReleased = new Promise((resolve) => { releaseLock = resolve; });
      const held = navigator.locks.request(lockName, async () => {
        notifyLock();
        await lockReleased;
      });
      await lockHeld;
      let claimAttempted = false;
      const request = async (event, payload, options) => {
        if (event === 'clientMlsClaimKeyPackages') claimAttempted = true;
        return invitationRequest(event, payload, options);
      };
      const pending = inviteDmDevices(owned, request, lockedInvitationContext, 'bob');
      const manifestKey = `mls-manifest-state-v1:${JSON.stringify(['server-1', 'bob'])}`;
      const saved = localStorage.getItem(manifestKey);
      const revoked = JSON.parse(saved);
      revoked.manifest.devices[0].status = 'revoked';
      try {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const locks = await navigator.locks.query();
          if (locks.pending?.some((lock) => lock.name === lockName)) {
            invitationWaitedForManifestLock = !claimAttempted;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        localStorage.setItem(manifestKey, JSON.stringify(revoked));
      } finally {
        releaseLock();
      }
      await held;
      try {
        await pending;
        invitationWaitedForManifestLock = false;
      } catch (error) {
        invitationWaitedForManifestLock = invitationWaitedForManifestLock &&
          error instanceof Error && error.message.includes('no active MLS devices') && !claimAttempted;
      } finally {
        localStorage.setItem(manifestKey, saved);
      }
    });
    const unsupportedInviteContext = await newInvitationContext('invitation-unsupported-server');
    let unsupportedInvitationRejected = false;
    let unsupportedClaimAttempted = false;
    server.supportsCommitRefs = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
        const request = async (event, payload, options) => {
          if (event === 'clientMlsClaimKeyPackages') unsupportedClaimAttempted = true;
          return invitationRequest(event, payload, options);
        };
        try {
          await inviteDmDevices(owned, request, unsupportedInviteContext, 'bob');
        } catch (error) {
          unsupportedInvitationRejected =
            error instanceof Error && error.message.includes('cannot safely recover');
        }
      });
    } finally {
      server.supportsCommitRefs = true;
    }
    const unsupportedClaimsContext = await newInvitationContext('invitation-unsupported-targeted-claims');
    let unsupportedClaimsRejected = false;
    let unsupportedClaimsAttempted = false;
    server.supportsTargetedClaims = false;
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
        const request = async (event, payload, options) => {
          if (event === 'clientMlsClaimKeyPackages') unsupportedClaimsAttempted = true;
          return invitationRequest(event, payload, options);
        };
        try {
          await inviteDmDevices(owned, request, unsupportedClaimsContext, 'bob');
        } catch (error) {
          unsupportedClaimsRejected =
            error instanceof Error && error.message.includes('targeted MLS KeyPackages');
        }
      });
    } finally {
      server.supportsTargetedClaims = true;
    }
    const forgedContext = await newInvitationContext('invitation-forged-device');
    let forgedPackageRejected = false;
    let forgedCommitAttempted = false;
    const forgedRequest = async (event, payload, options) => {
      if (event === 'clientMlsCommit') forgedCommitAttempted = true;
      const response = await invitationRequest(event, payload, options);
      if (event === 'clientMlsClaimKeyPackages') {
        response.result.keyPackages[0].deviceId = 'forged-device';
      }
      return response;
    };
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, forgedRequest, forgedContext, 'bob');
      } catch (error) {
        forgedPackageRejected = error instanceof Error && error.message.includes('unexpected or duplicate');
      }
    });
    const forgedCredentialContext = await newInvitationContext('invitation-forged-credential');
    let forgedCredentialRejected = false;
    const forgedCredentialRequest = async (event, payload, options) => {
      const response = await invitationRequest(event, payload, options);
      if (event === 'clientMlsClaimKeyPackages') {
        response.result.keyPackages[0].keyPackage = server.packages.get(aliceId).values().next().value;
      }
      return response;
    };
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, forgedCredentialRequest, forgedCredentialContext, 'bob');
      } catch (error) {
        forgedCredentialRejected = error instanceof Error && error.message.includes('does not match');
      }
    });
    const multiDeviceContext = await newInvitationContext('invitation-missing-device');
    let missingDeviceRejected = false;
    let missingDeviceCommitAttempted = false;
    let partialClaimRejected = false;
    const packagesBeforeMissingDevice = server.packages.get(bobId).size;
    const bobManifestKey = `mls-manifest-state-v1:${JSON.stringify(['server-1', 'bob'])}`;
    const originalBobManifest = localStorage.getItem(bobManifestKey);
    const multiDeviceManifest = JSON.parse(originalBobManifest);
    multiDeviceManifest.manifest.devices.push({
      ...multiDeviceManifest.manifest.devices[0], deviceId: 'other-bob-device',
    });
    localStorage.setItem(bobManifestKey, JSON.stringify(multiDeviceManifest));
    try {
      await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
        const missingDeviceRequest = async (event, payload, options) => {
          if (event === 'clientMlsCommit') missingDeviceCommitAttempted = true;
          return invitationRequest(event, payload, options);
        };
        try {
          await inviteDmDevices(owned, missingDeviceRequest, multiDeviceContext, 'bob');
        } catch (error) {
          missingDeviceRejected = error instanceof Error && error.message.includes('no compatible MLS KeyPackage');
        }
        const partialClaimRequest = async (event, payload, options) => {
          if (event === 'clientMlsCommit') missingDeviceCommitAttempted = true;
          const response = await invitationRequest(event, payload, options);
          if (event === 'clientMlsClaimKeyPackages') {
            response.result.keyPackages.push({
              deviceId: bobId,
              keyPackage: server.packages.get(bobId).values().next().value,
            });
          }
          return response;
        };
        try {
          await inviteDmDevices(owned, partialClaimRequest, multiDeviceContext, 'bob');
        } catch (error) {
          partialClaimRejected = error instanceof Error && error.message.includes('partial MLS KeyPackage claim');
        }
      });
    } finally {
      localStorage.setItem(bobManifestKey, originalBobManifest);
    }
    const missingDevicePreservedPackages = server.packages.get(bobId).size === packagesBeforeMissingDevice;
    const staleInvitationContext = await newInvitationContext('invitation-stale-sequence');
    let staleInvitationRejected = false;
    let staleInvitationCleared = false;
    const staleInvitationRequest = async (event, payload, options) =>
      event === 'clientMlsCommit'
        ? { outcome: { success: false, code: 'stale_sequence', message: 'Log changed' } }
        : invitationRequest(event, payload, options);
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, staleInvitationRequest, staleInvitationContext, 'bob');
      } catch (error) {
        staleInvitationRejected = error instanceof Error && error.message === 'Log changed';
      }
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await retryDmInvitation(owned, staleInvitationRequest, staleInvitationContext);
      } catch (error) {
        staleInvitationCleared = error instanceof Error && error.message.includes('was not found');
      }
    });
    const pendingWelcomeContext = await newInvitationContext('invitation-welcome-pending');
    const pendingWelcomeAttempts = [];
    let welcomePendingRejected = false;
    let welcomePendingRetried = false;
    const pendingWelcomeRequest = async (event, payload, options) => {
      if (event === 'clientMlsCommit') {
        pendingWelcomeAttempts.push({ payload: { ...payload }, operationId: options.operationId });
        if (pendingWelcomeAttempts.length === 1) {
          return { outcome: { success: false, code: 'welcome_pending', message: 'Welcome pending' } };
        }
        return {
          outcome: { success: true },
          result: { action: event, success: true, groupId: payload.groupId, epoch: payload.epoch, serverSeq: 1 },
        };
      }
      return invitationRequest(event, payload, options);
    };
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, pendingWelcomeRequest, pendingWelcomeContext, 'bob');
      } catch (error) {
        welcomePendingRejected = error instanceof Error && error.message === 'Welcome pending';
      }
      const retried = await retryDmInvitation(owned, pendingWelcomeRequest, pendingWelcomeContext);
      welcomePendingRetried = retried.serverSeq === 1 &&
        pendingWelcomeAttempts.length === 2 &&
        pendingWelcomeAttempts[0].operationId !== pendingWelcomeAttempts[1].operationId &&
        JSON.stringify(pendingWelcomeAttempts[0].payload) === JSON.stringify(pendingWelcomeAttempts[1].payload);
    });
    const failedInvitationContext = await newInvitationContext('invitation-save-failure');
    let invitationSaveFailureReported = false;
    let invitationFailedSessionRejected = false;
    let failedSaveCommitAttempted = false;
    const observeCommitRequest = async (event, payload, options) => {
      if (event === 'clientMlsCommit') failedSaveCommitAttempted = true;
      return invitationRequest(event, payload, options);
    };
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices({
          ...owned,
          store: {
            ...owned.store,
            commit: async () => { throw new Error('Simulated invitation save failure'); },
          },
        }, observeCommitRequest, failedInvitationContext, 'bob');
      } catch (error) {
        invitationSaveFailureReported =
          error instanceof Error && error.message === 'Simulated invitation save failure';
      }
      try {
        await retryDmInvitation(owned, observeCommitRequest, failedInvitationContext);
      } catch (error) {
        invitationFailedSessionRejected =
          error instanceof Error && error.message.includes('must be restored');
      }
    });
    const uncertainContext = await newInvitationContext('invitation-uncertain-outcome');
    const uncertainOperations = [];
    const uncertainRequest = async (event, payload, options) => {
      if (event === 'clientMlsCommit') {
        uncertainOperations.push(options.operationId);
        return {
          outcome: { success: false, code: 'outcome_unknown', message: 'Unknown outcome' },
          result: { action: event, success: true, groupId: payload.groupId, epoch: 0, serverSeq: 1 },
        };
      }
      return invitationRequest(event, payload, options);
    };
    let uncertainInvitationRejected = false;
    let uncertainTrustRejected = false;
    let uncertainCancellationRejected = false;
    let pendingInvitationBlocksSend = false;
    let pendingInvitationBlocksSync = false;
    let pendingInvitationBlocksRetry = false;
    let pendingInvitationTransportUsed = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, uncertainRequest, uncertainContext, 'bob');
      } catch (error) {
        uncertainInvitationRejected = error instanceof Error && error.message === 'Unknown outcome';
      }
      try {
        await cancelRejectedDmInvitation(owned, uncertainContext);
      } catch (error) {
        uncertainCancellationRejected =
          error instanceof Error && error.message.includes('confirmed non-delivery');
      }
      const blockedRequest = async (event, payload, options) => {
        pendingInvitationTransportUsed = true;
        return invitationRequest(event, payload, options);
      };
      try {
        await sendDmMessage(owned, blockedRequest, uncertainContext, 'must wait');
      } catch (error) {
        pendingInvitationBlocksSend =
          error instanceof Error && error.message.includes('pending MLS invitation');
      }
      try {
        await syncDmMessages(owned, blockedRequest, uncertainContext, verifyManifestSender);
      } catch (error) {
        pendingInvitationBlocksSync =
          error instanceof Error && error.message.includes('pending MLS invitation');
      }
      try {
        await retryPendingDmMessage(owned, blockedRequest, uncertainContext, 'missing-message');
      } catch (error) {
        pendingInvitationBlocksRetry =
          error instanceof Error && error.message.includes('pending MLS invitation');
      }
      const currentManifest = localStorage.getItem(bobManifestKey);
      const revokedManifest = JSON.parse(currentManifest);
      revokedManifest.manifest.devices[0].status = 'revoked';
      localStorage.setItem(bobManifestKey, JSON.stringify(revokedManifest));
      try {
        await retryDmInvitation(owned, uncertainRequest, uncertainContext);
      } catch (error) {
        uncertainTrustRejected = error instanceof Error && error.message.includes('no longer trusted');
      } finally {
        localStorage.setItem(bobManifestKey, currentManifest);
      }
      try {
        await retryDmInvitation(owned, uncertainRequest, uncertainContext);
      } catch (error) {
        uncertainInvitationRejected = uncertainInvitationRejected &&
          error instanceof Error && error.message === 'Unknown outcome';
      }
    });
    const recoveredUnknownContext = await newInvitationContext('invitation-unknown-recovery');
    let recoveredUnknownId;
    const recoveredUnknownRefs = new Map();
    const recoveredUnknownAttempts = [];
    const recoveredUnknownRequest = async (event, payload, options) => {
      if (event !== 'clientMlsCommit') return invitationRequest(event, payload, options);
      recoveredUnknownAttempts.push({ payload: { ...payload }, operationId: options.operationId });
      const details = JSON.stringify({
        groupId: payload.groupId, epoch: payload.epoch, expectedLastSeq: payload.expectedLastSeq,
        deviceId: payload.deviceId, welcome: payload.welcome, recipients: payload.welcomeRecipients,
      });
      const prior = recoveredUnknownRefs.get(payload.payload);
      if (!prior) {
        recoveredUnknownRefs.set(payload.payload, details);
        return { outcome: { success: false, code: 'outcome_unknown', message: 'Unknown commit outcome' } };
      }
      if (prior !== details) {
        throw new Error('Pending commit changed on uncertain retry');
      }
      return {
        outcome: { success: true },
        result: { action: event, success: true, groupId: payload.groupId, epoch: payload.epoch, serverSeq: 1 },
      };
    };
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, recoveredUnknownRequest, recoveredUnknownContext, 'bob');
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Unknown commit outcome') throw error;
      }
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      recoveredUnknownId = await retryDmInvitation(owned, recoveredUnknownRequest, recoveredUnknownContext);
    });
    const unauthorizedContext = await newInvitationContext('invitation-unauthorized-after-unknown');
    let unauthorizedAttempts = 0;
    let unauthorizedCancellationRejected = false;
    const unauthorizedRequest = async (event, payload, options) => {
      if (event !== 'clientMlsCommit') return invitationRequest(event, payload, options);
      unauthorizedAttempts += 1;
      if (unauthorizedAttempts <= 2) throw new Error('Lost accepted commit response');
      return { outcome: { success: false, code: 'unauthorized', message: 'Unauthorized' } };
    };
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, unauthorizedRequest, unauthorizedContext, 'bob');
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Lost accepted commit response') throw error;
      }
      try {
        await retryDmInvitation(owned, unauthorizedRequest, unauthorizedContext);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Unauthorized') throw error;
      }
      try {
        await cancelRejectedDmInvitation(owned, unauthorizedContext);
      } catch (error) {
        unauthorizedCancellationRejected =
          error instanceof Error && error.message.includes('confirmed non-delivery');
      }
    });
    const rejectedInvitationContext = await newInvitationContext('invitation-permanent-rejection');
    let rejectedInvitationCancelled = false;
    const rejectedInvitationRequest = async (event, payload, options) =>
      event === 'clientMlsCommit'
        ? { outcome: { success: false, code: 'welcome_pending', message: 'Welcome pending' } }
        : invitationRequest(event, payload, options);
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await inviteDmDevices(owned, rejectedInvitationRequest, rejectedInvitationContext, 'bob');
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Welcome pending') throw error;
      }
      await cancelRejectedDmInvitation(owned, rejectedInvitationContext);
      try {
        await retryDmInvitation(owned, rejectedInvitationRequest, rejectedInvitationContext);
      } catch (error) {
        rejectedInvitationCancelled =
          error instanceof Error && error.message.includes('was not found');
      }
    });
    const staleContext = {
      serverAudience: 'server-1',
      roomId: 'stale-message-room',
      participants: ['alice', 'bob'],
    };
    let staleRetry;
    let staleOriginalId;
    let staleGroupId;
    let staleOriginalStatus;
    let staleRetryBeforeCatchupRejected = false;
    let staleSaveFailureReported = false;
    let failedSessionRejected = false;
    let staleMessagePreservedAfterSaveFailure = false;
    let retriedStaleOutbox;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const staleGroup = await registerDmGroup(owned, server.request, staleContext);
      staleGroupId = staleGroup.groupId;
      server.staleNextSend = true;
      try {
        await sendDmMessage(
          owned,
          server.request,
          staleContext,
          'retry after a commit',
        );
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('Group epoch changed')) {
          throw error;
        }
      }
      const outboxPrefix = `dm-outgoing:v1:${staleGroup.groupId}:`;
      const outboxEntries = (await owned.store.loadApplication()).filter(
        ({ key }) => new TextDecoder().decode(key).startsWith(outboxPrefix),
      );
      const oldEntry = outboxEntries[0];
      staleOriginalId = new TextDecoder().decode(oldEntry.key).slice(outboxPrefix.length);
      staleOriginalStatus = JSON.parse(new TextDecoder().decode(oldEntry.value)).status;
      try {
        await retryStaleDmMessage(owned, server.request, staleContext, staleOriginalId);
      } catch (error) {
        staleRetryBeforeCatchupRejected =
          error instanceof Error && error.message.includes('Catch up');
      }
      const staleGroupBytes = Uint8Array.from(
        atob(staleGroup.groupId.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (character) => character.charCodeAt(0),
      );
      const update = owned.identity.self_update(staleGroupBytes);
      update.free();
      owned.identity.merge_pending_commit(staleGroupBytes);
      await saveMlsStateChanges(owned.store, owned.identity);
      try {
        await retryStaleDmMessage({
          ...owned,
          store: {
            ...owned.store,
            commit: async () => { throw new Error('Simulated retry save failure'); },
          },
        }, server.request, staleContext, staleOriginalId);
      } catch (error) {
        staleSaveFailureReported =
          error instanceof Error && error.message.includes('could not be saved safely');
      }
      try {
        await retryStaleDmMessage(owned, server.request, staleContext, staleOriginalId);
      } catch (error) {
        failedSessionRejected =
          error instanceof Error && error.message.includes('must be restored');
      }
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      const entries = await owned.store.loadApplication();
      const old = entries.find(({ key }) =>
        new TextDecoder().decode(key) === `dm-outgoing:v1:${staleGroupId}:${staleOriginalId}`,
      );
      staleMessagePreservedAfterSaveFailure =
        JSON.parse(new TextDecoder().decode(old.value)).status === 'failed';
      staleRetry = await retryStaleDmMessage(
        owned,
        server.request,
        staleContext,
        staleOriginalId,
      );
      retriedStaleOutbox = await loadDmOutbox(owned, staleContext);
    });
    const recoveryContext = {
      serverAudience: 'server-1',
      roomId: 'message-recovery-room',
      participants: ['alice', 'bob'],
    };
    const operationJournal = new Map();
    let responseLosses = 2;
    let recoveryAppends = 0;
    const recoveryAttempts = [];
    const recoveryRequest = async (event, payload, options) => {
      if (event !== 'clientMlsSend') {
        return server.request(event, payload, options);
      }
      const operationId = options.operationId;
      const digest = JSON.stringify(payload);
      recoveryAttempts.push({ operationId, digest });
      let prior = operationJournal.get(operationId);
      if (prior && prior.digest !== digest) {
        return {
          outcome: { success: false, code: 'outcome_unknown', message: 'Operation conflict' },
        };
      }
      if (!prior) {
        recoveryAppends += 1;
        prior = {
          digest,
          response: {
            outcome: { success: true },
            result: {
              action: event,
              success: true,
              groupId: payload.groupId,
              epoch: payload.epoch,
              serverSeq: 1,
            },
          },
        };
        operationJournal.set(operationId, prior);
      }
      if (responseLosses > 0) {
        responseLosses -= 1;
        throw new Error('Simulated lost accepted send response');
      }
      return prior.response;
    };
    let recoveryMessageId;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await registerDmGroup(owned, server.request, recoveryContext);
      try {
        await sendDmMessage(owned, recoveryRequest, recoveryContext, 'recover after restart');
        throw new Error('Expected simulated transport failure');
      } catch (error) {
        if (!(error instanceof Error) ||
          error.message !== 'Simulated lost accepted send response') {
          throw error;
        }
      }
      recoveryMessageId = (await loadDmOutbox(owned, recoveryContext))[0].messageId;
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await retryPendingDmMessage(
        owned,
        recoveryRequest,
        recoveryContext,
        recoveryMessageId,
      );
    });
    const recoveryReplayedExactRequest =
      recoveryAttempts.length === 3 &&
      recoveryAttempts.every(
        (attempt) => attempt.operationId === recoveryAttempts[0].operationId &&
          attempt.digest === recoveryAttempts[0].digest,
      );
    const unknownMessageContext = {
      ...recoveryContext, roomId: 'message-unknown-durable-room',
    };
    const unknownMessageAttempts = [];
    let unknownMessageAppends = 0;
    let originalCiphertext;
    const unknownMessageRequest = async (event, payload, options) => {
      if (event !== 'clientMlsSend') return server.request(event, payload, options);
      unknownMessageAttempts.push({ payload: { ...payload }, operationId: options.operationId });
      if (!originalCiphertext) {
       originalCiphertext = payload.payload;
       unknownMessageAppends += 1;
       return {
         outcome: { success: false, code: 'outcome_unknown', message: 'Unknown send outcome' },
         result: { action: event, success: true, groupId: payload.groupId, epoch: payload.epoch, serverSeq: 1 },
       };
      }
      if (payload.payload !== originalCiphertext) throw new Error('Ciphertext changed on recovery');
      return {
       outcome: { success: true },
       result: { action: event, success: true, groupId: payload.groupId, epoch: payload.epoch, serverSeq: 1 },
      };
    };
    let unknownMessageRejected = false;
    let unknownMessageId;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await registerDmGroup(owned, server.request, unknownMessageContext);
      try {
       await sendDmMessage(owned, unknownMessageRequest, unknownMessageContext, 'unknown send');
      } catch (error) {
       unknownMessageRejected = error instanceof Error && error.message === 'Unknown send outcome';
      }
      unknownMessageId = (await loadDmOutbox(owned, unknownMessageContext))[0].messageId;
    });
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await retryPendingDmMessage(owned, unknownMessageRequest, unknownMessageContext, unknownMessageId);
    });
    const legacyUnknownContext = { ...recoveryContext, roomId: 'message-unknown-legacy-room' };
    const legacyUnknownOperations = [];
    let legacyUnknownId;
    const legacyUnknownRequest = async (event, payload, options) => {
      if (event !== 'clientMlsSend') return server.request(event, payload, options);
      legacyUnknownOperations.push(options.operationId);
      return { outcome: { success: false, code: 'outcome_unknown', message: 'Unknown legacy outcome' } };
    };
    server.supportsDurableRefs = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await registerDmGroup(owned, server.request, legacyUnknownContext);
      try {
       await sendDmMessage(owned, legacyUnknownRequest, legacyUnknownContext, 'legacy send');
      } catch (error) {
       if (!(error instanceof Error) || error.message !== 'Unknown legacy outcome') throw error;
      }
      legacyUnknownId = (await loadDmOutbox(owned, legacyUnknownContext))[0].messageId;
    });
    server.supportsDurableRefs = true;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
       await retryPendingDmMessage(owned, legacyUnknownRequest, legacyUnknownContext, legacyUnknownId);
      } catch (error) {
       if (!(error instanceof Error) || error.message !== 'Unknown legacy outcome') throw error;
      }
    });
    const legacyLeaseContext = { ...recoveryContext, roomId: 'message-legacy-lease-room' };
    let legacyLeaseId;
    let legacyLeaseCalls = 0;
    const legacyLeaseRequest = async (event, payload, options) => {
      if (event !== 'clientMlsSend') return server.request(event, payload, options);
      legacyLeaseCalls += 1;
      return { outcome: { success: false, code: 'lease_superseded', message: 'Lease superseded' } };
    };
    server.supportsDurableRefs = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await registerDmGroup(owned, server.request, legacyLeaseContext);
      try {
        await sendDmMessage(owned, legacyLeaseRequest, legacyLeaseContext, 'legacy lease send');
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Lease superseded') throw error;
      }
      legacyLeaseId = (await loadDmOutbox(owned, legacyLeaseContext))[0].messageId;
    });
    server.supportsDurableRefs = true;
    let legacyLeaseRetryRejected = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      try {
        await retryPendingDmMessage(owned, legacyLeaseRequest, legacyLeaseContext, legacyLeaseId);
      } catch (error) {
        legacyLeaseRetryRejected = error instanceof Error && error.message.includes('cannot be safely retried');
      }
    });
    const concurrentContext = {
      serverAudience: 'server-1',
      roomId: 'message-concurrency-room',
      participants: ['alice', 'bob'],
    };
    let concurrentRejected = false;
    let sendWaitedForManifestLock = false;
    await runAsMlsDeviceOwner(baseInput('alice'), async (owned) => {
      await registerDmGroup(owned, server.request, concurrentContext);
      let releaseSend;
      let notifySend;
      const requestStarted = new Promise((resolve) => { notifySend = resolve; });
      const released = new Promise((resolve) => { releaseSend = resolve; });
      const delayedRequest = async (event, payload, options) => {
        if (event === 'clientMlsSend') {
          notifySend();
          await released;
        }
        return server.request(event, payload, options);
      };
      const firstSend = sendDmMessage(
        owned, delayedRequest, concurrentContext, 'first concurrent message',
      );
      await requestStarted;
      try {
        await sendDmMessage(owned, delayedRequest, concurrentContext, 'second concurrent message');
      } catch (error) {
        concurrentRejected =
          error instanceof Error && error.message.includes('already in progress');
      } finally {
        releaseSend();
      }
      await firstSend;
      const digest = new Uint8Array(await crypto.subtle.digest(
        'SHA-256', encoder.encode(concurrentContext.serverAudience),
      ));
      const lockName = `mls-manifests:v1:${Array.from(digest, (byte) =>
        byte.toString(16).padStart(2, '0')).join('')}`;
      let releaseLock;
      let notifyLock;
      const lockHeld = new Promise((resolve) => { notifyLock = resolve; });
      const lockReleased = new Promise((resolve) => { releaseLock = resolve; });
      const held = navigator.locks.request(lockName, async () => {
        notifyLock();
        await lockReleased;
      });
      await lockHeld;
      const sendsBefore = server.sends.length;
      const pendingSend = sendDmMessage(
        owned, server.request, concurrentContext, 'manifest lock send',
      );
      const manifestKey = `mls-manifest-state-v1:${JSON.stringify(['server-1', 'alice'])}`;
      const savedManifest = localStorage.getItem(manifestKey);
      const revokedManifest = JSON.parse(savedManifest);
      revokedManifest.manifest.devices[0].status = 'revoked';
      try {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const locks = await navigator.locks.query();
          if (locks.pending?.some((lock) => lock.name === lockName)) {
            sendWaitedForManifestLock = server.sends.length === sendsBefore;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        localStorage.setItem(manifestKey, JSON.stringify(revokedManifest));
      } finally {
        releaseLock();
      }
      await held;
      try {
        await pendingSend;
        sendWaitedForManifestLock = false;
      } catch (error) {
        sendWaitedForManifestLock = sendWaitedForManifestLock &&
          error instanceof Error && error.message.includes('not trusted') &&
          server.sends.length === sendsBefore;
      } finally {
        localStorage.setItem(manifestKey, savedManifest);
      }
      await sendDmMessage(owned, server.request, concurrentContext, 'manifest lock send');
    });

    const longUser = 'u'.repeat(100);
    const longDevice = 'd'.repeat(128);
    localStorage.setItem(
      `mls-device-id-v1:${JSON.stringify(['server-1', longUser])}`,
      longDevice,
    );
    const longIdentityContext = {
      serverAudience: 'server-1',
      roomId: 'long-identity-room',
      participants: [longUser, 'bob'],
    };
    let longIdentityOutbox;
    await runAsMlsDeviceOwner(baseInput(longUser), async (owned) => {
      await registerDmGroup(owned, server.request, longIdentityContext);
      installMockManifest(longUser, owned);
      await sendDmMessage(owned, server.request, longIdentityContext, 'long identity');
      longIdentityOutbox = await loadDmOutbox(owned, longIdentityContext);
    });

    return {
      first,
      simultaneous,
      initial,
      restarted,
      sameDeviceKey,
      firstUploads,
      totalUploads,
      uploadedPackageCount: server.uploads[0]?.length ?? 0,
      firstUploadFailed,
      packagesBeforeRetry,
      retry,
      missingStateRejected,
      missingStateDidNotPublish,
      retryPackageBatchMatches,
      deviceIdsStableAndDistinct:
        /^[A-Za-z0-9_=-]{1,128}$/.test(aliceId ?? '') &&
        /^[A-Za-z0-9_=-]{1,128}$/.test(bobId ?? '') &&
        aliceId !== bobId,
      basePathAssetLoaded,
      encodedIdentityLength: encoder.encode(published[0] ?? '').length,
      migrated, migrationUploaded, migrationPreservedIdentity,
      preservedLegacyBatch: preservedLegacyBatch !== undefined,
      noRefillAtThreshold, refillCount, refillOnlyOnce,
      liveNoRefillAtThreshold, liveUploadFailure, liveRetrySameBatch, liveLeaseStable,
      liveFailedSaveReported, liveFailedSessionRejected,
      lostUploadReported, consumedPackageStayedConsumed,
      oldServerRejected, oldServerDidNotUpload, retryAfterServerUpgrade,
      whileOwned, heldSession, afterRelease, callbackFailureReported, afterFailure,
      lostGroupResponse, registration, sameGroupRetried, competingRegistration,
      wrongGroupContextRejected, catchingUp, serverRollbackRejected,
      failedSaveReported, failedSaveDidNotRegister, recoveredFromFailedSave,
      messageFirstAttemptFailed,
      offlineSendRejected,
      offlineSendDidNotReachServer,
      messageSendError,
      messageRetryUsedSameOperation,
      messageIdsDidNotRepeat,
      failedOutbox, sentOutbox,
      ownMessageSync,
      losingMessageRegistration,
      acceptedWelcome,
      receivedMessages,
      gapSaveFailureReported,
      historyAfterFailedGapSave,
      acknowledgementFailureReported,
      historyAfterFailedAck,
      recoveredHistory,
      syncAfterFailedAck,
      restoredLegacyGap, historyAfterNewGap, wrongEpochGapRejected,
      lateSaveFailed, historyAfterLateSaveFailure, lateHistories, reusedCounterRejected,
      sentSeenVector, seenSaveFailed, seenBeforeRetry, seenReported, seenReportedAgain,
      invalidReceiptSecurityRejected, legacyReceiptReadable, restoredReceiptSecurityInfo,
      seenClearSaveFailed, seenBeforeClearRetry, seenProgress, seenCleared,
      sameDeviceHistory, legacyMessageHistory, ownDeviceSeenHistory,
      invalidSeenResults, historyAfterInvalidSeen, invalidSeenMemberRejected,
      largeSeenCiphertextBytes,
      invalidSequenceRejected,
      invitationResponseLost, invitationRetried, recoveredInvitationWelcome, invitationMessage,
      removedEpochRetryRejected, unavailableEpochRetryRejected, historicalRetryTransportUsed,
      invitationCommitCount: invitationLog.filter((entry) => entry.kind === 'commit').length,
      invitationRetriedExact: invitationCommits.every((attempt) =>
        attempt.operationId === invitationCommits[0].operationId &&
        JSON.stringify(attempt.payload) === JSON.stringify(invitationCommits[0].payload)),
      forgedPackageRejected, forgedCommitAttempted,
      missingDeviceRejected, missingDeviceCommitAttempted,
      staleInvitationRejected, staleInvitationCleared,
      welcomePendingRejected, welcomePendingRetried,
      invitationSaveFailureReported, invitationFailedSessionRejected, failedSaveCommitAttempted,
      uncertainInvitationRejected, uncertainTrustRejected, uncertainCancellationRejected,
      rejectedInvitationCancelled, uncertainOperations,
      unsupportedInvitationRejected, unsupportedClaimAttempted,
      unsupportedClaimsRejected, unsupportedClaimsAttempted,
      missingDevicePreservedPackages, forgedCredentialRejected, partialClaimRejected,
      recoveredUnknownId, recoveredUnknownAppends: recoveredUnknownRefs.size, recoveredUnknownAttempts,
      unauthorizedCancellationRejected,
      pendingInvitationBlocksSend, pendingInvitationBlocksSync,
      pendingInvitationBlocksRetry, pendingInvitationTransportUsed,
      staleRetry,
      staleOriginalId,
      staleOriginalStatus,
      staleRetryBeforeCatchupRejected,
      staleSaveFailureReported,
      failedSessionRejected,
      staleMessagePreservedAfterSaveFailure,
      retriedStaleOutbox,
      recoveryAppends,
      recoveryReplayedExactRequest,
      unknownMessageRejected, unknownMessageAppends, unknownMessageAttempts, legacyUnknownOperations,
      legacyLeaseRetryRejected, legacyLeaseCalls,
      longIdentityOutbox, legacyLeaseCalls,
      concurrentRejected, sendWaitedForManifestLock, invitationWaitedForManifestLock,
      messageSendResult,
    };
  });

  assert.notEqual(result.first.acquired, result.simultaneous.acquired);
  assert.equal(result.initial.acquired, true);
  assert.equal(result.restarted.acquired, true);
  assert.equal(result.sameDeviceKey, true, 'restored identity key is stable');
  assert.equal(result.firstUploads, 1, 'initial batch uploads once');
  assert.equal(result.uploadedPackageCount, 20, 'uploads 20 KeyPackages');
  assert.equal(result.firstUploadFailed, true);
  assert.equal(result.packagesBeforeRetry, 1);
  assert.equal(result.retry.acquired, true);
  assert.equal(result.totalUploads, 2, 'retry uploads the pending batch');
  assert.equal(result.missingStateRejected, true);
  assert.equal(result.missingStateDidNotPublish, true);
  assert.equal(result.retryPackageBatchMatches, true);
  assert.equal(result.deviceIdsStableAndDistinct, true);
  assert.equal(result.basePathAssetLoaded, true, 'Wasm uses configured basePath');
  assert.equal(result.encodedIdentityLength, 44);
  assert.equal(result.migrated.acquired, true);
  assert.equal(result.migrationUploaded, true);
  assert.equal(result.migrationPreservedIdentity, true);
  assert.equal(result.preservedLegacyBatch, true);
  assert.equal(result.noRefillAtThreshold, true);
  assert.equal(result.refillCount, 15);
  assert.equal(result.refillOnlyOnce, true);
  assert.equal(result.liveNoRefillAtThreshold, true);
  assert.equal(result.liveUploadFailure, true);
  assert.equal(result.liveRetrySameBatch, true);
  assert.equal(result.liveLeaseStable, true);
  assert.equal(result.liveFailedSaveReported, true);
  assert.equal(result.liveFailedSessionRejected, true);
  assert.equal(result.lostUploadReported, true);
  assert.equal(result.consumedPackageStayedConsumed, true);
  assert.equal(result.oldServerRejected, true);
  assert.equal(result.oldServerDidNotUpload, true);
  assert.equal(result.retryAfterServerUpgrade.acquired, true);
  assert.equal(result.whileOwned.acquired, false);
  assert.equal(result.heldSession.acquired, true);
  assert.ok(result.heldSession.value.stateEntries > 0);
  assert.equal(result.heldSession.value.keyLength, 32);
  assert.equal(result.afterRelease.acquired, true);
  assert.equal(result.callbackFailureReported, true);
  assert.equal(result.afterFailure.acquired, true);
  assert.equal(result.lostGroupResponse, true);
  assert.equal(result.registration.acquired, true);
  assert.equal(result.registration.value.status, 'registered');
  assert.equal(result.registration.value.needsCatchUp, false);
  assert.equal(result.sameGroupRetried, true);
  assert.equal(result.competingRegistration.acquired, true);
  assert.equal(result.competingRegistration.value.status, 'awaiting-welcome');
  assert.equal(result.competingRegistration.value.groupId, result.registration.value.groupId);
  assert.equal(result.wrongGroupContextRejected, true);
  assert.equal(result.catchingUp.value.needsCatchUp, true);
  assert.equal(result.serverRollbackRejected, true);
  assert.equal(result.failedSaveReported, true);
  assert.equal(result.failedSaveDidNotRegister, true);
  assert.equal(result.recoveredFromFailedSave.value.status, 'registered');
  assert.equal(result.messageFirstAttemptFailed, true);
  assert.equal(result.offlineSendRejected, true);
  assert.equal(result.offlineSendDidNotReachServer, true);
  assert.equal(result.messageRetryUsedSameOperation, true);
  assert.equal(result.messageIdsDidNotRepeat, true);
  assert.equal(result.sendWaitedForManifestLock, true);
  assert.equal(result.invitationWaitedForManifestLock, true);
  assert.equal(result.removedEpochRetryRejected, true);
  assert.equal(result.unavailableEpochRetryRejected, true);
  assert.equal(result.historicalRetryTransportUsed, false);
  assert.equal(result.failedOutbox.length, 1);
  assert.equal(result.failedOutbox[0].status, 'failed');
  assert.equal(result.failedOutbox[0].errorCode, 'transport');
  assert.equal(result.sentOutbox.length, 2);
  assert.equal(result.sentOutbox[0].status, 'sent');
  assert.equal(result.sentOutbox[0].serverSeq, 1);
  assert.equal(result.sentOutbox[0].errorCode, undefined);
  assert.equal('ciphertext' in result.sentOutbox[0], false);
  assert.equal('lease' in result.sentOutbox[0], false);
  assert.equal(result.ownMessageSync.lastProcessedSeq, 2);
  assert.deepEqual(result.ownMessageSync.messages, []);
  assert.equal(result.losingMessageRegistration.value.status, 'awaiting-welcome');
  assert.equal(result.acceptedWelcome.epoch, 1);
  assert.equal(result.acceptedWelcome.serverSeq, 3);
  assert.equal(result.acceptedWelcome.trustedMembers.length, 2);
  assert.equal(result.receivedMessages.messages.length, 1);
  assert.equal(result.receivedMessages.messages[0].body, 'after join');
  assert.equal(result.receivedMessages.messages[0].epoch, 1);
  assert.deepEqual(result.receivedMessages.gaps, []);
  assert.equal(result.gapSaveFailureReported, true);
  assert.equal(result.historyAfterFailedGapSave.messages.length, 1);
  assert.deepEqual(result.historyAfterFailedGapSave.gaps, []);
  assert.equal(result.acknowledgementFailureReported, true);
  assert.deepEqual(result.historyAfterFailedAck, result.recoveredHistory);
  assert.deepEqual(result.recoveredHistory.messages.map((message) => message.body),
    ['after join', 'after a missing message']);
  assert.equal(result.recoveredHistory.gaps.length, 1);
  assert.equal(result.recoveredHistory.gaps[0].expectedCounter, 2);
  assert.equal(result.recoveredHistory.gaps[0].receivedCounter, 3);
  assert.equal(result.restoredLegacyGap.gaps[0].epoch, 1);
  const gapRanges = (history) => history.gaps.map(
    (gap) => [gap.expectedCounter, gap.receivedCounter],
  );
  assert.deepEqual(gapRanges(result.historyAfterNewGap), [[2, 3], [4, 7]]);
  assert.equal(result.wrongEpochGapRejected, true);
  assert.equal(result.lateSaveFailed, true);
  assert.deepEqual(result.historyAfterLateSaveFailure, result.historyAfterNewGap);
  assert.deepEqual(gapRanges(result.lateHistories[0]), [[2, 3], [4, 5], [6, 7]]);
  assert.deepEqual(gapRanges(result.lateHistories[1]), [[2, 3], [6, 7]]);
  assert.deepEqual(gapRanges(result.lateHistories[2]), [[2, 3]]);
  assert.deepEqual(
    result.lateHistories[2].messages.slice(-4).map((message) => message.body),
    ['delivered first', 'delayed second', 'delayed first', 'delayed third'],
  );
  assert.equal(result.reusedCounterRejected, true);
  assert.deepEqual(result.sentSeenVector, [[0, result.initial.deviceId, 1]]);
  assert.equal(result.seenSaveFailed, true);
  assert.deepEqual(result.seenBeforeRetry.seenDiscrepancies, []);
  assert.equal(result.seenReported.seenDiscrepancies.length, 1);
  assert.deepEqual(result.seenReported.messages[0].security, {
    identityFingerprint: 'A'.repeat(40),
    manifestSequence: 1,
    memberDeviceCount: 3,
    receivedAt: result.seenReported.messages[0].security.receivedAt,
  });
  assert.ok(Number.isSafeInteger(result.seenReported.messages[0].security.receivedAt));
  assert.equal(result.invalidReceiptSecurityRejected, true);
  assert.equal(result.legacyReceiptReadable, true);
  assert.equal(result.restoredReceiptSecurityInfo.senderUserId, 'bob');
  assert.equal(result.restoredReceiptSecurityInfo.openPgpFingerprint, 'A'.repeat(40));
  assert.equal(result.restoredReceiptSecurityInfo.memberDeviceCount, 3);
  assert.equal(result.restoredReceiptSecurityInfo.identityTrust, 'trusted');
  assert.ok(!JSON.stringify(result.restoredReceiptSecurityInfo).includes('seen report'));
  assert.deepEqual(result.seenReported.seenDiscrepancies[0], {
    userId: 'alice', deviceId: result.initial.deviceId, epoch: 2,
    expectedCounter: 1, reportedCounter: 1, reporterUserId: 'bob',
    reporterDeviceId: result.retry.deviceId,
    serverSeq: result.seenReported.messages[0].serverSeq,
  });
  assert.deepEqual(result.seenReportedAgain.seenDiscrepancies, [{
    ...result.seenReported.seenDiscrepancies[0],
    reportedCounter: 2,
    serverSeq: result.seenReportedAgain.messages[1].serverSeq,
  }]);
  assert.equal(result.seenClearSaveFailed, true);
  assert.deepEqual(result.seenBeforeClearRetry, result.seenReportedAgain);
  assert.deepEqual(result.seenProgress.seenDiscrepancies, [{
    ...result.seenReportedAgain.seenDiscrepancies[0], expectedCounter: 2,
  }]);
  assert.deepEqual(result.seenCleared.seenDiscrepancies, []);
  const sameDeviceMessages = result.sameDeviceHistory.messages.filter(
    (message) => message.body === 'seen target' || message.body === 'same device ID',
  );
  assert.equal(sameDeviceMessages.length, 2);
  assert.notEqual(sameDeviceMessages[0].userId, sameDeviceMessages[1].userId);
  assert.equal(sameDeviceMessages[0].deviceId, sameDeviceMessages[1].deviceId);
  assert.notEqual(sameDeviceMessages[0].messageId, sameDeviceMessages[1].messageId);
  assert.ok(result.legacyMessageHistory.messages.some(
    (message) => message.body === 'legacy message without seen',
  ));
  assert.deepEqual(result.ownDeviceSeenHistory.seenDiscrepancies, []);
  assert.deepEqual(result.invalidSeenResults, [true, true]);
  assert.deepEqual(result.historyAfterInvalidSeen, result.ownDeviceSeenHistory);
  assert.equal(result.invalidSeenMemberRejected, true);
  assert.ok(result.largeSeenCiphertextBytes > 3300 && result.largeSeenCiphertextBytes <= 16 * 1024);
  assert.deepEqual(result.syncAfterFailedAck.messages, []);
  assert.equal(result.invalidSequenceRejected, true);
  assert.equal(result.invitationResponseLost, true);
  assert.equal(result.invitationRetried.serverSeq, 1);
  assert.equal(result.invitationCommitCount, 1);
  assert.equal(result.invitationRetriedExact, true);
  assert.equal(result.recoveredInvitationWelcome.epoch, 1);
  assert.equal(result.invitationMessage.messages[0].body, 'after recovered invitation');
  assert.equal(result.forgedPackageRejected, true);
  assert.equal(result.forgedCommitAttempted, false);
  assert.equal(result.missingDeviceRejected, true);
  assert.equal(result.missingDeviceCommitAttempted, false);
  assert.equal(result.staleInvitationRejected, true);
  assert.equal(result.staleInvitationCleared, true);
  assert.equal(result.welcomePendingRejected, true);
  assert.equal(result.welcomePendingRetried, true);
  assert.equal(result.invitationSaveFailureReported, true);
  assert.equal(result.invitationFailedSessionRejected, true);
  assert.equal(result.failedSaveCommitAttempted, false);
  assert.equal(result.uncertainInvitationRejected, true);
  assert.equal(result.uncertainTrustRejected, true);
  assert.equal(result.uncertainCancellationRejected, true);
  assert.equal(result.rejectedInvitationCancelled, true);
  assert.equal(result.uncertainOperations.length, 2);
  assert.notEqual(result.uncertainOperations[0], result.uncertainOperations[1]);
  assert.equal(result.unsupportedInvitationRejected, true);
  assert.equal(result.unsupportedClaimAttempted, false);
  assert.equal(result.unsupportedClaimsRejected, true);
  assert.equal(result.unsupportedClaimsAttempted, false);
  assert.equal(result.missingDevicePreservedPackages, true);
  assert.equal(result.forgedCredentialRejected, true);
  assert.equal(result.partialClaimRejected, true);
  assert.equal(result.recoveredUnknownId.serverSeq, 1);
  assert.equal(result.recoveredUnknownAppends, 1);
  assert.notEqual(result.recoveredUnknownAttempts[0].operationId, result.recoveredUnknownAttempts[1].operationId);
  assert.notEqual(result.recoveredUnknownAttempts[0].payload.lease, result.recoveredUnknownAttempts[1].payload.lease);
  assert.equal(result.unauthorizedCancellationRejected, true);
  assert.equal(result.pendingInvitationBlocksSend, true);
  assert.equal(result.pendingInvitationBlocksSync, true);
  assert.equal(result.pendingInvitationBlocksRetry, true);
  assert.equal(result.pendingInvitationTransportUsed, false);
  assert.equal(result.staleOriginalStatus, 'failed');
  assert.equal(result.staleRetryBeforeCatchupRejected, true);
  assert.equal(result.staleSaveFailureReported, true);
  assert.equal(result.failedSessionRejected, true);
  assert.equal(result.staleMessagePreservedAfterSaveFailure, true);
  assert.equal(result.staleRetry.epoch, 1);
  assert.notEqual(result.staleRetry.messageId, result.staleOriginalId);
  assert.equal(result.retriedStaleOutbox.length, 1);
  assert.equal(result.retriedStaleOutbox[0].messageId, result.staleRetry.messageId);
  assert.equal(result.recoveryAppends, 1);
  assert.equal(result.recoveryReplayedExactRequest, true);
  assert.equal(result.unknownMessageRejected, true);
  assert.equal(result.unknownMessageAppends, 1);
  assert.notEqual(result.unknownMessageAttempts[0].operationId, result.unknownMessageAttempts[1].operationId);
  assert.equal(result.unknownMessageAttempts[0].payload.payload, result.unknownMessageAttempts[1].payload.payload);
  assert.equal(result.legacyUnknownOperations[0], result.legacyUnknownOperations[1]);
  assert.equal(result.legacyLeaseRetryRejected, true);
  assert.equal(result.longIdentityOutbox[0].body, 'long identity');
  assert.equal(result.legacyLeaseCalls, 1);
  assert.equal(result.concurrentRejected, true);
  console.log('MLS device bootstrap browser check passed.');
} finally {
  await browser.close();
}
