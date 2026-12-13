export type DragBounds = { id: string; top: number; bottom: number };

export function containsDragPoint(y: number, bounds: Pick<DragBounds, 'top' | 'bottom'>): boolean {
  return y >= bounds.top && y < bounds.bottom;
}

export function categoryDropBefore(y: number, sections: DragBounds[]): string | undefined {
  return sections.find(section => y < (section.top + section.bottom) / 2)?.id;
}

export function roomDropCategory(y: number, sections: DragBounds[]): string | undefined {
  let selected = sections[0]?.id;
  for (let index = 1; index < sections.length; index += 1) {
    if (y < sections[index].top) break;
    selected = sections[index].id;
  }
  return selected;
}

export function roomDropBefore(
  y: number, rows: DragBounds[], roomIds: readonly string[], draggedId: string,
): string | undefined {
  if (!rows.length) return undefined;
  const remaining = roomIds.filter(id => id !== draggedId);
  let before: string | undefined = rows[0].id;
  for (const row of rows) {
    if (y < (row.top + row.bottom) / 2) return before;
    const index = remaining.indexOf(row.id);
    before = index < 0 ? undefined : remaining[index + 1];
  }
  return before;
}
