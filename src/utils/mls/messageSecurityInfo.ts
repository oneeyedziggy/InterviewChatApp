import type { MessageSecurityInfo } from '../../types/types';
import type { MlsMessageGap, MlsReceivedMessage } from './messageSession';

export const getMlsMessageSecurityInfo = (
  groupId: string,
  message: MlsReceivedMessage,
  gaps: MlsMessageGap[],
): MessageSecurityInfo | undefined => {
  if (!message.security) return undefined;
  const missingEarlierMessages = gaps
    .filter((gap) =>
      gap.userId === message.userId &&
      gap.deviceId === message.deviceId &&
      gap.epoch === message.epoch &&
      gap.serverSeq <= message.serverSeq,
    )
    .reduce((total, gap) => total + gap.receivedCounter - gap.expectedCounter, 0);
  return {
    protocol: 'MLS 1.0',
    cipherSuite: 'X25519 / ChaCha20-Poly1305 / SHA-256 / Ed25519',
    verification: 'verified',
    senderUserId: message.userId,
    senderDeviceId: message.deviceId,
    identityTrust: 'trusted',
    openPgpFingerprint: message.security.identityFingerprint,
    mlsSignatureKeyFingerprint: message.senderFingerprint,
    manifestSequence: message.security.manifestSequence,
    groupId,
    epoch: message.epoch,
    memberDeviceCount: message.security.memberDeviceCount,
    messageId: message.messageId,
    serverSequence: message.serverSeq,
    editVersionCount: 0,
    missingEarlierMessages,
    sentAt: message.createdAt,
    receivedAt: message.security.receivedAt,
  };
};
