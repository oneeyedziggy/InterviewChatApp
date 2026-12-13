import { decryptMessageForUser, encryptForAllUsers, loadKeysForServerAsync } from '../utils/gpg';
import type { PluginPreferenceScope } from './preferences';

export type TileWorldPosition = Readonly<{ world:number; x:number; y:number; motion:number }>;

const scopeKey = (scope:PluginPreferenceScope) => JSON.stringify([scope.serverId, scope.userId, scope.roomId]);
const storageKey = (scope:PluginPreferenceScope) => `tile_world_position:v1:${scopeKey(scope)}`;
const pendingWrites = new Map<string,Promise<void>>();

export const parseTileWorldPosition = (value:unknown):TileWorldPosition => {
  if (!value || typeof value !== 'object') throw new Error('Invalid Tile World position');
  const {world,x,y,motion} = value as Record<string,unknown>;
  if (typeof world !== 'number' || typeof x !== 'number' || typeof y !== 'number' || typeof motion !== 'number' ||
      !Number.isSafeInteger(world) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) ||
      !Number.isSafeInteger(motion) || world < 0 || world >= 3 ||
      Math.abs(x) > 32768 || Math.abs(y) > 32768 || motion < 0) throw new Error('Invalid Tile World position');
  return {world,x,y,motion};
};

const requireKeys = async (scope:PluginPreferenceScope) => {
  const keys = await loadKeysForServerAsync(scope.serverId);
  if (!scope.serverId || !scope.roomId || !scope.userId || keys?.userId !== scope.userId || !keys.privateKey || !keys.publicKey) {
    throw new Error('Tile World account is locked or changed');
  }
  return keys;
};

export const readTileWorldPosition = async (scope:PluginPreferenceScope):Promise<TileWorldPosition | null> => {
  await pendingWrites.get(storageKey(scope));
  const ciphertext = localStorage.getItem(storageKey(scope));
  if (!ciphertext) return null;
  const keys = await requireKeys(scope);
  const decoded = JSON.parse(await decryptMessageForUser(ciphertext, keys.privateKey)) as Record<string,unknown>;
  if (decoded.version !== 1 || decoded.scope !== scopeKey(scope)) throw new Error('Tile World position scope mismatch');
  return parseTileWorldPosition(decoded.position);
};

export const writeTileWorldPosition = async (scope:PluginPreferenceScope, value:unknown):Promise<void> => {
  const position = parseTileWorldPosition(value);
  const key = storageKey(scope);
  const save = async () => {
    const keys = await requireKeys(scope);
    const ciphertext = await encryptForAllUsers(JSON.stringify({version:1, scope:scopeKey(scope), position}),
      {[scope.userId]:keys.publicKey}, keys.publicKey);
    await requireKeys(scope);
    localStorage.setItem(key, ciphertext);
  };
  const previous = pendingWrites.get(key);
  const write = previous ? previous.then(save,save) : save();
  pendingWrites.set(key,write);
  try { await write; } finally { if (pendingWrites.get(key) === write) pendingWrites.delete(key); }
};
