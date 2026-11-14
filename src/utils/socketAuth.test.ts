import { describe, expect, it, vi } from 'vitest';
import { emitSignedMutation } from './socketAuth';

describe('socketAuth', () => {
  it('delegates complete mutation payloads to the authenticated socket', async () => {
    const emit = vi.fn();
    await emitSignedMutation(
      { emit },
      {
        event: 'clientMessage',
        payload: { room: 'general' },
        userId: 'user-a',
        sessionId: 'session-a',
        claims: { roomId: 'room-a' },
      },
    );

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toBe('clientMessage');
    expect(emit.mock.calls[0][1]).toMatchObject({
      room: 'general',
      userId: 'user-a',
      sessionId: 'session-a',
    });
  });

  it('rejects when the socket is unavailable', async () => {
    await expect(
      emitSignedMutation(undefined, {
        event: 'clientMessage',
        payload: {},
        userId: 'user-a',
        sessionId: 'session-a',
        claims: {},
      }),
    ).rejects.toThrow('Socket unavailable');
  });
});
