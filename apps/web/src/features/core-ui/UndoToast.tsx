import { Undo2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UndoableAction } from '../../lib/types';

export interface UndoToastProps {
  action: UndoableAction | null;
  onUndo: (actionId: string) => Promise<void>;
  onDismiss: () => void;
}

const TTL_MS = 8000;

export function UndoToast({ action, onUndo, onDismiss }: UndoToastProps) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!action) return undefined;
    setBusy(false);
    const id = window.setTimeout(onDismiss, TTL_MS);
    return () => window.clearTimeout(id);
  }, [action, onDismiss]);

  if (!action) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="card"
      style={{
        position: 'fixed',
        bottom: '1.25rem',
        right: '1.25rem',
        zIndex: 80,
        padding: '0.65rem 0.85rem',
        display: 'flex',
        alignItems: 'center',
        gap: '0.75rem',
        boxShadow: 'var(--shadow-lifted)',
        borderColor: 'var(--line-strong)',
        maxWidth: 'min(26rem, calc(100vw - 2rem))',
      }}
    >
      <span style={{ fontSize: '0.86rem', fontWeight: 550 }}>{action.label}</span>
      <button
        type="button"
        disabled={busy}
        className="btn btn-sm btn-primary"
        onClick={async () => {
          setBusy(true);
          try {
            await onUndo(action.actionId);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Undo2 size={13} aria-hidden />
        {busy ? 'Undoing…' : 'Undo'}
      </button>
      <button
        type="button"
        className="btn btn-quiet btn-icon btn-sm"
        onClick={onDismiss}
        aria-label="Dismiss"
      >
        <X size={14} />
      </button>
    </div>
  );
}
