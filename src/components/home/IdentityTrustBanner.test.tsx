import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../utils/gpg', () => ({}));

import { IdentityTrustBanner } from './IdentityTrustBanner';
import { observeIdentityFingerprint } from '../../utils/mls/deviceManifest';
import {
  isSendBlocked,
  reportTrustIssue,
  resetTrustIssuesForTests,
} from '../../utils/mls/trustState';

const OLD = 'A'.repeat(40);
const NEW = 'B'.repeat(40);

describe('IdentityTrustBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    resetTrustIssuesForTests();
  });

  it('lets the user approve or reject a key change for room members only', () => {
    observeIdentityFingerprint('server-1', 'alice', OLD);
    const onRetry = vi.fn();
    render(
      <IdentityTrustBanner
        serverAudience="server-1"
        userIds={['alice']}
        getDisplayName={(userId) => (userId === 'alice' ? 'Alice' : userId)}
        onRetry={onRetry}
      />,
    );
    expect(screen.queryByRole('alert')).toBeNull();

    act(() => {
      reportTrustIssue({
        kind: 'key-change',
        serverAudience: 'server-1',
        userId: 'carol',
        previousFingerprint: OLD,
        fingerprint: NEW,
        rejected: false,
      });
      reportTrustIssue({
        kind: 'key-change',
        serverAudience: 'server-1',
        userId: 'alice',
        previousFingerprint: OLD,
        fingerprint: NEW,
        rejected: false,
      });
    });
    expect(
      screen.getByText("Alice's security key changed. Review before sending."),
    ).toBeTruthy();
    expect(screen.queryByText(/carol/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByText(/You rejected Alice's new security key/)).toBeTruthy();
    expect(isSendBlocked('server-1', ['alice'])).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Approve new key' }));
    expect(screen.getByText(/Waiting for Alice's device list/)).toBeTruthy();
    expect(isSendBlocked('server-1', ['alice'])).toBe(true);
    expect(onRetry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Retry device verification' }));
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(observeIdentityFingerprint('server-1', 'alice', NEW).status).toBe(
      'trusted',
    );
  });
});
