// MLS-only UI: render receipt-time verification details supplied by the caller.
import { useState } from 'react';
import { AppModal } from '../AppModal';
import type { MessageSecurityInfo } from '../../types/types';

type MessageSecurityInfoDialogProps = {
  info: MessageSecurityInfo;
  onClose: () => void;
};

const verificationLabels: Record<MessageSecurityInfo['verification'], string> =
  {
    verified: 'Message signature verified and end-to-end encrypted',
    failed: 'Could not verify this message',
  };

const trustLabels: Record<MessageSecurityInfo['identityTrust'], string> = {
  'verified-in-person': 'Verified in person',
  'trusted-on-first-use': 'Trusted on first use; not verified in person',
  trusted: 'Trusted device; not marked as verified in person',
  changed: 'Key changed; approval required',
};

const formatTimestamp = (timestamp?: number) =>
  timestamp === undefined ? 'Unavailable' : new Date(timestamp).toLocaleString();

export const MessageSecurityInfoDialog = ({
  info,
  onClose,
}: MessageSecurityInfoDialogProps) => {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>(
    'idle',
  );

  const copyPublicDetails = async () => {
    const publicDetails = {
      protocol: info.protocol,
      cipherSuite: info.cipherSuite,
      verification: info.verification,
      sender: {
        userId: info.senderUserId,
        deviceId: info.senderDeviceId,
        deviceLabel: info.senderDeviceLabel,
      },
      identityTrust: info.identityTrust,
      openPgpFingerprint: info.openPgpFingerprint,
      mlsSignatureKeyFingerprint: info.mlsSignatureKeyFingerprint,
      manifestSequence: info.manifestSequence,
      group: {
        id: info.groupId,
        epoch: info.epoch,
        memberDeviceCount: info.memberDeviceCount,
      },
      message: {
        id: info.messageId,
        serverSequence: info.serverSequence,
        editVersionCount: info.editVersionCount,
        missingEarlierMessages: info.missingEarlierMessages,
        sentAt: info.sentAt,
        receivedAt: info.receivedAt,
      },
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(publicDetails, null, 2));
      setCopyStatus('copied');
    } catch {
      setCopyStatus('error');
    }
  };

  return (
    <AppModal
      open
      title="Message security info"
      onClose={onClose}
      showCloseButton
      actions={
        <>
          <button
            type="button"
            className="app-secondary-button"
            onClick={() => void copyPublicDetails()}
          >
            Copy public details as JSON
          </button>
          <button
            type="button"
            className="app-primary-button"
            onClick={onClose}
          >
            Close
          </button>
        </>
      }
    >
      <p
        role={info.verification === 'failed' ? 'alert' : 'status'}
        aria-live="polite"
      >
        {verificationLabels[info.verification]}
      </p>
      <p>
        Identity trust at receipt: {trustLabels[info.identityTrust]}
      </p>
      <p>
        Sent: {formatTimestamp(info.sentAt)} · Received:{' '}
        {formatTimestamp(info.receivedAt)}
      </p>

      <details>
        <summary>Technical details</summary>
        <dl>
          <dt>Protocol</dt>
          <dd>{info.protocol}</dd>
          <dt>Cipher suite</dt>
          <dd>{info.cipherSuite}</dd>
          <dt>Sender</dt>
          <dd>
            {info.senderUserId} · {info.senderDeviceLabel || info.senderDeviceId}
          </dd>
          <dt>Device ID</dt>
          <dd>{info.senderDeviceId}</dd>
          <dt>OpenPGP fingerprint</dt>
          <dd>{info.openPgpFingerprint}</dd>
          <dt>MLS signature-key fingerprint</dt>
          <dd>{info.mlsSignatureKeyFingerprint}</dd>
          <dt>Device manifest sequence</dt>
          <dd>{info.manifestSequence}</dd>
          <dt>Group</dt>
          <dd>
            {info.groupId} · epoch {info.epoch} · {info.memberDeviceCount}{' '}
            devices
          </dd>
          <dt>Message ID</dt>
          <dd>{info.messageId}</dd>
          <dt>Server sequence</dt>
          <dd>{info.serverSequence}</dd>
          <dt>Edit versions</dt>
          <dd>{info.editVersionCount}</dd>
          <dt>Earlier messages missing</dt>
          <dd>{info.missingEarlierMessages}</dd>
        </dl>
      </details>

      {copyStatus === 'copied' && <p role="status">Public details copied.</p>}
      {copyStatus === 'error' && (
        <p role="alert">Could not copy details. Check clipboard permissions.</p>
      )}
    </AppModal>
  );
};
