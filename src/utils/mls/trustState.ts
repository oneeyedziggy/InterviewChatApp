import {
  approveIdentityFingerprintChange,
  getPinnedIdentityFingerprint,
} from './deviceManifest';

export type TrustIssue =
  | {
      kind: 'key-change';
      serverAudience: string;
      userId: string;
      previousFingerprint: string;
      fingerprint: string;
      rejected: boolean;
    }
  | {
      kind: 'manifest-conflict';
      serverAudience: string;
      userId: string;
      reason: string;
    }
  | {
      kind: 'manifest-key-pending';
      serverAudience: string;
      userId: string;
      reason: string;
    };

// Manifest sync reports these issues per tab; legacy chat and plugins also honor them.
const issues = new Map<string, TrustIssue>();
const listeners = new Set<() => void>();
let snapshot: TrustIssue[] = [];

const issueKey = (serverAudience: string, userId: string) =>
  JSON.stringify([serverAudience, userId]);

const publish = () => {
  snapshot = [...issues.values()];
  listeners.forEach((listener) => listener());
};

export const subscribeTrustIssues = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getTrustIssues = (): TrustIssue[] => snapshot;

/** MLS manifest sync records unresolved findings for the banner and send gates. */
export const reportTrustIssue = (issue: TrustIssue): void => {
  const key = issueKey(issue.serverAudience, issue.userId);
  const existing = issues.get(key);
  // A rejected key change stays rejected until the same change is approved.
  if (
    existing?.kind === 'key-change' &&
    issue.kind === 'key-change' &&
    existing.fingerprint === issue.fingerprint &&
    existing.previousFingerprint === issue.previousFingerprint
  ) {
    return;
  }
  if (
    existing?.kind === 'manifest-key-pending' &&
    issue.kind === 'manifest-key-pending' &&
    existing.reason === issue.reason
  ) {
    return;
  }
  issues.set(key, issue);
  publish();
};

/** MLS manifest sync and device setup consult this before changing trust state. */
export const getTrustIssue = (
  serverAudience: string,
  userId: string,
): TrustIssue | undefined => issues.get(issueKey(serverAudience, userId));

export const isSendBlocked = (
  serverAudience: string,
  userIds: Iterable<string>,
): boolean => {
  for (const userId of userIds) {
    if (issues.has(issueKey(serverAudience, userId))) return true;
  }
  return false;
};

/** MLS manifest trust: approve the identity fingerprint but keep sending blocked pending revalidation. */
export const approveKeyChange = (
  serverAudience: string,
  userId: string,
): void => {
  const key = issueKey(serverAudience, userId);
  const issue = issues.get(key);
  if (issue?.kind !== 'key-change') {
    throw new Error('No pending key change for this user');
  }
  if (getPinnedIdentityFingerprint(serverAudience, userId) !== issue.fingerprint) {
    approveIdentityFingerprintChange(
      serverAudience,
      userId,
      issue.previousFingerprint,
      issue.fingerprint,
    );
  }
  issues.set(key, {
    kind: 'manifest-key-pending',
    serverAudience,
    userId,
    reason: 'Waiting for a device manifest verified by the approved security key.',
  });
  publish();
};

/** Keep the old pin and leave sends blocked on the unapproved identity. */
export const rejectKeyChange = (
  serverAudience: string,
  userId: string,
): void => {
  const key = issueKey(serverAudience, userId);
  const issue = issues.get(key);
  if (issue?.kind !== 'key-change') {
    throw new Error('No pending key change for this user');
  }
  issues.set(key, { ...issue, rejected: true });
  publish();
};

/** MLS manifest sync clears a resolved issue, unblocking the shared gates. */
export const clearTrustIssue = (serverAudience: string, userId: string) => {
  if (issues.delete(issueKey(serverAudience, userId))) publish();
};

export const resetTrustIssuesForTests = () => {
  issues.clear();
  publish();
};
