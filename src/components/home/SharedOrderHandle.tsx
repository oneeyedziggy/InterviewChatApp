import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { GripVertical } from 'lucide-react';

type Props = {
  id: string;
  label: string;
  ids: readonly string[];
  container: RefObject<HTMLElement | null>;
  onMove: (beforeId?: string) => void;
  onMoveCategory?: (direction: -1 | 1) => void;
  onPreview: (x: number, y: number) => void;
  onDrop: (x: number, y: number) => void;
  onCancel: () => void;
};

export function SharedOrderHandle({ id, label, ids, container, onMove, onMoveCategory, onPreview, onDrop, onCancel }: Props) {
  const pointer = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const index = ids.indexOf(id);

  useEffect(() => () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (index < 0) return;
    if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      onMove(ids[index - 1]);
    } else if (event.key === 'ArrowDown' && index < ids.length - 1) {
      event.preventDefault();
      onMove(ids[index + 2]);
    } else if (onMoveCategory && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      onMoveCategory(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const active = pointer.current;
    if (!active || active.id !== event.pointerId) return;
    if (!active.moved && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 4) return;
    active.moved = true;
    active.x = event.clientX;
    active.y = event.clientY;
    onPreview(event.clientX, event.clientY);
    if (scrollFrame.current !== null) return;
    const scroll = () => {
      scrollFrame.current = null;
      const current = pointer.current;
      const tree = container.current;
      if (!current || !tree) return;
      const rect = tree.getBoundingClientRect();
      const speed = current.y >= rect.top && current.y < rect.top + 36 ? -8
        : current.y <= rect.bottom && current.y > rect.bottom - 36 ? 8 : 0;
      if (!speed) return;
      const previous = tree.scrollTop;
      tree.scrollTop += speed;
      if (tree.scrollTop === previous) return;
      onPreview(current.x, current.y);
      scrollFrame.current = requestAnimationFrame(scroll);
    };
    scrollFrame.current = requestAnimationFrame(scroll);
  };

  const cancel = () => {
    if (!pointer.current) return;
    pointer.current = null;
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    onCancel();
  };

  return (
    <button
      type="button"
      className="app-order-handle"
      data-order-id={id}
      aria-label={`Reorder ${label}`}
      aria-keyshortcuts={onMoveCategory ? 'ArrowUp ArrowDown ArrowLeft ArrowRight' : 'ArrowUp ArrowDown'}
      aria-disabled="false"
      title={onMoveCategory
        ? `Drag or use arrow keys to reorder or move ${label} between categories`
        : `Drag or use arrow keys to reorder ${label} for everyone`}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0 || pointer.current) return;
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => {
        const active = pointer.current;
        if (!active || active.id !== event.pointerId) return;
        pointer.current = null;
        if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = null;
        if (active.moved) onDrop(event.clientX, event.clientY);
        else onCancel();
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <GripVertical size={16} aria-hidden="true" />
    </button>
  );
}
