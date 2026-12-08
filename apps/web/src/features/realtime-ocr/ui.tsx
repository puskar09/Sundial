import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/* ────────────────────────────────────────────────────────────────────────────────────────────
 * Tactile Modern Studio — scoped tokens + primitives for the realtime-ocr feature.
 * Warm archival paper (light) / anodized warm charcoal (dark). OKLCH only, no neon, no
 * `transition: all`, explicit property lists, tabular-nums on every clock/number.
 * ──────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Tokens bridge to the app's design system (tokens.css) when present, with OKLCH fallbacks so the
 * feature still renders correctly in isolation. Dark mode flows from the app's `html[data-theme="dark"]`.
 */
function tokens(t: 'light' | 'dark'): string {
  const d = t === 'dark';
  const f = (light: string, dark: string) => (d ? dark : light);
  return `
  --ro-bg: var(--paper, ${f('oklch(0.962 0.013 85)', 'oklch(0.215 0.012 60)')});
  --ro-surface: var(--surface, ${f('oklch(0.985 0.008 85)', 'oklch(0.26 0.013 60)')});
  --ro-surface-2: var(--surface-sunk, ${f('oklch(0.932 0.015 82)', 'oklch(0.30 0.014 60)')});
  --ro-ink: var(--ink, ${f('oklch(0.245 0.022 60)', 'oklch(0.94 0.012 85)')});
  --ro-ink-2: var(--ink-muted, ${f('oklch(0.47 0.022 65)', 'oklch(0.74 0.016 80)')});
  --ro-ink-3: var(--ink-faint, ${f('oklch(0.6 0.02 70)', 'oklch(0.60 0.016 75)')});
  --ro-line: var(--line, ${f('oklch(0.865 0.018 80)', 'oklch(0.38 0.014 62)')});
  --ro-line-strong: var(--line-strong, ${f('oklch(0.74 0.022 75)', 'oklch(0.48 0.016 62)')});
  --ro-accent: var(--brand, ${f('oklch(0.47 0.105 48)', 'oklch(0.78 0.12 70)')});
  --ro-accent-strong: var(--brand-hover, ${f('oklch(0.42 0.105 48)', 'oklch(0.84 0.12 72)')});
  --ro-accent-ink: var(--ink-on-brand, ${f('oklch(0.985 0.01 85)', 'oklch(0.22 0.03 60)')});
  --ro-amber-bg: var(--shifted-soft, ${f('oklch(0.93 0.06 82)', 'oklch(0.34 0.065 80)')});
  --ro-amber-line: var(--shifted, ${f('oklch(0.66 0.14 72)', 'oklch(0.56 0.10 80)')});
  --ro-amber-ink: var(--shifted-ink, ${f('oklch(0.4 0.09 65)', 'oklch(0.90 0.09 88)')});
  --ro-ok-bg: var(--live-soft, ${f('oklch(0.93 0.045 155)', 'oklch(0.33 0.05 155)')});
  --ro-ok-ink: var(--live-ink, ${f('oklch(0.34 0.09 155)', 'oklch(0.87 0.09 155)')});
  --ro-ok-solid: ${f('oklch(0.42 0.115 155)', 'oklch(0.45 0.115 155)')};
  --ro-ok-solid-hover: ${f('oklch(0.37 0.115 155)', 'oklch(0.50 0.115 155)')};
  --ro-ok-on-solid: #ffffff;
  --ro-bad-bg: var(--cancelled-soft, ${f('oklch(0.93 0.04 28)', 'oklch(0.33 0.07 28)')});
  --ro-bad-ink: var(--cancelled-ink, ${f('oklch(0.4 0.13 28)', 'oklch(0.88 0.08 30)')});
  --ro-info-bg: ${f('oklch(0.94 0.02 240)', 'oklch(0.33 0.04 240)')};
  --ro-info-ink: ${f('oklch(0.38 0.07 245)', 'oklch(0.88 0.04 240)')};
  --ro-shadow: ${f(
    '0 1px 0 oklch(1 0 0 / 0.6) inset, 0 24px 60px -14px oklch(0.3 0.03 60 / 0.35)',
    '0 1px 0 oklch(0.1 0.01 60 / 0.5), 0 24px 60px -12px oklch(0.08 0.01 60 / 0.7)',
  )};
  --ro-scrim: var(--overlay, ${f('oklch(0.25 0.02 60 / 0.42)', 'oklch(0.1 0.01 60 / 0.6)')});
`;
}

const DARK_TOKENS = tokens('dark');
const STYLES = `
.ro-scope {
${tokens('light')}  --ro-radius: 12px;
  --ro-radius-sm: 8px;
  --ro-ease: cubic-bezier(0.22, 1, 0.36, 1);
  font-family: var(--font-body, 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif);
  color: var(--ro-ink);
  font-size: 14px;
  line-height: 1.45;
}
:root[data-theme='dark'] .ro-scope, :root.dark .ro-scope, html[data-theme='dark'] .ro-scope, body.dark .ro-scope { ${DARK_TOKENS} }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']):not(.light) .ro-scope { ${DARK_TOKENS} }
}
:where(.ro-scope) :where(*, *::before, *::after) { box-sizing: border-box; }
:where(.ro-scope) :where(button, input, select, textarea) { font: inherit; color: inherit; }
.ro-num { font-variant-numeric: tabular-nums; font-feature-settings: 'tnum'; }
.ro-mono { font-family: var(--font-mono, ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, monospace); font-variant-numeric: tabular-nums; }
.ro-display { font-family: var(--font-display, 'Fraunces', 'Iowan Old Style', Georgia, serif); letter-spacing: -0.01em; }

/* focus */
.ro-scope :focus-visible { outline: 2px solid var(--ro-accent); outline-offset: 2px; border-radius: 6px; }

/* buttons */
.ro-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 36px; padding: 0 14px; border-radius: var(--ro-radius-sm);
  border: 1px solid var(--ro-line-strong); background: var(--ro-surface); color: var(--ro-ink);
  font-weight: 600; cursor: pointer; white-space: nowrap;
  transition-property: background-color, border-color, transform, box-shadow, opacity;
  transition-duration: 140ms; transition-timing-function: var(--ro-ease);
}
.ro-btn:hover:not(:disabled) { background: var(--ro-surface-2); }
.ro-btn:active:not(:disabled) { transform: translateY(1px) scale(0.985); }
.ro-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.ro-scope .ro-btn--primary { background: var(--ro-accent); border-color: var(--ro-accent); color: var(--ro-accent-ink); box-shadow: 0 1px 0 oklch(1 0 0 / 0.25) inset, 0 1px 2px oklch(0.2 0.03 60 / 0.25); }
.ro-scope .ro-btn--primary:hover:not(:disabled) { background: var(--ro-accent-strong); }
.ro-scope .ro-btn--ok { background: var(--ro-ok-solid); border-color: var(--ro-ok-solid); color: var(--ro-ok-on-solid); box-shadow: 0 1px 0 oklch(1 0 0 / 0.22) inset, 0 1px 2px oklch(0.15 0.03 155 / 0.28); }
.ro-scope .ro-btn--ok:hover:not(:disabled) { background: var(--ro-ok-solid-hover); border-color: var(--ro-ok-solid-hover); }
.ro-scope .ro-btn--danger { color: var(--ro-bad-ink); border-color: var(--ro-bad-ink); background: transparent; }
.ro-scope .ro-btn--danger:hover:not(:disabled) { background: var(--ro-bad-bg); }
.ro-btn--ghost { background: transparent; border-color: transparent; }
.ro-btn--sm { min-height: 30px; padding: 0 10px; font-size: 13px; }
.ro-icon-btn { min-width: 36px; padding: 0; }

/* form */
.ro-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ro-label { font-size: 12px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ro-ink-2); }
.ro-input, .ro-select, .ro-textarea {
  width: 100%; min-height: 38px; padding: 7px 10px; border-radius: var(--ro-radius-sm);
  border: 1px solid var(--ro-line-strong); background: var(--ro-surface); color: var(--ro-ink);
  transition-property: border-color, box-shadow, background-color; transition-duration: 120ms; transition-timing-function: var(--ro-ease);
  font-variant-numeric: tabular-nums;
}
.ro-textarea { min-height: 96px; resize: vertical; }
.ro-input:hover, .ro-select:hover, .ro-textarea:hover { border-color: var(--ro-ink-3); }
.ro-input:focus-visible, .ro-select:focus-visible, .ro-textarea:focus-visible { outline: none; border-color: var(--ro-accent); box-shadow: 0 0 0 3px color-mix(in oklch, var(--ro-accent) 28%, transparent); }
.ro-input[aria-invalid='true'] { border-color: var(--ro-bad-ink); }
.ro-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.ro-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 560px) { .ro-grid-2, .ro-grid-3 { grid-template-columns: 1fr; } }

/* surfaces */
.ro-overlay {
  position: fixed; inset: 0; z-index: 1000; display: flex; background: var(--ro-scrim);
  opacity: 0; transition-property: opacity; transition-duration: 180ms; transition-timing-function: var(--ro-ease);
}
.ro-overlay[data-visible='true'] { opacity: 1; }
.ro-overlay--modal { align-items: center; justify-content: center; padding: 16px; }
.ro-overlay--drawer { justify-content: flex-end; }
.ro-panel {
  background: var(--ro-bg); color: var(--ro-ink); border: 1px solid var(--ro-line);
  box-shadow: var(--ro-shadow); display: flex; flex-direction: column; min-height: 0; max-height: 100%;
  transition-property: transform, opacity; transition-duration: 220ms; transition-timing-function: var(--ro-ease);
}
.ro-panel--modal { width: min(1140px, 100%); max-height: min(780px, calc(100dvh - 32px)); border-radius: 18px; transform: translateY(14px) scale(0.985); opacity: 0; }
.ro-overlay[data-visible='true'] .ro-panel--modal { transform: none; opacity: 1; }
.ro-panel--drawer { width: min(460px, 100%); height: 100%; border-radius: 18px 0 0 18px; border-right: none; transform: translateX(32px); opacity: 0.4; }
.ro-overlay[data-visible='true'] .ro-panel--drawer { transform: none; opacity: 1; }
@media (max-width: 560px) { .ro-panel--drawer { border-radius: 0; } }
.ro-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 20px 14px; border-bottom: 1px solid var(--ro-line); }
.ro-panel-title { margin: 0; font-size: 20px; font-weight: 650; line-height: 1.2; }
.ro-panel-sub { margin: 4px 0 0; color: var(--ro-ink-2); font-size: 13px; }
.ro-panel-body { padding: 18px 20px; overflow: auto; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 16px; }
.ro-panel-foot { padding: 14px 20px; border-top: 1px solid var(--ro-line); display: flex; gap: 10px; align-items: center; justify-content: flex-end; flex-wrap: wrap; background: var(--ro-bg); }
.ro-card { background: var(--ro-surface); border: 1px solid var(--ro-line); border-radius: var(--ro-radius); padding: 14px; }

/* tabs */
.ro-tabs { display: flex; gap: 4px; padding: 4px; margin: 12px 20px 0; background: var(--ro-surface-2); border: 1px solid var(--ro-line); border-radius: 12px; width: fit-content; max-width: calc(100% - 40px); overflow-x: auto; }
.ro-tab { min-height: 34px; padding: 0 14px; border-radius: 9px; border: 1px solid transparent; background: transparent; font-weight: 600; color: var(--ro-ink-2); cursor: pointer; white-space: nowrap; transition-property: background-color, color, box-shadow; transition-duration: 140ms; transition-timing-function: var(--ro-ease); }
.ro-tab[aria-selected='true'] { background: var(--ro-surface); color: var(--ro-ink); border-color: var(--ro-line); box-shadow: 0 1px 2px oklch(0.2 0.03 60 / 0.12); }

/* badges / pills */
.ro-badge { display: inline-flex; align-items: center; gap: 6px; min-height: 24px; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 650; border: 1px solid var(--ro-line-strong); background: var(--ro-surface-2); color: var(--ro-ink-2); white-space: nowrap; }
.ro-badge--amber { background: var(--ro-amber-bg); border-color: var(--ro-amber-line); color: var(--ro-amber-ink); }
.ro-badge--ok { background: var(--ro-ok-bg); border-color: transparent; color: var(--ro-ok-ink); }
.ro-badge--bad { background: var(--ro-bad-bg); border-color: transparent; color: var(--ro-bad-ink); }
.ro-badge--info { background: var(--ro-info-bg); border-color: transparent; color: var(--ro-info-ink); }
.ro-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
.ro-dot--pulse { animation: ro-pulse 1.8s ease-in-out infinite; }
@keyframes ro-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

/* alerts */
.ro-alert { display: flex; gap: 10px; padding: 10px 12px; border-radius: var(--ro-radius-sm); border: 1px solid var(--ro-line); background: var(--ro-surface-2); font-size: 13px; }
.ro-alert--warn { background: var(--ro-amber-bg); border-color: var(--ro-amber-line); color: var(--ro-amber-ink); }
.ro-alert--bad { background: var(--ro-bad-bg); border-color: var(--ro-bad-ink); color: var(--ro-bad-ink); }
.ro-alert--ok { background: var(--ro-ok-bg); border-color: transparent; color: var(--ro-ok-ink); }
.ro-alert--info { background: var(--ro-info-bg); border-color: transparent; color: var(--ro-info-ink); }
.ro-alert ul { margin: 4px 0 0; padding-left: 18px; }

/* dropzone */
.ro-drop { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 26px 16px; text-align: center; border: 1.5px dashed var(--ro-line-strong); border-radius: var(--ro-radius); background: var(--ro-surface); cursor: pointer; transition-property: border-color, background-color; transition-duration: 140ms; transition-timing-function: var(--ro-ease); }
.ro-drop:hover, .ro-drop[data-active='true'] { border-color: var(--ro-accent); background: color-mix(in oklch, var(--ro-accent) 7%, var(--ro-surface)); }

/* draft table */
.ro-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; overflow-y: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--ro-line); border-radius: var(--ro-radius); background: var(--ro-surface); }
.ro-table { width: 100%; border-collapse: separate; border-spacing: 0; min-width: 1080px; }
.ro-table th { position: sticky; top: 0; z-index: 1; text-align: left; padding: 8px 10px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ro-ink-2); background: var(--ro-surface-2); border-bottom: 1px solid var(--ro-line); white-space: nowrap; }
.ro-table td { padding: 5px 6px; border-bottom: 1px solid var(--ro-line); vertical-align: middle; white-space: nowrap; transition-property: background-color; transition-duration: 160ms; }
.ro-table tr:last-child td { border-bottom: none; }
.ro-table .ro-input, .ro-table .ro-select { min-height: 34px; padding: 5px 8px; border-color: transparent; background: transparent; }
.ro-table .ro-input:hover, .ro-table .ro-select:hover { border-color: var(--ro-line-strong); }
.ro-col-day { min-width: 5.5rem; }
.ro-col-time { min-width: 6.75rem; }
.ro-col-subject { min-width: 13.5rem; }
.ro-col-type { min-width: 6.5rem; }
.ro-col-teacher { min-width: 9.75rem; }
.ro-col-room { min-width: 5.75rem; }
.ro-col-batch { min-width: 5rem; }
.ro-col-conf { min-width: 4.5rem; }
.ro-col-act { width: 2.75rem; }
.ro-cell-low { background: var(--ro-amber-bg); box-shadow: inset 0 -2px 0 var(--ro-amber-line); }
.ro-row-error td { background: var(--ro-bad-bg); }

/* reason pills */
.ro-reasons { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.ro-reason { display: flex; align-items: center; gap: 8px; min-height: 48px; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--ro-line-strong); background: var(--ro-surface); font-weight: 600; text-align: left; cursor: pointer; transition-property: background-color, border-color, transform, box-shadow; transition-duration: 140ms; transition-timing-function: var(--ro-ease); box-shadow: 0 1px 0 oklch(1 0 0 / 0.5) inset, 0 1px 2px oklch(0.2 0.03 60 / 0.10); }
.ro-reason:hover { border-color: var(--ro-ink-3); }
.ro-reason:active { transform: translateY(1px) scale(0.98); }
.ro-reason[aria-checked='true'] { background: var(--ro-accent); color: var(--ro-accent-ink); border-color: var(--ro-accent); box-shadow: 0 1px 0 oklch(1 0 0 / 0.25) inset, 0 3px 8px -2px color-mix(in oklch, var(--ro-accent) 55%, transparent); }
.ro-reason--wide { grid-column: 1 / -1; }
.ro-reason-glyph { width: 22px; height: 22px; flex: none; border-radius: 50%; border: 1.5px solid currentColor; display: grid; place-items: center; font-size: 11px; opacity: 0.75; }

/* feed + banner */
.ro-feed { display: flex; flex-direction: column; gap: 10px; }
.ro-feed-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ro-feed-title { margin: 0; font-size: 18px; font-weight: 650; }
.ro-item { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; padding: 12px 14px; border: 1px solid var(--ro-line); border-radius: var(--ro-radius); background: var(--ro-surface); animation: ro-enter 240ms var(--ro-ease) both; }
.ro-item--pending { border-color: var(--ro-amber-line); background: color-mix(in oklch, var(--ro-amber-bg) 55%, var(--ro-surface)); }
.ro-item--reverted { opacity: 0.68; }
.ro-item--reverted .ro-item-title { text-decoration: line-through; text-decoration-thickness: 1px; }
.ro-item-main { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.ro-item-title { font-weight: 650; }
.ro-item-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.ro-item-note { margin: 0; color: var(--ro-ink-2); font-size: 13px; overflow-wrap: anywhere; }
.ro-item-actions { display: flex; gap: 8px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
@media (max-width: 560px) { .ro-item { flex-direction: column; } .ro-item-actions { justify-content: flex-start; } }
.ro-banner { border: 1px solid var(--ro-amber-line); background: var(--ro-amber-bg); color: var(--ro-amber-ink); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 10px; animation: ro-enter 240ms var(--ro-ease) both; }
.ro-banner .ro-item { color: var(--ro-ink); }
.ro-empty { padding: 22px 14px; text-align: center; color: var(--ro-ink-2); border: 1px dashed var(--ro-line-strong); border-radius: var(--ro-radius); }
@keyframes ro-enter { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }

.ro-spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: ro-rot 700ms linear infinite; flex: none; }
@keyframes ro-rot { to { transform: rotate(360deg); } }
.ro-muted { color: var(--ro-ink-2); }
.ro-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ro-spread { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ro-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

@media (prefers-reduced-motion: reduce) {
  .ro-scope *, .ro-scope *::before, .ro-scope *::after { animation-duration: 1ms !important; animation-iteration-count: 1 !important; transition-duration: 1ms !important; }
}
`;

let injected = false;
function injectStyles(): void {
  if (injected || typeof document === 'undefined') return;
  const existing = document.getElementById('ro-styles');
  if (existing) {
    existing.textContent = STYLES;
    injected = true;
    return;
  }
  const el = document.createElement('style');
  el.id = 'ro-styles';
  el.textContent = STYLES;
  document.head.appendChild(el);
  injected = true;
}

/** Inject the shared stylesheet exactly once (idempotent, SSR-safe). */
export function useRoStyles(): void {
  useLayoutEffect(() => {
    injectStyles();
  }, []);
}

/** Keeps a component mounted through its exit transition. */
export function useMountTransition(open: boolean, durationMs = 220): { mounted: boolean; visible: boolean } {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
      return () => cancelAnimationFrame(raf);
    }
    setVisible(false);
    const t = setTimeout(() => setMounted(false), durationMs);
    return () => clearTimeout(t);
  }, [open, durationMs]);

  return { mounted, visible };
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogShellProps {
  open: boolean;
  onClose: () => void;
  variant: 'modal' | 'drawer';
  title: string;
  subtitle?: ReactNode;
  headerExtra?: ReactNode;
  closeDisabled?: boolean;
  children: ReactNode;
}

/** Accessible portal dialog: Escape to close, focus trap + restore, scroll lock, scrim click. */
export function DialogShell(props: DialogShellProps): ReactNode {
  const { open, onClose, variant, title, subtitle, headerExtra, children, closeDisabled } = props;
  useRoStyles();
  const { mounted, visible } = useMountTransition(open);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useRef(`ro-title-${Math.random().toString(36).slice(2, 8)}`).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>('[data-autofocus], ' + FOCUSABLE);
      first?.focus();
    }, 60);
    return () => {
      clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus?.();
    };
  }, [open]);

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Escape' && !closeDisabled) {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const nodes = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (n) => n.offsetParent !== null || n === document.activeElement,
      );
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [closeDisabled],
  );

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div className="ro-scope">
      <div
        className={`ro-overlay ro-overlay--${variant}`}
        data-visible={visible}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !closeDisabled) onClose();
        }}
        onKeyDown={onKeyDown}
      >
        <div
          ref={panelRef}
          className={`ro-panel ro-panel--${variant}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <div className="ro-panel-head">
            <div style={{ minWidth: 0 }}>
              <h2 id={titleId} className="ro-panel-title ro-display">
                {title}
              </h2>
              {subtitle ? <div className="ro-panel-sub">{subtitle}</div> : null}
              {headerExtra}
            </div>
            <button
              type="button"
              className="ro-btn ro-btn--ghost ro-icon-btn"
              onClick={onClose}
              disabled={closeDisabled}
              aria-label="Close"
            >
              <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>
                ×
              </span>
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function Spinner(): ReactNode {
  return <span className="ro-spin" aria-hidden="true" />;
}
