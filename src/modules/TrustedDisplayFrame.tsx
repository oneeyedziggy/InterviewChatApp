import { createPortal } from 'react-dom';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type PluginDisplayInput =
  | Readonly<{ type: 'key'; key: string; repeat: boolean }>
  | Readonly<{ type: 'pointer'; x: number; y: number }>
  | Readonly<{ type: 'resize'; width: number; height: number }>;

const FRAME_DOCUMENT = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; img-src data:; media-src 'none'; font-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'">
<style>html,body,#plugin-root{margin:0;width:100%;height:100%;min-height:0}body{overflow:hidden}#plugin-root{display:flex;flex-direction:column;isolation:isolate}*{box-sizing:border-box}</style>
</head><body><main id="plugin-root" tabindex="0"></main></body></html>`;

type FrameProps = {
  children: ReactNode;
  title: string;
  onPluginInput?: (input: PluginDisplayInput) => void;
  onRequestOpenLink?: (url: string) => void;
};

const FrameInstance = ({
  children,
  title,
  onPluginInput,
  onRequestOpenLink,
}: FrameProps) => {
  const ref = useRef<HTMLIFrameElement>(null);
  const syncStylesRef = useRef<(() => void) | null>(null);
  const callbacks = useRef({ onPluginInput, onRequestOpenLink });
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let active = true;
    let observer: MutationObserver | undefined;
    let cleanInputs = () => {};
    const mount = () => {
      const doc = frame.contentDocument;
      if (!active || !doc) return;
      const root = doc.getElementById('plugin-root');
      if (!root) return;
      cleanInputs();
      const excluded = (target: EventTarget | null) => {
        const element = target as Element | null;
        return (
          typeof element?.closest === 'function' &&
          element.closest(
            'input,textarea,select,button,a,[contenteditable],[data-plugin-input-exclude]',
          )
        );
      };
      const onKey = (event: KeyboardEvent) => {
        if (
          !event.isTrusted ||
          excluded(event.target) ||
          !callbacks.current.onPluginInput ||
          event.key.length > 16
        )
          return;
        if (
          ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(
            event.key,
          )
        )
          event.preventDefault();
        callbacks.current.onPluginInput({
          type: 'key',
          key: event.key,
          repeat: event.repeat,
        });
      };
      const onPointer = (event: PointerEvent) => {
        if (
          !event.isTrusted ||
          excluded(event.target) ||
          !callbacks.current.onPluginInput
        )
          return;
        const bounds = root.getBoundingClientRect();
        root.focus({ preventScroll: true });
        callbacks.current.onPluginInput({
          type: 'pointer',
          x: Math.max(
            0,
            Math.min(8192, Math.round(event.clientX - bounds.left)),
          ),
          y: Math.max(
            0,
            Math.min(8192, Math.round(event.clientY - bounds.top)),
          ),
        });
      };
      const onLink = (event: MouseEvent) => {
        const target = event.target as Element | null;
        const link =
          typeof target?.closest === 'function'
            ? target.closest('a[href]')
            : null;
        if (!link) return;
        event.preventDefault();
        if (!event.isTrusted) return;
        try {
          const url = new URL(
            link.getAttribute('href') || '',
            window.location.href,
          );
          if (
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password
          )
            callbacks.current.onRequestOpenLink?.(url.href);
        } catch {
          return;
        }
      };
      doc.addEventListener('keydown', onKey);
      doc.addEventListener('pointerdown', onPointer);
      doc.addEventListener('click', onLink, true);
      const resize =
        typeof ResizeObserver === 'undefined'
          ? null
          : new ResizeObserver(() => {
              callbacks.current.onPluginInput?.({
                type: 'resize',
                width: Math.min(8192, root.clientWidth),
                height: Math.min(8192, root.clientHeight),
              });
            });
      resize?.observe(root);
      cleanInputs = () => {
        resize?.disconnect();
        doc.removeEventListener('keydown', onKey);
        doc.removeEventListener('pointerdown', onPointer);
        doc.removeEventListener('click', onLink, true);
      };
      const copyStyles = () => {
        doc.head
          .querySelectorAll('[data-host-styles]')
          .forEach((node) => node.remove());
        const style = doc.createElement('style');
        style.dataset.hostStyles = '';
        style.textContent = Array.from(document.styleSheets)
          .flatMap((sheet) => {
            try {
              return Array.from(sheet.cssRules, (rule) => rule.cssText);
            } catch {
              return [];
            }
          })
          .join('\n');
        doc.head.append(style);
        doc.documentElement.className = document.documentElement.className;
        doc.documentElement.style.colorScheme =
          document.documentElement.style.colorScheme;
        const theme = document.documentElement.getAttribute('data-theme');
        if (theme === null) doc.documentElement.removeAttribute('data-theme');
        else doc.documentElement.setAttribute('data-theme', theme);
      };
      syncStylesRef.current = copyStyles;
      copyStyles();
      observer?.disconnect();
      observer = new MutationObserver(copyStyles);
      observer.observe(document.head, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme'],
      });
      setTarget(root);
    };
    frame.addEventListener('load', mount);
    mount();
    return () => {
      active = false;
      syncStylesRef.current = null;
      observer?.disconnect();
      frame.removeEventListener('load', mount);
      cleanInputs();
    };
  }, []);

  useLayoutEffect(() => {
    syncStylesRef.current?.();
  }, [children, target]);
  useLayoutEffect(() => {
    callbacks.current = { onPluginInput, onRequestOpenLink };
  }, [onPluginInput, onRequestOpenLink]);

  return (
    <>
      <iframe
        ref={ref}
        title={title}
        srcDoc={FRAME_DOCUMENT}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        allow="camera 'none'; microphone 'none'; geolocation 'none'; bluetooth 'none'; usb 'none'; serial 'none'; payment 'none'"
        style={{
          width: '100%',
          height: '100%',
          minHeight: 0,
          border: 0,
          flex: '1 1 0',
        }}
      />
      {target && createPortal(children, target)}
    </>
  );
};

export const TrustedDisplayFrame = ({
  contextKey,
  ...props
}: FrameProps & { contextKey: string }) => (
  <FrameInstance key={contextKey} {...props} />
);
