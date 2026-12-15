import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filterPubKeysForEncryption,
  getAllLocalUsers,
  importSharedAccountPackage,
  loadStoredKeyMetadataForUser,
  loadUserPublicKeyEntries,
  verifyDetachedTextSignature,
} from './gpg';
import { encryptPrivateKeyWithPassword } from './crypto/privateKeyEnvelope';
import { storeIdentityDirectories } from './identityMap';
import { collectEncryptionRecipients } from './homeSocket/identityDirectory';
import { blockUser } from './userSettings';

const openpgpMock = vi.hoisted(() => ({
  readKey: vi.fn(),
  readSignature: vi.fn(),
  createMessage: vi.fn(),
  verify: vi.fn(),
}));

vi.mock('openpgp', () => openpgpMock);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('shared account import', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores the encrypted private key envelope as a local login option', async () => {
    const encryptedPrivateKey = await encryptPrivateKeyWithPassword(
      'sender-private-key',
      'recipient-local-password',
    );
    localStorage.setItem('gpg_username', 'recipient');
    localStorage.setItem('gpg_session_id', 'recipient-session');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    importSharedAccountPackage('recipient', {
      username: 'sender',
      privateKey: encryptedPrivateKey,
      publicKey: 'sender-public-key',
      serverPublicKey: 'server-public-key',
    });

    expect(getAllLocalUsers()).toContain('sender');

    const metadata = loadStoredKeyMetadataForUser('sender');
    expect(metadata).toMatchObject({
      username: 'sender',
      publicKey: 'sender-public-key',
      privateKeyEncrypted: encryptedPrivateKey,
    });
    expect(metadata).not.toHaveProperty('serverPublicKey');
    expect(metadata?.sessionId).toBeUndefined();
    expect(localStorage.getItem('gpg_user_sender_serverPublicKey')).toBeNull();
    expect(localStorage.getItem('gpg_user_sender_sessionId')).toBeNull();
    expect(localStorage.getItem('gpg_username')).toBe('recipient');
    expect(localStorage.getItem('gpg_session_id')).toBe('recipient-session');
    expect(Object.values(localStorage)).not.toContain('sender-private-key');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports an account import that cannot store a plaintext private key', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      importSharedAccountPackage('recipient', {
        username: 'sender',
        privateKey: 'unencrypted-private-key',
        publicKey: 'sender-public-key',
        serverPublicKey: 'server-public-key',
      });

      await vi.waitFor(() => {
        expect(warn).toHaveBeenCalledWith(
          '[GPG] Skipped shared account private key import because encrypted storage now requires a password:',
          expect.any(Error),
        );
      });
      expect(loadStoredKeyMetadataForUser('sender')).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('reports malformed stored public-key data', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      localStorage.setItem('gpg_user_public_keys', '{');
      expect(loadUserPublicKeyEntries()).toBeNull();
      expect(error).toHaveBeenCalledWith(
        '[GPG] ✗ Failed to parse user public keys:',
        expect.any(SyntaxError),
      );
    } finally {
      error.mockRestore();
    }
  });
});

describe('blocked message recipients', () => {
  beforeEach(() => {
    localStorage.clear();
    storeIdentityDirectories({
      currentUserId: 'user-a',
      userDirectory: { 'user-a': 'alice', 'user-b': 'bob' },
    });
  });

  it('excludes a blocked username when encryption keys are indexed by userId', () => {
    const recipients = filterPubKeysForEncryption(
      {
        'user-a': { publicKey: 'alice-public-key' },
        'user-b': { publicKey: 'bob-public-key' },
      },
      { blockedUsers: ['bob'] },
    );

    expect(recipients).toEqual({ 'user-a': 'alice-public-key' });
  });

  it('excludes the blocked account from directory-recipient collection locally', () => {
    localStorage.setItem('gpg_username', 'alice');
    localStorage.setItem(
      'gpg_user_public_keys',
      JSON.stringify({
        'user-a': { publicKey: 'alice-public-key' },
        'user-b': { publicKey: 'bob-public-key' },
      }),
    );
    blockUser('bob');

    expect(collectEncryptionRecipients()).toEqual({
      'user-a': 'alice-public-key',
    });
  });

});

describe('server signature verification', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-11T12:00:00Z'));
    openpgpMock.readKey.mockResolvedValue('public-key');
    openpgpMock.readSignature.mockResolvedValue('signature');
    openpgpMock.createMessage.mockResolvedValue('message');
    openpgpMock.verify.mockResolvedValue({
      signatures: [{ verified: Promise.resolve(true) }],
    });
  });

  it('verifies server signatures slightly ahead of the local clock', async () => {
    await verifyDetachedTextSignature(
      'payload',
      'signature-armored',
      'public-key-armored',
    );

    expect(openpgpMock.verify).toHaveBeenCalledWith(
      expect.objectContaining({
        date: new Date('2026-08-11T12:05:00.000Z'),
      }),
    );
  });
});
