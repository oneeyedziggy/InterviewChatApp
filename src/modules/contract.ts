export const PLUGIN_SPEC_VERSION = 1 as const;

export const PLUGIN_PERMISSIONS = [
  'room:events',
  'message:read',
  'message:render-override',
  'storage:local',
] as const;

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];
export type ExternalChatMode = 'visible' | 'collapsible' | 'hidden';

export type RoomDisplayChoice = Readonly<{
  moduleId: string;
  moduleDigest: string;
  params?: Record<string, unknown>;
}>;

export type PluginManifest = Readonly<{
  specVersion: typeof PLUGIN_SPEC_VERSION;
  id: string;
  kind: 'display' | 'content-transform';
  displayName: string;
  artifactDigest: string;
  artifactEncoding: 'gzip';
  permissions: readonly PluginPermission[];
  externalChat?: ExternalChatMode;
  eventKinds?: readonly Readonly<{ kind: string; ephemeral: boolean }>[];
}>;

export type PluginContext = Readonly<{
  serverId: string;
  accountId: string;
  sessionGeneration: string;
  roomId: string;
  artifactDigest: string;
  grantGeneration: string;
}>;

export type DisplayMessage = Readonly<{
  id: string;
  authorId: string;
  sentAt: number;
  text: string;
}>;

export type PluginReceipt =
  | Readonly<{ type: 'messages'; messages: readonly DisplayMessage[] }>
  | Readonly<{
      type: 'event';
      id: string;
      authorId: string;
      kind: string;
      payload: unknown;
    }>
  | Readonly<{ type: 'reset' }>;

export type PluginHostApi = Readonly<{
  sendAction: (kind: string, payload: unknown) => Promise<{ eventId: string }>;
  onReceipt: (receive: (receipt: PluginReceipt) => void) => () => void;
}>;

const pluginIdPattern = /^[a-z0-9][a-z0-9-]{0,47}@[1-9][0-9]{0,2}$/;
const artifactDigestPattern = /^[a-f0-9]{64}$/;
const fields = new Set([
  'specVersion',
  'id',
  'kind',
  'displayName',
  'artifactDigest',
  'artifactEncoding',
  'permissions',
  'externalChat',
  'eventKinds',
]);

export const isArtifactDigest = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length === 64 &&
  artifactDigestPattern.test(value);

export const parsePluginManifest = (value: unknown): PluginManifest => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Plugin manifest must be an object');
  }
  const manifest = value as Record<string, unknown>;
  if (Object.keys(manifest).some((field) => !fields.has(field))) {
    throw new Error('Unknown plugin manifest field');
  }
  if (
    manifest.specVersion !== PLUGIN_SPEC_VERSION ||
    typeof manifest.id !== 'string' ||
    manifest.id.trim() !== manifest.id ||
    !pluginIdPattern.test(manifest.id) ||
    (manifest.kind !== 'display' && manifest.kind !== 'content-transform') ||
    typeof manifest.displayName !== 'string' ||
    manifest.displayName.trim().length === 0 ||
    Array.from(manifest.displayName).length > 80 ||
    !isArtifactDigest(manifest.artifactDigest) ||
    manifest.artifactEncoding !== 'gzip'
  ) {
    throw new Error('Invalid plugin manifest identity or version');
  }
  if (
    !Array.isArray(manifest.permissions) ||
    manifest.permissions.some(
      (permission) =>
        !PLUGIN_PERMISSIONS.includes(permission as PluginPermission),
    ) ||
    new Set(manifest.permissions).size !== manifest.permissions.length
  ) {
    throw new Error('Invalid plugin permissions');
  }
  if (manifest.kind === 'display') {
    if (
      !['visible', 'collapsible', 'hidden'].includes(
        manifest.externalChat as string,
      )
    ) {
      throw new Error('Display plugins must declare externalChat');
    }
  } else if (
    manifest.externalChat !== undefined ||
    manifest.permissions.includes('room:events') ||
    !manifest.permissions.includes('message:read') ||
    !manifest.permissions.includes('message:render-override')
  ) {
    throw new Error('Invalid content-transform capabilities');
  }
  let eventKinds: { kind: string; ephemeral: boolean }[] | undefined;
  if (manifest.permissions.includes('room:events')) {
    if (
      !Array.isArray(manifest.eventKinds) ||
      manifest.eventKinds.length === 0 ||
      manifest.eventKinds.length > 32
    ) {
      throw new Error('Plugin must declare bounded eventKinds');
    }
    eventKinds = manifest.eventKinds.map((value: unknown) => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid event kind');
      const event = value as Record<string, unknown>;
      if (
        Object.keys(event).length !== 2 ||
        typeof event.kind !== 'string' ||
        !/^[a-z][a-z0-9:-]{0,63}$/.test(event.kind) ||
        event.kind.trim() !== event.kind ||
        event.kind.startsWith('host:') ||
        typeof event.ephemeral !== 'boolean'
      )
        throw new Error('Invalid event kind');
      return Object.freeze({ kind: event.kind, ephemeral: event.ephemeral });
    });
    if (
      new Set(eventKinds.map((event) => event.kind)).size !== eventKinds.length
    )
      throw new Error('Duplicate event kinds');
  } else if (manifest.eventKinds !== undefined) {
    throw new Error('Event kinds require room:events permission');
  }
  return Object.freeze({
    specVersion: PLUGIN_SPEC_VERSION,
    id: manifest.id,
    kind: manifest.kind,
    displayName: manifest.displayName,
    artifactDigest: manifest.artifactDigest,
    artifactEncoding: 'gzip',
    permissions: Object.freeze([...manifest.permissions] as PluginPermission[]),
    ...(manifest.kind === 'display'
      ? { externalChat: manifest.externalChat as ExternalChatMode }
      : {}),
    ...(eventKinds ? { eventKinds: Object.freeze(eventKinds) } : {}),
  });
};

export const pluginContextKey = (context: PluginContext): string =>
  JSON.stringify([
    context.serverId,
    context.accountId,
    context.sessionGeneration,
    context.roomId,
    context.artifactDigest,
    context.grantGeneration,
  ]);
