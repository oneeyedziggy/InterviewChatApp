import { useEffect, useRef, useState } from 'react';
import { AppModal } from './AppModal';
import { useUsernameAvailability } from '../hooks/useUsernameAvailability';
import { loadKeysAsync, type StoredKeys } from '../utils/gpg';
import { apiPathForServer } from '../utils/appPaths';
import { loadServerMemberships } from '../utils/serverRegistry';
import {
  joinServerFromInvite,
  type JoinedServer,
} from '../utils/serverJoining';
import {
  normalizeUsername,
  parseUsernameContext,
  USERNAME_TAKEN_MESSAGE,
  type UsernameContext,
} from '../utils/usernameIdentity';
import type { ParsedInviteLink } from '../utils/inviteLinks';

type Props = {
  invite: ParsedInviteLink;
  onClose: () => void;
  onJoined: (joined: JoinedServer) => void;
  accountKeys?: StoredKeys;
};

export const JoinServerAsDialog = ({
  invite,
  onClose,
  onJoined,
  accountKeys,
}: Props) => {
  const [keys, setKeys] = useState<StoredKeys | null>(accountKeys || null);
  const [context, setContext] = useState<UsernameContext | null>(null);
  const [isExistingMember, setIsExistingMember] = useState(false);
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const account = accountKeys || (await loadKeysAsync());
        if (!account?.userId)
          throw new Error('Unlock your account before joining a server.');
        const response = await fetch(
          apiPathForServer('/api/server-status', invite.serverId),
        );
        if (!response.ok) throw new Error('Unable to reach this server.');
        const status = parseUsernameContext(await response.json());
        const membership = loadServerMemberships().find(
          (entry) =>
            entry.userId === account.userId &&
            (entry.serverId === status.serverId ||
              entry.alias === invite.serverId),
        );
        if (current) {
          setKeys(account);
          setContext(status);
          setIsExistingMember(!!membership);
          setUsername(
            membership?.displayName || membership?.username || account.username,
          );
          input.current?.focus();
        }
      } catch (failure) {
        if (current)
          setError(
            failure instanceof Error
              ? failure.message
              : 'Unable to load server.',
          );
      }
    })();
    return () => {
      current = false;
    };
  }, [invite.serverId, accountKeys]);
  const availability = useUsernameAvailability({
    username,
    context,
    inviteCode: invite.inviteCode,
    userId: isExistingMember ? keys?.userId : undefined,
    privateKey: isExistingMember ? keys?.privateKey : undefined,
    excludeSelf: isExistingMember,
  });
  const taken = availability.state === 'taken';
  const fieldError =
    error ||
    (username ? availability.error : '') ||
    (taken ? USERNAME_TAKEN_MESSAGE : '');
  const submit = async () => {
    if (submitting.current || !context || !keys || availability.error || taken)
      return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      onJoined(
        await joinServerFromInvite(invite, normalizeUsername(username), keys),
      );
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Unable to join server.',
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <AppModal
      open
      title="Join server as"
      showCloseButton
      closeDisabled={busy}
      onClose={onClose}
      actions={
        <>
          <button
            type="button"
            className="app-secondary-button"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="app-primary-button"
            disabled={busy || !context || !!availability.error || taken}
            onClick={() => void submit()}
          >
            {busy ? 'Joining...' : 'Join server'}
          </button>
        </>
      }
    >
      <p>{invite.serverLabel || context?.alias || invite.serverId}</p>
      <label className="app-dialog-field">
        <span className="app-auth-label">Username</span>
        <input
          ref={input}
          autoFocus
          className="app-text-input"
          value={username}
          disabled={busy}
          aria-invalid={!!fieldError}
          aria-describedby="join-username-status"
          onChange={(event) => {
            setUsername(event.target.value);
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void submit();
            }
            if (event.key === 'Escape' && !busy) onClose();
          }}
        />
      </label>
      <div
        id="join-username-status"
        role={fieldError ? 'alert' : 'status'}
        aria-live="polite"
        className={fieldError ? 'app-auth-error' : ''}
      >
        {fieldError ||
          (availability.state === 'checking'
            ? 'Checking username...'
            : availability.state === 'unavailable' && context
              ? 'Availability check unavailable. You can still try joining.'
              : '')}
      </div>
    </AppModal>
  );
};
