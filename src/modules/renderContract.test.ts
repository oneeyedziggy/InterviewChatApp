import { describe, expect, it } from 'vitest';
import { parsePluginView } from './renderContract';

describe('plugin rendering allowlist', () => {
  it('accepts text, generated graphics and explicit links as inert data', () => {
    const view = {
      type: 'column',
      children: [
        { type: 'text', text: 'Tile World' },
        { type: 'rect', x: 0, y: 1, width: 16, height: 16, color: '#123abc' },
        { type: 'bitmap', width: 1, height: 1, pixels: [0, 10, 255, 255] },
        { type: 'link', text: 'Website', url: 'https://example.com/' },
      ],
    };
    expect(parsePluginView(view)).toEqual(view);
  });

  it.each([
    'img',
    'image',
    'video',
    'audio',
    'source',
    'iframe',
    'object',
    'embed',
    'script',
    'style',
    'form',
    'input',
    'svg',
    'use',
    'link',
    'meta',
  ])('rejects arbitrary HTML/resource node %s', (type) => {
    expect(() =>
      parsePluginView({ type, src: 'https://attacker.invalid/secret' }),
    ).toThrow();
  });

  it.each([
    'src',
    'srcset',
    'action',
    'formAction',
    'href',
    'style',
    'innerHTML',
    'dangerouslySetInnerHTML',
    'onClick',
    'onerror',
    'ping',
    'poster',
    'background',
    'xlink:href',
  ])(
    'rejects loading or executable attribute %s even on a text node',
    (field) => {
      expect(() =>
        parsePluginView({
          type: 'text',
          text: 'ok',
          [field]: 'https://attacker.invalid/',
        }),
      ).toThrow();
    },
  );

  it.each([
    'javascript:alert(1)',
    'data:text/html,test',
    'blob:https://example.com/id',
    '//example.com',
    '/relative',
    'file:///secret',
    'https://user:pass@example.com/',
  ])('rejects unsafe link destination %s', (url) => {
    expect(() =>
      parsePluginView({ type: 'link', text: 'click', url }),
    ).toThrow();
  });

  it('rejects URL CSS colors, oversized assets, unbounded nesting and cyclic input', () => {
    expect(() =>
      parsePluginView({
        type: 'rect',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        color: 'url(https://attacker.invalid/)',
      }),
    ).toThrow();
    expect(() =>
      parsePluginView({
        type: 'bitmap',
        width: 8192,
        height: 8192,
        pixels: [],
      }),
    ).toThrow();
    const cyclic: { type: string; children: unknown[] } = {
      type: 'column',
      children: [],
    };
    cyclic.children.push(cyclic);
    expect(() => parsePluginView(cyclic)).toThrow('limit');
  });
});
