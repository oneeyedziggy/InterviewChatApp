import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tryRunAsMlsOwner } from './owner';

const context = {
  serverAudience: 'server',
  userId: 'user',
  deviceId: 'device',
};

describe('MLS browser ownership', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    const held = new Set<string>();
    vi.stubGlobal('navigator', {
      locks: {
        request: async (
          name: string,
          options: { mode: string; ifAvailable: boolean },
          callback: (lock: Lock | null) => Promise<unknown>,
        ) => {
          expect(options).toEqual({ mode: 'exclusive', ifAvailable: true });
          if (held.has(name)) return callback(null);
          held.add(name);
          try {
            return await callback({ name, mode: 'exclusive' });
          } finally {
            held.delete(name);
          }
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds the lock for the callback, denies a competing owner, and allows takeover', async () => {
    let release!: () => void;
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const first = tryRunAsMlsOwner(context, async () => {
      started();
      await running;
      return 'finished';
    });
    await ready;
    const competingWork = vi.fn(async () => 'unexpected');
    try {
      expect(await tryRunAsMlsOwner(context, competingWork)).toEqual({
        acquired: false,
      });
      expect(competingWork).not.toHaveBeenCalled();
      expect(
        await tryRunAsMlsOwner({ ...context, deviceId: 'other' }, async () => 1),
      ).toEqual({ acquired: true, value: 1 });
    } finally {
      release();
    }
    expect(await first).toEqual({ acquired: true, value: 'finished' });
    expect(await tryRunAsMlsOwner(context, async () => 2)).toEqual({
      acquired: true,
      value: 2,
    });
  });

  it('propagates callback failures and releases ownership', async () => {
    await expect(
      tryRunAsMlsOwner(context, async () => {
        throw new Error('storage failed');
      }),
    ).rejects.toThrow('storage failed');
    expect(await tryRunAsMlsOwner(context, async () => 1)).toEqual({
      acquired: true,
      value: 1,
    });
  });

  it('fails closed without Web Locks or a complete identity', async () => {
    vi.stubGlobal('navigator', {});
    await expect(tryRunAsMlsOwner(context, async () => 1)).rejects.toThrow(
      'coordination is unavailable',
    );
    await expect(
      tryRunAsMlsOwner({ ...context, userId: ' ' }, async () => 1),
    ).rejects.toThrow('Missing MLS ownership context');
  });
});
