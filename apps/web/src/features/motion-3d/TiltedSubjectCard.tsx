import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
} from 'motion/react';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import {
  M3_SPRINGS,
  getLiveIndicatorVariants,
  getSlotMorphVariants,
  useEffectiveReducedMotion,
  type SlotStatus,
} from './springs';
import { usePointerGlow } from './usePointerGlow';
import './motion-3d.css';

export interface TiltedSubjectCardProps {
  id: string;
  subjectCode: string;
  subjectName: string;
  startTime: string;
  endTime: string;
  room: string;
  teacherName?: string;
  labBatch?: string;
  sessionType?: string;
  status: SlotStatus;
  overrideBadge?: string;
  overrideReason?: string;
  overrideNote?: string;
  accentToken?: string;
  isSelected?: boolean;
  onClick?: () => void;
  actionSlot?: ReactNode;
  className?: string;
  /** Optional: force the flat (no pointer tilt) presentation, e.g. for off-focus deck cards. */
  disableTilt?: boolean;
  /** Optional: override the tab stop (e.g. `-1` for roving focus inside the deck). */
  tabIndex?: number;
  /** Optional Stage V2: 180deg 3D Flip-to-Reveal state. */
  flipped?: boolean;
  /** Optional Stage V2: callback to toggle 3D flip. */
  onFlipToggle?: () => void;
  /** Optional Stage V2: content rendered on the back face of the card. */
  backContent?: ReactNode;
}

const MAX_TILT_DEG = 5.5;

const ACCENT_FALLBACK: Record<string, string> = {
  amber: 'oklch(0.7 0.14 75)',
  teal: 'oklch(0.6 0.09 195)',
  indigo: 'oklch(0.55 0.12 270)',
  rose: 'oklch(0.62 0.15 10)',
  emerald: 'oklch(0.62 0.13 155)',
  slate: 'oklch(0.58 0.02 250)',
  cobalt: 'oklch(0.54 0.15 255)',
  terracotta: 'oklch(0.62 0.11 40)',
  bronze: 'oklch(0.6 0.09 70)',
  moss: 'oklch(0.56 0.09 130)',
  ochre: 'oklch(0.68 0.12 85)',
  sage: 'oklch(0.66 0.06 150)',
};

/** Resolves an accent token name (`teal`) or a literal CSS colour into a CSS colour expression. */
export function resolveAccent(token?: string): string {
  const raw = (token ?? '').trim();
  if (!raw) return `var(--accent-slate, var(--subject-slate, ${ACCENT_FALLBACK.slate}))`;
  if (/^(var\(|#|oklch|rgb|hsl|color)/i.test(raw)) return raw;
  const name = raw.toLowerCase().replace(/^(accent|subject)[-_]/, '');
  const fallback = ACCENT_FALLBACK[name] ?? ACCENT_FALLBACK.slate;
  return `var(--accent-${name}, var(--subject-${name}, ${fallback}))`;
}

const STATUS_LABEL: Record<SlotStatus, string> = {
  upcoming: 'Upcoming',
  live: 'Live now',
  shifted: 'Shifted',
  cancelled: 'Cancelled',
  completed: 'Done',
};

function isFinePointerDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: fine)').matches;
}

export function TiltedSubjectCard({
  id,
  subjectCode,
  subjectName,
  startTime,
  endTime,
  room,
  teacherName,
  labBatch,
  sessionType,
  status,
  overrideBadge,
  overrideReason,
  overrideNote,
  accentToken,
  isSelected = false,
  onClick,
  actionSlot,
  className,
  disableTilt = false,
  tabIndex,
  flipped = false,
  onFlipToggle,
  backContent,
}: TiltedSubjectCardProps) {
  const reduced = useEffectiveReducedMotion();
  const hasBack = Boolean(backContent);
  const isFlipped = hasBack && flipped;
  const flat = reduced || disableTilt || isFlipped;

  // Cursor-reactive frosted glass sheen (writes --mx, --my, --glare-opacity directly to DOM; zero re-renders).
  const glow = usePointerGlow<HTMLDivElement>({ disabled: flat, reducedMotion: reduced });

  // Pointer position (0..1) and hover intensity live in motion values: no React re-render per frame.
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const hover = useMotionValue(0);
  const rotateX = useSpring(useTransform(py, [0, 1], [MAX_TILT_DEG, -MAX_TILT_DEG]), M3_SPRINGS.tilt);
  const rotateY = useSpring(useTransform(px, [0, 1], [-MAX_TILT_DEG, MAX_TILT_DEG]), M3_SPRINGS.tilt);
  const hoverSpring = useSpring(hover, M3_SPRINGS.tilt);
  const scale = useTransform(hoverSpring, [0, 1], [1, 1.01]);

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    glow.onPointerMove(event);
    if (flat || event.pointerType === 'touch' || !isFinePointerDevice()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    px.set(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
    py.set(Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)));
    hover.set(1);
  };

  const resetTilt = () => {
    glow.onPointerLeave();
    px.set(0.5);
    py.set(0.5);
    hover.set(0);
  };

  const primaryAction = onClick ?? (hasBack ? onFlipToggle : undefined);
  const interactive = typeof primaryAction === 'function';

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!primaryAction || event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      primaryAction();
    }
  };

  const badgeText = overrideBadge ?? (status === 'shifted' ? 'Shifted' : undefined);
  const reasonText = overrideReason ?? overrideBadge;
  const style = { '--m3d-accent': resolveAccent(accentToken) } as CSSProperties;
  const timeRange = `${startTime}\u2013${endTime}`;
  const ariaLabel = `${subjectCode} ${subjectName}, ${timeRange}, room ${room}, ${STATUS_LABEL[status]}${
    status === 'cancelled' && reasonText ? `: ${reasonText}` : ''
  }`;

  const frontFace = (
    <motion.article
      data-card-id={id}
      data-status={status}
      data-selected={isSelected ? 'true' : 'false'}
      data-interactive={interactive ? 'true' : 'false'}
      className={['m3d-card', hasBack ? 'm3d-flip-face m3d-flip-face--front' : '', className]
        .filter(Boolean)
        .join(' ')}
      style={{
        ...style,
        rotateX: flat ? 0 : rotateX,
        rotateY: flat ? 0 : rotateY,
        scale: flat ? 1 : scale,
      }}
      variants={getSlotMorphVariants(reduced)}
      initial={false}
      animate={status}
      tabIndex={isFlipped ? -1 : tabIndex ?? (interactive ? 0 : undefined)}
      role={interactive && !actionSlot && !onFlipToggle ? 'button' : undefined}
      aria-label={ariaLabel}
      aria-current={status === 'live' ? 'time' : undefined}
      aria-hidden={isFlipped ? true : undefined}
      onClick={interactive && !isFlipped ? primaryAction : undefined}
      onKeyDown={handleKeyDown}
    >
      <header className="m3d-card__head">
        <span className="m3d-card__code">{subjectCode}</span>
        <span className="m3d-card__chips">
          {labBatch && labBatch !== 'ALL' ? <span className="m3d-chip m3d-chip--batch">{labBatch}</span> : null}
          {sessionType && sessionType.toLowerCase() !== 'lecture' ? (
            <span className="m3d-chip m3d-chip--quiet">{sessionType}</span>
          ) : null}
          {status === 'live' ? (
            <span className="m3d-chip m3d-chip--live">
              <span className="m3d-live-dot" aria-hidden>
                <motion.span className="m3d-live-dot__halo" variants={getLiveIndicatorVariants(reduced)} />
              </span>
              Live
            </span>
          ) : null}
          {status === 'completed' ? <span className="m3d-chip m3d-chip--quiet">Done</span> : null}
          {hasBack && onFlipToggle ? (
            <button
              type="button"
              className="m3d-flip-btn"
              onClick={(event) => {
                event.stopPropagation();
                onFlipToggle();
              }}
              aria-label={`Flip ${subjectCode} for details`}
              aria-pressed={isFlipped}
            >
              <span aria-hidden>{'\u21bb'}</span>
              <span>Flip</span>
            </button>
          ) : null}
        </span>
      </header>

      <h3 className="m3d-card__title">{subjectName}</h3>

      {status === 'shifted' && badgeText ? (
        <p className="m3d-card__override">
          <span className="m3d-chip m3d-chip--shifted">{badgeText}</span>
        </p>
      ) : null}
      {status !== 'shifted' && status !== 'cancelled' && overrideBadge ? (
        <p className="m3d-card__override">
          <span className="m3d-chip m3d-chip--shifted">{overrideBadge}</span>
        </p>
      ) : null}

      <dl className="m3d-card__meta">
        <div>
          <dt className="m3d-sr">Time</dt>
          <dd className="m3d-mono">{timeRange}</dd>
        </div>
        <div>
          <dt className="m3d-sr">Room</dt>
          <dd className="m3d-mono">{room}</dd>
        </div>
        {teacherName ? (
          <div className="m3d-card__teacher">
            <dt className="m3d-sr">Teacher</dt>
            <dd>{teacherName}</dd>
          </div>
        ) : null}
      </dl>

      {status === 'cancelled' ? (
        <p className="m3d-card__reason">
          <span className="m3d-chip m3d-chip--cancelled">{reasonText ?? 'Cancelled'}</span>
        </p>
      ) : null}
      {overrideNote ? <p className="m3d-card__note">{overrideNote}</p> : null}

      {actionSlot ? (
        <div
          className="m3d-card__actions"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {actionSlot}
        </div>
      ) : null}
    </motion.article>
  );

  if (!hasBack) {
    return (
      <div
        ref={glow.ref}
        className="m3d-card-scene"
        onPointerMove={handlePointerMove}
        onPointerLeave={resetTilt}
        onPointerCancel={resetTilt}
      >
        {frontFace}
      </div>
    );
  }

  return (
    <div
      ref={glow.ref}
      className="m3d-card-scene m3d-card-scene--flip"
      data-flipped={isFlipped ? 'true' : 'false'}
      data-reduced-flip={reduced ? 'true' : 'false'}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      onPointerCancel={resetTilt}
    >
      {reduced ? (
        <div className="m3d-flip-crossfade">
          <motion.div
            className="m3d-flip-layer"
            initial={false}
            animate={{ opacity: isFlipped ? 0 : 1 }}
            transition={{ duration: 0.12 }}
            style={{ pointerEvents: isFlipped ? 'none' : 'auto' }}
            aria-hidden={isFlipped || undefined}
          >
            {frontFace}
          </motion.div>
          <motion.div
            className="m3d-flip-layer m3d-flip-layer--back"
            initial={false}
            animate={{ opacity: isFlipped ? 1 : 0 }}
            transition={{ duration: 0.12 }}
            style={{ pointerEvents: isFlipped ? 'auto' : 'none' }}
            aria-hidden={!isFlipped || undefined}
          >
            <div className={['m3d-card m3d-card--back', className].filter(Boolean).join(' ')} style={style}>
              <header className="m3d-card__head">
                <span className="m3d-card__code">{subjectCode}</span>
                {onFlipToggle ? (
                  <button
                    type="button"
                    className="m3d-flip-btn"
                    onClick={(event) => {
                      event.stopPropagation();
                      onFlipToggle();
                    }}
                    aria-label={`Return to ${subjectCode} front`}
                  >
                    <span aria-hidden>{'\u2190'}</span>
                    <span>Back</span>
                  </button>
                ) : null}
              </header>
              <div className="m3d-card__back-body">{backContent}</div>
            </div>
          </motion.div>
        </div>
      ) : (
        <motion.div
          className="m3d-flip-plate"
          initial={false}
          animate={{ rotateY: isFlipped ? 180 : 0 }}
          transition={M3_SPRINGS.flip}
        >
          <div className="m3d-flip-side m3d-flip-side--front" style={{ pointerEvents: isFlipped ? 'none' : 'auto' }}>
            {frontFace}
          </div>
          <div
            className="m3d-flip-side m3d-flip-side--back"
            style={{ pointerEvents: isFlipped ? 'auto' : 'none' }}
            aria-hidden={!isFlipped || undefined}
          >
            <div className={['m3d-card m3d-card--back', className].filter(Boolean).join(' ')} style={style}>
              <header className="m3d-card__head">
                <span className="m3d-card__code">{subjectCode}</span>
                {onFlipToggle ? (
                  <button
                    type="button"
                    className="m3d-flip-btn"
                    onClick={(event) => {
                      event.stopPropagation();
                      onFlipToggle();
                    }}
                    aria-label={`Return to ${subjectCode} front`}
                  >
                    <span aria-hidden>{'\u2190'}</span>
                    <span>Back</span>
                  </button>
                ) : null}
              </header>
              <div className="m3d-card__back-body">{backContent}</div>
            </div>
          </div>
        </motion.div>
      )}
    </div>
  );
}
