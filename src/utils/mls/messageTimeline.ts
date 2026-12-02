import type {
  MlsMessageGap,
  MlsOutgoingMessage,
  MlsReceivedMessage,
  MlsSeenDiscrepancy,
} from './messageSession';

export type MlsTimelineItem =
  | { kind: 'received'; message: MlsReceivedMessage }
  | { kind: 'outgoing'; message: MlsOutgoingMessage }
  | { kind: 'gap'; gap: MlsMessageGap }
  | { kind: 'seen-report'; discrepancy: MlsSeenDiscrepancy };

export const buildMlsTimeline = ({
  messages,
  outgoing,
  gaps,
  seenDiscrepancies,
}: {
  messages: MlsReceivedMessage[];
  outgoing: MlsOutgoingMessage[];
  gaps: MlsMessageGap[];
  seenDiscrepancies: MlsSeenDiscrepancy[];
}): MlsTimelineItem[] => {
  const confirmed = new Map<number, MlsTimelineItem>();
  const ids = new Set<string>();
  const addMessage = (sequence: number, id: string, item: MlsTimelineItem) => {
    if (!Number.isSafeInteger(sequence) || sequence < 1 ||
        confirmed.has(sequence) || ids.has(id)) {
      throw new Error('The saved MLS timeline contains conflicting messages.');
    }
    ids.add(id);
    confirmed.set(sequence, item);
  };
  for (const message of messages) {
    addMessage(message.serverSeq, message.messageId, { kind: 'received', message });
  }
  const pending: MlsOutgoingMessage[] = [];
  for (const message of outgoing) {
    if (message.status === 'sent') {
      if (message.serverSeq === undefined) {
        throw new Error('The sent MLS message has no confirmed sequence.');
      }
      addMessage(message.serverSeq, message.messageId, { kind: 'outgoing', message });
    } else {
      if (message.serverSeq !== undefined || ids.has(message.messageId)) {
        throw new Error('The pending MLS message conflicts with the timeline.');
      }
      ids.add(message.messageId);
      pending.push(message);
    }
  }
  const gapsBySequence = new Map<number, MlsMessageGap[]>();
  for (const gap of gaps) {
    const anchor = confirmed.get(gap.serverSeq);
    if (anchor?.kind !== 'received' || anchor.message.userId !== gap.userId ||
        anchor.message.deviceId !== gap.deviceId || anchor.message.epoch !== gap.epoch) {
      throw new Error('The MLS timeline gap has no matching anchor.');
    }
    const list = gapsBySequence.get(gap.serverSeq) ?? [];
    list.push(gap);
    gapsBySequence.set(gap.serverSeq, list);
  }
  const reportsBySequence = new Map<number, MlsSeenDiscrepancy[]>();
  for (const discrepancy of seenDiscrepancies) {
    const anchor = confirmed.get(discrepancy.serverSeq);
    if (anchor?.kind !== 'received' || anchor.message.userId !== discrepancy.reporterUserId ||
        anchor.message.deviceId !== discrepancy.reporterDeviceId ||
        anchor.message.epoch !== discrepancy.epoch) {
      throw new Error('The MLS timeline report has no matching anchor.');
    }
    const list = reportsBySequence.get(discrepancy.serverSeq) ?? [];
    list.push(discrepancy);
    reportsBySequence.set(discrepancy.serverSeq, list);
  }
  const timeline: MlsTimelineItem[] = [];
  for (const [sequence, message] of [...confirmed].sort((a, b) => a[0] - b[0])) {
    for (const gap of (gapsBySequence.get(sequence) ?? [])
      .sort((a, b) => a.expectedCounter - b.expectedCounter)) {
      timeline.push({ kind: 'gap', gap });
    }
    timeline.push(message);
    for (const discrepancy of reportsBySequence.get(sequence) ?? []) {
      timeline.push({ kind: 'seen-report', discrepancy });
    }
  }
  pending.sort((a, b) =>
    a.createdAt - b.createdAt || a.messageId.localeCompare(b.messageId),
  );
  timeline.push(...pending.map((message): MlsTimelineItem => ({ kind: 'outgoing', message })));
  return timeline;
};
