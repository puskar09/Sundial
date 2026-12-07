import {
  CreateSpaceItemRequestSchema,
  PinSpaceItemRequestSchema,
  VotePollRequestSchema,
  type PollOption,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { sections, sectionSpaceItems, type SectionSpaceItemRow } from '../db/schema.js';
import { requireAuth, type AppContext, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import { isCrOfSection, isTeacherAssignedToSection } from '../services/rbac.js';
import { parseJsonArray, parseJsonObject, serializeSpaceItem } from '../services/serializers.js';

export const spaceRoutes = new Hono<AppEnv>();

async function canManageSectionSpace(c: AppContext, sectionId: string): Promise<boolean> {
  const actor = c.get('user')!;
  const db = c.get('db');
  if (actor.role === 'admin') return true;
  if (actor.role === 'teacher') return isTeacherAssignedToSection(db, actor.id, sectionId);
  if (actor.role === 'cr') return isCrOfSection(db, actor, sectionId);
  return false;
}

spaceRoutes.get('/spaces/:sectionId/items', requireAuth, async (c) => {
  const sectionId = c.req.param('sectionId');
  const db = c.get('db');
  const caller = c.get('user')!;

  const sec = await db
    .select({ id: sections.id })
    .from(sections)
    .where(and(eq(sections.id, sectionId), eq(sections.is_deleted, false)))
    .limit(1);
  if (!sec[0]) return c.json({ error: 'Section not found' }, 404);

  if ((caller.role === 'student' || caller.role === 'cr') && caller.section_id !== sectionId) {
    return c.json({ error: 'Forbidden: cannot read another section space items' }, 403);
  }

  const rows = await db
    .select()
    .from(sectionSpaceItems)
    .where(
      and(
        eq(sectionSpaceItems.section_id, sectionId),
        eq(sectionSpaceItems.is_deleted, false),
      ),
    );

  rows.sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });

  return c.json({
    items: rows.map((r) => serializeSpaceItem(r, caller.id)),
  });
});

spaceRoutes.post('/spaces/:sectionId/items', requireAuth, async (c) => {
  const sectionId = c.req.param('sectionId');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSpaceItemRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid space item payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');
  const data = parsed.data;

  const sec = await db
    .select({ id: sections.id })
    .from(sections)
    .where(and(eq(sections.id, sectionId), eq(sections.is_deleted, false)))
    .limit(1);
  if (!sec[0]) return c.json({ error: 'Section not found' }, 404);

  // Student restriction: may ONLY post `chat_note` in their own section, never pin/announce/poll
  if (actor.role === 'student') {
    if (actor.section_id !== sectionId) {
      return c.json({ error: 'Forbidden: students may only post in their own section space' }, 403);
    }
    if (data.item_type !== 'chat_note' || data.is_pinned) {
      return c.json(
        {
          error:
            'Forbidden: students are limited to unpinned chat_note posts; only CR, Teacher, or Admin may post announcements, pinned notices, or polls',
        },
        403,
      );
    }
  } else {
    const canManage = await canManageSectionSpace(c, sectionId);
    if (!canManage) {
      return c.json({ error: 'Forbidden: not authorized for this section space' }, 403);
    }
  }

  const newRow: SectionSpaceItemRow = {
    id: createId('spc'),
    section_id: sectionId,
    author_id: actor.id,
    item_type: data.item_type,
    content: data.content,
    is_pinned: data.is_pinned || data.item_type === 'pinned_notice',
    expires_at: data.expires_at ?? null,
    poll_options_json: data.poll_options ? JSON.stringify(data.poll_options) : null,
    poll_votes_json: data.item_type === 'timing_poll' ? '{}' : null,
    is_deleted: false,
    created_at: new Date().toISOString(),
  };

  await db.insert(sectionSpaceItems).values(newRow);
  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'section_space_item',
    entity_id: newRow.id,
    operation: 'append',
    before_json: null,
    after_json: newRow,
  });

  const serialized = serializeSpaceItem(newRow, actor.id);
  bus.publishSectionEvent(sectionId, 'space.item_created', { item: serialized });

  return c.json({ item: serialized, action_id: audit.id }, 201);
});

spaceRoutes.delete('/spaces/:sectionId/items/:id', requireAuth, async (c) => {
  const sectionId = c.req.param('sectionId');
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;

  const rows = await db
    .select()
    .from(sectionSpaceItems)
    .where(
      and(
        eq(sectionSpaceItems.id, id),
        eq(sectionSpaceItems.section_id, sectionId),
        eq(sectionSpaceItems.is_deleted, false),
      ),
    )
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Space item not found' }, 404);

  const isOwn = before.author_id === actor.id;
  const canManage = await canManageSectionSpace(c, sectionId);
  if (!isOwn && !canManage) {
    return c.json({ error: 'Forbidden: cannot delete another member space item' }, 403);
  }

  await db
    .update(sectionSpaceItems)
    .set({ is_deleted: true })
    .where(eq(sectionSpaceItems.id, id));
  const after = { ...before, is_deleted: true };

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'section_space_item',
    entity_id: id,
    operation: 'delete',
    before_json: before,
    after_json: after,
  });

  return c.json({ deleted: true, item_id: id, action_id: audit.id });
});

spaceRoutes.post('/spaces/polls/:id/vote', requireAuth, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = VotePollRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid poll vote payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');

  type VoteOutcome =
    | { ok: true; updated: SectionSpaceItemRow }
    | { ok: false; status: 400 | 403 | 404; error: string };

  const outcome = await db.transaction<VoteOutcome>(async (tx) => {
    const rows = await tx
      .select()
      .from(sectionSpaceItems)
      .where(and(eq(sectionSpaceItems.id, id), eq(sectionSpaceItems.is_deleted, false)))
      .limit(1);
    const item = rows[0];
    if (!item || item.item_type !== 'timing_poll') {
      return { ok: false, status: 404, error: 'Timing poll not found' };
    }

    if ((actor.role === 'student' || actor.role === 'cr') && actor.section_id !== item.section_id) {
      return { ok: false, status: 403, error: 'Forbidden: cannot vote in another section poll' };
    }

    const options = parseJsonArray<PollOption>(item.poll_options_json, []);
    if (!options.some((opt) => opt.id === parsed.data.option_id)) {
      return { ok: false, status: 400, error: `Invalid poll option_id "${parsed.data.option_id}"` };
    }

    const votes = parseJsonObject<Record<string, string>>(item.poll_votes_json, {});
    votes[actor.id] = parsed.data.option_id;
    const nextVotesJson = JSON.stringify(votes);

    await tx
      .update(sectionSpaceItems)
      .set({ poll_votes_json: nextVotesJson })
      .where(eq(sectionSpaceItems.id, id));

    return { ok: true, updated: { ...item, poll_votes_json: nextVotesJson } };
  });

  if (!outcome.ok) {
    return c.json({ error: outcome.error }, outcome.status);
  }

  const serialized = serializeSpaceItem(outcome.updated, actor.id);

  bus.publishSectionEvent(outcome.updated.section_id, 'space.poll_voted', {
    poll_id: id,
    poll_results: serialized.poll_results,
  });

  return c.json({ item: serialized });
});

spaceRoutes.patch('/spaces/items/:id/pin', requireAuth, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = PinSpaceItemRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid pin payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const rows = await db
    .select()
    .from(sectionSpaceItems)
    .where(and(eq(sectionSpaceItems.id, id), eq(sectionSpaceItems.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Space item not found' }, 404);

  const canManage = await canManageSectionSpace(c, before.section_id);
  if (!canManage) {
    return c.json({ error: 'Forbidden: only CR, Teacher, or Admin may pin/unpin items' }, 403);
  }

  const updated: SectionSpaceItemRow = { ...before, is_pinned: parsed.data.is_pinned };
  await db
    .update(sectionSpaceItems)
    .set({ is_pinned: parsed.data.is_pinned })
    .where(eq(sectionSpaceItems.id, id));

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'section_space_item',
    entity_id: id,
    operation: 'update',
    before_json: before,
    after_json: updated,
  });

  return c.json({ item: serializeSpaceItem(updated, actor.id), action_id: audit.id });
});
