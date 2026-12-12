import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const authMocks = vi.hoisted(() => ({
  signTransportRequest: vi.fn(),
  verifyServerEventEnvelope: vi.fn(),
}));
vi.mock('./authenticatedTransport', () => ({
  signTransportRequest: authMocks.signTransportRequest,
}));
vi.mock('./homeSocket/serverSignature', () => ({
  verifyServerEventEnvelope: authMocks.verifyServerEventEnvelope,
}));
import connectWebSocket from './websocketClient';

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { reason: string }) => void;
  onerror?: (error: unknown) => void;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  receive(event: string, payload: unknown = {}) {
    this.onmessage?.({ data: JSON.stringify({ event, payload }) });
  }
}

describe('websocketClient', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.useFakeTimers();
    authMocks.verifyServerEventEnvelope.mockReset().mockResolvedValue(true);
    authMocks.signTransportRequest.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('finishes initial key hydration before handling a later identity refresh', async () => {
    const socket = connectWebSocket('http://localhost', {
      path: '/ws/?server=tenant',
    });
    const wire = FakeWebSocket.instances[0];
    let finishHydration!: () => void;
    const hydration = new Promise<void>((resolve) => {
      finishHydration = resolve;
    });
    const order: string[] = [];
    socket.on('initial', async () => {
      order.push('initial-start');
      await hydration;
      order.push('initial-end');
    });
    socket.on('refresh', () => {
      order.push('refresh');
    });
    wire.receive('initial');
    wire.receive('refresh');
    await Promise.resolve();
    expect(order).toEqual(['initial-start']);
    finishHydration();
    await vi.waitFor(() =>
      expect(order).toEqual(['initial-start', 'initial-end', 'refresh']),
    );
    expect(wire.url).toBe('ws://localhost/ws/?server=tenant');
    socket.disconnect();
  });

  it('continues processing after a handler fails', async () => {
    const socket = connectWebSocket('http://localhost');
    const error = new Error('handler failed');
    const onError = vi.fn();
    const next = vi.fn();
    socket.on('initial', async () => {
      throw error;
    });
    socket.on('error', onError);
    socket.on('refresh', next);
    FakeWebSocket.instances[0].receive('initial');
    FakeWebSocket.instances[0].receive('refresh');
    await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
    expect(onError).toHaveBeenCalledWith(error);
    socket.disconnect();
  });

  it('retries failed initial connections up to the configured limit', async () => {
    const socket = connectWebSocket('http://localhost', {
      reconnectionAttempts: 2,
      reconnectionDelay: 100,
    });
    const failed = vi.fn();
    socket.on('reconnect_failed', failed);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      FakeWebSocket.instances[attempt].onclose?.({ reason: 'unavailable' });
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(failed).toHaveBeenCalledOnce();
    socket.disconnect();
  });

  it('does not reconnect after an intentional disconnect', async () => {
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    socket.disconnect();
    wire.onclose?.({ reason: 'closed' });
    await vi.runAllTimersAsync();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('does not queue an MLS message while disconnected, including during signing', async () => {
    let finishSigning!: (auth: { operationId: string; sequence: number }) => void;
    authMocks.signTransportRequest.mockImplementation(() => new Promise((resolve) => {
      finishSigning = resolve;
    }));
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    await expect(socket.request!('clientMlsSend', {})).rejects.toThrow('Reconnect and retry manually');
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    const pending = socket.request!('clientMlsSend', {}, { operationId: 'message-operation' });
    await vi.waitFor(() => expect(authMocks.signTransportRequest).toHaveBeenCalledOnce());
    wire.readyState = FakeWebSocket.CLOSED;
    socket.connect();
    const replacement = FakeWebSocket.instances[1];
    replacement.readyState = FakeWebSocket.OPEN;
    replacement.onopen?.();
    finishSigning({ operationId: 'message-operation', sequence: 1 });
    await expect(pending).rejects.toThrow('Reconnect and retry manually');
    expect(wire.send).not.toHaveBeenCalled();
    expect(replacement.send).not.toHaveBeenCalled();
    socket.disconnect();
  });

  it('reports an offline MLS emit without queuing it', () => {
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    const onError = vi.fn();
    socket.on('error', onError);
    socket.emit('clientMlsSend', {});
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'MlsDisconnectedError' }),
    );
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    expect(wire.send).not.toHaveBeenCalled();
    socket.disconnect();
  });

  it('does not send an MLS request queued behind another request after reconnecting', async () => {
    let finishSigning!: (auth: { operationId: string; sequence: number }) => void;
    authMocks.signTransportRequest.mockImplementation(() => new Promise((resolve) => {
      finishSigning = resolve;
    }));
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    const first = socket.request!('clientMlsAcquireLease', {}, { operationId: 'lease-operation' });
    await vi.waitFor(() => expect(authMocks.signTransportRequest).toHaveBeenCalledOnce());
    const pending = socket.request!('clientMlsSend', {}, { operationId: 'message-operation' });
    wire.readyState = FakeWebSocket.CLOSED;
    socket.connect();
    const replacement = FakeWebSocket.instances[1];
    replacement.readyState = FakeWebSocket.OPEN;
    replacement.onopen?.();
    finishSigning({ operationId: 'lease-operation', sequence: 1 });
    await vi.waitFor(() => expect(replacement.send).toHaveBeenCalledOnce());
    replacement.receive('authOperationResult', {
      operationId: 'lease-operation', sequence: 1, success: true,
    });
    await first;
    await expect(pending).rejects.toThrow('Reconnect and retry manually');
    expect(authMocks.signTransportRequest).toHaveBeenCalledOnce();
    expect(replacement.send).toHaveBeenCalledOnce();
    socket.disconnect();
  });

  it('signs reads and only accepts a verified sequence-matched acknowledgement', async () => {
    let sequence = 0;
    authMocks.signTransportRequest.mockImplementation(async (args) => ({
      operationId: args.operationId,
      sequence: ++sequence,
      signature: 'signature',
    }));
    const socket = connectWebSocket('http://localhost', {
      path: '/ws/?server=tenant',
    });
    const wire = FakeWebSocket.instances[0];
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    socket.emit('clientRequestInitialData', {
      userId: 'user',
      sessionId: 'session',
    });
    socket.emit('clientRequestRoomData', { roomId: 'room' });
    await vi.waitFor(() => expect(wire.send).toHaveBeenCalledOnce());
    const first = JSON.parse(wire.send.mock.calls[0][0]);
    expect(first.payload).toEqual({
      auth: expect.objectContaining({ sequence: 1, signature: 'signature' }),
    });
    expect(authMocks.signTransportRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'ws:clientRequestInitialData',
        url: 'http://localhost/ws/?server=tenant',
      }),
    );
    wire.receive('authOperationResult', {
      operationId: first.payload.auth.operationId,
      sequence: 99,
      success: true,
    });
    await vi.waitFor(() =>
      expect(authMocks.verifyServerEventEnvelope).toHaveBeenCalledTimes(1),
    );
    expect(wire.send).toHaveBeenCalledOnce();
    authMocks.verifyServerEventEnvelope.mockResolvedValueOnce(false);
    wire.receive('authOperationResult', {
      operationId: first.payload.auth.operationId,
      sequence: 1,
      success: true,
    });
    await vi.waitFor(() =>
      expect(authMocks.verifyServerEventEnvelope).toHaveBeenCalledTimes(2),
    );
    expect(wire.send).toHaveBeenCalledOnce();
    wire.receive('authOperationResult', {
      operationId: first.payload.auth.operationId,
      sequence: 1,
      success: true,
    });
    await vi.waitFor(() => expect(wire.send).toHaveBeenCalledTimes(2));
    socket.disconnect();
  });

  it('resolves a request with the action result tagged with its operation', async () => {
    authMocks.signTransportRequest.mockImplementation(async (args) => ({
      operationId: args.operationId,
      sequence: 7,
      signature: 'signature',
    }));
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    const pending = socket.request!('clientMlsAcquireLease', { deviceId: 'd' }, {
      operationId: 'operation-mls-000001',
    });

    await vi.waitFor(() => expect(wire.send).toHaveBeenCalledOnce());
    wire.receive('serverActionResult', {
      operationId: 'operation-other-0001',
      action: 'clientMlsAcquireLease',
      success: true,
      lease: 1,
    });
    wire.receive('serverActionResult', {
      operationId: 'operation-mls-000001',
      action: 'clientMlsAcquireLease',
      success: true,
      lease: 2,
    });
    wire.receive('authOperationResult', {
      operationId: 'operation-mls-000001',
      sequence: 7,
      success: true,
    });
    await expect(pending).resolves.toEqual({
      outcome: expect.objectContaining({ success: true }),
      result: expect.objectContaining({ lease: 2 }),
    });
    await expect(socket.request!('mls:legacy', {})).rejects.toThrow();
    socket.disconnect();
  });

  it('lets a room creation request handle its own failure without a duplicate global alert', async () => {
    authMocks.signTransportRequest.mockImplementation(async (args) => ({
      operationId: args.operationId, sequence: 7, signature: 'signature',
    }));
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    const globalResult = vi.fn();
    socket.on('serverActionResult', globalResult);
    const pending = socket.request!('clientNewRoom', {}, { operationId: 'room-operation' });
    await vi.waitFor(() => expect(wire.send).toHaveBeenCalledOnce());
    wire.receive('serverActionResult', {
      operationId: 'room-operation', action: 'newRoom', success: false, code: 'room_exists',
    });
    wire.receive('authOperationResult', {
      operationId: 'room-operation', sequence: 7, success: false, code: 'room_exists',
    });
    await expect(pending).resolves.toMatchObject({ outcome: { code: 'room_exists' } });
    expect(globalResult).not.toHaveBeenCalled();
    socket.disconnect();
  });

  it.each([
    ['clientMlsCommit', 'clientMlsCommit'],
    ['clientCategoryCreate', 'clientCategoryCreate'],
    ['clientNewRoom', 'newRoom'],
  ])(
    'does not trust an unverified %s action result even when the outcome succeeds',
    async (event, action) => {
    authMocks.signTransportRequest.mockImplementation(async (args) => ({
      operationId: args.operationId,
      sequence: 7,
      signature: 'signature',
    }));
    authMocks.verifyServerEventEnvelope.mockImplementation(async (event) =>
      event !== 'serverActionResult',
    );
    const socket = connectWebSocket('http://localhost');
    const wire = FakeWebSocket.instances[0];
    wire.readyState = FakeWebSocket.OPEN;
    wire.onopen?.();
    const pending = socket.request!(event, {}, {
      operationId: 'operation-mls-000002',
    });
    await vi.waitFor(() => expect(wire.send).toHaveBeenCalledOnce());
    wire.receive('serverActionResult', {
      operationId: 'operation-mls-000002',
      action,
      success: true,
      serverSeq: 1,
      },
    );
    wire.receive('authOperationResult', {
      operationId: 'operation-mls-000002', sequence: 7, success: true,
    });
    await expect(pending).resolves.toEqual({
      outcome: expect.objectContaining({ success: true }),
      result: undefined,
    });
    socket.disconnect();
  });
});
