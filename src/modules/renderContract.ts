export type PluginView =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{
      type: 'label';
      text: string;
      x: number;
      y: number;
      color: string;
    }>
  | Readonly<{
      type: 'control';
      command: string;
      label: string;
      icon: 'pickup' | 'place' | 'inventory';
    }>
  | Readonly<{ type: 'thread'; messageIds: readonly string[] }>
  | Readonly<{ type: 'link'; text: string; url: string }>
  | Readonly<{ type: 'row' | 'column'; children: readonly PluginView[] }>
  | Readonly<{
      type: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
    }>
  | Readonly<{
      type: 'bitmap';
      width: number;
      height: number;
      pixels: readonly number[];
    }>;

const MAX_NODES = 2000;
const MAX_DEPTH = 24;
const MAX_TEXT = 65536;
const MAX_PIXELS = 256 * 256;

const exactFields = (
  node: Record<string, unknown>,
  fields: readonly string[],
) => {
  if (
    Object.keys(node).length !== fields.length ||
    Object.keys(node).some((field) => !fields.includes(field))
  ) {
    throw new Error('Unsupported render field');
  }
};

const dimension = (value: unknown, maximum: number): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= maximum;

export const parsePluginView = (input: unknown): PluginView => {
  let nodeCount = 0;
  let textLength = 0;
  let pixelCount = 0;
  const text = (value: unknown): string => {
    if (typeof value !== 'string') throw new Error('Invalid render text');
    textLength += value.length;
    if (textLength > MAX_TEXT) throw new Error('Render text limit exceeded');
    return value;
  };
  const parse = (value: unknown, depth: number): PluginView => {
    if (++nodeCount > MAX_NODES || depth > MAX_DEPTH)
      throw new Error('Render tree limit exceeded');
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid render node');
    }
    const node = value as Record<string, unknown>;
    switch (node.type) {
      case 'control':
        exactFields(node, ['type', 'command', 'label', 'icon']);
        if (
          typeof node.command !== 'string' ||
          !/^[a-z][a-z0-9:-]{0,31}$/.test(node.command) ||
          node.command.trim() !== node.command ||
          typeof node.label !== 'string' ||
          node.label.length > 80 ||
          !node.label.trim() ||
          !['pickup', 'place', 'inventory'].includes(node.icon as string)
        )
          throw new Error('Invalid plugin control');
        return Object.freeze({
          type: 'control',
          command: node.command,
          label: text(node.label),
          icon: node.icon as 'pickup' | 'place' | 'inventory',
        });
      case 'label':
        exactFields(node, ['type', 'text', 'x', 'y', 'color']);
        if (
          !dimension(node.x, 8192) ||
          !dimension(node.y, 8192) ||
          typeof node.color !== 'string' ||
          node.color.length !== 7 ||
          !/^#[a-fA-F0-9]{6}$/.test(node.color)
        )
          throw new Error('Invalid positioned label');
        return Object.freeze({
          type: 'label',
          text: text(node.text),
          x: node.x,
          y: node.y,
          color: node.color,
        });
      case 'thread':
        exactFields(node, ['type', 'messageIds']);
        if (
          !Array.isArray(node.messageIds) ||
          node.messageIds.length > MAX_NODES ||
          node.messageIds.some(
            (id) =>
              typeof id !== 'string' || id.length === 0 || id.length > 256,
          ) ||
          new Set(node.messageIds).size !== node.messageIds.length
        )
          throw new Error('Invalid thread references');
        return Object.freeze({
          type: 'thread',
          messageIds: Object.freeze([...node.messageIds] as string[]),
        });
      case 'text':
        exactFields(node, ['type', 'text']);
        return Object.freeze({ type: 'text', text: text(node.text) });
      case 'link': {
        exactFields(node, ['type', 'text', 'url']);
        if (typeof node.url !== 'string' || node.url.length > 2048)
          throw new Error('Invalid link');
        const url = new URL(node.url);
        if (
          !['https:', 'http:'].includes(url.protocol) ||
          url.username ||
          url.password
        ) {
          throw new Error('Unsupported link destination');
        }
        return Object.freeze({
          type: 'link',
          text: text(node.text),
          url: url.href,
        });
      }
      case 'row':
      case 'column':
        exactFields(node, ['type', 'children']);
        if (!Array.isArray(node.children) || node.children.length > MAX_NODES) {
          throw new Error('Invalid render children');
        }
        return Object.freeze({
          type: node.type,
          children: Object.freeze(
            node.children.map((child) => parse(child, depth + 1)),
          ),
        });
      case 'rect':
        exactFields(node, ['type', 'x', 'y', 'width', 'height', 'color']);
        if (
          !dimension(node.x, 8192) ||
          !dimension(node.y, 8192) ||
          !dimension(node.width, 8192) ||
          !dimension(node.height, 8192) ||
          typeof node.color !== 'string' ||
          !/^#[a-fA-F0-9]{6}$/.test(node.color) ||
          node.color.length !== 7
        )
          throw new Error('Invalid rectangle');
        return Object.freeze({
          type: 'rect',
          x: node.x,
          y: node.y,
          width: node.width,
          height: node.height,
          color: node.color,
        });
      case 'bitmap': {
        exactFields(node, ['type', 'width', 'height', 'pixels']);
        if (
          !dimension(node.width, 256) ||
          !dimension(node.height, 256) ||
          node.width === 0 ||
          node.height === 0
        )
          throw new Error('Invalid bitmap dimensions');
        pixelCount += node.width * node.height;
        if (
          pixelCount > MAX_PIXELS ||
          !Array.isArray(node.pixels) ||
          node.pixels.length !== node.width * node.height * 4 ||
          node.pixels.some((channel) => !dimension(channel, 255))
        )
          throw new Error('Invalid bitmap pixels');
        return Object.freeze({
          type: 'bitmap',
          width: node.width,
          height: node.height,
          pixels: Object.freeze([...node.pixels] as number[]),
        });
      }
      default:
        throw new Error('Unsupported render node');
    }
  };
  return parse(input, 0);
};

export const assertPluginMessageReferences = (
  view: PluginView,
  allowed: ReadonlySet<string>,
): void => {
  if (
    view.type === 'thread' &&
    view.messageIds.some((id) => !allowed.has(id))
  ) {
    throw new Error('Unauthorized message reference');
  }
  if (view.type === 'row' || view.type === 'column') {
    view.children.forEach((child) =>
      assertPluginMessageReferences(child, allowed),
    );
  }
};
