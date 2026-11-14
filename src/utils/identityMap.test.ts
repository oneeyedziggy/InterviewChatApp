import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loadIdentityMap = async () => {
  return import('./identityMap');
};

describe('identityMap', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('allocates a random account UUID without using or changing the username directory', async () => {
    const identityMap = await loadIdentityMap();

    const firstId = identityMap.createAccountUserId();
    const secondId = identityMap.createAccountUserId();

    expect(firstId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(secondId).not.toBe(firstId);
    expect(identityMap.getUserIdByUsername('firstUser')).toBeUndefined();
  });

  afterEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('stores and resolves identity directories', async () => {
    const identityMap = await loadIdentityMap();

    identityMap.storeIdentityDirectories({
      userDirectory: { 'user-a': 'alice' },
      roomDirectory: { 'room-a': 'general' },
      userDirectoryUpdatedAt: { 'user-a': 100 },
      roomDirectoryUpdatedAt: { 'room-a': 100 },
      currentUserId: 'user-a',
    });

    expect(identityMap.getUserIdByUsername('alice')).toBe('user-a');
    expect(identityMap.getRoomIdByName('general')).toBe('room-a');
    expect(identityMap.getUsernameByUserId('user-a')).toBe('alice');
    expect(identityMap.getRoomNameByRoomId('room-a')).toBe('general');
    expect(identityMap.getCurrentUserId()).toBe('user-a');
    expect(identityMap.getUserDirectorySnapshot()).toEqual({
      'user-a': 'alice',
    });
    expect(identityMap.getRoomDirectorySnapshot()).toEqual({
      'room-a': 'general',
    });
  });

  it('keeps newer directory entries when stale updates arrive', async () => {
    const identityMap = await loadIdentityMap();

    identityMap.storeIdentityDirectories({
      userDirectory: { 'user-a': 'alice' },
      roomDirectory: { 'room-a': 'general' },
      userDirectoryUpdatedAt: { 'user-a': 200 },
      roomDirectoryUpdatedAt: { 'room-a': 200 },
    });

    identityMap.storeIdentityDirectories({
      userDirectory: { 'user-a': 'ally' },
      roomDirectory: { 'room-a': 'lounge' },
      userDirectoryUpdatedAt: { 'user-a': 100 },
      roomDirectoryUpdatedAt: { 'room-a': 100 },
    });

    expect(identityMap.getUsernameByUserId('user-a')).toBe('alice');
    expect(identityMap.getRoomNameByRoomId('room-a')).toBe('general');
  });

  it('never creates identities from missing or ambiguous names', async () => {
    const identityMap = await loadIdentityMap();

    expect(() => identityMap.requireUserIdByUsername('bob')).toThrow();
    expect(identityMap.getUserDirectorySnapshot()).toEqual({});
    identityMap.storeIdentityDirectories({
      userDirectory: { 'user-a': ' Alice ', 'user-b': 'ＡLICE' },
    });
    expect(identityMap.getUserIdByUsername('alice')).toBeUndefined();
    expect(() => identityMap.requireUserIdByUsername('alice')).toThrow();
    expect(() => identityMap.requireRoomIdByName('lobby')).toThrow(
      'Missing roomId mapping for room: lobby',
    );
  });

  it('passes DM room ids through and rejects missing mappings', async () => {
    const identityMap = await loadIdentityMap();

    expect(identityMap.requireRoomIdByName('@dmid:a|b')).toBe('@dmid:a|b');
    expect(() => identityMap.requireRoomIdByName('missing')).toThrow(
      'Missing roomId mapping for room: missing',
    );
  });

  it('uses an opaque server room id before its name can be decrypted', async () => {
    const identityMap = await loadIdentityMap();
    const roomId = '204506a5-3504-49fc-b0c1-c2d8ea66cfbc';

    expect(identityMap.requireRoomIdByName(roomId)).toBe(roomId);
    expect(identityMap.getRoomDirectorySnapshot()).toEqual({});
    expect(() => identityMap.requireRoomIdByName('unresolved-name')).toThrow();
  });
});
