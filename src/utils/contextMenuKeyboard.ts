import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

export const handleContextMenuKeyDown = (
  event: ReactKeyboardEvent<HTMLElement>,
  onEscape: () => void,
) => {
  const menuItems = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([disabled])',
    ),
  );
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    onEscape();
    return;
  }
  if (!menuItems.length) return;
  const currentIndex = menuItems.indexOf(document.activeElement as HTMLElement);
  let nextIndex = currentIndex;
  if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % menuItems.length;
  else if (event.key === 'ArrowUp') {
    nextIndex = currentIndex <= 0 ? menuItems.length - 1 : currentIndex - 1;
  } else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = menuItems.length - 1;
  else return;
  event.preventDefault();
  menuItems[nextIndex]?.focus();
};
