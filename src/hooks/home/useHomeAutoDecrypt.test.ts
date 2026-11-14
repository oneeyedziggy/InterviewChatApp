import { renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Messages } from '../../types/types';
import { useHomeAutoDecrypt } from './useHomeAutoDecrypt';

const mocks = vi.hoisted(() => ({
  decryptMessageForUser: vi.fn(),
  loadKeysAsync: vi.fn(),
}));

vi.mock('../../utils/gpg', () => mocks);
vi.mock('../../utils/identityMap', () => ({
  getUsernameByUserId: () => 'alice',
}));
vi.mock('../../utils/userSettings', () => ({ isUserBlocked: () => false }));

describe('useHomeAutoDecrypt', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it('updates decrypted content without logging any of it', async () => {
    const plaintext = `private test message ${'x'.repeat(250)}`;
    mocks.loadKeysAsync.mockResolvedValue({
      username: 'alice',
      privateKey: 'private-key',
    });
    mocks.decryptMessageForUser.mockResolvedValue(plaintext);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const initial: Messages = {
      general: [
        {
          id: 'message-1',
          roomId: 'room-1',
          userId: 'user-1',
          timestamp: 123,
          content: '[Encrypted message]',
          encryptedMessage: 'ciphertext',
        },
      ],
    };

    const { result } = renderHook(() => {
      const [chatValues, setChatValues] = useState(initial);
      useHomeAutoDecrypt({ chatValues, username: 'alice', setChatValues });
      return chatValues;
    });

    await waitFor(() => {
      expect(result.current.general[0].content).toBe(plaintext);
    });
    expect(mocks.decryptMessageForUser).toHaveBeenCalledWith(
      'ciphertext',
      'private-key',
    );
    expect(
      log.mock.calls.some((args) =>
        args.some(
          (arg) =>
            typeof arg === 'string' && arg.includes(plaintext.slice(0, 200)),
        ),
      ),
    ).toBe(false);
  });
});
