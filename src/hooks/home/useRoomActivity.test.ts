import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoomActivity } from './useRoomActivity';
import type { Socket } from '../../utils/websocketClient';

const mocks = vi.hoisted(() => ({
  loadKeys: vi.fn(),
  decrypt: vi.fn(),
  author: vi.fn(),
}));
vi.mock('../../utils/gpg', () => ({
  loadKeysAsync: mocks.loadKeys,
  decryptMessageForUser: mocks.decrypt,
}));
vi.mock('../../utils/identityMap', () => ({
  captureIdentityScope: () => ({ serverId: 'server', accountUserId: 'user' }),
  isIdentityScopeCurrent: () => true,
  getUsernameByUserId: mocks.author,
}));

describe('room activity', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.loadKeys.mockResolvedValue({ userId: 'user', privateKey: 'key' });
    mocks.author.mockImplementation((id: string) => id === 'blocked-id' ? 'blocked' : 'author');
    mocks.decrypt.mockImplementation(async (cipher: string) => {
      if (cipher === 'unreadable') throw new Error('not a recipient');
      return 'readable message';
    });
  });

  it('falls back across pages past blocked and unreadable messages in unloaded rooms', async () => {
    const request = vi.fn(async (_event: string, payload: Record<string, unknown>) => ({
      outcome: { success: true },
      result: {
        action: 'clientCategoryActivity', success: true, roomId: 'room-id',
        candidates: payload.beforeId === '@start'
          ? [
            { id: 'blocked', roomId: 'room-id', userId: 'blocked-id', timestamp: 30, content: '', encryptedMessage: 'readable' },
            { id: 'unreadable', roomId: 'room-id', userId: 'other', timestamp: 20, content: '', encryptedMessage: 'unreadable' },
          ]
          : [{ id: 'older', roomId: 'room-id', userId: 'other', timestamp: 10, content: '', encryptedMessage: 'readable' }],
        hasMore: payload.beforeId === '@start',
      },
    }));
    const socket: Socket = {
      connected: true, disconnected: false, request,
      on() { return this; }, off() { return this; },
      emit() {}, connect() {}, disconnect() {},
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { result } = renderHook(() => useRoomActivity(socket, [{ roomId: 'room-id', name: 'unloaded' }], ['blocked'], true));
      await waitFor(() => expect(result.current.activity).toEqual({ unloaded: 10 }));
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[1][1]).toMatchObject({ beforeId: 'unreadable', beforeTimestamp: 20 });
    } finally {
      log.mockRestore();
    }
  });

  it('refreshes activity backward when the newest message is deleted', async () => {
    let timestamp = 30;
    const listeners = new Map<string, Parameters<Socket['on']>[1]>();
    const socket: Socket = {
      connected: true, disconnected: false,
      request: vi.fn(async () => ({
        outcome: { success: true },
        result: {
          action: 'clientCategoryActivity', success: true, roomId: 'room-id', hasMore: false,
          candidates: [{ id: `${timestamp}`, roomId: 'room-id', userId: 'other', timestamp, content: '', encryptedMessage: 'readable' }],
        },
      })),
      on(event, handler) { listeners.set(event, handler); return this; },
      off(event) { listeners.delete(event); return this; },
      emit() {}, connect() {}, disconnect() {},
    };
    const { result } = renderHook(() => useRoomActivity(socket, [{ roomId: 'room-id', name: 'room' }], [], true));
    await waitFor(() => expect(result.current.activity).toEqual({ room: 30 }));
    timestamp = 10;
    listeners.get('serverMessage')?.();
    await waitFor(() => expect(result.current.activity).toEqual({ room: 10 }));
  });
});
