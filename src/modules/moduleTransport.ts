import { authenticatedFetch } from '../utils/authenticatedTransport';
import {
  moduleEventURL,
  openModuleEvent,
  sendModuleAction,
  type ModuleEventScope,
  type ModuleEventWire,
  type ReceivedModuleEvent,
} from './moduleEvents';
import type { PluginAction } from './pluginUpdate';

export class OrderedModuleReceiver {
  private frontier = 0;
  private readonly pending = new Map<number, ReceivedModuleEvent>();
  private readonly seen = new Set<string>();
  private readonly ephemeralSeen = new Map<string, number>();
  get sequence(): number {
    return this.frontier;
  }
  constructor(
    private readonly deliver: (events: readonly ReceivedModuleEvent[]) => void,
  ) {}

  accept(event: ReceivedModuleEvent): void {
    const identity = JSON.stringify([event.senderUserId, event.nonce]);
    if (event.ephemeral) {
      const now = Date.now();
      for (const [key, createdAt] of this.ephemeralSeen) {
        if (now - createdAt <= 180000) break;
        this.ephemeralSeen.delete(key);
      }
      if (this.ephemeralSeen.has(identity)) return;
      if (this.ephemeralSeen.size >= 16384)
        throw new Error('Ephemeral replay window exhausted');
      this.ephemeralSeen.set(identity, now);
      this.deliver([event]);
      return;
    }
    if (event.sequence <= this.frontier) return;
    if (this.pending.size >= 1000 && !this.pending.has(event.sequence))
      throw new Error('Module event gap exceeds limit');
    this.pending.set(event.sequence, event);
    const batch: ReceivedModuleEvent[] = [];
    while (this.pending.has(this.frontier + 1)) {
      const next = this.pending.get(++this.frontier)!;
      this.pending.delete(this.frontier);
      const key = JSON.stringify([next.senderUserId, next.nonce]);
      if (this.seen.has(key)) continue;
      if (this.seen.size >= 30000)
        throw new Error('Module replay window exhausted');
      this.seen.add(key);
      batch.push(next);
    }
    if (batch.length) this.deliver(batch);
  }
}

export const createModuleTransport = (options: {
  getScope: () => ModuleEventScope;
  onEvents: (events: readonly ReceivedModuleEvent[], replay: boolean) => void;
  onError: (error: Error) => void;
  signal: AbortSignal;
}) => {
  const controller = new AbortController();
  let replaying = true;
  const receiver = new OrderedModuleReceiver((events) => {
    if (!controller.signal.aborted) options.onEvents(events, replaying);
  });
  let chain = Promise.resolve();
  let queued = 0;
  let queuedBytes = 0;
  const fail = (reason: unknown) => {
    if (!controller.signal.aborted) {
      options.onError(
        reason instanceof Error ? reason : new Error('Module transport failed'),
      );
      dispose();
    }
  };
  const readHistory = async () => {
    replaying = true;
    try {
      for (let page = 0; page < 101; page++) {
        controller.signal.throwIfAborted();
        const url = moduleEventURL(options.getScope());
        url.searchParams.set('roomId', options.getScope().account.roomId);
        url.searchParams.set('after', String(receiver.sequence));
        const response = await authenticatedFetch(url.pathname + url.search, {
          signal: controller.signal,
          interactive: false,
        });
        if (!response.ok) throw new Error('Module history unavailable');
        const body = await response.json();
        if (!Array.isArray(body.events) || body.events.length > 200)
          throw new Error('Invalid module history');
        const before = receiver.sequence;
        for (const wire of body.events) {
          const event = await openModuleEvent(options.getScope(), wire);
          controller.signal.throwIfAborted();
          receiver.accept(event);
        }
        if (!body.hasMore) return;
        if (receiver.sequence <= before)
          throw new Error('Module history cursor did not advance');
      }
      throw new Error('Module replay exceeds room quota');
    } finally {
      replaying = false;
    }
  };
  const ready = (chain = readHistory());
  void ready.catch(fail);
  const enqueue = (wire: ModuleEventWire) => {
    if (
      ++queued > 400 ||
      (queuedBytes += wire.ciphertext.length) > 4 * 1024 * 1024
    ) {
      fail(new Error('Module receive queue exceeds limit'));
      return;
    }
    chain = chain
      .then(async () => {
        controller.signal.throwIfAborted();
        const event = await openModuleEvent(options.getScope(), wire);
        controller.signal.throwIfAborted();
        receiver.accept(event);
        if (!event.ephemeral && event.sequence > receiver.sequence)
          await readHistory();
      })
      .finally(() => {
        queued--;
        queuedBytes -= wire.ciphertext.length;
      });
    void chain.catch(fail);
  };
  const onEvent = (input: Event) => {
    const detail = (input as CustomEvent).detail;
    const scope = options.getScope();
    const wire = detail?.event as ModuleEventWire;
    if (
      controller.signal.aborted ||
      detail?.serverId !== scope.account.serverId ||
      !wire ||
      wire.roomId !== scope.account.roomId ||
      wire.moduleId !== scope.manifest.id ||
      wire.digest !== scope.manifest.artifactDigest ||
      typeof wire.ciphertext !== 'string'
    )
      return;
    enqueue(wire);
  };
  const onFocus = () => {
    chain = chain.then(readHistory);
    void chain.catch(fail);
  };
  function dispose() {
    if (controller.signal.aborted) return;
    controller.abort();
    window.removeEventListener('chat-module-event', onEvent);
    window.removeEventListener('focus', onFocus);
    options.signal.removeEventListener('abort', dispose);
  }
  window.addEventListener('chat-module-event', onEvent);
  window.addEventListener('focus', onFocus);
  options.signal.addEventListener('abort', dispose, { once: true });
  if (options.signal.aborted) dispose();
  let sendChain = Promise.resolve();
  let pendingSends = 0;
  return {
    ready,
    dispose,
    send(action: PluginAction) {
      if (pendingSends >= 32 || controller.signal.aborted)
        return Promise.reject(new Error('Module send queue unavailable'));
      pendingSends++;
      const result = sendChain.then(async () => {
        await ready;
        controller.signal.throwIfAborted();
        return sendModuleAction(options.getScope(), action, controller.signal);
      });
      sendChain = result.then(
        () => {
          pendingSends--;
        },
        () => {
          pendingSends--;
        },
      );
      return result;
    },
  };
};
