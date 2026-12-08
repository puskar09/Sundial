import { useMemo, useState, type ReactNode } from 'react';
import { OVERRIDE_TYPE_LABELS, apiRequest, errorMessage, formatClock, reasonLabel } from './api';
import { Spinner, useRoStyles } from './ui';

export interface PendingCrOverrideItem {
  id: string;
  slot_id: string | null;
  override_type: string;
  reason_code: string;
  custom_note: string | null;
  new_room: string | null;
  new_start_time: string | null;
  verification_state: string;
  created_by_role: string;
  created_at: string;
}

export interface PendingCrQueueBannerProps {
  overrides: PendingCrOverrideItem[];
  slotLabelMap: Record<string, string>;
  actorRole: 'teacher' | 'cr' | 'admin' | 'student';
  token: string;
  onResolved: (actionId?: string) => void;
}

export function PendingCrQueueBanner(props: PendingCrQueueBannerProps): ReactNode {
  const { overrides, slotLabelMap, actorRole, token, onResolved } = props;
  useRoStyles();

  const [busyId, setBusyId] = useState<{ id: string; action: 'verify' | 'revert' } | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  const pending = useMemo(
    () =>
      overrides
        .filter((o) => o.verification_state === 'pending_teacher_ack')
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [overrides],
  );

  if ((actorRole !== 'teacher' && actorRole !== 'admin') || pending.length === 0) {
    return null;
  }

  async function resolve(id: string, action: 'verify' | 'revert'): Promise<void> {
    setBusyId({ id, action });
    setErrorById((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await apiRequest<{ override: { id: string }; action_id?: string }>(
        `/api/overrides/${encodeURIComponent(id)}/${action}`,
        {
          method: 'PATCH',
          token,
        },
      );
      onResolved(res.action_id);
    } catch (err) {
      setErrorById((prev) => ({ ...prev, [id]: errorMessage(err) }));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="ro-scope" aria-label="Pending CR updates awaiting teacher acknowledgement">
      <div className="ro-banner" role="region">
        <div className="ro-spread">
          <div className="ro-row">
            <span className="ro-badge ro-badge--amber ro-num">
              <span className="ro-dot ro-dot--pulse" />
              {pending.length} Pending Teacher Ack
            </span>
            <strong>CR Bridge Queue</strong>
          </div>
          <span style={{ fontSize: 12 }}>
            Verify to lock officially (and apply attendance exclusion on cancellations), or revert immediately.
          </span>
        </div>

        {pending.map((item) => {
          const slotLabel = (item.slot_id && slotLabelMap[item.slot_id]) || 'Section update';
          const isBusy = busyId?.id === item.id;
          const isVerifying = isBusy && busyId?.action === 'verify';
          const isReverting = isBusy && busyId?.action === 'revert';
          const itemError = errorById[item.id];
          const typeLabel = OVERRIDE_TYPE_LABELS[item.override_type] ?? item.override_type;

          return (
            <div key={item.id} className="ro-item ro-item--pending">
              <div className="ro-item-main">
                <div className="ro-item-meta">
                  <span className="ro-item-title">{slotLabel}</span>
                  <span className="ro-badge ro-badge--amber">{typeLabel}</span>
                  <span className="ro-badge">{reasonLabel(item.reason_code)}</span>
                  <span className="ro-muted ro-mono" style={{ fontSize: 12 }}>
                    by {item.created_by_role.toUpperCase()} · {formatClock(item.created_at)}
                  </span>
                </div>

                {item.new_start_time || item.new_room ? (
                  <div className="ro-item-meta" style={{ fontSize: 13 }}>
                    {item.new_start_time ? (
                      <span className="ro-badge ro-badge--info ro-num">New time {item.new_start_time}</span>
                    ) : null}
                    {item.new_room ? <span className="ro-badge ro-badge--info">New room {item.new_room}</span> : null}
                  </div>
                ) : null}

                {item.custom_note ? <p className="ro-item-note">“{item.custom_note}”</p> : null}

                {itemError ? (
                  <div className="ro-alert ro-alert--bad" role="alert">
                    {itemError}
                  </div>
                ) : null}
              </div>

              <div className="ro-item-actions">
                <button
                  type="button"
                  className="ro-btn ro-btn--ok ro-btn--sm"
                  disabled={Boolean(busyId)}
                  onClick={() => void resolve(item.id, 'verify')}
                >
                  {isVerifying ? <Spinner /> : <span aria-hidden="true">✓</span>}
                  {isVerifying ? 'Verifying…' : 'Verify & Lock'}
                </button>
                <button
                  type="button"
                  className="ro-btn ro-btn--danger ro-btn--sm"
                  disabled={Boolean(busyId)}
                  onClick={() => void resolve(item.id, 'revert')}
                >
                  {isReverting ? <Spinner /> : null}
                  {isReverting ? 'Reverting…' : 'Revert'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
