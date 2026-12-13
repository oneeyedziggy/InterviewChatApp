import { describe, expect, it } from 'vitest';
import { sortCategorySections } from './categorySorting';

describe('personal category sorting', () => {
  const sections = [
    { id: 'category:b', label: 'Beta', nodes: [{ id: '2', label: 'Zulu', roomId: 'z' }, { id: '1', label: 'Alpha', roomId: 'a' }] },
    { id: 'category:a', label: 'Alpha', nodes: [{ id: '3', label: 'Bravo', roomId: 'b' }] },
    { id: 'category:empty', label: 'Empty', nodes: [] },
    { id: 'dms', label: 'Direct Messages', nodes: [{ id: '5', label: 'Zulu', roomId: 'dm-z' }, { id: '4', label: 'Alpha', roomId: 'dm-a' }] },
  ];
  const ids = (mode: 'server' | 'alphabetical' | 'activity' | 'unread', roomMode = mode) =>
    sortCategorySections(sections, mode, { 'category:b': roomMode, dms: roomMode },
      { z: 5, a: 2, b: 3, 'dm-z': 1 }, 'z', { z: 10, a: 20, b: 15 });

  it('sorts decrypted labels while keeping direct messages last', () => {
    const result = ids('alphabetical');
    expect(result.map(section => section.id)).toEqual(['category:a', 'category:b', 'category:empty', 'dms']);
    expect(result[1].nodes.map(node => node.id)).toEqual(['1', '2']);
    expect(result[3].nodes.map(node => node.id)).toEqual(['4', '5']);
  });

  it('uses the maximum visible room activity and puts empty sections last', () => {
    const result = ids('activity');
    expect(result.map(section => section.id)).toEqual(['category:b', 'category:a', 'category:empty', 'dms']);
    expect(result[0].nodes.map(node => node.id)).toEqual(['1', '2']);
  });

  it('excludes the active room from unread and keeps server order for ties', () => {
    const result = ids('unread');
    expect(result.map(section => section.id)).toEqual(['category:a', 'category:b', 'category:empty', 'dms']);
    expect(result[1].nodes.map(node => node.id)).toEqual(['1', '2']);
    expect(ids('server')[0].nodes.map(node => node.id)).toEqual(['2', '1']);
  });

  it('places empty categories after nonempty categories with no unread messages', () => {
    const result = sortCategorySections(
      [sections[2], sections[1]], 'unread', {}, {}, '', {},
    );
    expect(result.map(section => section.id)).toEqual(['category:a', 'category:empty']);
  });

  it('collates Unicode names and preserves the order of canonically equivalent labels', () => {
    const rooms = ['Zulu', 'éclair', 'e\u0301clair', 'Álpha', 'Alpha', '😀', '東京'];
    const nodes = rooms.map((label, index) => ({ id: String(index), roomId: String(index), label }));
    const result = sortCategorySections([{ id: 'category:unicode', label: 'Unicode', nodes }],
      'alphabetical', { 'category:unicode': 'alphabetical' }, {}, '', {});
    const labels = result[0].nodes.map(node => node.label);
    expect(labels.indexOf('Álpha')).toBeLessThan(labels.indexOf('Zulu'));
    expect(labels.indexOf('éclair')).toBeLessThan(labels.indexOf('Zulu'));
    expect(labels.indexOf('éclair')).toBeLessThan(labels.indexOf('e\u0301clair'));
    expect(labels).toHaveLength(rooms.length);
    expect(new Set(labels)).toEqual(new Set(rooms));
  });
});
