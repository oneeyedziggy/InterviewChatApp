import { runAuthOperation, type AuthOperationOutcome } from './authOperation';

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

export type Socket = {
  id?: string;
  connected: boolean;
  disconnected: boolean;
  io?: { engine?: { readyState?: string; transport?: { name?: string } } };
  on: (event: string, handler: EventHandler) => Socket;
  off: (event: string, handler?: EventHandler) => Socket;
  emit: (event: string, payload?: unknown) => void;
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
      resolve: (outcome: AuthOperationOutcome) => void;
      reject: (error: Error) => void;
      timer: number;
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
      this.outgoingMessages = this.outgoingMessages
        .then(async () => {
          const { signTransportRequest } =
            await import('./authenticatedTransport');
          const target = this.toWebSocketUrl(
            this.baseUrl,
            this.options.path || '/ws/',
          );
          const httpTarget = target
            .replace(/^ws:/, 'http:')
            .replace(/^wss:/, 'https:');
          const data =
            payload && typeof payload === 'object'
              ? (payload as Record<string, unknown>)
              : {};
          await runAuthOperation(async (operationId) => {
            if (this.manuallyClosed)
              throw new DOMException('Socket closed', 'AbortError');
            const auth = await signTransportRequest({
              url: httpTarget,
              purpose: `ws:${event}`,
              payload: data,
              operationId,
            });
            const message = { event, payload: { auth } };
            const outcome = await new Promise<AuthOperationOutcome>(
              (resolve, reject) => {
                const timer = window.setTimeout(() => {
                  this.operationWaiters.delete(operationId);
                  const index = this.pending.indexOf(message);
                  if (index >= 0) this.pending.splice(index, 1);
                  reject(
                    new Error(
                      'Authenticated request acknowledgement timed out.',
                    ),
                  );
                }, 10_000);
                this.operationWaiters.set(operationId, {
                  sequence: auth.sequence,
                  resolve,
                  reject,
                  timer,
                });
                this.send(message);
              },
            );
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
                waiter.resolve(result);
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
