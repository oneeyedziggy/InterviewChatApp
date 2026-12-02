import { describe, expect, it } from 'vitest';
import { getMlsMessageSecurityInfo } from './messageSecurityInfo';
import type { MlsMessageGap, MlsReceivedMessage } from './messageSession';

const message: MlsReceivedMessage = {
  messageId: 'message-1',
  userId: 'alice',
  deviceId: 'phone',
  body: 'private message',
  createdAt: 123,
  epoch: 2,
  serverSeq: 5,
  senderFingerprint: 'b'.repeat(64),
  security: {
    identityFingerprint: 'A'.repeat(40),
    manifestSequence: 4,
    memberDeviceCount: 3,
    receivedAt: 456,
  },
};

describe('MLS security info', () => {
  it('uses only receipt-time verified metadata and matching direct gaps', () => {
    const gap: MlsMessageGap = {
      userId: 'alice', deviceId: 'phone', epoch: 2,
      expectedCounter: 2, receivedCounter: 4, serverSeq: 5,
    };
    const info = getMlsMessageSecurityInfo('group-1', message, [
      gap,
      { ...gap, epoch: 1 },
      { ...gap, userId: 'bob' },
      { ...gap, serverSeq: 6 },
    ]);
    expect(info).toEqual({
      protocol: 'MLS 1.0',
      cipherSuite: 'X25519 / ChaCha20-Poly1305 / SHA-256 / Ed25519',
      verification: 'verified',
      senderUserId: 'alice',
      senderDeviceId: 'phone',
      identityTrust: 'trusted',
      openPgpFingerprint: 'A'.repeat(40),
      mlsSignatureKeyFingerprint: 'b'.repeat(64),
      manifestSequence: 4,
      groupId: 'group-1',
      epoch: 2,
      memberDeviceCount: 3,
      messageId: 'message-1',
      serverSequence: 5,
      editVersionCount: 0,
      missingEarlierMessages: 2,
      sentAt: 123,
      receivedAt: 456,
    });
    expect(JSON.stringify(info)).not.toContain('private message');
  });

  it('does not invent evidence for older messages', () => {
    const { security: _security, ...legacy } = message;
    expect(getMlsMessageSecurityInfo('group-1', legacy, [])).toBeUndefined();
  });
});
