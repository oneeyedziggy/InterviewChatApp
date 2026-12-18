import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from './websocketClient';
import { isProtectedOwner, mutateRoomOwner, mutateServerOwner } from './ownership';

const mocks = vi.hoisted(() => ({
  loadKeysAsync: vi.fn(),
}));

vi.mock('./gpg', () => ({
  loadKeysAsync: mocks.loadKeysAsync,
}));

const makeSocket = (request?: Socket['request']): Socket =>
  ({
    request,
  }) as Socket;

it('limits owner protection to its room or a server-owner participant in a DM', () => {
  const snapshot = {
    serverOwners: ['server-owner'],
    roomOwners: { room: { explicit: ['room-owner'], effective: ['room-owner'], inherited: false } },
  };
  expect(isProtectedOwner(snapshot, 'server-owner', 'room', 'general')).toBe(true);
  expect(isProtectedOwner(snapshot, 'room-owner', 'room', 'general')).toBe(true);
  expect(isProtectedOwner(snapshot, 'room-owner', 'other-room', 'other')).toBe(false);
  expect(isProtectedOwner(snapshot, 'server-owner', undefined, '@dmid:server-owner|viewer')).toBe(true);
  expect(isProtectedOwner(snapshot, 'server-owner', undefined, '@dmid:other|viewer')).toBe(false);
  expect(isProtectedOwner(snapshot, 'room-owner', undefined, '@dmid:room-owner|viewer')).toBe(false);
});

describe('ownership mutations', () => {
  beforeEach(() => {
    mocks.loadKeysAsync.mockResolvedValue({
      userId: 'owner',
      sessionId: 'session',
    });
  });

  it('accepts a successful authenticated ownership outcome', async () => {
    const request = vi.fn().mockResolvedValue({
      outcome: { success: true },
      result: { success: true },
    });

    await expect(
      mutateServerOwner(makeSocket(request), 'add', 'member'),
    ).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      'clientServerOwnerAdd',
      { targetUserId: 'member' },
    );
  });

  it('reports the signed failure message and keeps room identity authoritative', async () => {
    const request = vi.fn().mockResolvedValue({
      outcome: { success: false, message: 'Not permitted' },
    });

    await expect(
      mutateRoomOwner(makeSocket(request), 'room-id', 'transfer', 'member'),
    ).rejects.toThrow('Not permitted');
    expect(request).toHaveBeenCalledWith('clientRoomOwnerTransfer', {
      roomId: 'room-id',
      targetUserId: 'member',
    });
  });

  it('fails explicitly when the connection has no authenticated request API', async () => {
    await expect(
      mutateServerOwner(makeSocket(), 'add', 'member'),
    ).rejects.toThrow('This connection does not support ownership changes.');
  });
});
