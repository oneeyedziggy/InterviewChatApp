import { useEffect, useId, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { AppModal } from '../AppModal';
import { limitNameLength, nameLengthError } from '../../utils/nameValidation';
import { normalizeRoomName } from '../../utils/unicode';
import { OwnershipDialog } from '../OwnershipDialog';
import type { Socket } from '../../utils/websocketClient';

export function RoomActions({ room, roomId, socket, label, rooms, canManage, renameRoom, deleteRoom }: {
  room: string;
  roomId: string;
  socket: Socket | undefined;
  label: string;
  rooms: string[];
  canManage: boolean;
  renameRoom: (room: string, label: string) => Promise<void>;
  deleteRoom: (room: string) => Promise<void>;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [action, setAction] = useState<'rename' | 'delete' | null>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [ownershipOpen, setOwnershipOpen] = useState(false);
  const errorId = useId();
  const validationError = nameLengthError(draft, 'Room name') ||
    (rooms.some(value => value !== room && normalizeRoomName(value) === normalizeRoomName(draft))
      ? 'A room with that name already exists.' : '');
  const invalidRename = !draft.trim() || !!validationError;
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) menu.current?.removeAttribute('open');
    };
    document.addEventListener('click', outside, true);
    return () => document.removeEventListener('click', outside, true);
  }, []);
  const close = () => {
    setAction(null);
    setError('');
    summary.current?.focus();
  };
  const submit = async () => {
    if (!canManage || pending || !action || (action === 'rename' && invalidRename)) return;
    setPending(true);
    setError('');
    try {
      if (action === 'rename') await renameRoom(room, draft.trim());
      else await deleteRoom(room);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Room change failed. Please retry.');
    } finally {
      setPending(false);
    }
  };
  if (!canManage && !roomId) return null;
  return <>
    <details ref={menu} className="app-category-actions">
      <summary ref={summary} aria-label={`Actions for room ${label}`} title={`Actions for room ${label}`}>
        <MoreHorizontal size={17} aria-hidden="true" />
      </summary>
      <div className="app-category-actions-menu">
        {roomId && <button type="button" onClick={() => {
          menu.current?.removeAttribute('open');
          setOwnershipOpen(true);
        }}>Ownership</button>}
        {canManage && (['rename', 'delete'] as const).map(value => <button key={value} type="button" onClick={() => {
          menu.current?.removeAttribute('open');
          setDraft(room);
          setError('');
          setAction(value);
        }}>{value === 'rename' ? 'Rename room' : 'Delete room'}</button>)}
      </div>
    </details>
    <AppModal open={action !== null} title={`${action === 'rename' ? 'Rename' : 'Delete'} room ${label}`}
      onClose={close} closeDisabled={pending} actions={<>
        <button type="button" className="app-secondary-button" disabled={pending} onClick={close}>Cancel</button>
        <button type="button" className="app-primary-button"
          disabled={!canManage || pending || (action === 'rename' && invalidRename)} onClick={() => void submit()}>
          {pending ? 'Saving...' : action === 'rename' ? 'Rename room' : 'Delete room'}
        </button>
      </>}>
      {action === 'rename' ? <label className="app-dialog-field">
        <span className="app-auth-label">Room name</span>
        <input className="app-text-input" value={draft} disabled={pending} autoFocus
          aria-invalid={!!validationError && !pending} aria-describedby={validationError && !pending ? errorId : undefined}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          onFocus={event => event.currentTarget.select()} onChange={event => { setDraft(limitNameLength(event.target.value)); setError(''); }} />
      </label> : <p>Delete this room and its messages for everyone on this server? This cannot be undone.</p>}
      {action === 'rename' && validationError && !pending && <p id={errorId} className="app-auth-error" role="alert">{validationError}</p>}
      {error && <p className="app-auth-error" role="alert">{error}</p>}
    </AppModal>
    <OwnershipDialog
      open={ownershipOpen}
      scope="room"
      roomId={roomId}
      roomLabel={label}
      socket={socket}
      onClose={() => setOwnershipOpen(false)}
    />
  </>;
}
