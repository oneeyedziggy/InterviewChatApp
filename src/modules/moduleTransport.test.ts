import { describe, expect, it, vi } from 'vitest';
import { OrderedModuleReceiver } from './moduleTransport';
import type { ReceivedModuleEvent } from './moduleEvents';

vi.mock('./moduleEvents', () => ({
  moduleEventURL: vi.fn(),
  openModuleEvent: vi.fn(),
  sendModuleAction: vi.fn(),
}));
vi.mock('../utils/authenticatedTransport', () => ({
  authenticatedFetch: vi.fn(),
}));

const event = (
  sequence: number,
  nonce = `nonce-${sequence}`,
): ReceivedModuleEvent => ({
  id: `id-${sequence}`,
  nonce,
  sequence,
  senderUserId: 'alice',
  kind: 'tile:mutate',
  payload: {},
  ephemeral: false,
  createdAt: 1,
});

describe('ordered module replay', () => {
  it('buffers gaps and delivers only canonical contiguous order', () => {
    const received: number[] = [];
    const receiver = new OrderedModuleReceiver((events) =>
      received.push(...events.map((value) => value.sequence)),
    );
    receiver.accept(event(2));
    expect(received).toEqual([]);
    receiver.accept(event(1));
    expect(received).toEqual([1, 2]);
    expect(receiver.sequence).toBe(2);
    receiver.accept(event(1));
    expect(received).toEqual([1, 2]);
  });

  it('deduplicates sender nonces without stranding later durable events', () => {
    const received: number[] = [];
    const receiver = new OrderedModuleReceiver((events) =>
      received.push(...events.map((value) => value.sequence)),
    );
    receiver.accept(event(1, 'same'));
    receiver.accept(event(2, 'same'));
    receiver.accept(event(3));
    expect(received).toEqual([1, 3]);
    expect(receiver.sequence).toBe(3);
  });

  it('delivers ephemeral events without changing the durable frontier', () => {
    const deliver = vi.fn();
    const receiver = new OrderedModuleReceiver(deliver);
    receiver.accept({ ...event(0), ephemeral: true });
    receiver.accept({ ...event(0), ephemeral: true });
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(receiver.sequence).toBe(0);
  });
});
