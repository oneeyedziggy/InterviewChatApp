import { describe, expect, it } from 'vitest';
import { buildMlsTimeline } from './messageTimeline';
import type {
  MlsMessageGap,
  MlsOutgoingMessage,
  MlsReceivedMessage,
  MlsSeenDiscrepancy,
} from './messageSession';

const received: MlsReceivedMessage = {
  messageId: 'received', userId: 'alice', deviceId: 'a', body: 'hello',
  createdAt: 1, epoch: 2, serverSeq: 4, senderFingerprint: 'a'.repeat(64),
};
const sent: MlsOutgoingMessage = {
  messageId: 'sent', body: 'sent', createdAt: 900, epoch: 2,
  status: 'sent', serverSeq: 2,
};
const failed: MlsOutgoingMessage = {
  messageId: 'failed', body: 'retry', createdAt: 0, epoch: 2, status: 'failed',
};
const gap: MlsMessageGap = {
  userId: 'alice', deviceId: 'a', epoch: 2,
  expectedCounter: 1, receivedCounter: 3, serverSeq: 4,
};
const report: MlsSeenDiscrepancy = {
  userId: 'bob', deviceId: 'b', epoch: 2, expectedCounter: 1, reportedCounter: 2,
  reporterUserId: 'alice', reporterDeviceId: 'a', serverSeq: 4,
};

describe('MLS timeline', () => {
  it('orders confirmed messages by server sequence and places warnings at their anchors', () => {
    expect(buildMlsTimeline({
      messages: [received], outgoing: [failed, sent], gaps: [gap], seenDiscrepancies: [report],
    })).toEqual([
      { kind: 'outgoing', message: sent },
      { kind: 'gap', gap },
      { kind: 'received', message: received },
      { kind: 'seen-report', discrepancy: report },
      { kind: 'outgoing', message: failed },
    ]);
  });

  it('rejects conflicting sequences and reports attached to the wrong sender', () => {
    expect(() => buildMlsTimeline({
      messages: [received], outgoing: [{ ...sent, serverSeq: 4 }], gaps: [], seenDiscrepancies: [],
    })).toThrow('conflicting messages');
    expect(() => buildMlsTimeline({
      messages: [received], outgoing: [], gaps: [],
      seenDiscrepancies: [{ ...report, reporterUserId: 'bob' }],
    })).toThrow('no matching anchor');
  });
});
