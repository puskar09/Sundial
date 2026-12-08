import { Undo2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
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

  return (
    <AnimatePresence>
      {action ? (
        <motion.div
          key={action.actionId}
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="glass-panel-elevated cui-undo-toast"
        >
          <span style={{ fontSize: '0.86rem', fontWeight: 550, flex: 1 }}>{action.label}</span>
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
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
