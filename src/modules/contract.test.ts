import { describe, expect, it, vi } from 'vitest';
import {
  parsePluginManifest,
  pluginContextKey,
  PLUGIN_PERMISSIONS,
  PLUGIN_SPEC_VERSION,
  type PluginContext,
} from './contract';
import {
  resolvePluginTrust,
  type ApprovedPluginRelease,
  type PluginVerification,
} from './trust';
import { PluginInstanceScope } from './lifetime';
import manifestSchema from './plugin-manifest.schema.json';

const manifestInput = {
  specVersion: 1,
  id: 'text@1',
  kind: 'display',
  displayName: 'Text',
  artifactDigest: 'a'.repeat(64),
  artifactEncoding: 'gzip',
  permissions: ['message:read'],
  externalChat: 'visible',
};

const verification: PluginVerification = {
  artifactDigest: 'a'.repeat(64),
  manifestDigest: 'b'.repeat(64),
  publisherFingerprint: 'app-publisher-key',
  signatureValid: true,
  revoked: false,
};

const release: ApprovedPluginRelease = {
  id: 'text@1',
  artifactDigest: verification.artifactDigest,
  manifestDigest: verification.manifestDigest,
  publisherFingerprint: verification.publisherFingerprint,
};

describe('plugin manifest boundary', () => {
  it('keeps the machine-readable schema fields and enums aligned with the parser', () => {
    expect(manifestSchema.properties.specVersion.const).toBe(
      PLUGIN_SPEC_VERSION,
    );
    expect(manifestSchema.properties.permissions.items.enum).toEqual([
      ...PLUGIN_PERMISSIONS,
    ]);
    expect(Object.keys(manifestSchema.properties).sort()).toEqual(
      [...Object.keys(manifestInput), 'eventKinds'].sort(),
    );
    for (const externalChat of manifestSchema.properties.externalChat.enum) {
      expect(
        parsePluginManifest({ ...manifestInput, externalChat }).externalChat,
      ).toBe(externalChat);
    }
    expect(
      new RegExp(manifestSchema.properties.id.pattern).test(manifestInput.id),
    ).toBe(true);
    expect(
      new RegExp(manifestSchema.properties.artifactDigest.pattern).test(
        manifestInput.artifactDigest,
      ),
    ).toBe(true);
  });

  it.each(['visible', 'collapsible', 'hidden'])(
    'accepts explicit %s chat mode',
    (externalChat) => {
      const manifest = parsePluginManifest({ ...manifestInput, externalChat });
      expect(manifest.externalChat).toBe(externalChat);
      expect(Object.isFrozen(manifest.permissions)).toBe(true);
    },
  );

  it('uses the schema Unicode code-point limit for display names', () => {
    const displayName = '\u{1f3ae}'.repeat(80);
    expect(
      parsePluginManifest({ ...manifestInput, displayName }).displayName,
    ).toBe(displayName);
    expect(() =>
      parsePluginManifest({ ...manifestInput, displayName: `${displayName}x` }),
    ).toThrow();
  });

  it('requires declared, unique event kinds for automatic room actions', () => {
    expect(() =>
      parsePluginManifest({ ...manifestInput, permissions: ['room:events'] }),
    ).toThrow('eventKinds');
    const input = {
      ...manifestInput,
      permissions: ['room:events'],
      eventKinds: [{ kind: 'move', ephemeral: true }],
    };
    expect(parsePluginManifest(input).eventKinds).toEqual(input.eventKinds);
    expect(() =>
      parsePluginManifest({
        ...input,
        eventKinds: [...input.eventKinds, ...input.eventKinds],
      }),
    ).toThrow('Duplicate');
    expect(() =>
      parsePluginManifest({
        ...input,
        eventKinds: [{ kind: 'host:access', ephemeral: true }],
      }),
    ).toThrow();
  });

  it.each([undefined, null, 'optional'])(
    'rejects invalid chat mode %s',
    (externalChat) => {
      expect(() =>
        parsePluginManifest({ ...manifestInput, externalChat }),
      ).toThrow();
    },
  );

  it.each([
    { trusted: true },
    { firstParty: true },
    { permissions: ['network:*'] },
    { permissions: ['message:read', 'message:read'] },
    { id: '../text@1' },
    { specVersion: 2 },
    { artifactDigest: 'unverified' },
    { id: 'text@1\n' },
    { artifactDigest: `${'a'.repeat(64)}\n` },
    { artifactEncoding: 'identity' },
    { artifactEncoding: undefined },
  ])(
    'rejects unsupported or self-authorizing manifest fields %j',
    (override) => {
      expect(() =>
        parsePluginManifest({ ...manifestInput, ...override }),
      ).toThrow();
    },
  );

  it('allows transforms only with read/render permissions and no room sending', () => {
    const { externalChat: _externalChat, ...transform } = manifestInput;
    const input = {
      ...transform,
      kind: 'content-transform',
      permissions: ['message:read', 'message:render-override'],
    };
    expect(parsePluginManifest(input).kind).toBe('content-transform');
    expect(() =>
      parsePluginManifest({
        ...input,
        permissions: [...input.permissions, 'room:events'],
      }),
    ).toThrow();
  });

  it('separates every security-context dimension without delimiter collisions', () => {
    const context: PluginContext = {
      serverId: 'server',
      accountId: 'account',
      sessionGeneration: 'session',
      roomId: 'room',
      artifactDigest: 'a'.repeat(64),
      grantGeneration: 'grant',
    };
    for (const field of Object.keys(context) as (keyof PluginContext)[]) {
      expect(
        pluginContextKey({ ...context, [field]: `${context[field]}:next` }),
      ).not.toBe(pluginContextKey(context));
    }
    expect(
      pluginContextKey({ ...context, serverId: 'a:b', accountId: 'c' }),
    ).not.toBe(
      pluginContextKey({ ...context, serverId: 'a', accountId: 'b:c' }),
    );
  });
});

describe('app-owned plugin endorsement', () => {
  const manifest = parsePluginManifest(manifestInput);

  it('does not endorse any release by default', () => {
    expect(resolvePluginTrust(manifest, verification)).toBe('third-party');
  });

  it('requires an exact app-approved release and publisher for either badge', () => {
    expect(
      resolvePluginTrust(manifest, verification, {
        firstParty: [release],
        trusted: [],
      }),
    ).toBe('first-party');
    expect(
      resolvePluginTrust(manifest, verification, {
        firstParty: [],
        trusted: [release],
      }),
    ).toBe('trusted');
  });

  it.each([
    { signatureValid: false },
    { revoked: true },
    { artifactDigest: 'c'.repeat(64) },
    { manifestDigest: 'invalid' },
    { publisherFingerprint: '' },
  ])('rejects invalid verification %j', (override) => {
    expect(() =>
      resolvePluginTrust(manifest, { ...verification, ...override }),
    ).toThrow();
  });

  it.each([
    { publisherFingerprint: 'attacker' },
    { manifestDigest: 'c'.repeat(64) },
  ])(
    'rejects copied first-party IDs with mismatched release identity %j',
    (override) => {
      expect(() =>
        resolvePluginTrust(
          manifest,
          { ...verification, ...override },
          {
            firstParty: [release],
            trusted: [],
          },
        ),
      ).toThrow();
    },
  );

  it('does not inherit endorsement for an unapproved third-party digest', () => {
    expect(
      resolvePluginTrust(
        manifest,
        { ...verification, manifestDigest: 'c'.repeat(64) },
        {
          firstParty: [],
          trusted: [release],
        },
      ),
    ).toBe('third-party');
  });
});

describe('plugin instance revocation', () => {
  const context: PluginContext = {
    serverId: 'server',
    accountId: 'account',
    sessionGeneration: 'session',
    roomId: 'room',
    artifactDigest: 'a'.repeat(64),
    grantGeneration: 'grant',
  };

  it('revokes before cleanup, runs cleanup once, and rejects new work', () => {
    const scope = new PluginInstanceScope(context);
    const cleanup = vi.fn(() => expect(scope.signal.aborted).toBe(true));
    scope.registerCleanup(cleanup);
    scope.dispose();
    scope.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(() => scope.run(async () => 'late')).toThrow('revoked');
    expect(() => scope.registerCleanup(vi.fn())).toThrow('revoked');
  });

  it('does not skip remaining cleanup when a handler throws', () => {
    const scope = new PluginInstanceScope(context);
    const cleanup = vi.fn();
    scope.registerCleanup(() => {
      throw new Error('broken listener');
    });
    scope.registerCleanup(cleanup);
    expect(() => scope.dispose()).toThrow('cleanup failed');
    expect(scope.signal.aborted).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(() => scope.dispose()).not.toThrow();
  });

  it('rejects pending work immediately and never accepts its stale result', async () => {
    const scope = new PluginInstanceScope(context);
    let finish!: (value: string) => void;
    const operation = vi.fn((signal: AbortSignal) => {
      expect(signal).toBe(scope.signal);
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    });
    const result = scope.run(operation);
    await Promise.resolve();
    scope.dispose();
    await expect(result).rejects.toThrow('revoked');
    finish('stale-room-result');
    await Promise.resolve();
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('never begins scheduled work if its context was disposed in the same turn', async () => {
    const scope = new PluginInstanceScope(context);
    const operation = vi.fn(async () => 'wrong room');
    const result = scope.run(operation);
    scope.dispose();
    await expect(result).rejects.toThrow('revoked');
    expect(operation).not.toHaveBeenCalled();
  });

  it('propagates success and operation failures while active', async () => {
    const scope = new PluginInstanceScope(context);
    await expect(scope.run(async () => 'current-room-result')).resolves.toBe(
      'current-room-result',
    );
    await expect(
      scope.run(async () => {
        throw new Error('request denied');
      }),
    ).rejects.toThrow('request denied');
    scope.dispose();
  });

  it('supports removing cleanup subscriptions', () => {
    const scope = new PluginInstanceScope(context);
    const cleanup = vi.fn();
    scope.registerCleanup(cleanup)();
    scope.dispose();
    expect(cleanup).not.toHaveBeenCalled();
  });
});
