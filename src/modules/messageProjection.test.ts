import { describe, expect, it } from 'vitest';
import {
  displayMessageId,
  projectDisplayMessages,
  selectDisplayMessages,
} from './messageProjection';
import type { Message } from '../types/types';

const message: Message = {
  id: 'm1',
  roomId: 'room-a',
  userId: 'alice',
  timestamp: 1,
  content: 'hello',
  encryptedMessage: 'private-ciphertext',
  encryptedFor: { alice: 'ciphertext' },
};

describe('room display projection', () => {
  it('passes only allowlisted display fields, not application message objects', () => {
    expect(
      projectDisplayMessages([message], 'room-a', 'alice', () => true),
    ).toEqual([{ id: 'm1', authorId: 'alice', sentAt: 1, text: 'hello' }]);
  });

  it('excludes other rooms, invisible messages and host-rejected rows', () => {
    expect(
      projectDisplayMessages(
        [
          message,
          { ...message, id: 'dm', roomId: 'private-dm' },
          { ...message, id: 'restricted', visibleTo: ['bob'] },
          { ...message, id: 'blocked' },
        ],
        'room-a',
        'alice',
        (row) => row.id !== 'blocked',
      ).map((row) => row.id),
    ).toEqual(['m1']);
  });

  it('never sends account-transfer packages or their display contents to the guest', () => {
    const transfer = {
      ...message,
      content: 'sensitive transfer metadata',
      keyTransferEncryptedPackage: 'secret',
    };
    expect(
      projectDisplayMessages([transfer], 'room-a', 'alice', () => true)[0],
    ).toEqual({
      id: 'm1',
      authorId: 'alice',
      sentAt: 1,
      text: '[Account transfer]',
    });
  });

  it('resolves only authorized row references and rejects forged IDs', () => {
    const projection = projectDisplayMessages(
      [message],
      'room-a',
      'alice',
      () => true,
    );
    expect(selectDisplayMessages(['m1'], [message], projection)).toEqual([
      message,
    ]);
    expect(() =>
      selectDisplayMessages(['private-dm'], [message], projection),
    ).toThrow('Unauthorized');
  });

  it('keeps legacy IDs deterministic across delivery', () => {
    expect(displayMessageId({ ...message, id: undefined })).toBe(
      'legacy:room-a:1:alice',
    );
  });
});
