import {
  CreateUserRequestSchema,
  DEFAULT_USER_PREFERENCES,
  UpdateUserRequestSchema,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { sections, userCredentials, users } from '../db/schema.js';
import { SEED_DEFAULT_PASSWORD } from '../db/seed.js';
import { requireAuth, requireRoles, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId, hashPassword } from '../services/crypto.js';
import { getTeacherAssignedSectionIds, isValidSectionBatch } from '../services/rbac.js';
import { serializeUser } from '../services/serializers.js';

export const userRoutes = new Hono<AppEnv>();

userRoutes.get('/users', requireRoles('admin', 'teacher'), async (c) => {
  const db = c.get('db');
  const caller = c.get('user')!;
  const roleFilter = c.req.query('role');
  const sectionFilter = c.req.query('section_id');

  const assignedSections =
    caller.role === 'teacher' ? await getTeacherAssignedSectionIds(db, caller.id) : null;

  if (caller.role === 'teacher' && sectionFilter && !assignedSections!.has(sectionFilter)) {
    return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
  }

  const conditions = [eq(users.is_deleted, false)];
  if (roleFilter) conditions.push(eq(users.role, roleFilter));
  if (sectionFilter) conditions.push(eq(users.section_id, sectionFilter));

  let rows = await db
    .select()
    .from(users)
    .where(and(...conditions));

  if (caller.role === 'teacher') {
    rows = rows.filter(
      (u) =>
        u.id === caller.id ||
        u.role === 'teacher' ||
        (u.section_id !== null && assignedSections!.has(u.section_id)),
    );
  }

  return c.json({ users: rows.map(serializeUser) });
});

userRoutes.get('/users/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const caller = c.get('user')!;
  if (caller.role !== 'admin' && caller.role !== 'teacher' && caller.id !== id) {
    return c.json({ error: 'Forbidden: cannot inspect private profile of another user' }, 403);
  }

  const db = c.get('db');
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.is_deleted, false)))
    .limit(1);
  const target = rows[0];
  if (!target) {
    return c.json({ error: 'User not found' }, 404);
  }

  if (caller.role === 'teacher' && target.id !== caller.id && target.role !== 'teacher') {
    const assigned = await getTeacherAssignedSectionIds(db, caller.id);
    if (!target.section_id || !assigned.has(target.section_id)) {
      return c.json(
        { error: 'Forbidden: teacher may only inspect users in assigned sections' },
        403,
      );
    }
  }

  return c.json({ user: serializeUser(target) });
});

userRoutes.post('/users', requireRoles('admin'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateUserRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid user payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const data = parsed.data;

  const existing = await db
    .select()
    .from(users)
    .where(and(eq(users.email_or_handle, data.email_or_handle), eq(users.is_deleted, false)))
    .limit(1);
  if (existing[0]) {
    return c.json({ error: 'User with that email_or_handle already exists' }, 409);
  }

  const sectionId = data.section_id ?? null;
  if (sectionId) {
    const secRows = await db
      .select()
      .from(sections)
      .where(and(eq(sections.id, sectionId), eq(sections.is_deleted, false)))
      .limit(1);
    const sec = secRows[0];
    if (!sec) {
      return c.json({ error: `Section "${sectionId}" not found` }, 404);
    }
    if (!isValidSectionBatch(sec, data.lab_batch)) {
      return c.json(
        { error: `Invalid lab_batch "${data.lab_batch}" for section "${sec.code}"` },
        400,
      );
    }
  }

  const now = new Date().toISOString();
  const newRow = {
    id: createId('usr'),
    name: data.name,
    email_or_handle: data.email_or_handle,
    role: data.role,
    roll_number: data.roll_number ?? null,
    section_id: sectionId,
    lab_batch: data.lab_batch,
    academic_mode: data.academic_mode,
    preferences_json: JSON.stringify(DEFAULT_USER_PREFERENCES),
    is_deleted: false,
    created_at: now,
  };

  const passwordHash = await hashPassword(data.password ?? SEED_DEFAULT_PASSWORD);
  await db.insert(users).values(newRow);
  await db.insert(userCredentials).values({
    user_id: newRow.id,
    password_hash: passwordHash,
    updated_at: now,
  });

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'user',
    entity_id: newRow.id,
    operation: 'append',
    before_json: null,
    after_json: newRow,
  });

  return c.json({ user: serializeUser(newRow), action_id: audit.id }, 201);
});

userRoutes.patch('/users/:id', requireRoles('admin'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateUserRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid user update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const existingRows = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.is_deleted, false)))
    .limit(1);
  const before = existingRows[0];
  if (!before) {
    return c.json({ error: 'User not found' }, 404);
  }

  const data = parsed.data;
  if (data.email_or_handle && data.email_or_handle !== before.email_or_handle) {
    const dup = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email_or_handle, data.email_or_handle), eq(users.is_deleted, false)))
      .limit(1);
    if (dup[0]) {
      return c.json({ error: 'User with that email_or_handle already exists' }, 409);
    }
  }

  const targetSectionId = data.section_id !== undefined ? data.section_id : before.section_id;
  const targetBatch = data.lab_batch ?? before.lab_batch;

  if (targetSectionId) {
    const secRows = await db
      .select()
      .from(sections)
      .where(and(eq(sections.id, targetSectionId), eq(sections.is_deleted, false)))
      .limit(1);
    const sec = secRows[0];
    if (!sec) {
      return c.json({ error: `Section "${targetSectionId}" not found` }, 404);
    }
    if (!isValidSectionBatch(sec, targetBatch)) {
      return c.json(
        { error: `Invalid lab_batch "${targetBatch}" for section "${sec.code}"` },
        400,
      );
    }
  }

  const updated = {
    ...before,
    name: data.name ?? before.name,
    email_or_handle: data.email_or_handle ?? before.email_or_handle,
    role: data.role ?? before.role,
    roll_number: data.roll_number !== undefined ? data.roll_number : before.roll_number,
    section_id: targetSectionId,
    lab_batch: targetBatch,
    academic_mode: data.academic_mode ?? before.academic_mode,
  };

  await db
    .update(users)
    .set({
      name: updated.name,
      email_or_handle: updated.email_or_handle,
      role: updated.role,
      roll_number: updated.roll_number,
      section_id: updated.section_id,
      lab_batch: updated.lab_batch,
      academic_mode: updated.academic_mode,
    })
    .where(eq(users.id, id));

  if (data.password) {
    const passwordHash = await hashPassword(data.password);
    await db
      .insert(userCredentials)
      .values({ user_id: id, password_hash: passwordHash, updated_at: new Date().toISOString() })
      .onConflictDoUpdate({
        target: userCredentials.user_id,
        set: { password_hash: passwordHash, updated_at: new Date().toISOString() },
      });
  }

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'user',
    entity_id: id,
    operation: 'update',
    before_json: before,
    after_json: updated,
  });

  return c.json({ user: serializeUser(updated), action_id: audit.id });
});

userRoutes.delete('/users/:id', requireRoles('admin'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;

  const existingRows = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.is_deleted, false)))
    .limit(1);
  const before = existingRows[0];
  if (!before) {
    return c.json({ error: 'User not found' }, 404);
  }

  await db.update(users).set({ is_deleted: true }).where(eq(users.id, id));
  const after = { ...before, is_deleted: true };

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'user',
    entity_id: id,
    operation: 'delete',
    before_json: before,
    after_json: after,
  });

  return c.json({ deleted: true, user_id: id, action_id: audit.id });
});
