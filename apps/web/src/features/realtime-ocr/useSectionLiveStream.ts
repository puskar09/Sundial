import { useEffect, useRef, useState } from 'react';
import { apiRequest, resolveApiBaseUrl } from './api';

export interface LiveSectionEvent {
  id?: string;
  type: string;
  section_id?: string;
  payload: unknown;
  timestamp?: string;
}

export type LiveStreamStatus = 'connecting' | 'live' | 'reconnecting' | 'idle';

export interface UseSectionLiveStreamOptions {
  sectionId: string | null | undefined;
  token: string | null | undefined;
  apiBaseUrl?: string;
  onEvent?: (event: LiveSectionEvent) => void;
}

export interface UseSectionLiveStreamResult {
  status: LiveStreamStatus;
  lastEventAt: string | null;
}

const NAMED_EVENTS = [
  'connected',
  'heartbeat',
  'override.created',
  'override.verified',
  'override.reverted',
  'slot.created',
  'slot.updated',
  'slot.deleted',
  'audit.undone',
  'attendance.marked',
  'calendar.holiday_published',
  'space.item_created',
  'space.poll_voted',
  'swap.accepted',
  'timetable.committed',
  // V0 server publishes this name; normalised to `timetable.committed` below.
  'timetable.draft_committed',
] as const;

const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
// Server heartbeat is 25s; two missed beats means the pipe is dead (proxy buffering / sleep / wifi swap).
const STALE_AFTER_MS = 60_000;

interface WireEvent {
  event_id?: string;
  event_type?: string;
  section_id?: string;
  timestamp?: string;
  payload?: unknown;
}

/**
 * Live SSE subscription for one section.
 * EventSource cannot send an Authorization header, so we mint a single-use ticket via Bearer auth,
 * connect with it, and — because tickets are single-use — close + re-ticket on every reconnect
 * (exponential backoff with jitter). Everything is torn down on unmount or section/token change.
 */
export function useSectionLiveStream(options: UseSectionLiveStreamOptions): UseSectionLiveStreamResult {
  const { sectionId, token, apiBaseUrl } = options;
  const [status, setStatus] = useState<LiveStreamStatus>('idle');
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  const onEventRef = useRef(options.onEvent);
  useEffect(() => {
    onEventRef.current = options.onEvent;
  });

  useEffect(() => {
    if (!sectionId || !token) {
      setStatus('idle');
      return undefined;
    }

    let disposed = false;
    let attempt = 0;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let staleTimer: ReturnType<typeof setTimeout> | null = null;
    const ticketAbort = new AbortController();
    const base = resolveApiBaseUrl(apiBaseUrl);

    setLastEventAt(null);
    setStatus('connecting');

    const clearTimers = () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (staleTimer) clearTimeout(staleTimer);
      retryTimer = null;
      staleTimer = null;
    };

    const closeSource = () => {
      if (source) {
        source.close();
        source = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      closeSource();
      if (staleTimer) clearTimeout(staleTimer);
      setStatus('reconnecting');
      const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
      attempt += 1;
      const jittered = delay / 2 + Math.random() * (delay / 2);
      retryTimer = setTimeout(() => void connect(), jittered);
    };

    const armStaleWatchdog = () => {
      if (staleTimer) clearTimeout(staleTimer);
      staleTimer = setTimeout(scheduleReconnect, STALE_AFTER_MS);
    };

    const handleMessage = (name: string, raw: MessageEvent<string>) => {
      if (disposed) return;
      armStaleWatchdog();

      let parsed: WireEvent | null = null;
      try {
        parsed = JSON.parse(raw.data) as WireEvent;
      } catch {
        parsed = null;
      }

      if (name === 'connected') {
        attempt = 0;
        setStatus('live');
      }
      if (name === 'heartbeat') {
        // Liveness only; not surfaced as a data event.
        setStatus('live');
        return;
      }

      const rawType = parsed?.event_type ?? name;
      const normalisedType = rawType === 'timetable.draft_committed' ? 'timetable.committed' : rawType;
      const timestamp = parsed?.timestamp ?? new Date().toISOString();
      setLastEventAt(timestamp);

      const event: LiveSectionEvent = {
        id: parsed?.event_id ?? (raw.lastEventId || undefined),
        type: normalisedType,
        section_id: parsed?.section_id ?? sectionId,
        payload: parsed && 'payload' in parsed ? parsed.payload : parsed,
        timestamp,
      };
      try {
        onEventRef.current?.(event);
      } catch (err) {
        // A faulty consumer must never kill the stream.
        console.error('[useSectionLiveStream] onEvent handler threw', err);
      }
    };

    async function connect(): Promise<void> {
      if (disposed) return;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      try {
        const res = await apiRequest<{ ticket: string }>('/api/realtime/ticket', {
          token: token as string,
          json: { section_id: sectionId },
          signal: ticketAbort.signal,
          baseUrl: apiBaseUrl,
        });
        if (disposed) return;

        const url = `${base}/api/realtime/sections/${encodeURIComponent(sectionId as string)}/stream?ticket=${encodeURIComponent(res.ticket)}`;
        const es = new EventSource(url);
        source = es;
        armStaleWatchdog();

        for (const name of NAMED_EVENTS) {
          es.addEventListener(name, (e) => handleMessage(name, e as MessageEvent<string>));
        }
        // Ticket is single-use, so never let EventSource auto-retry with the burned ticket.
        es.onerror = () => {
          if (disposed || source !== es) return;
          scheduleReconnect();
        };
      } catch (err) {
        if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return;
        scheduleReconnect();
      }
    }

    void connect();

    return () => {
      disposed = true;
      ticketAbort.abort();
      clearTimers();
      closeSource();
    };
  }, [sectionId, token, apiBaseUrl]);

  return { status, lastEventAt };
}
