import { useMemo, useState, type ReactNode } from 'react';
import { OVERRIDE_TYPE_LABELS, apiRequest, errorMessage, formatClock, reasonLabel } from './api';
import type { LiveStreamStatus } from './useSectionLiveStream';
import { Spinner, useRoStyles } from './ui';

export interface LiveChangeOverrideItem {
  id: string;
  slot_id: string | null;
  target_date: string;
  override_type: string;
  reason_code: string;
  custom_note: string | null;
  new_room: string | null;
  new_start_time: string | null;
  verification_state: string;
  created_by_role: string;
  created_at: string;
}

export interface LiveChangeFeedProps {
  overrides: LiveChangeOverrideItem[];
  slotLabelMap: Record<string, string>;
  liveStatus: LiveStreamStatus;
  actorRole: 'teacher' | 'cr' | 'admin' | 'student';
  token: string;
  onRefresh: () => void;
}

const STREAM_BADGE: Record<LiveStreamStatus, { label: string; tone: string; pulse: boolean }> = {
  live: { label: 'Live Stream', tone: 'ro-badge--ok', pulse: true },
  connecting: { label: 'Connecting…', tone: 'ro-badge--info', pulse: true },
  reconnecting: { label: 'Reconnecting…', tone: 'ro-badge--amber', pulse: true },
  idle: { label: 'Stream Idle', tone: '', pulse: false },
};

function verificationBadge(state: string, creatorRole: string): { label: string; tone: string } {
  if (state === 'pending_teacher_ack') {
    return {
      label: creatorRole === 'cr' ? 'Posted by CR · Pending Teacher Ack' : 'Pending Teacher Ack',
      tone: 'ro-badge--amber',
    };
  }
  if (state === 'teacher_verified') {
    return { label: 'Teacher Verified ✓', tone: 'ro-badge--ok' };
  }
  if (state === 'admin_verified') {
    return { label: 'Admin Verified ✓', tone: 'ro-badge--ok' };
  }
  if (state === 'reverted') {
    return { label: 'Reverted', tone: 'ro-badge--bad' };
  }
  return { label: state.replace(/_/g, ' '), tone: '' };
}

function typeBadgeTone(overrideType: string): string {
  if (overrideType === 'cancelled') return 'ro-badge--bad';
  if (overrideType === 'delayed' || overrideType === 'room_shifted') return 'ro-badge--amber';
  return 'ro-badge--info';
}

export function LiveChangeFeed(props: LiveChangeFeedProps): ReactNode {
  const { overrides, slotLabelMap, liveStatus, actorRole, token, onRefresh } = props;
  useRoStyles();

  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  const canModerate = actorRole === 'teacher' || actorRole === 'admin';

  const sorted = useMemo(
    () => [...overrides].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [overrides],
  );

  const activeCount = useMemo(
    () => sorted.filter((o) => o.verification_state !== 'reverted').length,
    [sorted],
  );

  async function revertOverride(id: string): Promise<void> {
    setBusyId(id);
    setErrorById((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      await apiRequest(`/api/overrides/${encodeURIComponent(id)}/revert`, {
        method: 'PATCH',
        token,
      });
      onRefresh();
    } catch (err) {
      setErrorById((prev) => ({ ...prev, [id]: errorMessage(err) }));
    } finally {
      setBusyId(null);
    }
  }

  const streamMeta = STREAM_BADGE[liveStatus];

  return (
    <section className="ro-scope" aria-label="Today's live schedule changes">
      <div className="ro-feed">
        <div className="ro-feed-head">
          <div className="ro-row">
            <h3 className="ro-feed-title ro-display">Today’s Live Changes</h3>
            <span className="ro-badge ro-num">{activeCount} active</span>
          </div>

          <div className="ro-row">
            <span className={`ro-badge ${streamMeta.tone}`} role="status" aria-live="polite">
              <span className={`ro-dot ${streamMeta.pulse ? 'ro-dot--pulse' : ''}`} />
              {streamMeta.label}
            </span>
            <button
              type="button"
              className="ro-btn ro-btn--ghost ro-btn--sm"
              onClick={onRefresh}
              aria-label="Refresh live changes"
            >
              Refresh
            </button>
          </div>
        </div>

        {sorted.length === 0 ? (
          <div className="ro-empty">
            No live changes posted for this day — classes are running as scheduled.
          </div>
        ) : (
          sorted.map((item) => {
            const slotLabel = (item.slot_id && slotLabelMap[item.slot_id]) || 'Section update';
            const badge = verificationBadge(item.verification_state, item.created_by_role);
            const isReverted = item.verification_state === 'reverted';
            const isPending = item.verification_state === 'pending_teacher_ack';
            const typeLabel = OVERRIDE_TYPE_LABELS[item.override_type] ?? item.override_type;
            const isBusy = busyId === item.id;
            const itemError = errorById[item.id];

            return (
              <article
                key={item.id}
                className={`ro-item ${isPending ? 'ro-item--pending' : ''} ${isReverted ? 'ro-item--reverted' : ''}`}
              >
                <div className="ro-item-main">
                  <div className="ro-item-meta">
                    <span className="ro-item-title">{slotLabel}</span>
                    <span className={`ro-badge ${typeBadgeTone(item.override_type)}`}>{typeLabel}</span>
                    <span className="ro-badge">{reasonLabel(item.reason_code)}</span>
                    <span className={`ro-badge ${badge.tone}`}>{badge.label}</span>
                  </div>

                  {item.new_start_time || item.new_room ? (
                    <div className="ro-item-meta" style={{ fontSize: 13 }}>
                      {item.new_start_time ? (
                        <span className="ro-badge ro-badge--info ro-num">Shifted to {item.new_start_time}</span>
                      ) : null}
                      {item.new_room ? <span className="ro-badge ro-badge--info">Room {item.new_room}</span> : null}
                    </div>
                  ) : null}

                  {item.custom_note ? <p className="ro-item-note">“{item.custom_note}”</p> : null}

                  <div className="ro-muted ro-mono" style={{ fontSize: 12 }}>
                    {item.target_date} · {formatClock(item.created_at)} · {item.created_by_role.toUpperCase()}
                  </div>

                  {itemError ? (
                    <div className="ro-alert ro-alert--bad" role="alert">
                      {itemError}
                    </div>
                  ) : null}
                </div>

                {canModerate && !isReverted ? (
                  <div className="ro-item-actions">
                    <button
                      type="button"
                      className="ro-btn ro-btn--danger ro-btn--sm"
                      disabled={Boolean(busyId)}
                      onClick={() => void revertOverride(item.id)}
                    >
                      {isBusy ? <Spinner /> : null}
                      {isBusy ? 'Reverting…' : 'Revert'}
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
