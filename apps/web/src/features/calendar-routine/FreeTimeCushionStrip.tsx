import { CalendarOff, Clock, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { FreeCushionGap } from '@smart-timetable/shared';
import { api } from '../../lib/api';
import {
  errorMessage,
  minutesOf,
  type RoutineCushionApiResponse,
} from '../../lib/types';
import './calendar.css';

export interface FreeTimeCushionStripProps {
  date: string;
  sectionId?: string | null;
  /** Pass pre-fetched cushion data to share one request, or omit to auto-fetch `api.routineCushion`. */
  cushion?: RoutineCushionApiResponse | null;
  loading?: boolean;
  error?: string | null;
  isToday?: boolean;
  refreshNonce?: number;
  onFillCushion?: (gap: FreeCushionGap) => void;
}

const DAY_START_MIN = 8 * 60; // 08:00
const DAY_END_MIN = 18 * 60; // 18:00
const DAY_SPAN_MIN = DAY_END_MIN - DAY_START_MIN; // 600 mins

interface TimelineSegment {
  key: string;
  kind: 'class' | 'personal' | 'free';
  startMin: number;
  endMin: number;
  startTime: string;
  endTime: string;
  label: string;
  gap?: FreeCushionGap;
}

function clampMin(m: number): number {
  return Math.min(DAY_END_MIN, Math.max(DAY_START_MIN, m));
}

function formatMinHHMM(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDurationCompact(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function formatCushionContext(gap: FreeCushionGap): string {
  if (gap.before_label && gap.after_label) {
    return `after ${gap.before_label} · before ${gap.after_label}`;
  }
  if (gap.before_label) {
    return `after ${gap.before_label}`;
  }
  if (gap.after_label) {
    return `before ${gap.after_label}`;
  }
  return 'open campus day window';
}

function buildTimelineSegments(cushion: RoutineCushionApiResponse): TimelineSegment[] {
  const points = new Set<number>([DAY_START_MIN, DAY_END_MIN]);

  for (const b of cushion.busy_blocks) {
    const s = clampMin(minutesOf(b.start_time));
    const e = clampMin(minutesOf(b.end_time));
    if (s < e) {
      points.add(s);
      points.add(e);
    }
  }

  for (const g of cushion.free_cushions) {
    const s = clampMin(minutesOf(g.start_time));
    const e = clampMin(minutesOf(g.end_time));
    if (s < e) {
      points.add(s);
      points.add(e);
    }
  }

  const sorted = [...points].sort((a, b) => a - b);
  const raw: TimelineSegment[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const startMin = sorted[i]!;
    const endMin = sorted[i + 1]!;
    if (startMin >= endMin) continue;
    const mid = (startMin + endMin) / 2;

    const busyMatches = cushion.busy_blocks.filter((b) => {
      const s = minutesOf(b.start_time);
      const e = minutesOf(b.end_time);
      return mid >= s && mid <= e;
    });

    if (busyMatches.length > 0) {
      const personalMatch = busyMatches.find((b) => b.source === 'personal_routine');
      const kind: 'class' | 'personal' = personalMatch ? 'personal' : 'class';
      const labels = Array.from(new Set(busyMatches.map((b) => b.label)));
      raw.push({
        key: `${kind}-${startMin}-${endMin}`,
        kind,
        startMin,
        endMin,
        startTime: formatMinHHMM(startMin),
        endTime: formatMinHHMM(endMin),
        label: labels.join(' · '),
      });
      continue;
    }

    const gap = cushion.free_cushions.find((g) => {
      const s = minutesOf(g.start_time);
      const e = minutesOf(g.end_time);
      return mid >= s && mid <= e;
    });

    raw.push({
      key: `free-${startMin}-${endMin}`,
      kind: 'free',
      startMin,
      endMin,
      startTime: gap?.start_time ?? formatMinHHMM(startMin),
      endTime: gap?.end_time ?? formatMinHHMM(endMin),
      label: gap ? `${formatDurationCompact(gap.duration_minutes)} free` : 'Free cushion',
      gap,
    });
  }

  // Merge adjacent segments of the same kind & identity
  const merged: TimelineSegment[] = [];
  for (const seg of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.kind === seg.kind &&
      prev.label === seg.label &&
      prev.gap?.start_time === seg.gap?.start_time
    ) {
      prev.endMin = seg.endMin;
      prev.endTime = seg.endTime;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

export function FreeTimeCushionStrip({
  date,
  sectionId,
  cushion: controlledCushion,
  loading: controlledLoading,
  error: controlledError,
  isToday = true,
  refreshNonce = 0,
  onFillCushion,
}: FreeTimeCushionStripProps) {
  const isControlled = controlledCushion !== undefined;
  const [fetchedCushion, setFetchedCushion] = useState<RoutineCushionApiResponse | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedGapKey, setSelectedGapKey] = useState<string | null>(null);

  useEffect(() => {
    if (isControlled) return;
    if (!sectionId) {
      setFetchedCushion(null);
      return;
    }
    let cancelled = false;
    setFetching(true);
    setFetchError(null);
    api
      .routineCushion({ date, section_id: sectionId })
      .then((res) => {
        if (!cancelled) setFetchedCushion(res);
      })
      .catch((err) => {
        if (!cancelled) setFetchError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setFetching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isControlled, date, sectionId, refreshNonce]);

  const cushion = isControlled ? controlledCushion : fetchedCushion;
  const loading = isControlled ? Boolean(controlledLoading) : fetching;
  const error = isControlled ? controlledError : fetchError;

  const segments = useMemo(() => (cushion ? buildTimelineSegments(cushion) : []), [cushion]);

  useEffect(() => {
    setSelectedGapKey(null);
  }, [date, sectionId]);

  if (error) {
    return (
      <section className="cal-glass-panel" aria-label="Free-Time Cushion">
        <p role="alert" style={{ fontSize: '0.88rem', color: 'var(--cancelled-ink)' }}>
          Could not compute free-time cushions: {error}
        </p>
      </section>
    );
  }

  if (loading && !cushion) {
    return (
      <section className="cal-glass-panel" aria-label="Free-Time Cushion">
        <p className="mono" style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
          Calculating free-time cushions for {date}…
        </p>
      </section>
    );
  }

  if (!cushion) {
    return (
      <section className="cal-glass-panel" aria-label="Free-Time Cushion">
        <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
          Select a section to visualize your 08:00–18:00 Shovel-style free-time cushions.
        </p>
      </section>
    );
  }

  const totalLabel = `${formatDurationCompact(cushion.total_free_minutes)} free cushion ${isToday ? 'today' : `on ${date}`}`;

  return (
    <section className="cal-glass-panel" aria-label="Shovel-Style Free-Time Cushion">
      <div className="cal-cushion-head">
        <div style={{ display: 'grid', gap: '0.2rem' }}>
          <p className="eyebrow">Shovel-Style Free-Time Cushion</p>
          <h3 style={{ fontSize: '1.12rem', fontWeight: 700, color: 'var(--ink)' }}>
            08:00 – 18:00 Focus & Buffer Timeline
          </h3>
        </div>

        <span className="cal-cushion-summary-pill cal-tnum" data-testid="cushion-summary-pill">
          <Sparkles size={15} aria-hidden />
          {totalLabel}
        </span>
      </div>

      {cushion.is_holiday ? (
        <div className="cal-holiday-banner" role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
            <CalendarOff size={16} aria-hidden />
            <strong>Holiday: {cushion.holiday_titles.join(', ')}</strong>
            <span>· Classes paused & attendance auto-excluded.</span>
          </div>
          <span className="badge badge-shifted">Alarms Paused</span>
        </div>
      ) : null}

      <div className="cal-timeline-wrap">
        <div
          className="cal-timeline-bar"
          role="group"
          aria-label="Proportional schedule bar from 08:00 to 18:00"
        >
          {segments.map((seg) => {
            const widthPct = ((seg.endMin - seg.startMin) / DAY_SPAN_MIN) * 100;
            const gapKey = seg.gap ? `${seg.gap.start_time}-${seg.gap.end_time}` : null;
            const isSelected = Boolean(gapKey && selectedGapKey === gapKey);
            const titleText = `${seg.startTime}–${seg.endTime} · ${seg.label}`;

            if (seg.kind === 'free' && seg.gap) {
              const gap = seg.gap;
              return (
                <button
                  key={seg.key}
                  type="button"
                  className="cal-seg cal-seg--free"
                  data-selected={isSelected}
                  style={{ width: `${widthPct}%` }}
                  title={`${titleText} — click to fill with Personal Routine`}
                  aria-label={`${formatDurationCompact(gap.duration_minutes)} free cushion from ${gap.start_time} to ${gap.end_time}, ${formatCushionContext(gap)}`}
                  onClick={() => {
                    setSelectedGapKey(gapKey);
                    onFillCushion?.(gap);
                  }}
                >
                  {widthPct >= 11 ? (
                    <span className="cal-seg__text cal-tnum">
                      {formatDurationCompact(gap.duration_minutes)}
                    </span>
                  ) : null}
                </button>
              );
            }

            return (
              <div
                key={seg.key}
                className={`cal-seg ${seg.kind === 'personal' ? 'cal-seg--personal' : 'cal-seg--class'}`}
                style={{ width: `${widthPct}%` }}
                title={titleText}
              >
                {widthPct >= 10 ? <span className="cal-seg__text">{seg.label}</span> : null}
              </div>
            );
          })}
        </div>

        <div className="cal-timeline-ticks" aria-hidden>
          <span>08:00</span>
          <span>10:00</span>
          <span>12:00</span>
          <span>14:00</span>
          <span>16:00</span>
          <span>18:00</span>
        </div>
      </div>

      <div className="cal-legend">
        <span className="cal-legend-item">
          <span className="cal-legend-swatch cal-legend-swatch--class" aria-hidden />
          Busy Class
        </span>
        <span className="cal-legend-item">
          <span className="cal-legend-swatch cal-legend-swatch--personal" aria-hidden />
          Private Personal Routine
        </span>
        <span className="cal-legend-item">
          <span className="cal-legend-swatch cal-legend-swatch--free" aria-hidden />
          Open Free Cushion (1-tap fill)
        </span>
      </div>

      {cushion.free_cushions.length === 0 ? (
        <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
          No open free cushions remain between 08:00 and 18:00 on this date.
        </p>
      ) : (
        <div className="cal-cushion-list">
          {cushion.free_cushions.map((gap) => {
            const gapKey = `${gap.start_time}-${gap.end_time}`;
            const isSelected = selectedGapKey === gapKey;
            return (
              <div
                key={gapKey}
                className="cal-cushion-row"
                data-selected={isSelected}
              >
                <div className="cal-cushion-info">
                  <div className="cal-cushion-primary cal-tnum">
                    <Clock
                      size={13}
                      aria-hidden
                      style={{ display: 'inline', verticalAlign: '-2px', marginRight: '0.4rem' }}
                    />
                    {formatDurationCompact(gap.duration_minutes)} free · {gap.start_time}–{gap.end_time} ·{' '}
                    <span style={{ fontWeight: 500, color: 'var(--ink-muted)' }}>
                      {formatCushionContext(gap)}
                    </span>
                  </div>
                </div>

                {onFillCushion ? (
                  <button
                    type="button"
                    className="cal-fill-btn"
                    onClick={() => {
                      setSelectedGapKey(gapKey);
                      onFillCushion(gap);
                    }}
                  >
                    <Sparkles size={14} aria-hidden />
                    + Fill with Personal Study / Routine
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
