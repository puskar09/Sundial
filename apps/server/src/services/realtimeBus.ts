import type { LiveEventDTO } from '@smart-timetable/shared';
import { createId, generateSecureToken } from './crypto.js';

export type RealtimeListener = (event: LiveEventDTO) => void;

interface SseTicketEntry {
  userId: string;
  sectionId: string;
  expiresAtMs: number;
}

/**
 * In-process Realtime Broadcast Bus (SSE channel `section:{id}:live`)
 * + Single-use short-lived SSE Ticket store for cross-origin Vercel -> Render streaming.
 */
export class RealtimeBus {
  private listeners = new Map<string, Set<RealtimeListener>>();
  private tickets = new Map<string, SseTicketEntry>();

  public static sectionChannel(sectionId: string): string {
    return `section:${sectionId}:live`;
  }

  public subscribe(sectionId: string, listener: RealtimeListener): () => void {
    const channel = RealtimeBus.sectionChannel(sectionId);
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(listener);

    return () => {
      const current = this.listeners.get(channel);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(channel);
      }
    };
  }

  public publishSectionEvent(
    sectionId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): LiveEventDTO {
    const channel = RealtimeBus.sectionChannel(sectionId);
    const event: LiveEventDTO = {
      event_id: createId('evt'),
      channel,
      event_type: eventType,
      section_id: sectionId,
      timestamp: new Date().toISOString(),
      payload,
    };

    const set = this.listeners.get(channel);
    if (set) {
      for (const listener of set) {
        try {
          listener(event);
        } catch {
          // Ignore failing subscriber to protect remaining listeners
        }
      }
    }

    return event;
  }

  public getSubscriberCount(sectionId: string): number {
    return this.listeners.get(RealtimeBus.sectionChannel(sectionId))?.size ?? 0;
  }

  /**
   * Issues a short-lived single-use SSE ticket bound to userId and sectionId.
   */
  public issueTicket(
    userId: string,
    sectionId: string,
    ttlSeconds = 60,
  ): { ticket: string; expires_at: string } {
    this.pruneExpiredTickets();
    const ticket = generateSecureToken();
    const expiresAtMs = Date.now() + ttlSeconds * 1000;
    this.tickets.set(ticket, { userId, sectionId, expiresAtMs });
    return {
      ticket,
      expires_at: new Date(expiresAtMs).toISOString(),
    };
  }

  /**
   * Atomically validates and consumes a single-use SSE ticket.
   * Returns null if missing, expired, already used, or bound to a different section.
   */
  public consumeTicket(ticket: string, sectionId: string): { userId: string } | null {
    this.pruneExpiredTickets();
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    // Always delete on lookup attempt if expired or matching
    if (entry.expiresAtMs <= Date.now()) {
      this.tickets.delete(ticket);
      return null;
    }
    if (entry.sectionId !== sectionId) {
      return null;
    }
    this.tickets.delete(ticket);
    return { userId: entry.userId };
  }

  private pruneExpiredTickets(): void {
    const now = Date.now();
    for (const [k, v] of this.tickets.entries()) {
      if (v.expiresAtMs <= now) {
        this.tickets.delete(k);
      }
    }
  }
}
