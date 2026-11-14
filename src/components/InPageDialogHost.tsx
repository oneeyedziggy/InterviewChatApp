'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  DIALOG_EVENT_NAME,
  resolveInPageConfirm,
  type InPageDialogRequest,
  showInPageAlert,
} from '@/utils/inPageDialog';

export const InPageDialogHost = () => {
  const [dialogs, setDialogs] = useState<InPageDialogRequest[]>([]);
  const dialog = dialogs[0] || null;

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
