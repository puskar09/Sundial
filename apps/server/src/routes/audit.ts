import { desc } from 'drizzle-orm';
import { Hono } from 'hono';
import { mutationAuditLog } from '../db/schema.js';
import { requireAuth, type AppEnv } from '../middleware/context.js';
import { UndoError, undoMutation } from '../services/auditUndo.js';
import { getTeacherAssignedSectionIds } from '../services/rbac.js';
import { serializeAuditLog } from '../services/serializers.js';

export const auditRoutes = new Hono<AppEnv>();

function getRowSectionId(beforeJson: string | null, afterJson: string | null, entityType: string): string | null {
  try {
    const obj = (afterJson ? JSON.parse(afterJson) : beforeJson ? JSON.parse(beforeJson) : null) as
      | Record<string, unknown>
      | null;
    if (!obj) return null;
    if (entityType === 'section') return (obj.id as string) ?? null;
    return (obj.section_id as string) ?? null;
  } catch {
    return null;
  }
}

auditRoutes.get('/audit/recent', requireAuth, async (c) => {
  const db = c.get('db');
  const caller = c.get('user')!;
  const limitParam = Number(c.req.query('limit') ?? 50);
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 50;

  const allRecent = await db
    .select()
    .from(mutationAuditLog)
    .orderBy(desc(mutationAuditLog.created_at))
    .limit(limit * 3);

  let filtered = allRecent;

  if (caller.role === 'student') {
    filtered = allRecent.filter((r) => r.actor_id === caller.id);
  } else if (caller.role === 'cr') {
    filtered = allRecent.filter((r) => {
      if (r.actor_id === caller.id) return true;
      const secId = getRowSectionId(r.before_json, r.after_json, r.entity_type);
      return secId !== null && secId === caller.section_id && r.actor_role === 'cr';
    });
  } else if (caller.role === 'teacher') {
    const assigned = await getTeacherAssignedSectionIds(db, caller.id);
    filtered = allRecent.filter((r) => {
      if (r.actor_id === caller.id) return true;
      const secId = getRowSectionId(r.before_json, r.after_json, r.entity_type);
      return secId !== null && assigned.has(secId) && r.actor_role === 'cr';
    });
  }

  return c.json({
    actions: filtered.slice(0, limit).map(serializeAuditLog),
  });
});

auditRoutes.post('/audit/:actionId/undo', requireAuth, async (c) => {
  const actionId = c.req.param('actionId');
  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');

  try {
    const result = await undoMutation({ db, actionId, actor, bus });
    return c.json({
      undone: true,
      action: serializeAuditLog(result.audit),
      restored_entity_type: result.restored_entity_type,
      restored_entity_id: result.restored_entity_id,
    });
  } catch (err) {
    if (err instanceof UndoError) {
      return c.json({ error: err.message }, err.status);
    }
    throw err;
  }
});
