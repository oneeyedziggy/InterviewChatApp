import { describe, expect, it } from 'vitest';
import { categoryDropBefore, containsDragPoint, roomDropBefore, roomDropCategory } from './categoryDrag';

describe('category drag drop zones', () => {
  const sections = [
    { id: 'a', top: 100, bottom: 300 },
    { id: 'b', top: 300, bottom: 400 },
  ];

  it('uses exclusive category midpoints across headers, rooms and outside the list', () => {
    expect(categoryDropBefore(-10, sections)).toBe('a');
    expect(categoryDropBefore(199.99, sections)).toBe('a');
    expect(categoryDropBefore(200, sections)).toBe('b');
    expect(categoryDropBefore(349.99, sections)).toBe('b');
    expect(categoryDropBefore(350, sections)).toBeUndefined();
    expect(categoryDropBefore(999, sections)).toBeUndefined();
  });

  it('assigns every vertical position to one category at the header boundary', () => {
    expect(roomDropCategory(-1, sections)).toBe('a');
    expect(roomDropCategory(299.99, sections)).toBe('a');
    expect(roomDropCategory(300, sections)).toBe('b');
    expect(roomDropCategory(999, sections)).toBe('b');
  });

  it('uses non-overlapping room midpoints and preserves hidden room positions', () => {
    const rows = [{ id: 'a', top: 100, bottom: 120 }, { id: 'b', top: 160, bottom: 180 }];
    const ids = ['a', 'hidden', 'b', 'dragged', 'last-hidden'];
    expect(roomDropBefore(0, rows, ids, 'dragged')).toBe('a');
    expect(roomDropBefore(109.99, rows, ids, 'dragged')).toBe('a');
    expect(roomDropBefore(110, rows, ids, 'dragged')).toBe('hidden');
    expect(roomDropBefore(169.99, rows, ids, 'dragged')).toBe('hidden');
    expect(roomDropBefore(170, rows, ids, 'dragged')).toBe('last-hidden');
    expect(roomDropBefore(999, [], ids, 'dragged')).toBeUndefined();
  });

  it('keeps the existing preview within its half-open bounds', () => {
    const ghost = { top: 10, bottom: 20 };
    expect(containsDragPoint(9.99, ghost)).toBe(false);
    expect(containsDragPoint(10, ghost)).toBe(true);
    expect(containsDragPoint(19.99, ghost)).toBe(true);
    expect(containsDragPoint(20, ghost)).toBe(false);
  });
});
