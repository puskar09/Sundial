import { RealtimeTicketRequestSchema } from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { sections } from '../db/schema.js';
import { requireAuth, type AppEnv } from '../middleware/context.js';
import { RealtimeBus } from '../services/realtimeBus.js';

export const realtimeRoutes = new Hono<AppEnv>();

/**
 * Issues a short-lived, single-use SSE ticket via Bearer auth (works cleanly cross-origin
 * between Vercel & Render without third-party cookies).
 */
realtimeRoutes.post('/realtime/ticket', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = RealtimeTicketRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid ticket request', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const user = c.get('user')!;
  const config = c.get('config');
  const bus = c.get('bus');

  const sec = await db
    .select({ id: sections.id })
    .from(sections)
    .where(and(eq(sections.id, parsed.data.section_id), eq(sections.is_deleted, false)))
    .limit(1);
  if (!sec[0]) {
    return c.json({ error: 'Section not found' }, 404);
  }

  const issued = bus.issueTicket(user.id, parsed.data.section_id, config.sseTicketTtlSeconds);
  return c.json({
    ...issued,
    channel: RealtimeBus.sectionChannel(parsed.data.section_id),
    section_id: parsed.data.section_id,
  });
});

/**
 * Server-Sent Events live stream (`section:{id}:live`) with 25s keepalive heartbeats.
 * Authenticates via single-use `?ticket=...` (or Bearer token in DEMO_MODE when EventSource isn't used).
 */
realtimeRoutes.get('/realtime/sections/:id/stream', async (c) => {
  const sectionId = c.req.param('id');
  const bus = c.get('bus');
  const config = c.get('config');
  const ticket = c.req.query('ticket');

  if (ticket) {
    const consumed = bus.consumeTicket(ticket, sectionId);
    if (!consumed) {
      return c.json({ error: 'Invalid, expired, or already-used SSE ticket' }, 401);
    }
  } else {
    const user = c.get('user');
    if (!user || !config.demoMode) {
      return c.json(
        { error: 'SSE stream requires a valid single-use ?ticket= obtained from POST /api/realtime/ticket' },
        401,
      );
    }
    const db = c.get('db');
    const sec = await db
      .select({ id: sections.id })
      .from(sections)
      .where(and(eq(sections.id, sectionId), eq(sections.is_deleted, false)))
      .limit(1);
    if (!sec[0]) {
      return c.json({ error: 'Section not found' }, 404);
    }
  }

  return streamSSE(c, async (stream) => {
    const channel = RealtimeBus.sectionChannel(sectionId);
    let closed = false;

    const unsubscribe = bus.subscribe(sectionId, (event) => {
      if (closed) return;
      void stream.writeSSE({
        id: event.event_id,
        event: event.event_type,
        data: JSON.stringify(event),
      });
    });

    const heartbeat = setInterval(() => {
      if (closed) return;
      void stream.writeSSE({
        event: 'heartbeat',
        data: JSON.stringify({ channel, ts: new Date().toISOString() }),
      });
    }, config.sseHeartbeatMs);

    stream.onAbort(() => {
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    });

    await stream.writeSSE({
      event: 'connected',
      data: JSON.stringify({
        channel,
        section_id: sectionId,
        timestamp: new Date().toISOString(),
      }),
    });

    // Keep stream open until aborted by client
    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        resolve();
      });
    });
  });
});
