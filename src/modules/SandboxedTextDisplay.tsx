import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCheck } from 'lucide-react';
import type { Message } from '../types/types';
import {
  TEXT_PLUGIN_MANIFEST,
  bundledTextArtifact,
  verifyBundledPlugin,
} from './builtinText';
import { RestrictedPluginRuntime } from './restrictedRuntime';
import { RestrictedPluginView } from './RestrictedPluginView';
import { TrustedDisplayFrame } from './TrustedDisplayFrame';
import { parsePluginView, type PluginView } from './renderContract';
import { showInPageConfirm } from '../utils/inPageDialog';
import {
  projectDisplayMessages,
  selectDisplayMessages,
} from './messageProjection';

const TextInstance = ({
  contextKey,
  roomId,
  viewerId,
  messages,
  canView,
  renderThread,
  badgeContainer,
}: {
  contextKey: string;
  roomId: string;
  viewerId: string;
  messages: readonly Message[];
  canView: (message: Message) => boolean;
  renderThread: (messages: Message[]) => ReactNode;
  badgeContainer: HTMLElement | null;
}) => {
  const [runtime, setRuntime] = useState<RestrictedPluginRuntime | null>(null);
  const [output, setOutput] = useState<PluginView | null>(null);
  const [error, setError] = useState(false);
  const [verified, setVerified] = useState(false);
  const instanceRef = useRef<RestrictedPluginRuntime | null>(null);
  const projected = projectDisplayMessages(messages, roomId, viewerId, canView);
  const projectionKey = JSON.stringify(projected);

  useEffect(() => {
    let active = true;
    void (async () => {
      const release = await verifyBundledPlugin(
        TEXT_PLUGIN_MANIFEST,
        bundledTextArtifact(),
      );
      const instance = await RestrictedPluginRuntime.create(release.source);
      if (!active) {
        instance.dispose();
        return;
      }
      instanceRef.current = instance;
      setVerified(true);
      setRuntime(instance);
    })().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
      instanceRef.current?.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!runtime) return;
    try {
      setOutput(
        parsePluginView(
          runtime.receive({ messages: JSON.parse(projectionKey) }),
        ),
      );
    } catch {
      setError(true);
      runtime.dispose();
    }
  }, [runtime, projectionKey]);

  return (
    <>
      {badgeContainer &&
        createPortal(
          <span
            role="listitem"
            style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}
          >
            {verified && (
              <span title="App-published Text release; artifact verified">
                <BadgeCheck
                  size={16}
                  aria-label="First-party, verified by app"
                />
              </span>
            )}
            Text
          </span>,
          badgeContainer,
        )}
      {error ? (
        <div role="alert">Text display could not be verified or started.</div>
      ) : (
        <TrustedDisplayFrame
          contextKey={contextKey}
          title="Text display plugin"
          onRequestOpenLink={(url) => {
            void showInPageConfirm(url, 'Open external link', 'Open').then(
              (confirmed) => {
                if (confirmed && instanceRef.current)
                  window.open(url, '_blank', 'noopener,noreferrer');
              },
            );
          }}
        >
          {output ? (
            <RestrictedPluginView
              output={output}
              onRequestOpenLink={() => {}}
              renderThread={(ids) =>
                renderThread(selectDisplayMessages(ids, messages, projected))
              }
            />
          ) : (
            <div role="status">Loading messages...</div>
          )}
        </TrustedDisplayFrame>
      )}
    </>
  );
};

export const SandboxedTextDisplay = (
  props: Parameters<typeof TextInstance>[0],
) => <TextInstance key={props.contextKey} {...props} />;
