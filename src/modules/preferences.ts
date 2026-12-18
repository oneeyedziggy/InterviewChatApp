import {
  decryptMessageForUser,
  encryptForAllUsers,
  loadKeysForServerAsync,
} from '../utils/gpg';
import {
  isArtifactDigest,
  PLUGIN_PERMISSIONS,
  type PluginPermission,
} from './contract';
import { isCompatibleTileWorldUpgrade } from './tileWorldCompatibility';

export type PluginPreferenceScope = Readonly<{
  serverId: string;
  userId: string;
  roomId: string;
}>;
export type PluginGrant = Readonly<{
  id: string;
  digest: string;
  permissions: readonly PluginPermission[];
  protocolDigest?: string;
}>;
export type RoomPluginPreferences = Readonly<{
  enabled: readonly PluginGrant[];
  accordionExpanded: boolean;
}>;

const emptyPreferences = (
  accordionExpanded: boolean,
): RoomPluginPreferences => ({
  enabled: [],
  accordionExpanded,
});
const scopeKey = (scope: PluginPreferenceScope) =>
  JSON.stringify([scope.serverId, scope.userId, scope.roomId]);
const storageKey = (scope: PluginPreferenceScope) =>
  `room_plugin_preferences:v1:${scopeKey(scope)}`;

const validatePreferences = (value: unknown): RoomPluginPreferences => {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid plugin preferences');
  const record = value as RoomPluginPreferences;
  if (
    !Array.isArray(record.enabled) ||
    record.enabled.length > 16 ||
    typeof record.accordionExpanded !== 'boolean'
  ) {
    throw new Error('Invalid plugin preferences');
  }
  const ids = new Set<string>();
  for (const grant of record.enabled) {
    if (
      !grant ||
      typeof grant.id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,47}@[1-9][0-9]{0,2}$/.test(grant.id) ||
      grant.id.trim() !== grant.id ||
      !isArtifactDigest(grant.digest) ||
      ids.has(grant.id) ||
      (Object.prototype.hasOwnProperty.call(grant, 'protocolDigest') &&
        (grant.id !== 'chat-game@1' ||
          typeof grant.protocolDigest !== 'string' ||
          !isCompatibleTileWorldUpgrade(grant.protocolDigest, grant.digest))) ||
      !Array.isArray(grant.permissions) ||
      grant.permissions.some(
        (permission: unknown) =>
          typeof permission !== 'string' ||
          !PLUGIN_PERMISSIONS.includes(permission as PluginPermission),
      )
    ) {
      throw new Error('Invalid plugin grant');
    }
    ids.add(grant.id);
  }
  return {
    enabled: record.enabled.map((grant) => ({
      ...grant,
      permissions: [...grant.permissions],
    })),
    accordionExpanded: record.accordionExpanded,
  };
};

const requireScopeKeys = async (scope: PluginPreferenceScope) => {
  const keys = await loadKeysForServerAsync(scope.serverId);
  if (
    !scope.serverId ||
    !scope.roomId ||
    !scope.userId ||
    keys?.userId !== scope.userId ||
    !keys.privateKey ||
    !keys.publicKey
  ) {
    throw new Error('Plugin preference account is locked or changed');
  }
  return keys;
};

export const readRoomPluginPreferences = async (
  scope: PluginPreferenceScope,
  defaultAccordionExpanded = true,
): Promise<RoomPluginPreferences> => {
  const encrypted = localStorage.getItem(storageKey(scope));
  if (!encrypted) return emptyPreferences(defaultAccordionExpanded);
  const keys = await requireScopeKeys(scope);
  const decoded = JSON.parse(
    await decryptMessageForUser(encrypted, keys.privateKey),
  );
  if (decoded.version !== 1 || decoded.scope !== scopeKey(scope))
    throw new Error('Plugin preference scope mismatch');
  return validatePreferences(decoded.preferences);
};

export const writeRoomPluginPreferences = async (
  scope: PluginPreferenceScope,
  preferences: RoomPluginPreferences,
): Promise<void> => {
  const keys = await requireScopeKeys(scope);
  const checked = validatePreferences(preferences);
  const encrypted = await encryptForAllUsers(
    JSON.stringify({
      version: 1,
      scope: scopeKey(scope),
      preferences: checked,
    }),
    { [scope.userId]: keys.publicKey },
    keys.publicKey,
  );
  await requireScopeKeys(scope);
  localStorage.setItem(storageKey(scope), encrypted);
};
