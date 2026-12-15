import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openModuleEvent,
  sendModuleAction,
  type ModuleEventScope,
} from './moduleEvents';
import { parsePluginManifest } from './contract';

const mocks = vi.hoisted(() => ({
  plain: '',
  recipients: {} as Record<string, string>,
  sent: null as any,
  request: vi.fn(async (_url: string, init: any) => {
    mocks.sent = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({ eventId: 'event', sequence: 1, createdAt: 1 }),
    };
  }),
}));
vi.mock('../utils/authenticatedTransport', () => ({
  authenticatedFetch: (...args: any[]) =>
    mocks.request(...(args as [string, any])),
}));
vi.mock('../utils/gpg', () => ({
  loadKeysForServerAsync: async () => ({
    userId: 'alice',
    privateKey: 'private',
    publicKey: 'alice-key',
  }),
  loadUserPublicKeyEntries: () => ({
    alice: { publicKey: 'alice-key' },
    bob: { publicKey: 'bob-key' },
    eve: { publicKey: 'eve-key' },
  }),
  filterPubKeysForEncryption: () => ({
    alice: 'alice-key',
    bob: 'bob-key',
    eve: 'eve-key',
  }),
  signDetachedText: async (input: string) => `signed:${input}`,
  verifyDetachedTextSignature: async (input: string, signature: string) =>
    signature === `signed:${input}`,
  encryptForAllUsers: async (
    plain: string,
    recipients: Record<string, string>,
  ) => {
    mocks.plain = plain;
    mocks.recipients = recipients;
    return 'opaque-ciphertext';
  },
  decryptMessageForUser: async () => mocks.plain,
}));

const scope: ModuleEventScope = {
  account: { serverId: 'server', userId: 'alice', roomId: 'room' },
  roomName: 'general',
  participantIds: ['alice', 'bob'],
  blockedUsers: [],
  binding: {
    roomId: 'room',
    moduleId: 'game@1',
    digest: 'a'.repeat(64),
    paramsCiphertext: '',
    createdBy: 'alice',
    tenantId: 'tenant',
  },
  manifest: parsePluginManifest({
    specVersion: 1,
    id: 'game@1',
    kind: 'display',
    displayName: 'Game',
    artifactDigest: 'a'.repeat(64),
    artifactEncoding: 'gzip',
    permissions: ['room:events'],
    externalChat: 'hidden',
    eventKinds: [{ kind: 'move', ephemeral: true }],
  }),
};

describe('host-owned E2EE module events', () => {
  beforeEach(() => vi.clearAllMocks());

  it('encrypts to host-selected participants and sends no plaintext payload or chosen sender', async () => {
    await sendModuleAction(
      scope,
      { kind: 'move', payload: { dx: 1 }, ephemeral: true },
      new AbortController().signal,
    );
    expect(mocks.recipients).toEqual({ alice: 'alice-key', bob: 'bob-key' });
    expect(mocks.sent.ciphertext).toBe('opaque-ciphertext');
    expect(mocks.sent.payload).toBeUndefined();
    expect(mocks.sent.senderUserId).toBeUndefined();
    const event = await openModuleEvent(scope, {
      ...mocks.sent,
      id: 'event',
      senderUserId: 'alice',
      sequence: 0,
      createdAt: 1,
    });
    expect(event.payload).toEqual({ dx: 1 });
  });

  it('rejects sender, persistence and room substitution', async () => {
    await sendModuleAction(
      scope,
      { kind: 'move', payload: { dx: 1 }, ephemeral: true },
      new AbortController().signal,
    );
    const event = {
      ...mocks.sent,
      id: 'event',
      senderUserId: 'alice',
      sequence: 0,
      createdAt: 1,
    };
    await expect(
      openModuleEvent(scope, { ...event, roomId: 'private-dm' }),
    ).rejects.toThrow('scope');
    await expect(
      openModuleEvent(scope, { ...event, senderUserId: 'bob' }),
    ).rejects.toThrow('proof');
    await expect(
      openModuleEvent(scope, { ...event, ephemeral: false }),
    ).rejects.toThrow('scope');
    await expect(
      openModuleEvent(
        { ...scope, binding: { ...scope.binding, tenantId: 'other' } },
        event,
      ),
    ).rejects.toThrow('signature');
  });

  it('cannot send a revoked or undeclared action', async () => {
    await expect(
      sendModuleAction(
        scope,
        { kind: 'send-chat', payload: 'fake', ephemeral: true },
        new AbortController().signal,
      ),
    ).rejects.toThrow('grant');
    const controller = new AbortController();
    controller.abort();
    await expect(
      sendModuleAction(
        scope,
        { kind: 'move', payload: { dx: 1 }, ephemeral: true },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
