import { describe, expect, it } from 'vitest';
import { applyTextTransform } from './textTransform';

const messages = [{ id: 'm1', authorId: 'alice', sentAt: 1, text: 'original' }];

describe('display-only text transform boundary', () => {
  it('changes only a copied display body, preserving authorship and source messages', () => {
    expect(
      applyTextTransform(messages, {
        messages: [{ id: 'm1', text: 'modified' }],
      }),
    ).toEqual([{ id: 'm1', authorId: 'alice', sentAt: 1, text: 'modified' }]);
    expect(messages[0].text).toBe('original');
  });

  it.each([
    { messages: [{ id: 'other-room', text: 'forged' }] },
    { messages: [{ id: 'm1', text: 'forged', authorId: 'bob' }] },
    { messages: [] },
    { messages: [{ id: 'm1', text: 'x' }], sendAction: 'forged' },
  ])('rejects forged identities, fields and message sets %j', (output) => {
    expect(() => applyTextTransform(messages, output)).toThrow();
  });
});
