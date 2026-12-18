import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readRoomPluginPreferences,
  writeRoomPluginPreferences,
  type RoomPluginPreferences,
} from './preferences';
import {
  isCompatibleTileWorldUpgrade,
  LEGACY_TILE_WORLD_DIGEST,
  UPDATED_TILE_WORLD_DIGEST,
} from './tileWorldCompatibility';

const mocks = vi.hoisted(() => ({
  keys: vi.fn(async () => ({
    userId: 'alice',
    publicKey: 'public',
    privateKey: 'private',
  })),
  plaintext: '',
}));
vi.mock('../utils/gpg', () => ({
  loadKeysForServerAsync: mocks.keys,
  encryptForAllUsers: async (value: string) => {
    mocks.plaintext = value;
    return 'opaque-encrypted-preferences';
  },
  decryptMessageForUser: async () => mocks.plaintext,
}));

const scope = { serverId: 'server', userId: 'alice', roomId: 'room-a' };
const preferences = {
  enabled: [
    {
      id: 'custom@1',
      digest: 'a'.repeat(64),
      permissions: ['message:read' as const],
    },
  ],
  accordionExpanded: false,
};

describe('encrypted per-room plugin grants', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.keys.mockResolvedValue({
      userId: 'alice',
      publicKey: 'public',
      privateKey: 'private',
    });
  });

  it('stores ciphertext only and restores grants and accordion state', async () => {
    await writeRoomPluginPreferences(scope, preferences);
    expect(localStorage.getItem(localStorage.key(0)!)).toBe(
      'opaque-encrypted-preferences',
    );
    expect(await readRoomPluginPreferences(scope)).toEqual(preferences);
  });

  it('defaults other users and rooms to disabled, not inherited grants', async () => {
    await writeRoomPluginPreferences(scope, preferences);
    expect(
      (await readRoomPluginPreferences({ ...scope, roomId: 'room-b' })).enabled,
    ).toEqual([]);
    expect(
      (await readRoomPluginPreferences({ ...scope, userId: 'bob' })).enabled,
    ).toEqual([]);
  });

  it('uses the requested initial layout without overriding a saved preference', async () => {
    expect((await readRoomPluginPreferences(scope, false)).accordionExpanded).toBe(false);
    await writeRoomPluginPreferences(scope, { enabled: [], accordionExpanded: true });
    expect((await readRoomPluginPreferences(scope, false)).accordionExpanded).toBe(true);
  });

  it('rejects copied ciphertext records and changed accounts', async () => {
    await writeRoomPluginPreferences(scope, preferences);
    localStorage.setItem(
      `room_plugin_preferences:v1:${JSON.stringify(['server', 'alice', 'room-b'])}`,
      'opaque-encrypted-preferences',
    );
    await expect(
      readRoomPluginPreferences({ ...scope, roomId: 'room-b' }),
    ).rejects.toThrow('scope mismatch');
    mocks.keys.mockResolvedValue({
      userId: 'bob',
      publicKey: 'public',
      privateKey: 'private',
    });
    await expect(
      writeRoomPluginPreferences(scope, preferences),
    ).rejects.toThrow('account');
  });

  it('round-trips an explicitly scoped compatible Tile World upgrade', async () => {
    const upgraded: RoomPluginPreferences = {
      enabled: [
        {
          id: 'chat-game@1',
          digest: UPDATED_TILE_WORLD_DIGEST,
          protocolDigest: LEGACY_TILE_WORLD_DIGEST,
          permissions: ['room:events'],
        },
      ],
      accordionExpanded: true,
    };
    await writeRoomPluginPreferences(scope, upgraded);
    expect(await readRoomPluginPreferences(scope)).toEqual(upgraded);
    expect(
      (await readRoomPluginPreferences({ ...scope, roomId: 'room-b' })).enabled,
    ).toEqual([]);
    expect(
      (await readRoomPluginPreferences({ ...scope, userId: 'bob' })).enabled,
    ).toEqual([]);
  });

  it('rejects protocol overrides outside the exact ID and directional digest pair on write and read', async () => {
    const grant = {
      id: 'chat-game@1',
      digest: UPDATED_TILE_WORLD_DIGEST,
      protocolDigest: LEGACY_TILE_WORLD_DIGEST,
      permissions: [],
    };
    for (const invalid of [
      { ...grant, id: 'custom@1' },
      { ...grant, digest: LEGACY_TILE_WORLD_DIGEST },
      { ...grant, protocolDigest: UPDATED_TILE_WORLD_DIGEST },
      { ...grant, protocolDigest: null },
      { ...grant, protocolDigest: undefined },
      { ...grant, protocolDigest: LEGACY_TILE_WORLD_DIGEST.toUpperCase() },
    ]) {
      const value = {
        enabled: [invalid],
        accordionExpanded: true,
      } as unknown as RoomPluginPreferences;
      await expect(writeRoomPluginPreferences(scope, value)).rejects.toThrow(
        'Invalid plugin grant',
      );
      mocks.plaintext = JSON.stringify({
        version: 1,
        scope: JSON.stringify(['server', 'alice', 'room-a']),
        preferences: value,
      });
      localStorage.setItem(
        `room_plugin_preferences:v1:${JSON.stringify(['server', 'alice', 'room-a'])}`,
        'ciphertext',
      );
      if (invalid.protocolDigest !== undefined)
        await expect(readRoomPluginPreferences(scope)).rejects.toThrow(
          'Invalid plugin grant',
        );
    }
    expect(
      isCompatibleTileWorldUpgrade(
        LEGACY_TILE_WORLD_DIGEST,
        UPDATED_TILE_WORLD_DIGEST,
      ),
    ).toBe(true);
    expect(
      isCompatibleTileWorldUpgrade(
        UPDATED_TILE_WORLD_DIGEST,
        LEGACY_TILE_WORLD_DIGEST,
      ),
    ).toBe(false);
    expect(
      isCompatibleTileWorldUpgrade(
        LEGACY_TILE_WORLD_DIGEST,
        LEGACY_TILE_WORLD_DIGEST,
      ),
    ).toBe(false);
  });
});
