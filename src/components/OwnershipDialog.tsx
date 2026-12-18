import { useEffect, useId, useState } from 'react';
import { AppModal } from './AppModal';
import type { Socket } from '../utils/websocketClient';
import {
  mutateRoomOwner,
  mutateServerOwner,
  useOwnershipSnapshot,
  getLatestOwnershipEvent,
} from '../utils/ownership';
import {
  getCurrentUserId,
  getUserDirectorySnapshot,
  getUserDisplayLabel,
  getUsernameByUserId,
} from '../utils/identityMap';
import { hasKnownBlockReport } from '../utils/userSettings';

type OwnershipDialogProps = {
  open: boolean;
  scope: 'server' | 'room';
  roomId?: string;
  roomLabel?: string;
  initialTargetUserId?: string;
  action?: 'add' | 'transfer';
  socket: Socket | undefined;
  onClose: () => void;
};

export const OwnershipDialog = ({
  open,
  scope,
  roomId,
  roomLabel,
  initialTargetUserId,
  action,
  socket,
  onClose,
}: OwnershipDialogProps) => {
  const snapshot = useOwnershipSnapshot();
  const [targetUserId, setTargetUserId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [coverageAcknowledged, setCoverageAcknowledged] = useState(false);
  const targetId = useId();
  const warningId = useId();
  const currentUserId = getCurrentUserId();
  const serverOwner =
    currentUserId !== undefined &&
    snapshot.serverOwners.includes(currentUserId);
  const roomStatus = roomId ? snapshot.roomOwners[roomId] : undefined;
  const ownerIds =
    scope === 'server'
      ? snapshot.serverOwners
      : roomStatus?.effective || snapshot.serverOwners;
  const ownerNames = ownerIds.map((ownerId) => ({
    id: ownerId,
    label: getUserDisplayLabel(ownerId),
  }));
  const currentUserIsOwner =
    currentUserId !== undefined &&
    (scope === 'server' ? serverOwner : ownerIds.includes(currentUserId));
  const userDirectory = getUserDirectorySnapshot();
  const candidates = Object.entries(userDirectory)
    .filter(([userId]) =>
      userId !== currentUserId && (action !== 'add' || !ownerIds.includes(userId)),
    )
    .sort(([, left], [, right]) => left.localeCompare(right));
  const targetUsername = targetUserId
    ? getUsernameByUserId(targetUserId)
    : undefined;
  const hasBlockReport = targetUsername
    ? hasKnownBlockReport(targetUsername)
    : false;
  const canRelinquish =
    ownerIds.length > 1 &&
    Object.keys(userDirectory).some((userId) => userId !== currentUserId);

  useEffect(() => {
    if (!open) {
      setError('');
      setTargetUserId('');
      setCoverageAcknowledged(false);
      setPending(false);
    } else {
      setError('');
      setTargetUserId(initialTargetUserId || '');
      setCoverageAcknowledged(false);
    }
  }, [open, initialTargetUserId]);

  const submit = async (
    action: 'add' | 'transfer' | 'relinquish',
  ) => {
    if (pending || !currentUserIsOwner) return;
    if (action !== 'relinquish' && !targetUserId) {
      setError('Choose a target member.');
      return;
    }
    if (action !== 'relinquish' && hasBlockReport && !coverageAcknowledged) {
      setError('Acknowledge the available block information before continuing.');
      return;
    }
    setPending(true);
    setError('');
    try {
      if (scope === 'server') {
        await mutateServerOwner(socket, action, targetUserId);
      } else if (roomId) {
        await mutateRoomOwner(socket, roomId, action, targetUserId);
      } else {
        throw new Error('Missing authoritative room identity.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ownership change failed.');
    } finally {
      setPending(false);
    }
  };

  const latestEvent = getLatestOwnershipEvent();
  const latestMatches =
    latestEvent &&
    latestEvent.scope === scope &&
    (scope === 'server' || latestEvent.roomId === roomId);

  return (
    <AppModal
      open={open}
      title={
        scope === 'server' ? 'Server ownership' : `Room ownership: ${roomLabel || 'Room'}`
      }
      onClose={onClose}
      showCloseButton
      closeDisabled={pending}
    >
      <section aria-labelledby={`${targetId}-status`}>
        <h3
          id={`${targetId}-status`}
          className="mb-2 text-[13px] font-bold text-app-fg"
        >
          Owners
        </h3>
        {ownerNames.length > 0 ? (
          <ul className="mb-3 grid gap-2" aria-label="Owners">
            {ownerNames.map((owner) => (
              <li
                key={owner.id}
                className="rounded-md border border-app-border bg-app-surface px-3 py-2"
              >
                <span className="font-semibold">{owner.label}</span>
                {scope === 'room' &&
                  roomStatus?.effective.includes(owner.id) &&
                  !roomStatus.explicit.includes(owner.id) &&
                  snapshot.serverOwners.includes(owner.id) && (
                  <>
                    {' '}
                    <span className="text-xs text-app-muted">
                      Inherited from server owners
                    </span>
                  </>
                )}
                {owner.id === currentUserId && (
                  <>
                    {' '}
                    <span className="text-xs text-app-muted">You</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-sm text-app-muted" role="status">
            Ownership is unavailable or not yet loaded.
          </p>
        )}
      </section>

      {!currentUserIsOwner && (
        <p className="mb-3 text-sm text-app-muted" role="status">
          Only an authorized current owner can change ownership.
        </p>
      )}

      {currentUserIsOwner && (
        <section className="grid gap-3" aria-label="Change ownership">
          {hasBlockReport && (
            <>
              <div
                id={warningId}
                className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
                role="note"
              >
                <strong>Encrypted block note unavailable.</strong>{' '}
                A known block status exists for this member, but no encrypted
                note is available here. Reports are voluntary and incomplete;
                this placeholder is not a veto.
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={coverageAcknowledged}
                  disabled={pending}
                  onChange={(event) =>
                    setCoverageAcknowledged(event.target.checked)
                  }
                  aria-describedby={warningId}
                />
                <span>
                  I understand that block information may be incomplete.
                </span>
              </label>
            </>
          )}

          <label className="app-dialog-field" htmlFor={targetId}>
            <span className="app-auth-label">Target member</span>
            {candidates.length > 0 ? (
              <select
                id={targetId}
                className="app-text-input"
                value={targetUserId}
                disabled={pending}
                onChange={(event) => {
                  setTargetUserId(event.target.value);
                  setCoverageAcknowledged(false);
                  setError('');
                }}
              >
                <option value="">Choose a member</option>
                {candidates.map(([userId, label]) => (
                  <option key={userId} value={userId}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={targetId}
                className="app-text-input"
                value={targetUserId}
                disabled={pending}
                onChange={(event) => {
                  setTargetUserId(event.target.value);
                  setCoverageAcknowledged(false);
                  setError('');
                }}
                placeholder="Authoritative user ID"
              />
            )}
          </label>
          {error && <p className="app-auth-error" role="alert">{error}</p>}
          {latestMatches && (
            <p className="text-sm text-app-muted" role="status">
              Latest ownership event: {latestEvent.action} by{' '}
              {getUserDisplayLabel(latestEvent.actorId)}.
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            {action !== 'transfer' && <button
              type="button"
              className={action === 'add' ? 'app-primary-button' : 'app-secondary-button'}
              disabled={
                pending ||
                !targetUserId ||
                ownerIds.includes(targetUserId) ||
                (hasBlockReport && !coverageAcknowledged)
              }
              onClick={() => void submit('add')}
            >
              {pending ? 'Saving...' : 'Add co-owner'}
            </button>}
            {action !== 'add' && <button
              type="button"
              className="app-primary-button"
              disabled={
                pending ||
                !targetUserId ||
                (hasBlockReport && !coverageAcknowledged)
              }
              onClick={() => void submit('transfer')}
            >
              {pending ? 'Saving...' : `Transfer ${scope} ownership`}
            </button>}
            {!action && canRelinquish && (
              <button
                type="button"
                className="app-secondary-button"
                disabled={pending}
                onClick={() => void submit('relinquish')}
              >
                Relinquish
              </button>
            )}
          </div>
        </section>
      )}
    </AppModal>
  );
};
