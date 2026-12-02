import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from '../../utils/websocketClient';
import { useMlsDeviceOwner } from './useMlsDeviceOwner';

const mocks = vi.hoisted(() => ({
  loadKeysAsync: vi.fn(),
  getOpenPgpFingerprint: vi.fn(),
  createAccountKeyWrapper: vi.fn(),
  runAsMlsDeviceOwner: vi.fn(),
  replenishMlsKeyPackages: vi.fn(),
}));

vi.mock('../../utils/gpg', () => ({ loadKeysAsync: mocks.loadKeysAsync }));
vi.mock('../../utils/mls/deviceManifest', () => ({
  getOpenPgpFingerprint: mocks.getOpenPgpFingerprint,
}));
vi.mock('../../utils/mls/accountKeyWrapper', () => ({
  createAccountKeyWrapper: mocks.createAccountKeyWrapper,
}));
vi.mock('../../utils/mls/deviceSession', () => ({
  runAsMlsDeviceOwner: mocks.runAsMlsDeviceOwner,
  replenishMlsKeyPackages: mocks.replenishMlsKeyPackages,
}));

const makeSocket = () => {
  const handlers = new Map<string, () => void>();
  const socket: Socket = {
    connected: true,
    disconnected: false,
    on: (event, handler) => {
      handlers.set(event, handler);
      return socket;
    },
    off: (event) => {
      handlers.delete(event);
      return socket;
    },
    emit: vi.fn(),
    request: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  return { socket, handlers };
};

describe('useMlsDeviceOwner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    mocks.loadKeysAsync.mockResolvedValue({
      username: 'alice', userId: 'authoritative-user', publicKey: 'public', privateKey: 'private',
    });
    mocks.getOpenPgpFingerprint.mockResolvedValue('fingerprint');
    mocks.createAccountKeyWrapper.mockReturnValue({});
    mocks.replenishMlsKeyPackages.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('holds ownership while mounted, replenishes on timer and reconnect, and releases on unmount', async () => {
    const { socket, handlers } = makeSocket();
    const session = { deviceId: 'device' };
    let released = false;
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => {
      const value = await run(session);
      released = true;
      return { acquired: true, value };
    });
    const { unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    expect(mocks.runAsMlsDeviceOwner.mock.calls[0][0].userId).toBe('authoritative-user');
    expect(released).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(mocks.replenishMlsKeyPackages).toHaveBeenCalledTimes(1);
    await act(async () => { handlers.get('reconnect')?.(); });
    expect(mocks.replenishMlsKeyPackages).toHaveBeenCalledTimes(2);
    unmount();
    await vi.waitFor(() => expect(released).toBe(true));
    expect(handlers.has('reconnect')).toBe(false);
  });

  it('does not load keys or acquire ownership while MLS is disabled', async () => {
    const { socket } = makeSocket();
    const { result, unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, false));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mocks.loadKeysAsync).not.toHaveBeenCalled();
    expect(mocks.runAsMlsDeviceOwner).not.toHaveBeenCalled();
    expect(result.current.error).toBe(false);
    unmount();
  });

  it('waits for a competing owner and retries after the lock is released', async () => {
    const { socket } = makeSocket();
    mocks.runAsMlsDeviceOwner
      .mockResolvedValueOnce({ acquired: false })
      .mockImplementation(async (_input, run) => ({ acquired: true, value: await run({}) }));
    const { unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('reports maintenance failures, releases ownership, and retries only on request', async () => {
    const { socket } = makeSocket();
    const failure = new Error('inventory unavailable');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.replenishMlsKeyPackages.mockRejectedValueOnce(failure);
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => ({
      acquired: true, value: await run({}),
    }));
    const { result, unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(result.current.error).toBe(true);
    expect(consoleError).toHaveBeenCalledWith('[MLS] Device maintenance failed:', failure);
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce();
    await act(async () => { result.current.retry(); });
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledTimes(2));
    expect(result.current.error).toBe(false);
    unmount();
  });

  it('does not replenish while disconnected and wakes on reconnect', async () => {
    const { socket, handlers } = makeSocket();
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => ({
      acquired: true, value: await run({}),
    }));
    const { unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    socket.connected = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(mocks.replenishMlsKeyPackages).not.toHaveBeenCalled();
    socket.connected = true;
    await act(async () => { handlers.get('reconnect')?.(); });
    expect(mocks.replenishMlsKeyPackages).toHaveBeenCalledOnce();
    unmount();
  });

  it('waits for the requested account rather than starting with stale unlocked keys', async () => {
    const { socket } = makeSocket();
    mocks.loadKeysAsync.mockResolvedValueOnce({
      username: 'previous-user', userId: 'previous-id', publicKey: 'old', privateKey: 'old',
    });
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => ({
      acquired: true, value: await run({}),
    }));
    const { unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.loadKeysAsync).toHaveBeenCalledOnce());
    expect(mocks.runAsMlsDeviceOwner).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(mocks.runAsMlsDeviceOwner.mock.calls[0][0].userId).toBe('authoritative-user');
    unmount();
  });

  it('keeps the owner until in-flight maintenance settles after unmount', async () => {
    const { socket } = makeSocket();
    let finishMaintenance!: () => void;
    let released = false;
    mocks.replenishMlsKeyPackages.mockReturnValue(new Promise<void>((resolve) => {
      finishMaintenance = resolve;
    }));
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => {
      const value = await run({});
      released = true;
      return { acquired: true, value };
    });
    const { unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(mocks.replenishMlsKeyPackages).toHaveBeenCalledOnce();
    unmount();
    expect(released).toBe(false);
    await act(async () => { finishMaintenance(); });
    expect(released).toBe(true);
  });

  it('does not start further bootstrap requests after unmount', async () => {
    const { socket } = makeSocket();
    let resumeBootstrap!: () => void;
    let bootstrapStopped = false;
    mocks.runAsMlsDeviceOwner.mockImplementation(async (input) => {
      await new Promise<void>((resolve) => { resumeBootstrap = resolve; });
      try {
        await input.request('clientMlsAcquireLease', {});
      } catch (error) {
        bootstrapStopped = error instanceof DOMException && error.name === 'AbortError';
      }
      return { acquired: false };
    });
    const { unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    unmount();
    await act(async () => { resumeBootstrap(); });
    expect(bootstrapStopped).toBe(true);
    expect(socket.request).not.toHaveBeenCalled();
  });

  it('serializes chat operations with maintenance and keeps working after a rejection', async () => {
    const { socket } = makeSocket();
    const order: string[] = [];
    let finishFirst!: () => void;
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => ({
      acquired: true, value: await run({}),
    }));
    mocks.replenishMlsKeyPackages.mockImplementation(async () => { order.push('maintenance'); });
    const { result, unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    const first = result.current.run(async () => {
      order.push('first');
      await new Promise<void>((resolve) => { finishFirst = resolve; });
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    const second = result.current.run(async () => { order.push('second'); });
    expect(order).toEqual(['first']);
    await act(async () => { finishFirst(); await Promise.all([first, second]); });
    expect(order).toEqual(['first', 'maintenance', 'second']);
    await expect(result.current.run(async () => { throw new Error('operation failed'); }))
      .rejects.toThrow('operation failed');
    await expect(result.current.run(async () => 'ok')).resolves.toBe('ok');
    unmount();
  });

  it('rejects queued work and waits for active work before releasing the owner', async () => {
    const { socket } = makeSocket();
    let finishFirst!: () => void;
    let released = false;
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => {
      const value = await run({});
      released = true;
      return { acquired: true, value };
    });
    const { result, unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    const first = result.current.run(async () =>
      new Promise<void>((resolve) => { finishFirst = resolve; }),
    );
    await act(async () => { await Promise.resolve(); });
    const queuedOperation = vi.fn(async () => 'unexpected');
    const second = result.current.run(queuedOperation).then(
      () => undefined,
      (error: unknown) => error,
    );
    unmount();
    expect(released).toBe(false);
    await act(async () => { finishFirst(); await first; });
    expect(await second).toBeInstanceOf(Error);
    expect(queuedOperation).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(released).toBe(true));
    await expect(result.current.run(async () => 'unexpected')).rejects.toThrow('not available');
  });

  it('does not execute queued network work after a disconnect and allows explicit offline reads', async () => {
    const { socket, handlers } = makeSocket();
    let finishFirst!: () => void;
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => ({
      acquired: true, value: await run({}),
    }));
    const { result, unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    const first = result.current.run(async () =>
      new Promise<void>((resolve) => { finishFirst = resolve; }),
    );
    await act(async () => { await Promise.resolve(); });
    const operation = vi.fn(async () => 'unexpected');
    const queued = result.current.run(operation).then(
      () => undefined,
      (error: unknown) => error,
    );
    socket.connected = false;
    handlers.get('disconnect')?.();
    await expect(result.current.run(operation)).rejects.toThrow('Reconnect and retry');
    socket.connected = true;
    handlers.get('reconnect')?.();
    await act(async () => { finishFirst(); await first; });
    expect(await queued).toEqual(expect.objectContaining({ message: expect.stringContaining('connection changed') }));
    expect(operation).not.toHaveBeenCalled();
    socket.connected = false;
    await expect(result.current.run(async () => 'cached', { allowOffline: true })).resolves.toBe('cached');
    unmount();
  });

  it('skips maintenance that was queued before a disconnect', async () => {
    const { socket, handlers } = makeSocket();
    let finishFirst!: () => void;
    mocks.runAsMlsDeviceOwner.mockImplementation(async (_input, run) => ({
      acquired: true, value: await run({}),
    }));
    const { result, unmount } = renderHook(() => useMlsDeviceOwner('server', 'alice', socket, true));
    await vi.waitFor(() => expect(mocks.runAsMlsDeviceOwner).toHaveBeenCalledOnce());
    const first = result.current.run(async () =>
      new Promise<void>((resolve) => { finishFirst = resolve; }),
    );
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    socket.connected = false;
    handlers.get('disconnect')?.();
    await act(async () => { finishFirst(); await first; });
    expect(mocks.replenishMlsKeyPackages).not.toHaveBeenCalled();
    socket.connected = true;
    await act(async () => { handlers.get('reconnect')?.(); });
    expect(mocks.replenishMlsKeyPackages).toHaveBeenCalledOnce();
    unmount();
  });
});
