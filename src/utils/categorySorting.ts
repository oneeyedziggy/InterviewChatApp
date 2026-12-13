import type { CategorySortMode } from './categoryPreferences';

const alphabeticalOrder = new Intl.Collator(undefined, { sensitivity: 'base', usage: 'sort' });

export type SortableRoom = { id: string; label: string; roomId: string };
export type SortableSection<T extends SortableRoom> = { id: string; label: string; nodes: T[] };

function sortEntries<T extends { id: string; label: string }>(
  entries: T[],
  mode: CategorySortMode,
  metric: (entry: T) => number | undefined,
): T[] {
  return entries.map((entry, index) => ({ entry, index })).sort((a, b) => {
    let comparison = 0;
    if (mode === 'alphabetical') {
      comparison = alphabeticalOrder.compare(a.entry.label.normalize('NFC'), b.entry.label.normalize('NFC'));
    } else if (mode === 'activity' || mode === 'unread') {
      const left = metric(a.entry);
      const right = metric(b.entry);
      comparison = (right ?? -1) - (left ?? -1);
    }
    return comparison || a.index - b.index || a.entry.id.localeCompare(b.entry.id);
  }).map(({ entry }) => entry);
}

export function sortCategorySections<T extends SortableRoom>(
  sections: SortableSection<T>[],
  categoryMode: CategorySortMode,
  roomModes: Record<string, CategorySortMode>,
  unread: Record<string, number>,
  currentRoom: string,
  activity: Record<string, number>,
): SortableSection<T>[] {
  const metric = (node: T, mode: CategorySortMode) =>
    mode === 'activity' ? activity[node.roomId] : node.roomId === currentRoom ? 0 : (unread[node.roomId] || 0);
  const ordinary = sections.filter(section => section.id.startsWith('category:'));
  const others = sections.filter(section => !section.id.startsWith('category:'));
  const ordered = sortEntries(ordinary, categoryMode, section => {
    const values = section.nodes.map(node => metric(node, categoryMode));
    if (values.length === 0) return undefined;
    if (categoryMode === 'activity') {
      const timestamps = values.filter((value): value is number => value !== undefined);
      return timestamps.length ? timestamps.reduce((latest, value) => Math.max(latest, value)) : undefined;
    }
    return values.reduce<number>((sum, value) => sum + (value || 0), 0);
  });
  return [...ordered, ...others].map(section => ({
    ...section,
    nodes: sortEntries(section.nodes, roomModes[section.id] || 'server',
      node => metric(node, roomModes[section.id] || 'server')),
  }));
}
