'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DIALOG_EVENT_NAME,
  resolveInPageConfirm,
  type InPageDialogRequest,
  showInPageAlert,
} from '@/utils/inPageDialog';

export const InPageDialogHost = () => {
  const [dialogs, setDialogs] = useState<InPageDialogRequest[]>([]);
  const dialog = dialogs[0] || null;
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDialog = (event: Event) => {
      const custom = event as CustomEvent<InPageDialogRequest>;
      if (!custom?.detail) return;
      setDialogs((previous) => [...previous, custom.detail]);
    };

    const originalAlert = window.alert;
    window.alert = (message?: unknown) => {
      showInPageAlert(String(message ?? ''));
    };

    window.addEventListener(DIALOG_EVENT_NAME, onDialog as EventListener);

    return () => {
      window.removeEventListener(DIALOG_EVENT_NAME, onDialog as EventListener);
      window.alert = originalAlert;
    };
  }, []);

  const isConfirm = useMemo(() => dialog?.kind === 'confirm', [dialog]);

  useEffect(() => {
    if (!dialog) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      const card = cardRef.current;
      if (!card) return;
      const cancel = Array.from(
        card.querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.textContent?.trim() === 'Cancel');
      (cancel ||
        card.querySelector<HTMLButtonElement>('button:not([disabled])') ||
        card
      ).focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (isConfirm) {
          if (dialog?.id) resolveInPageConfirm(dialog.id, false);
          setDialogs((previous) => previous.slice(1));
        } else {
          setDialogs((previous) => previous.slice(1));
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const card = cardRef.current;
      if (!card) return;
      const focusable = Array.from(
        card.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (!focusable.length) {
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
  }, [dialog, isConfirm]);

  const closeAlert = () => {
    setDialogs((previous) => previous.slice(1));
  };

  const closeConfirm = (accepted: boolean) => {
    if (dialog?.id) {
      resolveInPageConfirm(dialog.id, accepted);
    }
    setDialogs((previous) => previous.slice(1));
  };

  if (!dialog) return null;

  return (
    <div
      role="presentation"
      className="app-dialog-overlay"
      onClick={() => {
        if (isConfirm) {
          closeConfirm(false);
          return;
        }
        closeAlert();
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={dialog.title}
        className="app-dialog-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="app-dialog-content">
          <h2 className="app-dialog-title">{dialog.title}</h2>
          <p className="app-dialog-message">{dialog.message}</p>
          <div className="app-dialog-actions">
            {isConfirm ? (
              <>
                <button
                  type="button"
                  className="app-primary-button"
                  onClick={() => closeConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="app-primary-button"
                  onClick={() => closeConfirm(true)}
                >
                  {dialog.confirmLabel || 'Confirm'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="app-primary-button"
                onClick={closeAlert}
              >
                OK
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
