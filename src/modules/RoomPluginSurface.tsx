import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BadgeCheck, CircleHelp, Package, ShieldCheck, X } from 'lucide-react';
import type { Message } from '../types/types';
import { decryptMessageForUser, loadKeysForServerAsync } from '../utils/gpg';
import { showInPageConfirm } from '../utils/inPageDialog';
import {
  fetchPluginCatalog,
  fetchRoomDisplay,
  loadApprovedPlugin,
  type RoomDisplayBinding,
} from './catalog';
import type { PluginManifest } from './contract';
import type { PluginTrust } from './trust';
import { permissionLabels, PluginDirectory } from './PluginDirectory';
import {
  readRoomPluginPreferences,
  writeRoomPluginPreferences,
  type PluginPreferenceScope,
  type RoomPluginPreferences,
} from './preferences';
import {
  projectDisplayMessages,
  displayMessageId,
  selectDisplayMessages,
} from './messageProjection';
import { applyTextTransform } from './textTransform';
import { RestrictedPluginRuntime } from './restrictedRuntime';
import {
  assertPluginMessageReferences,
  type PluginView,
} from './renderContract';
import { RestrictedPluginView } from './RestrictedPluginView';
import { TrustedDisplayFrame } from './TrustedDisplayFrame';
import { SandboxedTextDisplay } from './SandboxedTextDisplay';
import {
  ALL_BUNDLED_PLUGIN_RELEASES,
  APP_BUNDLED_PLUGIN_RELEASES,
  bundledPluginArtifact,
  TEXT_PLUGIN_MANIFEST,
  verifyBundledPlugin,
} from './builtinText';
import { parsePluginUpdate, type PluginAction } from './pluginUpdate';
import { createModuleTransport } from './moduleTransport';
import type { ModuleEventScope, ReceivedModuleEvent } from './moduleEvents';
import {
  readTileWorldPosition,
  writeTileWorldPosition,
  type TileWorldPosition,
} from './tileWorldPosition';
import { isCompatibleTileWorldUpgrade } from './tileWorldCompatibility';

type ActivePlugin = {
  manifest: PluginManifest;
  protocolManifest: PluginManifest;
  trust: PluginTrust;
  runtime: RestrictedPluginRuntime;
};
type SurfaceProps = {
  contextKey: string;
  scope: PluginPreferenceScope;
  messages: readonly Message[];
  canView: (message: Message) => boolean;
  renderThread: (messages: Message[]) => ReactNode;
  composer: ReactNode;
  roomName: string;
  participantIds: readonly string[];
  blockedUsers: readonly string[];
};

const SurfaceInstance = ({
  contextKey,
  scope,
  messages,
  canView,
  renderThread,
  composer,
  roomName,
  participantIds,
  blockedUsers,
}: SurfaceProps) => {
  const [preferences, setPreferences] = useState<RoomPluginPreferences | null>(
    null,
  );
  const [binding, setBinding] = useState<RoomDisplayBinding | null | undefined>(
    undefined,
  );
  const [directory, setDirectory] = useState(false);
  const [session, setSession] = useState<{
    key: string;
    display: ActivePlugin | null;
    transforms: ActivePlugin[];
    manifests: PluginManifest[];
    params: unknown;
    savedPosition: TileWorldPosition | null;
  } | null>(null);
  const [rendered, setRendered] = useState<{
    key: string;
    input: string;
    messages: readonly Message[];
    view: PluginView | null;
  } | null>(null);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{
    key: string;
    manifest: PluginManifest;
    trust: PluginTrust;
    publisher: string;
  } | null>(null);
  const [approving, setApproving] = useState(false);
  const active = useRef(true);
  const transport = useRef<ReturnType<typeof createModuleTransport> | null>(
    null,
  );
  const pendingActions = useRef<{ key: string; action: PluginAction }[]>([]);
  const inFlightActions = useRef(0);
  const repeatedInput = useRef<{
    key: string;
    extra: Record<string, unknown>;
  } | null>(null);
  const guestInput = useRef<(extra: Record<string, unknown>) => void>(() => {});
  const eventScope = useRef<ModuleEventScope | null>(null);
  const submitActionsRef = useRef<
    (actions: readonly PluginAction[], key: string) => void
  >(() => {});
  const scopeValue = JSON.stringify(scope);
  const grants = JSON.stringify(preferences?.enabled || []);
  const instanceKey = `${contextKey}:${grants}`;
  const currentInstanceKey = useRef(instanceKey);
  currentInstanceKey.current = instanceKey;
  const preferencesReady = preferences !== null;
  const projected = projectDisplayMessages(
    messages,
    scope.roomId,
    scope.userId,
    canView,
  );
  const inputKey = JSON.stringify(projected);
  eventScope.current =
    session?.key === instanceKey && session.display && binding
      ? {
          account: scope,
          roomName,
          participantIds,
          blockedUsers,
          binding,
          manifest: session.display.protocolManifest,
        }
      : null;

  submitActionsRef.current = (
    actions: readonly PluginAction[],
    key: string,
  ) => {
    if (!active.current || key !== instanceKey) return;
    for (const action of actions) {
      if (transport.current) {
        const channel = transport.current;
        inFlightActions.current++;
        const savePosition =
          session?.display?.manifest.id === 'chat-game@1' &&
          session.display.trust === 'first-party' &&
          action.kind === 'move';
        void channel
          .send(action)
          .then(async () => {
            if (savePosition)
              await writeTileWorldPosition(scope, action.payload);
          })
          .catch((reason) => {
            if (
              active.current &&
              key === currentInstanceKey.current &&
              transport.current === channel
            ) {
              transport.current = null;
              channel.dispose();
              session?.display?.runtime.dispose();
              setSession(null);
              setRendered(null);
              setError(
                reason instanceof Error
                  ? reason.message
                  : 'Plugin action failed',
              );
            }
          })
          .finally(() => {
            if (
              transport.current !== channel ||
              key !== currentInstanceKey.current ||
              !active.current
            )
              return;
            inFlightActions.current--;
            if (
              inFlightActions.current === 0 &&
              repeatedInput.current?.key === key
            ) {
              const next = repeatedInput.current;
              repeatedInput.current = null;
              guestInput.current(next.extra);
            }
          });
      } else {
        if (pendingActions.current.length >= 32) {
          setError('Plugin action queue exceeds limit');
          return;
        }
        pendingActions.current.push({ key, action });
      }
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    active.current = true;
    void fetchRoomDisplay(scope.roomId, controller.signal)
      .then(async (display) => {
        const prefs = await readRoomPluginPreferences(
          JSON.parse(scopeValue),
          display?.moduleId !== 'chat-game@1',
        );
        if (controller.signal.aborted) return;
        setPreferences(prefs);
        setBinding(display);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : 'Room plugins unavailable',
          );
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [scopeValue, scope.roomId]);

  useEffect(() => {
    if (!preferencesReady || binding === undefined) return;
    const controller = new AbortController();
    const created: ActivePlugin[] = [];
    void (async () => {
      let display: ActivePlugin | null = null;
      const transforms: ActivePlugin[] = [];
      const manifests: PluginManifest[] = [];
      for (const grant of JSON.parse(
        grants,
      ) as RoomPluginPreferences['enabled']) {
        const bundled = ALL_BUNDLED_PLUGIN_RELEASES.find(
          (manifest) =>
            manifest.id === grant.id &&
            manifest.artifactDigest === grant.digest,
        );
        if (
          !bundled &&
          ALL_BUNDLED_PLUGIN_RELEASES.some(
            (manifest) => manifest.id === grant.id,
          )
        )
          throw new Error('Pinned app plugin release is not available');
        const release = bundled
          ? await verifyBundledPlugin(
              bundled,
              bundledPluginArtifact(grant.id, grant.digest),
            )
          : await loadApprovedPlugin(grant.id, grant.digest, controller.signal);
        if (controller.signal.aborted) return;
        if (
          release.manifest.permissions.some(
            (permission) => !grant.permissions.includes(permission),
          )
        ) {
          throw new Error(
            'Plugin permissions changed; renewed consent required',
          );
        }
        manifests.push(release.manifest);
        const selected =
          binding?.moduleId === grant.id &&
          (binding.digest === grant.digest ||
            (grant.protocolDigest === binding.digest &&
              isCompatibleTileWorldUpgrade(binding.digest, grant.digest)));
        let protocolManifest = release.manifest;
        if (grant.protocolDigest) {
          if (
            !selected ||
            !bundled ||
            !binding ||
            grant.protocolDigest !== binding.digest ||
            !isCompatibleTileWorldUpgrade(binding.digest, grant.digest)
          )
            throw new Error('Invalid Tile World protocol upgrade');
          const pinned = ALL_BUNDLED_PLUGIN_RELEASES.find(
            (manifest) =>
              manifest.id === grant.id &&
              manifest.artifactDigest === binding.digest,
          );
          if (
            !pinned ||
            pinned.kind !== release.manifest.kind ||
            JSON.stringify(pinned.permissions) !==
              JSON.stringify(release.manifest.permissions) ||
            JSON.stringify(pinned.eventKinds) !==
              JSON.stringify(release.manifest.eventKinds)
          ) {
            throw new Error('Incompatible Tile World protocol');
          }
          await verifyBundledPlugin(
            pinned,
            bundledPluginArtifact(pinned.id, pinned.artifactDigest),
          );
          protocolManifest = pinned;
        }
        if (release.manifest.kind !== 'content-transform' && !selected)
          continue;
        const plugin = {
          manifest: release.manifest,
          protocolManifest,
          trust: release.trust,
          runtime: await RestrictedPluginRuntime.create(release.source),
        };
        created.push(plugin);
        if (controller.signal.aborted) {
          plugin.runtime.dispose();
          return;
        }
        if (selected) display = plugin;
        else transforms.push(plugin);
      }
      let params: unknown = {};
      if (display && binding?.paramsCiphertext) {
        const keys = await loadKeysForServerAsync(scope.serverId);
        if (keys?.userId !== scope.userId || !keys.privateKey)
          throw new Error('Room account changed');
        const decoded = await decryptMessageForUser(
          binding.paramsCiphertext,
          keys.privateKey,
        );
        if (decoded.length > 65536)
          throw new Error('Room parameters exceed limit');
        params = JSON.parse(decoded);
      }
      const savedPosition =
        display?.manifest.id === 'chat-game@1' &&
        display.trust === 'first-party'
          ? await readTileWorldPosition(JSON.parse(scopeValue))
          : null;
      if (!controller.signal.aborted)
        setSession({
          key: instanceKey,
          display,
          transforms,
          manifests,
          params,
          savedPosition,
        });
    })().catch((reason) => {
      created.forEach((plugin) => plugin.runtime.dispose());
      if (!controller.signal.aborted) {
        setSession(null);
        setError(
          reason instanceof Error ? reason.message : 'Plugin load failed',
        );
      }
    });
    return () => {
      controller.abort();
      created.forEach((plugin) => plugin.runtime.dispose());
    };
  }, [
    binding,
    grants,
    instanceKey,
    scope.serverId,
    scope.userId,
    scopeValue,
    preferencesReady,
  ]);

  useEffect(() => {
    if (!session || session.key !== instanceKey) return;
    try {
      let transformed = JSON.parse(inputKey) as ReturnType<
        typeof projectDisplayMessages
      >;
      for (const plugin of session.transforms)
        transformed = applyTextTransform(
          transformed,
          plugin.runtime.receive({ messages: transformed }),
        );
      let view: PluginView | null = null;
      if (session.display) {
        const canRead =
          session.display.manifest.permissions.includes('message:read');
        const update = parsePluginUpdate(
          session.display.runtime.receive({
            messages: canRead ? transformed : [],
            params: session.params,
            self: { userId: scope.userId },
            moduleDigest: session.display.protocolManifest.artifactDigest,
            ...(session.display.manifest.id === 'chat-game@1' &&
            session.display.trust === 'first-party'
              ? { savedPosition: session.savedPosition }
              : {}),
          }),
          session.display.protocolManifest,
        );
        view = update.view;
        assertPluginMessageReferences(
          view,
          new Set(canRead ? transformed.map((message) => message.id) : []),
        );
        submitActionsRef.current(update.actions, session.key);
      }
      const textByID = new Map(
        transformed.map((message) => [message.id, message.text]),
      );
      setRendered({
        key: instanceKey,
        input: inputKey,
        view,
        messages: messages.map((message) =>
          textByID.has(displayMessageId(message))
            ? { ...message, content: textByID.get(displayMessageId(message))! }
            : message,
        ),
      });
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Plugin render failed',
      );
      setRendered(null);
    }
  }, [session, instanceKey, inputKey, scope.userId, messages]);

  guestInput.current = (extra) => {
    if (!active.current || !session?.display || session.key !== instanceKey)
      return;
    if (
      extra.input &&
      typeof extra.input === 'object' &&
      'type' in extra.input &&
      extra.input.type === 'key'
    ) {
      const movement =
        session.display.manifest.id === 'chat-game@1' &&
        'key' in extra.input &&
        typeof extra.input.key === 'string' &&
        [
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'w',
          'a',
          's',
          'd',
        ].includes(extra.input.key);
      if (
        inFlightActions.current > 0 &&
        (movement || ('repeat' in extra.input && extra.input.repeat === true))
      ) {
        // Coalesce keyboard input before simulation; never discard an already-generated move.
        repeatedInput.current = { key: instanceKey, extra };
        return;
      }
      repeatedInput.current = null;
    }
    try {
      const sourceMessages =
        rendered?.key === instanceKey ? rendered.messages : messages;
      const visibleMessages = projectDisplayMessages(
        sourceMessages,
        scope.roomId,
        scope.userId,
        canView,
      );
      const canRead =
        session.display.manifest.permissions.includes('message:read');
      const update = parsePluginUpdate(
        session.display.runtime.receive({
          messages: canRead ? visibleMessages : [],
          params: session.params,
          self: { userId: scope.userId },
          ...extra,
          moduleDigest: session.display.protocolManifest.artifactDigest,
        }),
        session.display.protocolManifest,
      );
      assertPluginMessageReferences(
        update.view,
        new Set(canRead ? visibleMessages.map((message) => message.id) : []),
      );
      setRendered({
        key: instanceKey,
        input: inputKey,
        messages: sourceMessages,
        view: update.view,
      });
      submitActionsRef.current(update.actions, session.key);
    } catch (reason) {
      session.display.runtime.dispose();
      transport.current?.dispose();
      setSession(null);
      setError(
        reason instanceof Error ? reason.message : 'Plugin input failed',
      );
    }
  };

  useEffect(() => {
    if (!session?.display || session.key !== instanceKey) return;
    const timer = window.setInterval(
      () => guestInput.current({ input: { type: 'tick', time: Date.now() } }),
      1000,
    );
    let channel: ReturnType<typeof createModuleTransport> | null = null;
    const controller = new AbortController();
    if (session.display.manifest.permissions.includes('room:events')) {
      channel = createModuleTransport({
        getScope: () => {
          if (!eventScope.current)
            throw new Error('Plugin room context changed');
          return eventScope.current;
        },
        signal: controller.signal,
        onEvents: (events: readonly ReceivedModuleEvent[], replay: boolean) =>
          guestInput.current({ events, replay }),
        onError: (reason) => {
          if (controller.signal.aborted || !active.current) return;
          if (transport.current === channel) transport.current = null;
          session.display?.runtime.dispose();
          setSession(null);
          setError(reason.message);
        },
      });
      transport.current = channel;
      const queued = pendingActions.current
        .splice(0)
        .filter((item) => item.key === session.key);
      submitActionsRef.current(
        queued.map((item) => item.action),
        session.key,
      );
    }
    return () => {
      window.clearInterval(timer);
      controller.abort();
      channel?.dispose();
      if (transport.current === channel) transport.current = null;
      pendingActions.current = [];
      inFlightActions.current = 0;
      repeatedInput.current = null;
    };
  }, [session, instanceKey]);

  useEffect(() => {
    if (!session || (!session.display && session.transforms.length === 0))
      return;
    const uploaded = [
      ...(session.display ? [session.display] : []),
      ...session.transforms,
    ].filter(
      (plugin) =>
        !ALL_BUNDLED_PLUGIN_RELEASES.some(
          (known) =>
            known.id === plugin.manifest.id &&
            known.artifactDigest === plugin.manifest.artifactDigest,
        ),
    );
    if (!uploaded.length) return;
    const controller = new AbortController();
    const check = () => {
      void fetchPluginCatalog(controller.signal)
        .then((catalog) => {
          if (controller.signal.aborted) return;
          const approved = new Set(
            catalog.plugins
              .filter((plugin) => plugin.status === 'approved')
              .map((plugin) => plugin.digest),
          );
          if (
            uploaded.some(
              (plugin) => !approved.has(plugin.manifest.artifactDigest),
            )
          ) {
            session.display?.runtime.dispose();
            session.transforms.forEach((plugin) => plugin.runtime.dispose());
            setSession(null);
            setRendered(null);
            setError(
              'An enabled plugin was revoked or is no longer available.',
            );
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            session.display?.runtime.dispose();
            session.transforms.forEach((plugin) => plugin.runtime.dispose());
            setSession(null);
            setRendered(null);
            setError('Plugin approval could not be refreshed.');
          }
        });
    };
    const timer = window.setInterval(check, 60000);
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [session]);

  const changePreferences = async (next: RoomPluginPreferences) => {
    await writeRoomPluginPreferences(scope, next);
    if (active.current) {
      setError('');
      setPreferences(next);
    }
  };
  const current = session?.key === instanceKey ? session : null;
  const [textBadgeContainer, setTextBadgeContainer] =
    useState<HTMLSpanElement | null>(null);
  const output =
    rendered?.key === instanceKey && rendered.input === inputKey
      ? rendered
      : null;
  const display = current?.display;
  const gameUpdate =
    binding?.moduleId === 'chat-game@1' &&
    display?.manifest.artifactDigest === binding.digest &&
    APP_BUNDLED_PLUGIN_RELEASES.find(
      (manifest) =>
        manifest.id === binding.moduleId &&
        isCompatibleTileWorldUpgrade(binding.digest, manifest.artifactDigest),
    );
  const mode = display?.manifest.externalChat || 'visible';
  const pinnedTextDisplay =
    binding?.moduleId === 'text@1' &&
    binding.digest !== TEXT_PLUGIN_MANIFEST.artifactDigest &&
    !!display;
  const displayMessages = output?.messages || messages;
  const fallbackReadOnly = Boolean(
    binding === undefined ||
    error ||
    (binding && binding.moduleId !== 'text@1' && !display) ||
    (binding?.moduleId === 'text@1' &&
      binding.digest !== TEXT_PLUGIN_MANIFEST.artifactDigest &&
      !display),
  );
  const chat = (
    <SandboxedTextDisplay
      contextKey={`${instanceKey}:text`}
      roomId={scope.roomId}
      viewerId={scope.userId}
      messages={displayMessages}
      canView={canView}
      renderThread={renderThread}
      badgeContainer={textBadgeContainer}
    />
  );
  const chatComposer = fallbackReadOnly ? null : composer;
  const pendingDisplay =
    preferences &&
    binding &&
    (binding.moduleId !== 'text@1' ||
      binding.digest !== TEXT_PLUGIN_MANIFEST.artifactDigest) &&
    !display &&
    !preferences?.enabled.some(
      (grant) =>
        grant.id === binding.moduleId &&
        (grant.digest === binding.digest ||
          (grant.protocolDigest === binding.digest &&
            isCompatibleTileWorldUpgrade(binding.digest, grant.digest))),
    )
      ? ALL_BUNDLED_PLUGIN_RELEASES.find(
          (manifest) =>
            manifest.id === binding.moduleId &&
            manifest.artifactDigest === binding.digest,
        )?.displayName || binding.moduleId
      : null;
  const reviewKey =
    pendingDisplay && binding
      ? JSON.stringify([scopeValue, binding.moduleId, binding.digest])
      : null;
  useEffect(() => {
    if (!reviewKey || !binding) return;
    const controller = new AbortController();
    setReview(null);
    void (async () => {
      const bundled = ALL_BUNDLED_PLUGIN_RELEASES.find(
        (manifest) =>
          manifest.id === binding.moduleId &&
          manifest.artifactDigest === binding.digest,
      );
      if (bundled) {
        const value = await verifyBundledPlugin(
          bundled,
          bundledPluginArtifact(bundled.id, bundled.artifactDigest),
        );
        return { ...value, publisher: 'App' };
      }
      const value = await loadApprovedPlugin(
        binding.moduleId,
        binding.digest,
        controller.signal,
      );
      return { ...value, publisher: value.publisherId };
    })()
      .then(({ manifest, trust, publisher }) => {
        if (!controller.signal.aborted)
          setReview({ key: reviewKey, manifest, trust, publisher });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason.message : 'Plugin review failed',
          );
      });
    return () => controller.abort();
  }, [reviewKey, binding]);
  const currentReview = review?.key === reviewKey ? review : null;
  const approveReview = async () => {
    if (!currentReview || !preferences || approving) return;
    setApproving(true);
    try {
      const manifest = currentReview.manifest;
      if (currentReview.trust === 'first-party') {
        await verifyBundledPlugin(
          manifest,
          bundledPluginArtifact(manifest.id, manifest.artifactDigest),
        );
      } else {
        const fresh = await loadApprovedPlugin(manifest.id, manifest.artifactDigest);
        if (
          JSON.stringify(fresh.manifest) !== JSON.stringify(manifest) ||
          fresh.publisherId !== currentReview.publisher ||
          fresh.trust !== currentReview.trust
        )
          throw new Error('Plugin changed; review it again');
      }
      if (!active.current || currentInstanceKey.current !== instanceKey) return;
      await changePreferences({
        ...preferences,
        enabled: [
          ...preferences.enabled.filter((grant) => grant.id !== manifest.id),
          {
            id: manifest.id,
            digest: manifest.artifactDigest,
            permissions: [...manifest.permissions],
          },
        ],
      });
    } catch (reason) {
      if (active.current)
        setError(
          reason instanceof Error ? reason.message : 'Plugin approval failed',
        );
    } finally {
      if (active.current) setApproving(false);
    }
  };
  const enabledPlugins = (preferences?.enabled || [])
    .map((grant) => ({
      grant,
      plugin: [
        ...(display ? [display] : []),
        ...(current?.transforms || []),
      ].find(
        (value) =>
          value.manifest.id === grant.id &&
          value.manifest.artifactDigest === grant.digest,
      ),
      manifest: current?.manifests.find(
        (manifest) =>
          manifest.id === grant.id && manifest.artifactDigest === grant.digest,
      ),
    }))
    .sort((a, b) => {
      const isDisplay = (entry: typeof a) =>
        entry.manifest?.kind === 'display' ||
        (binding?.moduleId === entry.grant.id &&
          binding.digest === entry.grant.digest) ||
        APP_BUNDLED_PLUGIN_RELEASES.some(
          (manifest) =>
            manifest.id === entry.grant.id && manifest.kind === 'display',
        );
      return Number(isDisplay(b)) - Number(isDisplay(a));
    });
  const toolbar = (
    <div className="app-room-plugin-toolbar">
      <button
        type="button"
        className="app-secondary-button"
        title="Room plugins"
        aria-label="Room plugins"
        onClick={() => setDirectory(true)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
      >
        <Package size={16} aria-hidden="true" /> Plugins:
      </button>
      <div role="list" aria-label="Enabled room plugins">
        {pendingDisplay && (
          <>
            <span role="listitem">
              <button
                type="button"
                onClick={() => setDirectory(true)}
                title={`Review and enable ${pendingDisplay}`}
              >
                {pendingDisplay} (consent required)
              </button>
            </span>
            {(mode !== 'hidden' || enabledPlugins.length > 0) && (
              <span aria-hidden="true">,</span>
            )}
          </>
        )}
        {mode !== 'hidden' && (
          <>
            <span ref={setTextBadgeContainer} />
            {enabledPlugins.length > 0 && <span aria-hidden="true">,</span>}
          </>
        )}
        {enabledPlugins.map(({ grant, plugin, manifest }, index) => {
          const name = manifest?.displayName || grant.id;
          return (
            <span
              role="listitem"
              key={grant.id}
              title={`${grant.id} · ${plugin?.trust || 'not running'} · ${grant.digest}`}
              style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}
            >
              {plugin?.trust === 'first-party' ? (
                <BadgeCheck
                  size={14}
                  aria-label="First-party, verified by app"
                />
              ) : plugin?.trust === 'trusted' ? (
                <ShieldCheck size={14} aria-label="Trusted, verified by app" />
              ) : (
                <CircleHelp
                  size={14}
                  aria-label={
                    plugin ? 'Not app-endorsed' : 'Not running or not verified'
                  }
                />
              )}
              {name}
              {index < enabledPlugins.length - 1 && (
                <span aria-hidden="true">,</span>
              )}
              <button
                type="button"
                title={`Disable ${name}`}
                aria-label={`Disable ${name}`}
                onClick={() => {
                  if (preferences)
                    void changePreferences({
                      ...preferences,
                      enabled: preferences.enabled.filter(
                        (value) => value.id !== grant.id,
                      ),
                    }).catch(() =>
                      setError('Plugin grant could not be removed.'),
                    );
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 20,
                  height: 20,
                }}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
  const custom = display && output?.view && (
    <TrustedDisplayFrame
      contextKey={`${instanceKey}:custom`}
      title={`${display.manifest.displayName} display plugin`}
      onPluginInput={(input) => guestInput.current({ input })}
    >
      <RestrictedPluginView
        output={output.view}
        onRequestOpenLink={(url) => {
          void showInPageConfirm(url, 'Open external link', 'Open').then(
            (confirmed) => {
              if (confirmed && active.current)
                window.open(url, '_blank', 'noopener,noreferrer');
            },
          );
        }}
        onCommand={(command) =>
          guestInput.current({ input: { type: 'command', command } })
        }
        renderThread={(ids) =>
          renderThread(selectDisplayMessages(ids, displayMessages, projected))
        }
      />
      {display.manifest.id === 'chat-game@1' && (
        <p className="app-game-controls">
          Move: arrow keys or WASD · Pick up: G · Place: P · Select item: I
        </p>
      )}
    </TrustedDisplayFrame>
  );
  return (
    <>
      <div className="app-message-thread-area">
        {toolbar}
        {error && <div role="alert">{error}</div>}
        {pendingDisplay &&
          !error &&
          (currentReview ? (
            <section aria-label="Review room display">
              <h2>Enable {currentReview.manifest.displayName}?</h2>
              <p>
                <strong>Publisher:</strong> {currentReview.publisher}
              </p>
              <p>
                <strong>Plugin ID:</strong> {currentReview.manifest.id}
              </p>
              <p style={{ overflowWrap: 'anywhere' }}>
                <strong>Release digest:</strong>{' '}
                {currentReview.manifest.artifactDigest}
              </p>
              <p>
                <strong>Verification:</strong>{' '}
                {currentReview.trust === 'third-party'
                  ? 'Third-party: not endorsed by this app'
                  : currentReview.trust === 'first-party'
                    ? 'First-party, verified by app'
                    : 'Trusted publisher, verified by app'}
              </p>
              <p>
                <strong>Requested permissions:</strong>
              </p>
              <ul>
                {currentReview.manifest.permissions.map((permission) => (
                  <li key={permission}>{permissionLabels[permission]}</li>
                ))}
              </ul>
              {currentReview.manifest.permissions.includes('message:read') && (
                <p>This plugin can read decrypted room messages.</p>
              )}
              <button
                type="button"
                className="app-primary-button"
                disabled={approving}
                onClick={() => void approveReview()}
              >
                {approving ? 'Enabling...' : 'Enable in this room'}
              </button>
            </section>
          ) : (
            <p role="status">Verifying {pendingDisplay} for review...</p>
          ))}
        {gameUpdate && !error && (
          <p role="status">
            A Tile World update is available.{' '}
            <button
              type="button"
              className="app-secondary-button"
              onClick={() => setDirectory(true)}
            >
              Review Tile World update
            </button>
          </p>
        )}
        {custom}
        {mode === 'visible' && !pinnedTextDisplay && !pendingDisplay && chat}
        {mode === 'collapsible' && preferences && (
          <details
            open={preferences.accordionExpanded}
            onToggle={(event) => {
              const expanded = event.currentTarget.open;
              if (expanded !== preferences.accordionExpanded)
                void changePreferences({
                  ...preferences,
                  accordionExpanded: expanded,
                }).catch(() =>
                  setError('Chat layout preference could not be saved.'),
                );
            }}
          >
            <summary>Chat</summary>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                height: 300,
                minHeight: 0,
              }}
            >
              {chat}
              {display?.manifest.id !== 'chat-game@1' && chatComposer}
            </div>
          </details>
        )}
      </div>
      {mode === 'visible' && chatComposer}
      {mode === 'collapsible' &&
        display?.manifest.id === 'chat-game@1' &&
        chatComposer}
      {preferences && (
        <PluginDirectory
          open={directory}
          onClose={() => setDirectory(false)}
          preferences={preferences}
          onChange={changePreferences}
          binding={binding}
        />
      )}
    </>
  );
};

export const RoomPluginSurface = (props: SurfaceProps) => (
  <SurfaceInstance key={props.contextKey} {...props} />
);
