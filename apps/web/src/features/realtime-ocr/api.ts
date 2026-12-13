/**
 * Tiny fetch layer shared by the Stage V1 realtime-ocr feature components.
 * Matches the V0 contract in apps/server/src/routes/*.ts (all routes live under `/api`).
 */

let configuredBaseUrl: string | null = null;

/** Optional override (e.g. cross-origin Vercel -> Render). Defaults to VITE_API_BASE_URL / same-origin. */
export function configureRealtimeOcrApi(options: { baseUrl?: string | null }): void {
  configuredBaseUrl = options.baseUrl ?? null;
}

export function resolveApiBaseUrl(explicit?: string | null): string {
  if (explicit !== undefined && explicit !== null) return explicit.replace(/\/+$/, '');
  if (configuredBaseUrl !== null) return configuredBaseUrl.replace(/\/+$/, '');
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const fromEnv = env?.VITE_API_BASE_URL ?? env?.VITE_API_URL ?? '';
  return fromEnv.replace(/\/+$/, '');
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

interface ApiRequest {
  token: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  json?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  baseUrl?: string | null;
  simulatedTime?: string | null;
  extraHeaders?: Record<string, string>;
}

export async function apiRequest<T>(path: string, req: ApiRequest): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${req.token}`,
    ...(req.extraHeaders ?? {}),
  };
  if (req.simulatedTime) {
    headers['X-Simulated-Time'] = req.simulatedTime;
  }
  let body: BodyInit | undefined;
  if (req.form) {
    body = req.form; // browser sets multipart boundary
  } else if (req.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.json);
  }

  let res: Response;
  try {
    res = await fetch(`${resolveApiBaseUrl(req.baseUrl)}${path}`, {
      method: req.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      signal: req.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('Network error — check your connection and retry.', 0, null);
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) {
    const message =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status, parsed);
  }
  return parsed as T;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

// ── Time helpers (HH:MM, 24h — same format as the V0 contract) ─────────────────────────────

export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function fromMinutes(total: number): string {
  const t = Math.max(0, Math.min(23 * 60 + 59, total));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function addMinutes(hhmm: string, delta: number): string {
  return fromMinutes(toMinutes(hhmm) + delta);
}

export function isValidRange(start: string, end: string): boolean {
  return TIME_RE.test(start) && TIME_RE.test(end) && toMinutes(start) < toMinutes(end);
}

export const DAYS: ReadonlyArray<{ value: number; short: string; long: string }> = [
  { value: 1, short: 'Mon', long: 'Monday' },
  { value: 2, short: 'Tue', long: 'Tuesday' },
  { value: 3, short: 'Wed', long: 'Wednesday' },
  { value: 4, short: 'Thu', long: 'Thursday' },
  { value: 5, short: 'Fri', long: 'Friday' },
  { value: 6, short: 'Sat', long: 'Saturday' },
];

export function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export const REASON_LABELS: Record<string, string> = {
  faculty_meeting: 'Faculty Meeting',
  delayed_15m: 'Delayed 15m',
  room_shifted: 'Room Shifted',
  faculty_swap: 'Faculty Swap',
  lab_issue: 'Lab Issue',
  class_cancelled: 'Class Cancelled',
  custom: 'Custom Note',
};

export const OVERRIDE_TYPE_LABELS: Record<string, string> = {
  cancelled: 'Cancelled',
  delayed: 'Delayed',
  room_shifted: 'Room shifted',
  swapped: 'Swapped',
  extra_class: 'Extra class',
};

export function reasonLabel(code: string): string {
  return REASON_LABELS[code] ?? code.replace(/_/g, ' ');
}
