import { useEffect, useRef, type ReactNode } from 'react';
import { parsePluginView, type PluginView } from './renderContract';
import { Backpack, Hand, PackagePlus } from 'lucide-react';

const PluginBitmap = ({
  view,
}: {
  view: Extract<PluginView, { type: 'bitmap' }>;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!context) return;
    const image = context.createImageData(view.width, view.height);
    image.data.set(view.pixels);
    context.putImageData(image, 0, 0);
  }, [view]);
  return (
    <canvas
      ref={ref}
      width={view.width}
      height={view.height}
      aria-label="Plugin bitmap"
    />
  );
};

export const RestrictedPluginView = ({
  output,
  onRequestOpenLink,
  renderThread,
  onCommand,
}: {
  output: unknown;
  onRequestOpenLink: (url: string) => void;
  renderThread?: (messageIds: readonly string[]) => ReactNode;
  onCommand?: (command: string) => void;
}) => {
  let view: PluginView;
  try {
    view = parsePluginView(output);
  } catch {
    return <div role="alert">Plugin display rejected.</div>;
  }
  const render = (node: PluginView, key: number): ReactNode => {
    switch (node.type) {
      case 'control': {
        const Icon =
          node.icon === 'pickup'
            ? Hand
            : node.icon === 'place'
              ? PackagePlus
              : Backpack;
        return (
          <button
            key={key}
            type="button"
            title={node.label}
            aria-label={node.label}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 32,
              height: 32,
              flex: '0 0 32px',
            }}
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) onCommand?.(node.command);
            }}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        );
      }
      case 'label':
        return (
          <span
            key={key}
            style={{
              position: 'absolute',
              pointerEvents: 'none',
              left: node.x,
              top: node.y,
              color: node.color,
              backgroundColor: '#161616',
              fontSize: 12,
              maxWidth: 180,
              overflowWrap: 'anywhere',
            }}
          >
            {node.text}
          </span>
        );
      case 'thread':
        return (
          <div
            key={key}
            data-plugin-input-exclude="true"
            style={{ display: 'flex', flex: '1 1 0', minHeight: 0 }}
          >
            {renderThread?.(node.messageIds)}
          </div>
        );
      case 'text':
        return (
          <span
            key={key}
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
          >
            {node.text}
          </span>
        );
      case 'row':
      case 'column':
        return (
          <div
            key={key}
            style={{ display: 'flex', flexDirection: node.type, minWidth: 0 }}
          >
            {node.children.map((child, index) => render(child, index))}
          </div>
        );
      case 'rect':
        return (
          <div
            key={key}
            aria-hidden="true"
            style={{
              position: 'absolute',
              pointerEvents: 'none',
              left: node.x,
              top: node.y,
              width: node.width,
              height: node.height,
              backgroundColor: node.color,
            }}
          />
        );
      case 'bitmap':
        return <PluginBitmap key={key} view={node} />;
      case 'link':
        return (
          <a
            key={key}
            role="link"
            tabIndex={0}
            title={node.url}
            style={{
              cursor: 'pointer',
              textDecoration: 'underline',
              overflowWrap: 'anywhere',
            }}
            onClick={(event) => {
              event.preventDefault();
              if (event.nativeEvent.isTrusted) onRequestOpenLink(node.url);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.nativeEvent.isTrusted) {
                event.preventDefault();
                onRequestOpenLink(node.url);
              }
            }}
          >
            {node.text}
          </a>
        );
    }
  };
  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 0',
        overflow: 'auto',
        minHeight: 0,
        maxWidth: '100%',
      }}
    >
      {render(view, 0)}
    </div>
  );
};
