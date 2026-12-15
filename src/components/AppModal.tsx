import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

type AppModalProps = {
  open: boolean;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  showCloseButton?: boolean;
  closeDisabled?: boolean;
  className?: string;
};

export const AppModal = ({
  open,
  title,
  children,
  actions,
  onClose,
  showCloseButton = false,
  closeDisabled = false,
  className = '',
}: AppModalProps) => {
  const cardRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  onCloseRef.current = onClose;
  closeDisabledRef.current = closeDisabled;

  useEffect(() => {
    if (!open) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const card = cardRef.current;
    if (!card) return;

    const findInitialFocus = () => {
      const marked = card.querySelector<HTMLElement>(
        '[data-dialog-initial-focus]',
      );
      if (marked) return marked;
      const cancel = Array.from(
        card.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.trim() === 'Cancel');
      if (cancel) return cancel;
      return (
        card.querySelector<HTMLElement>(
          'input:not([disabled]), textarea:not([disabled]), [autofocus]',
        ) ||
        card.querySelector<HTMLElement>(
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ||
        card
      );
    };

    const frame = window.requestAnimationFrame(() =>
      findInitialFocus().focus(),
    );
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeDisabledRef.current) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        card.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        card.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown, true);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="app-dialog-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (!closeDisabled && event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={cardRef}
        className={`app-dialog-card app-dialog-card--modal${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="app-dialog-content">
          <div className="app-dialog-header">
            <h2 id={titleId} className="app-dialog-title">
              {title}
            </h2>
            {showCloseButton && (
              <button
                type="button"
                className="app-dialog-close"
                aria-label="Close dialog"
                title="Close dialog"
                disabled={closeDisabled}
                onClick={onClose}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          {children}
          {actions && <div className="app-dialog-actions">{actions}</div>}
        </div>
      </section>
    </div>
  );
};
