import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, CircleHelp, ShieldCheck, Upload } from 'lucide-react';
import { AppModal } from '../components/AppModal';
import {
  fetchPluginCatalog,
  loadApprovedPlugin,
  moderatePlugin,
  publishPlugin,
  type CatalogPlugin,
  type PluginCatalog,
} from './catalog';
import { parsePluginManifest, type PluginManifest } from './contract';
import type { RoomPluginPreferences } from './preferences';
import type { PluginTrust } from './trust';
import { MAX_COMPRESSED_PLUGIN_BYTES } from './artifact';
import {
  ALL_BUNDLED_PLUGIN_RELEASES,
  APP_BUNDLED_PLUGIN_RELEASES,
  bundledPluginArtifact,
  verifyBundledPlugin,
} from './builtinText';
import { isCompatibleTileWorldUpgrade } from './tileWorldCompatibility';

export const permissionLabels = {
  'room:events': 'Send and receive plugin actions in this room',
  'message:read': 'Read decrypted messages in this room',
  'message:render-override': 'Change how messages look for you',
  'storage:local': 'Keep plugin data for this room',
};

export const PluginDirectory = ({
  open,
  onClose,
  preferences,
  onChange,
  binding,
}: {
  open: boolean;
  onClose: () => void;
  preferences: RoomPluginPreferences;
  onChange: (preferences: RoomPluginPreferences) => Promise<void>;
  binding?: { moduleId: string; digest: string } | null;
}) => {
  const [catalog, setCatalog] = useState<PluginCatalog | null>(null);
  const [pending, setPending] = useState<{
    manifest: PluginManifest;
    trust: PluginTrust;
    publisher: string;
    protocolDigest?: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verifiedBuiltins, setVerifiedBuiltins] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const manifestFile = useRef<HTMLInputElement>(null);
  const artifactFile = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const currentBinding = useRef(binding);
  currentBinding.current = binding;
  useEffect(() => {
    if (!open) return;
    const active = new AbortController();
    controller.current = active;
    setError('');
    setCatalog(null);
    setLoading(true);
    setPending(null);
    setVerifiedBuiltins(new Set());
    void Promise.all(
      ALL_BUNDLED_PLUGIN_RELEASES.map(async (manifest) => {
        try {
          await verifyBundledPlugin(
            manifest,
            bundledPluginArtifact(manifest.id, manifest.artifactDigest),
          );
          return `${manifest.id}:${manifest.artifactDigest}`;
        } catch {
          return '';
        }
      }),
    ).then((ids) => {
      if (!active.signal.aborted)
        setVerifiedBuiltins(new Set(ids.filter(Boolean)));
    });
    void fetchPluginCatalog(active.signal)
      .then((result) => {
        if (!active.signal.aborted) setCatalog(result);
      })
      .catch((reason) => {
        if (!active.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : 'Plugin catalog unavailable',
          );
      })
      .finally(() => {
        if (!active.signal.aborted) setLoading(false);
      });
    return () => active.abort();
  }, [open]);

  const perform = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (reason) {
      if (!controller.current?.signal.aborted)
        setError(
          reason instanceof Error ? reason.message : 'Plugin action failed',
        );
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    const next = await fetchPluginCatalog(controller.current?.signal);
    if (!controller.current?.signal.aborted) setCatalog(next);
  };
  const enable = (entry: CatalogPlugin) =>
    perform(async () => {
      const manifest = parsePluginManifest(JSON.parse(entry.manifest));
      const release = await loadApprovedPlugin(
        manifest.id,
        entry.digest,
        controller.current?.signal,
      );
      if (!controller.current?.signal.aborted)
        setPending({
          manifest: release.manifest,
          trust: release.trust,
          publisher: release.publisherId,
        });
    });
  const consent = () =>
    perform(async () => {
      if (!pending) return;
      if (
        pending.protocolDigest &&
        (pending.manifest.id !== 'chat-game@1' ||
          currentBinding.current?.moduleId !== pending.manifest.id ||
          currentBinding.current.digest !== pending.protocolDigest ||
          !isCompatibleTileWorldUpgrade(
            pending.protocolDigest,
            pending.manifest.artifactDigest,
          ))
      ) {
        throw new Error(
          'Room display binding changed; review the update again',
        );
      }
      await onChange({
        ...preferences,
        enabled: [
          ...preferences.enabled.filter(
            (grant) => grant.id !== pending.manifest.id,
          ),
          {
            id: pending.manifest.id,
            digest: pending.manifest.artifactDigest,
            permissions: [...pending.manifest.permissions],
            ...(pending.protocolDigest
              ? { protocolDigest: pending.protocolDigest }
              : {}),
          },
        ],
      });
      setPending(null);
    });

  return (
    <AppModal
      open={open}
      title={
        pending ? `Enable ${pending.manifest.displayName}` : 'Room plugins'
      }
      className="app-plugin-directory"
      onClose={onClose}
      showCloseButton
      closeDisabled={busy}
      actions={
        pending ? (
          <>
            <button
              type="button"
              className="app-secondary-button"
              disabled={busy}
              onClick={() => setPending(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="app-primary-button"
              disabled={busy}
              onClick={() => void consent()}
            >
              {busy ? 'Enabling...' : 'Enable in this room'}
            </button>
          </>
        ) : undefined
      }
    >
      <div aria-busy={busy || loading}>
        {pending ? (
          <>
            <p>
              <strong>Publisher:</strong> {pending.publisher}
            </p>
            <p>
              <strong>Plugin ID:</strong> {pending.manifest.id}
            </p>
            <p style={{ overflowWrap: 'anywhere' }}>
              <strong>Release digest:</strong> {pending.manifest.artifactDigest}
            </p>
            {pending.protocolDigest && (
              <>
                <p>
                  Runs the updated release locally while retaining the legacy
                  room protocol. The server room binding is unchanged.
                </p>
                <p style={{ overflowWrap: 'anywhere' }}>
                  <strong>Legacy room protocol digest:</strong>{' '}
                  {pending.protocolDigest}
                </p>
              </>
            )}
            <p style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {pending.trust === 'first-party' ? (
                <BadgeCheck
                  size={16}
                  aria-label="First-party, verified by app"
                />
              ) : pending.trust === 'trusted' ? (
                <ShieldCheck size={16} aria-label="Trusted, verified by app" />
              ) : (
                <CircleHelp size={16} aria-label="Not app-endorsed" />
              )}
              <strong>Verification:</strong>{' '}
              {pending.trust === 'third-party'
                ? 'Third-party: not endorsed by this app'
                : pending.trust === 'first-party'
                  ? 'First-party, verified by app'
                  : 'Trusted publisher, verified by app'}
            </p>
            <p>
              <strong>Requested permissions:</strong>
            </p>
            <ul>
              {pending.manifest.permissions.map((permission) => (
                <li key={permission}>{permissionLabels[permission]}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <ul style={{ padding: 0, listStyle: 'none' }}>
              {APP_BUNDLED_PLUGIN_RELEASES.filter(
                (manifest) =>
                  manifest.id !== 'text@1' ||
                  (binding?.moduleId === manifest.id &&
                    binding.digest !== manifest.artifactDigest),
              ).map((current) => {
                const pinnedDigest =
                  binding?.moduleId === current.id
                    ? binding.digest
                    : preferences.enabled.find(
                        (grant) => grant.id === current.id,
                      )?.digest;
                const manifest = pinnedDigest
                  ? ALL_BUNDLED_PLUGIN_RELEASES.find(
                      (release) =>
                        release.id === current.id &&
                        release.artifactDigest === pinnedDigest,
                    )
                  : current;
                const upgraded =
                  current.id === 'chat-game@1' &&
                  binding?.moduleId === current.id
                    ? ALL_BUNDLED_PLUGIN_RELEASES.find(
                        (release) =>
                          release.id === current.id &&
                          isCompatibleTileWorldUpgrade(
                            binding.digest,
                            release.artifactDigest,
                          ),
                      )
                    : undefined;
                const upgradeEnabled =
                  !!upgraded &&
                  preferences.enabled.some(
                    (grant) =>
                      grant.id === upgraded.id &&
                      grant.digest === upgraded.artifactDigest &&
                      grant.protocolDigest === binding?.digest,
                  );
                const verified =
                  !!manifest &&
                  verifiedBuiltins.has(
                    `${manifest.id}:${manifest.artifactDigest}`,
                  );
                const enabled =
                  !!manifest &&
                  preferences.enabled.some(
                    (grant) =>
                      grant.id === manifest.id &&
                      grant.digest === manifest.artifactDigest &&
                      !grant.protocolDigest,
                  );
                return (
                  <li
                    key={current.id}
                    style={{
                      padding: '8px 0',
                      borderBottom: '1px solid var(--app-border)',
                    }}
                  >
                    <div
                      style={{ display: 'flex', gap: 6, alignItems: 'center' }}
                    >
                      {verified ? (
                        <BadgeCheck
                          size={16}
                          aria-label="First-party, verified by app"
                        />
                      ) : (
                        <CircleHelp
                          size={16}
                          aria-label="Release not verified"
                        />
                      )}
                      <strong>
                        {manifest?.displayName || current.displayName}
                      </strong>
                    </div>
                    {manifest ? (
                      <>
                        <div style={{ fontSize: 12 }}>
                          {manifest.id} · {manifest.artifactDigest.slice(0, 12)}{' '}
                          ·{' '}
                          {verified
                            ? 'App-published, verified'
                            : 'Release not verified'}
                        </div>
                        <button
                          type="button"
                          className={
                            enabled
                              ? 'app-secondary-button'
                              : 'app-primary-button'
                          }
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              if (enabled) {
                                await onChange({
                                  ...preferences,
                                  enabled: preferences.enabled.filter(
                                    (grant) => grant.id !== manifest.id,
                                  ),
                                });
                                return;
                              }
                              const release = await verifyBundledPlugin(
                                manifest,
                                bundledPluginArtifact(
                                  manifest.id,
                                  manifest.artifactDigest,
                                ),
                              );
                              if (!controller.current?.signal.aborted)
                                setPending({
                                  manifest: release.manifest,
                                  trust: release.trust,
                                  publisher: 'InterviewChatApp',
                                });
                            })
                          }
                        >
                          {enabled ? 'Disable' : 'Review and enable'}
                        </button>
                      </>
                    ) : (
                      <div style={{ overflowWrap: 'anywhere', fontSize: 12 }}>
                        {current.id} · Pinned release {pinnedDigest} is
                        unavailable
                      </div>
                    )}
                    {upgraded && (
                      <button
                        type="button"
                        className={
                          upgradeEnabled
                            ? 'app-secondary-button'
                            : 'app-primary-button'
                        }
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            if (upgradeEnabled) {
                              await onChange({
                                ...preferences,
                                enabled: preferences.enabled.filter(
                                  (grant) => grant.id !== upgraded.id,
                                ),
                              });
                              return;
                            }
                            const protocolDigest = binding!.digest;
                            const release = await verifyBundledPlugin(
                              upgraded,
                              bundledPluginArtifact(
                                upgraded.id,
                                upgraded.artifactDigest,
                              ),
                            );
                            if (controller.current?.signal.aborted) return;
                            if (
                              currentBinding.current?.moduleId !==
                                upgraded.id ||
                              currentBinding.current.digest !==
                                protocolDigest ||
                              release.manifest.id !== upgraded.id ||
                              !isCompatibleTileWorldUpgrade(
                                protocolDigest,
                                release.manifest.artifactDigest,
                              )
                            ) {
                              throw new Error(
                                'Room display binding changed; review the update again',
                              );
                            }
                            setPending({
                              manifest: release.manifest,
                              trust: release.trust,
                              publisher: 'InterviewChatApp',
                              protocolDigest,
                            });
                          })
                        }
                      >
                        {upgradeEnabled
                          ? 'Disable updated Tile World'
                          : 'Review updated Tile World'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <ul style={{ padding: 0, listStyle: 'none' }}>
              {catalog?.plugins.map((entry) => {
                let manifest: PluginManifest;
                try {
                  manifest = parsePluginManifest(JSON.parse(entry.manifest));
                } catch {
                  return null;
                }
                const enabled = preferences.enabled.some(
                  (grant) =>
                    grant.id === manifest.id && grant.digest === entry.digest,
                );
                return (
                  <li
                    key={entry.digest}
                    style={{
                      borderBottom: '1px solid var(--app-border)',
                      padding: '8px 0',
                    }}
                  >
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                    >
                      <CircleHelp size={16} aria-label="Not app-endorsed" />
                      <strong>{manifest.displayName}</strong>
                      <span>{entry.status}</span>
                    </div>
                    <div style={{ overflowWrap: 'anywhere', fontSize: 12 }}>
                      {manifest.id} · {entry.publisherUserId} ·{' '}
                      {entry.digest.slice(0, 12)}
                    </div>
                    {entry.status === 'approved' && (
                      <button
                        type="button"
                        className={
                          enabled
                            ? 'app-secondary-button'
                            : 'app-primary-button'
                        }
                        disabled={busy}
                        onClick={() =>
                          void (enabled
                            ? perform(() =>
                                onChange({
                                  ...preferences,
                                  enabled: preferences.enabled.filter(
                                    (grant) => grant.id !== manifest.id,
                                  ),
                                }),
                              )
                            : enable(entry))
                        }
                      >
                        {enabled ? 'Disable' : 'Review and enable'}
                      </button>
                    )}
                    {catalog.canModerate && (
                      <>
                        {entry.status !== 'approved' && (
                          <button
                            type="button"
                            className="app-primary-button"
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                await moderatePlugin(
                                  catalog,
                                  entry.digest,
                                  'approved',
                                  controller.current?.signal,
                                );
                                await refresh();
                              })
                            }
                          >
                            <BadgeCheck size={14} aria-hidden="true" /> Approve
                          </button>
                        )}
                        {entry.status !== 'revoked' && (
                          <button
                            type="button"
                            className="app-secondary-button"
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                await moderatePlugin(
                                  catalog,
                                  entry.digest,
                                  'revoked',
                                  controller.current?.signal,
                                );
                                await refresh();
                              })
                            }
                          >
                            <ShieldCheck size={14} aria-hidden="true" /> Revoke
                          </button>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {catalog?.plugins.length === 0 && <p>No published plugins</p>}
            {catalog?.canPublish && (
              <fieldset disabled={busy}>
                <legend>Publish plugin</legend>
                <label style={{ display: 'block' }}>
                  Manifest JSON{' '}
                  <input
                    ref={manifestFile}
                    type="file"
                    accept=".json,application/json"
                  />
                </label>
                <label style={{ display: 'block' }}>
                  Bundled gzip{' '}
                  <input
                    ref={artifactFile}
                    type="file"
                    accept=".gz,application/gzip"
                  />
                </label>
                <button
                  type="button"
                  className="app-primary-button"
                  onClick={() =>
                    void perform(async () => {
                      const manifest = manifestFile.current?.files?.[0];
                      const artifact = artifactFile.current?.files?.[0];
                      if (
                        !manifest ||
                        !artifact ||
                        manifest.size > 16384 ||
                        artifact.size > MAX_COMPRESSED_PLUGIN_BYTES
                      )
                        throw new Error(
                          'Choose a bounded manifest JSON and gzip artifact',
                        );
                      await publishPlugin(
                        await manifest.text(),
                        new Uint8Array(await artifact.arrayBuffer()),
                        controller.current?.signal,
                      );
                      await refresh();
                    })
                  }
                >
                  <Upload size={14} aria-hidden="true" /> Publish
                </button>
              </fieldset>
            )}
          </>
        )}
      </div>
      {(busy || loading) && (
        <p role="status" className="app-plugin-operation-status">
          {busy ? 'Working on plugin changes...' : 'Loading plugin catalog...'}
        </p>
      )}
      {error && (
        <p className="app-auth-error" role="alert">
          {error}
        </p>
      )}
    </AppModal>
  );
};
