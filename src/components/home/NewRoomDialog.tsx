import { useEffect, useState } from 'react';
import { AppModal } from '../AppModal';
import { TEXT_PLUGIN_MANIFEST, APP_BUNDLED_PLUGIN_RELEASES } from '../../modules/builtinText';
import { fetchPluginCatalog } from '../../modules/catalog';
import { parsePluginManifest, type PluginManifest, type RoomDisplayChoice } from '../../modules/contract';

export const NewRoomDialog = ({ open, roomName, onClose, onCreate }: {
  open: boolean;
  roomName: string;
  onClose: () => void;
  onCreate: (choice: RoomDisplayChoice) => void | Promise<void>;
}) => {
  const [choices, setChoices] = useState<readonly PluginManifest[]>([TEXT_PLUGIN_MANIFEST]);
  const [selected, setSelected] = useState(TEXT_PLUGIN_MANIFEST.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setSelected(TEXT_PLUGIN_MANIFEST.id);
    setError('');
    setChoices(APP_BUNDLED_PLUGIN_RELEASES.filter(manifest => manifest.kind === 'display'));
    void fetchPluginCatalog(controller.signal).then(catalog => {
      if (controller.signal.aborted) return;
      const approved = catalog.plugins.filter(plugin => plugin.status === 'approved').flatMap(plugin => {
        try {
          const manifest = parsePluginManifest(JSON.parse(plugin.manifest));
          return manifest.kind === 'display' && manifest.artifactDigest === plugin.digest &&
            !APP_BUNDLED_PLUGIN_RELEASES.some(known => known.id === manifest.id) ? [manifest] : [];
        } catch { return []; }
      });
      setChoices([...APP_BUNDLED_PLUGIN_RELEASES.filter(manifest => manifest.kind === 'display'), ...approved]);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Additional room types could not be refreshed.');
    });
    return () => controller.abort();
  }, [open]);

  const create = async () => {
    const manifest = choices.find(choice => `${choice.id}:${choice.artifactDigest}` === selected || choice.id === selected);
    if (!manifest || busy) return;
    setBusy(true);
    try {
      await onCreate({
        moduleId: manifest.id,
        moduleDigest: manifest.artifactDigest,
        ...(manifest.id === 'chat-game@1' ? { params: {
          seed: crypto.getRandomValues(new Uint32Array(1))[0], generatorVersion: 1,
        } } : {}),
      });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Room creation failed.');
    } finally { setBusy(false); }
  };

  return <AppModal open={open} title={`Create room: ${roomName}`} onClose={onClose} closeDisabled={busy}
    actions={<>
      <button type="button" className="app-dialog-button" disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className="app-dialog-button app-dialog-button-primary" disabled={busy} onClick={() => void create()}>Create room</button>
    </>}>
    <fieldset disabled={busy}>
      <legend>Room type</legend>
      {choices.map(manifest => <label key={`${manifest.id}:${manifest.artifactDigest}`} style={{ display: 'flex', gap: 8, padding: 8 }}>
        <input type="radio" name="room-type" value={`${manifest.id}:${manifest.artifactDigest}`}
          checked={selected === manifest.id || selected === `${manifest.id}:${manifest.artifactDigest}`}
          onChange={event => setSelected(event.target.value)} />
        {manifest.displayName}
      </label>)}
    </fieldset>
    {error && <p role="status">{error}</p>}
  </AppModal>;
};