// MLS-only UI tests; the normal chat thread does not supply MLS receipt details.
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageSecurityInfoDialog } from './MessageSecurityInfoDialog';
import type { MessageSecurityInfo } from '../../types/types';

const info: MessageSecurityInfo = {
  protocol: 'MLS 1.0',
  cipherSuite: 'X25519 / ChaCha20-Poly1305 / SHA-256 / Ed25519',
  verification: 'verified',
  senderUserId: 'user-1',
  senderDeviceId: 'device-1',
  senderDeviceLabel: 'Laptop',
  identityTrust: 'trusted-on-first-use',
  openPgpFingerprint: 'AABBCCDD',
  mlsSignatureKeyFingerprint: '11223344',
  manifestSequence: 4,
  groupId: 'group-1',
  epoch: 8,
  memberDeviceCount: 3,
  messageId: 'device-1:12',
  serverSequence: 28,
  editVersionCount: 1,
  missingEarlierMessages: 0,
  sentAt: 1_700_000_000_000,
  receivedAt: 1_700_000_001_000,
};

describe('MessageSecurityInfoDialog', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('keeps technical details collapsed and shows the verification summary', () => {
    render(<MessageSecurityInfoDialog info={info} onClose={vi.fn()} />);

    expect(
      screen.getByText(/Message signature verified/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Trusted on first use; not verified in person/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Identity trust at receipt/)).toBeInTheDocument();
    expect(
      screen.getByText('Technical details').closest('details'),
    ).not.toHaveAttribute('open');
    expect(screen.queryByText('AABBCCDD')).not.toBeVisible();
  });

  it('copies only the explicit public-details allowlist', async () => {
    const writeText = vi.mocked(navigator.clipboard.writeText);
    const secretLookingInput = {
      ...info,
      privateKey: 'must-not-be-copied',
      epochSecret: 'must-not-be-copied',
    } as MessageSecurityInfo & { privateKey: string; epochSecret: string };
    render(
      <MessageSecurityInfoDialog
        info={secretLookingInput}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /copy public details/i }));

    await vi.waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const copied = writeText.mock.calls[0][0];
    expect(copied).toContain('"openPgpFingerprint": "AABBCCDD"');
    expect(copied).not.toContain('must-not-be-copied');
    expect(copied).not.toContain('privateKey');
    expect(copied).not.toContain('epochSecret');
  });
});
