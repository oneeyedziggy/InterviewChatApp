import { useEffect, useRef, useState } from 'react';
import { AppModal } from '../AppModal';
import {
  TEXT_PLUGIN_MANIFEST,
  APP_BUNDLED_PLUGIN_RELEASES,
} from '../../modules/builtinText';
import { fetchPluginCatalog } from '../../modules/catalog';
import {
  parsePluginManifest,
  type PluginManifest,
  type RoomDisplayChoice,
} from '../../modules/contract';
import type { RoomOrganization } from '../../utils/homeSocket/categoryOrganization';
import type { RoomCategorySelection } from '../../contexts/home/homePageTypes';
import { normalizeRoomName } from '../../utils/unicode';
import { limitNameLength, nameLengthError } from '../../utils/nameValidation';

export const NewRoomDialog = ({
  categoryId,
  roomName,
  setRoomName,
  roomList,
  onClose,
  onCreate,
  roomOrganization,
}: {
  categoryId: string | null;
  roomName: string;
  setRoomName: (name: string) => void;
  roomList: string[];
  onClose: () => void;
  onCreate: (
    choice: RoomDisplayChoice,
    category: RoomCategorySelection,
  ) => void | Promise<void>;
  roomOrganization: RoomOrganization | undefined;
}) => {
  const [choices, setChoices] = useState<readonly PluginManifest[]>([
    TEXT_PLUGIN_MANIFEST,
  ]);
  const [selected, setSelected] = useState(TEXT_PLUGIN_MANIFEST.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const category = roomOrganization?.categories.find(
    (item) => item.id === categoryId,
  );
  const normalizedName = normalizeRoomName(roomName);
  const roomNameExists =
    normalizedName !== '' &&
    roomList.some((room) => normalizeRoomName(room) === normalizedName);
  const showDuplicateName = roomNameExists && !busy;
  const lengthError = nameLengthError(roomName, 'Room name');
  const validationError =
    lengthError ||
    (showDuplicateName ? 'A room with that name already exists.' : '');
  useEffect(() => {
    if (!categoryId) return;
    nameInput.current?.focus();
    const controller = new AbortController();
    setSelected(TEXT_PLUGIN_MANIFEST.id);
    setError('');
    setChoices(
      APP_BUNDLED_PLUGIN_RELEASES.filter(
        (manifest) => manifest.kind === 'display',
      ),
    );
    void fetchPluginCatalog(controller.signal)
      .then((catalog) => {
        if (controller.signal.aborted) return;
        const approved = catalog.plugins
          .filter((plugin) => plugin.status === 'approved')
          .flatMap((plugin) => {
            try {
              const manifest = parsePluginManifest(JSON.parse(plugin.manifest));
              return manifest.kind === 'display' &&
                manifest.artifactDigest === plugin.digest &&
                !APP_BUNDLED_PLUGIN_RELEASES.some(
                  (known) => known.id === manifest.id,
                )
                ? [manifest]
                : [];
            } catch {
              return [];
            }
          });
        setChoices([
          ...APP_BUNDLED_PLUGIN_RELEASES.filter(
            (manifest) => manifest.kind === 'display',
          ),
          ...approved,
        ]);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Additional room types could not be refreshed.');
      });
    return () => controller.abort();
  }, [categoryId]);

  const close = () => {
    setRoomName('');
    setSelected(TEXT_PLUGIN_MANIFEST.id);
    setError('');
    onClose();
  };

  const create = async () => {
    const manifest = choices.find(
      (choice) =>
        `${choice.id}:${choice.artifactDigest}` === selected ||
        choice.id === selected,
    );
    if (
      !manifest ||
      busy ||
      !categoryId ||
      !category ||
      !roomOrganization ||
      !normalizedName ||
      roomNameExists ||
      lengthError
    )
      return;
    setBusy(true);
    try {
      await onCreate(
        {
          moduleId: manifest.id,
          moduleDigest: manifest.artifactDigest,
          ...(manifest.id === 'chat-game@1'
            ? {
                params: {
                  seed: crypto.getRandomValues(new Uint32Array(1))[0],
                  generatorVersion: 1,
                },
              }
            : {}),
        },
        { categoryId, revision: roomOrganization.revision },
      );
      close();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Room creation failed.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppModal
      open={categoryId !== null}
      title="Create room"
      className="app-new-room-dialog"
      onClose={close}
      closeDisabled={busy}
      actions={
        <>
          <button
            type="button"
            className="app-primary-button"
            disabled={busy}
            onClick={close}
          >
            Cancel
          </button>
          <button
            type="button"
            className="app-primary-button"
            disabled={
              busy ||
              !category ||
              !roomOrganization ||
              !normalizedName ||
              roomNameExists ||
              !!lengthError
            }
            onClick={() => void create()}
          >
            Create room
          </button>
        </>
      }
    >
      <p className="app-new-room-category">
        Category: <strong>{category?.label || 'Category unavailable'}</strong>
      </p>
      {!category && (
        <p className="app-auth-error" role="alert">
          This category is no longer available. Close this dialog and choose
          another category.
        </p>
      )}
      <label className="app-dialog-field" htmlFor="new-room-name">
        <span className="app-auth-label">Room name</span>
        <input
          ref={nameInput}
          id="new-room-name"
          className="app-text-input"
          value={roomName}
          disabled={busy}
          autoFocus
          autoComplete="off"
          aria-invalid={!!validationError}
          aria-describedby={validationError ? 'new-room-name-error' : undefined}
          onChange={(event) => setRoomName(limitNameLength(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void create();
            }
          }}
        />
      </label>
      {validationError && (
        <p id="new-room-name-error" className="app-auth-error" role="alert">
          {validationError}
        </p>
      )}
      <fieldset className="app-room-type-options" disabled={busy}>
        <legend className="app-auth-label">Room type</legend>
        {choices.map((manifest) => (
          <label
            key={`${manifest.id}:${manifest.artifactDigest}`}
            className="app-room-type-option"
          >
            <input
              type="radio"
              name="room-type"
              value={`${manifest.id}:${manifest.artifactDigest}`}
              checked={
                selected === manifest.id ||
                selected === `${manifest.id}:${manifest.artifactDigest}`
              }
              onChange={(event) => setSelected(event.target.value)}
            />
            {manifest.displayName}
          </label>
        ))}
      </fieldset>
      {error && (
        <p className="app-auth-error" role="status">
          {error}
        </p>
      )}
    </AppModal>
  );
};
