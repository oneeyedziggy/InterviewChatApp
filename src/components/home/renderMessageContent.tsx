import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { Message } from '../../types/types';
import { mdStringToReact } from '../../utils/markdown';
import {
  markTransferAsImported,
  transferImportMarker,
  resolveSystemUserRefs,
} from './messageThreadShared';

export const renderMessageContent = ({
  message,
  isCompactMessage,
  renderAuthorLine,
  transferDisplayFromUser,
  onImportTransferredAccount,
  isImportingTransfer,
  setIsImportingTransfer,
  setIsImportedOnThisDevice,
  setImportTransferStatus,
  setImportTransferNote,
  isImportedOnThisDevice,
  importTransferNote,
  importTransferStatus,
  hasAccess,
  onGrantAccess,
  onDenyAccess,
  username,
  onSelectVersion,
  room,
}: {
  message: Message;
  isCompactMessage: boolean;
  renderAuthorLine: () => ReactNode;
  transferDisplayFromUser?: string;
  onImportTransferredAccount?: (
    fromUser: string,
    encryptedPackage: string,
  ) => Promise<{ success: boolean; message: string }>;
  isImportingTransfer: boolean;
  setIsImportingTransfer: Dispatch<SetStateAction<boolean>>;
  setIsImportedOnThisDevice: Dispatch<SetStateAction<boolean>>;
  setImportTransferStatus: Dispatch<SetStateAction<'success' | 'error' | null>>;
  setImportTransferNote: Dispatch<SetStateAction<string>>;
  isImportedOnThisDevice: boolean;
  importTransferNote: string;
  importTransferStatus: 'success' | 'error' | null;
  hasAccess: boolean;
  onGrantAccess?: (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => void;
  onDenyAccess?: (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => void;
  username?: string;
  onSelectVersion?: (room: string, messageTimestamp: number, versionIndex: number) => void;
  room: string;
}) => {
  const renderableContent =
    message.userId === 'system'
      ? resolveSystemUserRefs(message.content || '')
      : message.content || '';

  if (message.deleted || message.content === 'Message deleted') {
    return (
      <div
        style={{
          color: '#7d7d7d',
          fontStyle: 'italic',
          display: 'inline-block',
        }}
      >
        {!isCompactMessage && <>{renderAuthorLine()}: </>}
        Message deleted
      </div>
    );
  }

  if (
    message.userId === 'system' &&
    message.keyTransferEncryptedPackage &&
    message.keyTransferFromUserId
  ) {
    const transferFromUser = transferDisplayFromUser || '';
    return (
      <div
        style={{
          border: '1px solid var(--app-border)',
          padding: '8px',
          margin: '4px 0',
          borderRadius: '6px',
          background:
            'color-mix(in srgb, var(--app-panel) 88%, var(--app-surface) 12%)',
          color: 'var(--app-fg)',
        }}
      >
        {mdStringToReact(renderableContent)}
        <div style={{ marginTop: '8px' }}>
          <button
            type="button"
            onClick={() => {
              if (!onImportTransferredAccount || isImportingTransfer) {
                return;
              }

              setIsImportingTransfer(true);
              void onImportTransferredAccount(
                transferFromUser,
                message.keyTransferEncryptedPackage!,
              )
                .then((result) => {
                  if (result.success) {
                    const marker = transferImportMarker(message);
                    markTransferAsImported(marker);
                    setIsImportedOnThisDevice(true);
                  }
                  setImportTransferStatus(
                    result.success ? 'success' : 'error',
                  );
                  setImportTransferNote(result.message);
                })
                .finally(() => {
                  setIsImportingTransfer(false);
                });
            }}
            disabled={!onImportTransferredAccount || isImportingTransfer}
            style={{
              padding: '4px 10px',
              fontSize: '12px',
              cursor: !onImportTransferredAccount ? 'not-allowed' : 'pointer',
              backgroundColor: '#2a5f92',
              color: '#fff',
              border: 'none',
              borderRadius: '4px',
              opacity: !onImportTransferredAccount ? 0.75 : 1,
            }}
            title={
              isImportedOnThisDevice
                ? 'This account bundle was already imported on this device. You can import again if needed.'
                : 'Import this shared account into your local login list on this device'
            }
          >
            {isImportingTransfer ? 'Importing...' : 'Add key locally'}
          </button>
          {importTransferNote && importTransferStatus && (
            <span
              style={{
                marginLeft: '10px',
                fontSize: '12px',
                fontWeight: 600,
                padding: '2px 6px',
                borderRadius: '4px',
                color:
                  importTransferStatus === 'error'
                    ? '#a32222'
                    : 'var(--brand-blue)',
                background:
                  importTransferStatus === 'error'
                    ? 'transparent'
                    : 'color-mix(in srgb, var(--brand-blue) 16%, var(--app-surface) 84%)',
              }}
            >
              {importTransferStatus === 'success' && isImportedOnThisDevice
                ? `Imported on this device. ${importTransferNote}`
                : importTransferNote}
            </span>
          )}
        </div>
      </div>
    );
  }

  const canDecrypt =
    hasAccess &&
    renderableContent &&
    renderableContent.trim() !== '' &&
    !renderableContent.includes('🔒') &&
    !renderableContent.includes('[Encrypted message]');

  const isAccessRequest =
    renderableContent &&
    (renderableContent.includes('requests access') ||
      renderableContent.includes('Requests access'));
  const isAccessStatus =
    renderableContent &&
    (renderableContent.includes('You requested access') ||
      renderableContent.includes('you requested access'));

  if (isAccessStatus) {
    const statusMatch = renderableContent.match(
      /You requested access to (.+?)'s message in (.+?) \(timestamp: (\d+)\) \[(.+?)\]/i,
    );
    if (statusMatch) {
      const [, , , , status] = statusMatch;
      const statusColor =
        status === 'Access Granted'
          ? '#2e7d32'
          : status === 'Access Denied'
            ? '#c62828'
            : '#666';
      const statusBg =
        status === 'Access Granted'
          ? '#e8f5e9'
          : status === 'Access Denied'
            ? '#ffebee'
            : '#f5f5f5';

      return (
        <div
          style={{
            border: '1px solid #ccc',
            padding: '8px',
            margin: '4px 0',
          }}
        >
          {mdStringToReact(renderableContent)}
          <div
            style={{
              marginTop: '8px',
              padding: '4px 8px',
              backgroundColor: statusBg,
              color: statusColor,
              borderRadius: '4px',
              fontSize: '12px',
              fontWeight: 'bold',
            }}
          >
            Status: {status}
          </div>
        </div>
      );
    }
  }

  if (isAccessRequest && onGrantAccess && username) {
    const match = renderableContent.match(
      /(?:User\s+\w+\s+)?requests access to your message in (.+?) \(timestamp: (\d+)\)/i,
    );
    if (match) {
      const originalRoom = match[1];
      const messageTimestamp = parseInt(match[2], 10);
      const requestingUserId = message.userId;
      const isDenied = renderableContent.includes('[Access Denied]');
      const isGranted = renderableContent.includes('[Access Granted]');

      return (
        <div
          style={{
            border: '1px solid #ccc',
            padding: '8px',
            margin: '4px 0',
          }}
        >
          {mdStringToReact(
            renderableContent.replace(
              /\[Grant Access\]|\[Deny Access\]|\[Access Granted\]|\[Access Denied\]/g,
              '',
            ),
          )}
          {isGranted && (
            <div
              style={{
                marginTop: '8px',
                padding: '4px 8px',
                backgroundColor: '#e8f5e9',
                color: '#2e7d32',
                borderRadius: '4px',
                fontSize: '12px',
              }}
            >
              ✓ Access Granted
            </div>
          )}
          {!isDenied && !isGranted && (
            <div style={{ marginTop: '8px', display: 'flex', gap: '8px' }}>
              <button
                onClick={async () => {
                  if (onGrantAccess) {
                    await onGrantAccess(
                      requestingUserId,
                      originalRoom,
                      messageTimestamp,
                    );
                  }
                }}
                style={{
                  padding: '4px 8px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  backgroundColor: '#4caf50',
                  color: 'white',
                  border: 'none',
                  borderRadius: '4px',
                }}
              >
                Yes - Grant Access
              </button>
              <button
                onClick={() => {
                  if (onDenyAccess) {
                    onDenyAccess(
                      requestingUserId,
                      originalRoom,
                      messageTimestamp,
                    );
                  }
                }}
                style={{
                  padding: '4px 8px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  backgroundColor: '#f44336',
                  color: 'white',
                  border: 'none',
                  borderRadius: '4px',
                }}
              >
                No - Deny Access
              </button>
            </div>
          )}
        </div>
      );
    }
  }

  if (!canDecrypt && (message.encryptedFor || message.versions)) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span>🔒</span>
        <span>
          {!isCompactMessage && <>{renderAuthorLine()}: </>}
          [Encrypted message]
        </span>
      </div>
    );
  }

  const hasMultipleVersions = message.versions && message.versions.length > 1;
  const currentVersionIndex =
    message.currentVersion !== undefined ? message.currentVersion : 0;

  return (
    <div style={{ position: 'relative' }}>
      {hasMultipleVersions && onSelectVersion && message.versions && (
        <div style={{ marginBottom: '4px', fontSize: '12px' }}>
          <label>
            Version:
            <select
              value={currentVersionIndex}
              onChange={(e) =>
                onSelectVersion(
                  room,
                  message.timestamp,
                  parseInt(e.target.value, 10),
                )
              }
              style={{
                marginLeft: '4px',
                fontSize: '12px',
                padding: '2px 4px',
              }}
            >
              {message.versions.map((version, idx) => (
                <option key={idx} value={idx}>
                  {idx === 0 ? 'Latest' : `v${version.version}`} -{' '}
                  {version.changeSummary || 'no changes'} (
                  {new Date(version.timestamp * 1000).toLocaleString()})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {(() => {
        return (
          <span>
            {!isCompactMessage && <>{renderAuthorLine()}: </>}
            {mdStringToReact(renderableContent || '[No content]')}
            {message.edited && (
              <span
                style={{
                  color: '#999',
                  fontSize: '0.9em',
                  marginLeft: '4px',
                }}
              >
                (edited)
              </span>
            )}
          </span>
        );
      })()}
    </div>
  );
};
