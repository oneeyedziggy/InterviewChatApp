import { runAuthOperation, type AuthOperationOutcome } from './authOperation';
import { SOCKET_EVENTS } from '../constants';
import { MlsDisconnectedError } from './mls/errors';

export type WebSocketConnectOptions = {
  path?: string;
  reconnection?: boolean;
  reconnectionAttempts?: number;
  reconnectionDelay?: number;
  auth?: Record<string, unknown>;
};

type EventHandler = (...args: any[]) => void | Promise<void>;

type WireEnvelope = {
  event: string;
  payload?: unknown;
};

export type SocketRequestResult = {
  outcome: AuthOperationOutcome;
  /** The serverActionResult tagged with this request's operation, if any. */
  result?: Record<string, unknown>;
};

export type Socket = {
  id?: string;
  connected: boolean;
  disconnected: boolean;
  io?: { engine?: { readyState?: string; transport?: { name?: string } } };
  on: (event: string, handler: EventHandler) => Socket;
  off: (event: string, handler?: EventHandler) => Socket;
  emit: (event: string, payload?: unknown) => void;
  /**
   * Currently used by MLS: await a signed outcome without emit's retry dialogs.
   * Reuse the operation ID after an unconfirmed attempt to request a replay.
   */
  request?: (
    event: string,
    payload: Record<string, unknown>,
    options?: { operationId?: string },
  ) => Promise<SocketRequestResult>;
  connect: () => void;
  disconnect: () => void;
};

class WebSocketClient implements Socket {
  public id?: string;
  public connected = false;
  public io?: {
    engine?: { readyState?: string; transport?: { name?: string } };
  };

  public get disconnected(): boolean {
    return !this.connected;
  }

  private readonly handlers = new Map<string, Set<EventHandler>>();
  private ws: WebSocket | undefined;
  private manuallyClosed = false;
  private reconnectAttempts = 0;
  private readonly pending: WireEnvelope[] = [];
  private incomingMessages: Promise<void> = Promise.resolve();
  private outgoingMessages: Promise<void> = Promise.resolve();
  private readonly operationWaiters = new Map<
    string,
    {
      sequence: number;
      resolve: (result: SocketRequestResult) => void;
      reject: (error: Error) => void;
      timer: number;
      handledByRequest: boolean;
      result?: Record<string, unknown>;
    }
  >();

  constructor(
    private readonly baseUrl: string,
    private readonly options: WebSocketConnectOptions,
  ) {
    this.open();
  }

  public on(event: string, handler: EventHandler): Socket {
    const set = this.handlers.get(event) || new Set<EventHandler>();
    set.add(handler);
    this.handlers.set(event, set);
    return this;
  }

  public off(event: string, handler?: EventHandler): Socket {
    if (!handler) {
      this.handlers.delete(event);
      return this;
    }
    const set = this.handlers.get(event);
    if (!set) {
      return this;
    }
    set.delete(handler);
    if (set.size === 0) {
      this.handlers.delete(event);
    }
    return this;
  }

  public emit(event: string, payload?: unknown): void {
    if (event.startsWith('client')) {
      // MLS-only: bind a send attempt to this connection rather than queueing it offline.
      const sendSocket = event === SOCKET_EVENTS.CLIENT_MLS_SEND ? this.ws : undefined;
      if (event === SOCKET_EVENTS.CLIENT_MLS_SEND && sendSocket?.readyState !== WebSocket.OPEN) {
        this.emitLocal('error', new MlsDisconnectedError());
        return;
      }
      const data =
        payload && typeof payload === 'object'
          ? (payload as Record<string, unknown>)
          : {};
      this.outgoingMessages = this.outgoingMessages
        .then(async () => {
          await runAuthOperation(async (operationId) => {
            const { outcome } = await this.sendSigned(event, data, operationId, sendSocket);
            return { value: outcome, outcome };
          });
        })
        .catch((error) => {
          if (!(error instanceof DOMException && error.name === 'AbortError'))
            this.emitLocal('error', error);
        });
      return;
    }
    const message: WireEnvelope = { event, payload };
    this.send(message);
  }

  /** MLS request path today: return the server outcome directly to the caller. */
  public request(
    event: string,
    payload: Record<string, unknown>,
    options: { operationId?: string } = {},
  ): Promise<SocketRequestResult> {
    if (!event.startsWith('client'))
      return Promise.reject(new Error('Only client events can be requested.'));
    // MLS-only: a queued signing task must not send on a replacement connection.
    const sendSocket = event === SOCKET_EVENTS.CLIENT_MLS_SEND ? this.ws : undefined;
    if (event === SOCKET_EVENTS.CLIENT_MLS_SEND && sendSocket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new MlsDisconnectedError());
    }
    const operationId = options.operationId ?? crypto.randomUUID();
    const pending = this.outgoingMessages.then(() =>
      this.sendSigned(event, payload, operationId, sendSocket, true),
    );
    this.outgoingMessages = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }

  private async sendSigned(
    event: string,
    data: Record<string, unknown>,
    operationId: string,
    sendSocket?: WebSocket, // Original connection for MLS application sends only.
    handledByRequest = false,
  ): Promise<SocketRequestResult> {
    if (this.manuallyClosed)
      throw new DOMException('Socket closed', 'AbortError');
    if (event === SOCKET_EVENTS.CLIENT_MLS_SEND &&
        (this.ws !== sendSocket || sendSocket?.readyState !== WebSocket.OPEN)) {
      throw new MlsDisconnectedError();
    }
    const { signTransportRequest } = await import('./authenticatedTransport');
    const target = this.toWebSocketUrl(
      this.baseUrl,
      this.options.path || '/ws/',
    );
    const httpTarget = target
      .replace(/^ws:/, 'http:')
      .replace(/^wss:/, 'https:');
    const auth = await signTransportRequest({
      url: httpTarget,
      purpose: `ws:${event}`,
      payload: data,
      operationId,
    });
    // MLS-only: signing can yield long enough for the original connection to close.
    if (event === SOCKET_EVENTS.CLIENT_MLS_SEND &&
        (this.ws !== sendSocket || sendSocket?.readyState !== WebSocket.OPEN)) {
      throw new MlsDisconnectedError();
    }
    const message = { event, payload: { auth } };
    return new Promise<SocketRequestResult>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.operationWaiters.delete(operationId);
        const index = this.pending.indexOf(message);
        if (index >= 0) this.pending.splice(index, 1);
        reject(new Error('Authenticated request acknowledgement timed out.'));
      }, 10_000);
      this.operationWaiters.set(operationId, {
        sequence: auth.sequence,
        resolve,
        reject,
        timer,
        handledByRequest,
      });
      this.send(message);
    });
  }

  private send(message: WireEnvelope): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pending.push(message);
      return;
    }
    this.ws.send(JSON.stringify(message));
  }

  public disconnect(): void {
    this.manuallyClosed = true;
    for (const waiter of this.operationWaiters.values()) {
      window.clearTimeout(waiter.timer);
      waiter.reject(new DOMException('Socket closed', 'AbortError'));
    }
    this.operationWaiters.clear();
    if (this.ws) {
      this.ws.close();
      this.ws = undefined;
    }
    this.connected = false;
  }

  public connect(): void {
    this.manuallyClosed = false;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.open();
    }
  }

  private open(): void {
    const wsUrl = this.toWebSocketUrl(
      this.baseUrl,
      this.options.path || '/ws/',
    );
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    this.io = {
      engine: { readyState: 'opening', transport: { name: 'websocket' } },
    };

    ws.onopen = () => {
      this.connected = true;
      if (this.io?.engine) {
        this.io.engine.readyState = 'open';
      }
      while (this.pending.length > 0) {
        const item = this.pending.shift();
        if (!item) break;
        ws.send(JSON.stringify(item));
      }
      if (this.reconnectAttempts > 0) {
        this.emitLocal('reconnect', this.reconnectAttempts);
      }
      this.reconnectAttempts = 0;
    };

    ws.onmessage = (message) => {
      try {
        const parsed = JSON.parse(String(message.data)) as WireEnvelope;
        if (!parsed || typeof parsed.event !== 'string') {
          return;
        }
        this.incomingMessages = this.incomingMessages
          .then(async () => {
            if (this.ws !== ws || this.manuallyClosed) return;
            if (parsed.event === 'connect') {
              const maybeId =
                parsed.payload && typeof parsed.payload === 'object'
                  ? (parsed.payload as { id?: unknown }).id
                  : undefined;
              if (typeof maybeId === 'string' && maybeId.trim() !== '') {
                this.id = maybeId;
              }
            }
            if (parsed.event === 'serverActionResult') {
              const result = parsed.payload as Record<string, unknown>;
              const waiter =
                typeof result?.operationId === 'string'
                  ? this.operationWaiters.get(result.operationId)
                  : undefined;
              // Verify sensitive result fields before attaching them to the signed outcome.
              if (typeof result?.action === 'string' &&
                  (result.action.startsWith('clientMls') ||
                   result.action.startsWith('clientCategory') ||
                   (result.action === 'newRoom' && waiter?.handledByRequest))) {
                const { verifyServerEventEnvelope } =
                  await import('./homeSocket/serverSignature');
                if (!(await verifyServerEventEnvelope(parsed.event, parsed.payload))) {
                  return;
                }
              }
              if (waiter) {
                waiter.result = result;
                if (waiter.handledByRequest && result.action === 'newRoom') return;
              }
            }
            if (parsed.event === 'authOperationResult') {
              const { verifyServerEventEnvelope } =
                await import('./homeSocket/serverSignature');
              if (
                !(await verifyServerEventEnvelope(parsed.event, parsed.payload))
              )
                return;
              const result = parsed.payload as AuthOperationOutcome & {
                operationId: string;
                sequence: number;
              };
              const waiter = this.operationWaiters.get(result.operationId);
              if (waiter && waiter.sequence === result.sequence) {
                window.clearTimeout(waiter.timer);
                this.operationWaiters.delete(result.operationId);
                waiter.resolve({ outcome: result, result: waiter.result });
              }
            }
            const handlers = Array.from(this.handlers.get(parsed.event) || []);
            await Promise.all(
              handlers.map((handler) => handler(parsed.payload)),
            );
          })
          .catch((error) => this.emitLocal('error', error));
      } catch (error) {
        this.emitLocal('error', error);
      }
    };

    ws.onerror = (error) => {
      if (this.io?.engine) {
        this.io.engine.readyState = 'closed';
      }
      this.emitLocal('connect_error', error);
      this.emitLocal('error', error);
    };

    ws.onclose = (event) => {
      this.connected = false;
      if (this.io?.engine) {
        this.io.engine.readyState = 'closed';
      }
      this.emitLocal('disconnect', event.reason || 'socket closed');

      if (this.manuallyClosed) {
        return;
      }

      const shouldReconnect = this.options.reconnection !== false;
      if (!shouldReconnect) {
        return;
      }

      const maxAttempts = this.options.reconnectionAttempts ?? 5;
      if (this.reconnectAttempts >= maxAttempts) {
        this.emitLocal('reconnect_failed');
        return;
      }

      this.reconnectAttempts += 1;
      this.emitLocal('reconnect_attempt', this.reconnectAttempts);
      const delay = this.options.reconnectionDelay ?? 1000;
      window.setTimeout(() => {
        if (!this.manuallyClosed) {
          this.open();
        }
      }, delay);
    };
  }

  private emitLocal(event: string, ...args: any[]): void {
    const set = this.handlers.get(event);
    if (!set) {
      return;
    }
    for (const handler of set) {
      handler(...args);
    }
  }

  private toWebSocketUrl(base: string, path: string): string {
    const parsed = new URL(base, window.location.href);
    const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return `${protocol}//${parsed.host}${normalizedPath}`;
  }
}

const connectWebSocket = (
  baseUrl: string,
  options: WebSocketConnectOptions = {},
): Socket => {
  return new WebSocketClient(baseUrl, options);
};
export default connectWebSocket;
