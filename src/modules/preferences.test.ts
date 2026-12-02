import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readRoomPluginPreferences, writeRoomPluginPreferences } from './preferences';

const mocks = vi.hoisted(() => ({
  keys: vi.fn(async () => ({ userId:'alice', publicKey:'public', privateKey:'private' })),
  plaintext: '',
}));
vi.mock('../utils/gpg', () => ({
  loadKeysForServerAsync: mocks.keys,
  encryptForAllUsers: async (value: string) => { mocks.plaintext = value; return 'opaque-encrypted-preferences'; },
  decryptMessageForUser: async () => mocks.plaintext,
}));

const scope = { serverId:'server', userId:'alice', roomId:'room-a' };
const preferences = { enabled:[{ id:'custom@1', digest:'a'.repeat(64), permissions:['message:read' as const] }], accordionExpanded:false };

describe('encrypted per-room plugin grants', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.keys.mockResolvedValue({ userId:'alice', publicKey:'public', privateKey:'private' });
  });

  it('stores ciphertext only and restores grants and accordion state', async () => {
    await writeRoomPluginPreferences(scope, preferences);
    expect(localStorage.getItem(localStorage.key(0)!)).toBe('opaque-encrypted-preferences');
    expect(await readRoomPluginPreferences(scope)).toEqual(preferences);
  });

  it('defaults other users and rooms to disabled, not inherited grants', async () => {
    await writeRoomPluginPreferences(scope, preferences);
    expect((await readRoomPluginPreferences({ ...scope, roomId:'room-b' })).enabled).toEqual([]);
    expect((await readRoomPluginPreferences({ ...scope, userId:'bob' })).enabled).toEqual([]);
  });

  it('rejects copied ciphertext records and changed accounts', async () => {
    await writeRoomPluginPreferences(scope, preferences);
    localStorage.setItem(`room_plugin_preferences:v1:${JSON.stringify(['server','alice','room-b'])}`, 'opaque-encrypted-preferences');
    await expect(readRoomPluginPreferences({ ...scope, roomId:'room-b' })).rejects.toThrow('scope mismatch');
    mocks.keys.mockResolvedValue({ userId:'bob', publicKey:'public', privateKey:'private' });
    await expect(writeRoomPluginPreferences(scope, preferences)).rejects.toThrow('account');
  });
});