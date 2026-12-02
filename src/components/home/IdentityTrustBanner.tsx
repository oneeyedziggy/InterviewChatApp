import { useSyncExternalStore } from 'react';
import { PrimaryButton } from './LayoutPrimitives';
import {
  approveKeyChange,
  getTrustIssues,
  rejectKeyChange,
  subscribeTrustIssues,
  type TrustIssue,
} from '../../utils/mls/trustState';

type IdentityTrustBannerProps = {
  serverAudience: string;
  userIds: string[];
  getDisplayName: (userId: string) => string;
  onRetry?: () => void;
};

const groupFingerprint = (fingerprint: string) =>
  fingerprint.match(/.{1,4}/g)?.join(' ') ?? fingerprint;

const describeIssue = (issue: TrustIssue, name: string) => {
  if (issue.kind === 'manifest-conflict') {
    return `${name}'s device list couldn't be verified. Sending is paused.`;
  }
  if (issue.kind === 'manifest-key-pending') {
    return `Waiting for ${name}'s device list to be verified with the approved key. Sending is paused.`;
  }
  return issue.rejected
    ? `You rejected ${name}'s new security key. Sending is paused.`
    : `${name}'s security key changed. Review before sending.`;
};

/** Blocking notice for unresolved identity problems in the current room. */
/** Shared UI: surfaces MLS manifest trust issues that can also pause legacy sends. */
export const IdentityTrustBanner = ({
  serverAudience,
  userIds,
  getDisplayName,
  onRetry,
}: IdentityTrustBannerProps) => {
  const issues = useSyncExternalStore(
    subscribeTrustIssues,
    getTrustIssues,
    getTrustIssues,
  ).filter(
    (issue) =>
      issue.serverAudience === serverAudience &&
      userIds.includes(issue.userId),
  );
  if (issues.length === 0) return null;

  return (
    <div role="alert" className="app-identity-trust-banner">
      {issues.map((issue) => {
        const name = getDisplayName(issue.userId);
        return (
          <div key={issue.userId} className="app-identity-trust-issue">
            <p>{describeIssue(issue, name)}</p>
            {issue.kind === 'key-change' && (
              <>
                <details>
                  <summary>Compare fingerprints</summary>
                  <dl>
                    <dt>Previous</dt>
                    <dd>
                      <code>{groupFingerprint(issue.previousFingerprint)}</code>
                    </dd>
                    <dt>New</dt>
                    <dd>
                      <code>{groupFingerprint(issue.fingerprint)}</code>
                    </dd>
                  </dl>
                </details>
                <PrimaryButton
                  type="button"
                  onClick={() => {
                    approveKeyChange(serverAudience, issue.userId);
                    onRetry?.();
                  }}
                >
                  Approve new key
                </PrimaryButton>
                {!issue.rejected && (
                  <button
                    type="button"
                    onClick={() =>
                      rejectKeyChange(serverAudience, issue.userId)
                    }
                  >
                    Reject
                  </button>
                )}
              </>
            )}
            {issue.kind === 'manifest-key-pending' && onRetry && (
              <button type="button" onClick={onRetry}>
                Retry device verification
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
