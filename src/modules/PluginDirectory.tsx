import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, CircleHelp, ShieldCheck, Upload } from 'lucide-react';
import { AppModal } from '../components/AppModal';
import { fetchPluginCatalog, loadApprovedPlugin, moderatePlugin, publishPlugin, type CatalogPlugin, type PluginCatalog } from './catalog';
import { parsePluginManifest, type PluginManifest } from './contract';
import type { RoomPluginPreferences } from './preferences';
import type { PluginTrust } from './trust';
import { MAX_COMPRESSED_PLUGIN_BYTES } from './artifact';
import { APP_BUNDLED_PLUGIN_RELEASES, bundledPluginArtifact, verifyBundledPlugin } from './builtinText';

const permissionLabels = {
  'room:events': 'Send and receive plugin actions in this room',
  'message:read': 'Read decrypted messages in this room',
  'message:render-override': 'Change how messages look for you',
  'storage:local': 'Keep plugin data for this room',
};

export const PluginDirectory = ({ open, onClose, preferences, onChange }: {
  open: boolean;
  onClose: () => void;
  preferences: RoomPluginPreferences;
  onChange: (preferences: RoomPluginPreferences) => Promise<void>;
}) => {
  const [catalog, setCatalog] = useState<PluginCatalog | null>(null);
  const [pending, setPending] = useState<{ manifest:PluginManifest; trust:PluginTrust; publisher:string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifiedBuiltins,setVerifiedBuiltins]=useState<ReadonlySet<string>>(new Set());
  const manifestFile = useRef<HTMLInputElement>(null);
  const artifactFile = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!open) return;
    const active = new AbortController();
    controller.current = active;
    setError('');
    setPending(null);
    setVerifiedBuiltins(new Set());
    void Promise.all(APP_BUNDLED_PLUGIN_RELEASES.map(async manifest=>{
      try {await verifyBundledPlugin(manifest,bundledPluginArtifact(manifest.id));return manifest.id;} catch {return '';}
    })).then(ids=>{if(!active.signal.aborted) setVerifiedBuiltins(new Set(ids.filter(Boolean)));});
    void fetchPluginCatalog(active.signal).then(result => {
      if (!active.signal.aborted) setCatalog(result);
    }).catch(reason => {
      if (!active.signal.aborted) setError(reason instanceof Error ? reason.message : 'Plugin catalog unavailable');
    });
    return () => active.abort();
  }, [open]);

  const perform = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await operation(); } catch (reason) {
      if (!controller.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'Plugin action failed');
    } finally { setBusy(false); }
  };
  const refresh = async () => {
    const next = await fetchPluginCatalog(controller.current?.signal);
    if (!controller.current?.signal.aborted) setCatalog(next);
  };
  const enable = (entry: CatalogPlugin) => perform(async () => {
    const manifest = parsePluginManifest(JSON.parse(entry.manifest));
    const release = await loadApprovedPlugin(manifest.id, entry.digest, controller.current?.signal);
    if (!controller.current?.signal.aborted) setPending({ manifest:release.manifest, trust:release.trust, publisher:release.publisherId });
  });
  const consent = () => perform(async () => {
    if (!pending) return;
    await onChange({ ...preferences, enabled:[
      ...preferences.enabled.filter(grant => grant.id !== pending.manifest.id),
      { id:pending.manifest.id, digest:pending.manifest.artifactDigest, permissions:[...pending.manifest.permissions] },
    ] });
    setPending(null);
  });

  return <AppModal open={open} title={pending ? `Enable ${pending.manifest.displayName}` : 'Room plugins'}
    onClose={onClose} showCloseButton closeDisabled={busy}>
    {pending ? <>
      <p>Publisher: {pending.publisher}</p>
      <p>{pending.manifest.id} · {pending.manifest.artifactDigest.slice(0, 16)}</p>
      <p style={{display:'flex',gap:6,alignItems:'center'}}>
        {pending.trust==='first-party'?<BadgeCheck size={16} aria-label="First-party, verified by app" />:
          pending.trust==='trusted'?<ShieldCheck size={16} aria-label="Trusted, verified by app" />:<CircleHelp size={16} aria-label="Not app-endorsed" />}
        {pending.trust === 'third-party' ? 'Third-party: not endorsed by this app' : pending.trust}
      </p>
      <ul>{pending.manifest.permissions.map(permission => <li key={permission}>{permissionLabels[permission]}</li>)}</ul>
      <div className="app-dialog-actions">
        <button type="button" className="app-dialog-button" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
        <button type="button" className="app-dialog-button app-dialog-button-primary" disabled={busy} onClick={() => void consent()}>Enable in this room</button>
      </div>
    </> : <>
      <ul style={{padding:0,listStyle:'none'}}>
        {APP_BUNDLED_PLUGIN_RELEASES.filter(manifest=>manifest.id!=='text@1').map(manifest=>{
          const enabled=preferences.enabled.some(grant=>grant.id===manifest.id&&grant.digest===manifest.artifactDigest);
          return <li key={manifest.id} style={{padding:'8px 0',borderBottom:'1px solid var(--app-border)'}}>
            <div style={{display:'flex',gap:6,alignItems:'center'}}>
              {verifiedBuiltins.has(manifest.id)?<BadgeCheck size={16} aria-label="First-party, verified by app" />:<CircleHelp size={16} aria-label="Release not verified" />}
              <strong>{manifest.displayName}</strong>
            </div>
            <div style={{fontSize:12}}>{manifest.id} · {verifiedBuiltins.has(manifest.id)?'App-published, verified':'Release not verified'}</div>
            <button type="button" className="app-dialog-button" disabled={busy} onClick={()=>void perform(async()=>{
              if(enabled) {await onChange({...preferences,enabled:preferences.enabled.filter(grant=>grant.id!==manifest.id)});return;}
              const release=await verifyBundledPlugin(manifest,bundledPluginArtifact(manifest.id));
              if(!controller.current?.signal.aborted) setPending({manifest:release.manifest,trust:release.trust,publisher:'InterviewChatApp'});
            })}>{enabled?'Disable':'Review and enable'}</button>
          </li>;
        })}
      </ul>
      <ul style={{ padding:0, listStyle:'none' }}>
        {catalog?.plugins.map(entry => {
          let manifest: PluginManifest;
          try { manifest = parsePluginManifest(JSON.parse(entry.manifest)); } catch { return null; }
          const enabled = preferences.enabled.some(grant => grant.id === manifest.id && grant.digest === entry.digest);
          return <li key={entry.digest} style={{ borderBottom:'1px solid var(--app-border)', padding:'8px 0' }}>
            <div style={{ display:'flex', alignItems:'center', gap:6 }}>
              <CircleHelp size={16} aria-label="Not app-endorsed" />
              <strong>{manifest.displayName}</strong><span>{entry.status}</span>
            </div>
            <div style={{ overflowWrap:'anywhere', fontSize:12 }}>{manifest.id} · {entry.publisherUserId} · {entry.digest.slice(0, 12)}</div>
            {entry.status === 'approved' && <button type="button" className="app-dialog-button" disabled={busy}
              onClick={() => void (enabled ? perform(() => onChange({ ...preferences, enabled:preferences.enabled.filter(grant => grant.id !== manifest.id) })) : enable(entry))}>
              {enabled ? 'Disable' : 'Review and enable'}
            </button>}
            {catalog.canModerate && <>
              {entry.status !== 'approved' && <button type="button" className="app-dialog-button" disabled={busy}
                onClick={() => void perform(async () => { await moderatePlugin(catalog,entry.digest,'approved',controller.current?.signal); await refresh(); })}>
                <BadgeCheck size={14} aria-hidden="true" /> Approve
              </button>}
              {entry.status !== 'revoked' && <button type="button" className="app-dialog-button" disabled={busy}
                onClick={() => void perform(async () => { await moderatePlugin(catalog,entry.digest,'revoked',controller.current?.signal); await refresh(); })}>
                <ShieldCheck size={14} aria-hidden="true" /> Revoke
              </button>}
            </>}
          </li>;
        })}
      </ul>
      {catalog?.plugins.length === 0 && <p>No published plugins</p>}
      {catalog?.canPublish && <fieldset disabled={busy}>
        <legend>Publish plugin</legend>
        <label style={{ display:'block' }}>Manifest JSON <input ref={manifestFile} type="file" accept=".json,application/json" /></label>
        <label style={{ display:'block' }}>Bundled gzip <input ref={artifactFile} type="file" accept=".gz,application/gzip" /></label>
        <button type="button" className="app-dialog-button" onClick={() => void perform(async () => {
          const manifest = manifestFile.current?.files?.[0];
          const artifact = artifactFile.current?.files?.[0];
          if (!manifest || !artifact || manifest.size > 16384 || artifact.size > MAX_COMPRESSED_PLUGIN_BYTES) throw new Error('Choose a bounded manifest JSON and gzip artifact');
          await publishPlugin(await manifest.text(), new Uint8Array(await artifact.arrayBuffer()), controller.current?.signal);
          await refresh();
        })}><Upload size={14} aria-hidden="true" /> Publish</button>
      </fieldset>}
    </>}
    {error && <p role="alert">{error}</p>}
  </AppModal>;
};