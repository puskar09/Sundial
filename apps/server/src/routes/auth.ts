import {
  AuthEnterRequestSchema,
  AuthRegisterRequestSchema,
  DEFAULT_USER_PREFERENCES,
  DemoSwitchRoleRequestSchema,
  UpdateMyPreferencesRequestSchema,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDatabase } from '../db/client.js';
import { authSessions, sections, userCredentials, users, type UserRow } from '../db/schema.js';
import { resetAndSeedDatabase, SEED_IDS } from '../db/seed.js';
import { requireAuth, type AppEnv } from '../middleware/context.js';
import { createId, generateSecureToken, hashPassword, verifyPassword } from '../services/crypto.js';
import { isValidSectionBatch } from '../services/rbac.js';
import { parseJsonArray, parseUserPreferences, serializeUser } from '../services/serializers.js';

export const authRoutes = new Hono<AppEnv>();

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;

type PasswordAuthResult =
  | { ok: true; user: UserRow }
  | {
      ok: false;
      status: 401 | 423;
      error: string;
      locked_until?: string;
      retry_after_seconds?: number;
      remaining_attempts?: number;
    };

async function authenticateWithPassword(
  db: AppDatabase,
  emailOrHandle: string,
  password: string,
): Promise<PasswordAuthResult> {
  const normalizedHandle = emailOrHandle.trim().toLowerCase();
  const userRows = await db
    .select()
    .from(users)
    .where(
      and(
        sql`lower(${users.email_or_handle}) = ${normalizedHandle}`,
        eq(users.is_deleted, false),
      ),
    )
    .limit(1);
  const user = userRows[0];
  if (!user) {
    return { ok: false, status: 401, error: 'Invalid credentials' };
  }

  const credRows = await db
    .select()
    .from(userCredentials)
    .where(eq(userCredentials.user_id, user.id))
    .limit(1);
  const cred = credRows[0];
  if (!cred) {
    return { ok: false, status: 401, error: 'Invalid credentials' };
  }

  const nowMs = Date.now();
  if (cred.locked_until) {
    const lockedUntilMs = Date.parse(cred.locked_until);
    if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
      const retrySec = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000));
      const mins = Math.floor(retrySec / 60);
      const secs = retrySec % 60;
      const waitLabel = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
      return {
        ok: false,
        status: 423,
        error: `Account temporarily locked in database after ${MAX_FAILED_LOGIN_ATTEMPTS} failed attempts. Try again in ${waitLabel}.`,
        locked_until: cred.locked_until,
        retry_after_seconds: retrySec,
      };
    }
  }

  const valid = await verifyPassword(password, cred.password_hash);
  if (!valid) {
    // If an old lockout just expired, restart counter from 1
    const baseFailures =
      cred.locked_until && Date.parse(cred.locked_until) <= nowMs ? 0 : cred.failed_attempts;
    const nextFailures = baseFailures + 1;
    const nowIso = new Date(nowMs).toISOString();

    if (nextFailures >= MAX_FAILED_LOGIN_ATTEMPTS) {
      const lockedUntilIso = new Date(nowMs + ACCOUNT_LOCKOUT_MS).toISOString();
      await db
        .update(userCredentials)
        .set({
          failed_attempts: nextFailures,
          locked_until: lockedUntilIso,
          updated_at: nowIso,
        })
        .where(eq(userCredentials.user_id, user.id));
      return {
        ok: false,
        status: 423,
        error: `Account locked in database for 15 minutes after ${MAX_FAILED_LOGIN_ATTEMPTS} failed sign-in attempts.`,
        locked_until: lockedUntilIso,
        retry_after_seconds: Math.ceil(ACCOUNT_LOCKOUT_MS / 1000),
      };
    }

    await db
      .update(userCredentials)
      .set({
        failed_attempts: nextFailures,
        locked_until: null,
        updated_at: nowIso,
      })
      .where(eq(userCredentials.user_id, user.id));

    const remaining = MAX_FAILED_LOGIN_ATTEMPTS - nextFailures;
    return {
      ok: false,
      status: 401,
      error: `Invalid credentials (${remaining} attempt${remaining === 1 ? '' : 's'} left before temporary account lock).`,
      remaining_attempts: remaining,
    };
  }

  if (cred.failed_attempts > 0 || cred.locked_until !== null) {
    await db
      .update(userCredentials)
      .set({
        failed_attempts: 0,
        locked_until: null,
        updated_at: new Date(nowMs).toISOString(),
      })
      .where(eq(userCredentials.user_id, user.id));
  }

  return { ok: true, user };
}

const DEMO_DEFAULT_USER_BY_ROLE: Record<UserRole, string> = {
  student: SEED_IDS.users.puskar,
  cr: SEED_IDS.users.aimlbCr,
  teacher: SEED_IDS.users.teacherOs,
  admin: SEED_IDS.users.admin,
};

async function findDemoUser(
  db: AppDatabase,
  params: { role?: UserRole; user_id?: string; email_or_handle?: string },
): Promise<UserRow | null> {
  if (params.user_id) {
    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.id, params.user_id), eq(users.is_deleted, false)))
      .limit(1);
    return rows[0] ?? null;
  }

  if (params.email_or_handle) {
    const rows = await db
      .select()
      .from(users)
      .where(
        and(eq(users.email_or_handle, params.email_or_handle), eq(users.is_deleted, false)),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  const targetRole: UserRole = params.role ?? 'student';
  const preferredId = DEMO_DEFAULT_USER_BY_ROLE[targetRole];
  const preferred = await db
    .select()
    .from(users)
    .where(and(eq(users.id, preferredId), eq(users.is_deleted, false)))
    .limit(1);
  if (preferred[0]) return preferred[0];

  const fallback = await db
    .select()
    .from(users)
    .where(and(eq(users.role, targetRole), eq(users.is_deleted, false)))
    .limit(1);
  return fallback[0] ?? null;
}

async function createSessionForUser(
  db: AppDatabase,
  userId: string,
  ttlHours: number,
): Promise<{ token: string; expires_at: string }> {
  const token = generateSecureToken();
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 3600 * 1000);
  await db.insert(authSessions).values({
    token,
    user_id: userId,
    expires_at: expires.toISOString(),
    created_at: now.toISOString(),
  });
  return { token, expires_at: expires.toISOString() };
}

authRoutes.get('/auth/sections', async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(sections).where(eq(sections.is_deleted, false));
  return c.json({
    sections: rows.map((r) => ({
      id: r.id,
      code: r.code,
      department: r.department,
      semester_or_grade: r.semester_or_grade,
      batches: parseJsonArray<string>(r.batches_json, ['B1', 'B2']),
    })),
  });
});

authRoutes.post('/auth/register', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = AuthRegisterRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid sign-up details', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const config = c.get('config');
  const data = parsed.data;

  if (!config.demoMode && data.role !== 'student') {
    return c.json(
      { error: 'Self-registration is restricted to student accounts in production mode' },
      403,
    );
  }

  const normalizedHandle = data.email_or_handle.trim().toLowerCase();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        sql`lower(${users.email_or_handle}) = ${normalizedHandle}`,
        eq(users.is_deleted, false),
      ),
    )
    .limit(1);

  if (existing[0]) {
    return c.json({ error: 'An account with this email or handle already exists' }, 409);
  }

  let sectionId: string | null = data.role === 'teacher' ? null : (data.section_id ?? null);
  let labBatch = data.role === 'teacher' ? 'ALL' : data.lab_batch;

  if (data.role === 'student') {
    if (!sectionId) {
      const firstSec = await db
        .select()
        .from(sections)
        .where(eq(sections.is_deleted, false))
        .limit(1);
      sectionId = firstSec[0]?.id ?? null;
    }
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
      if (!isValidSectionBatch(sec, labBatch)) {
        labBatch = 'ALL';
      }
    }
  }

  const now = new Date().toISOString();
  const newUser: UserRow = {
    id: createId('usr'),
    name: data.name.trim(),
    email_or_handle: normalizedHandle,
    role: data.role,
    roll_number: data.role === 'student' ? (data.roll_number?.trim() || null) : null,
    section_id: sectionId,
    lab_batch: labBatch,
    academic_mode: data.academic_mode,
    preferences_json: JSON.stringify(DEFAULT_USER_PREFERENCES),
    is_deleted: false,
    created_at: now,
  };

  const passwordHash = await hashPassword(data.password);

  try {
    await db.transaction(async (tx) => {
      await tx.insert(users).values(newUser);
      await tx.insert(userCredentials).values({
        user_id: newUser.id,
        password_hash: passwordHash,
        failed_attempts: 0,
        locked_until: null,
        updated_at: now,
      });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint|SQLITE_CONSTRAINT/i.test(msg)) {
      return c.json({ error: 'An account with this email or handle already exists' }, 409);
    }
    throw err;
  }

  const session = await createSessionForUser(db, newUser.id, config.sessionTtlHours);
  return c.json(
    {
      token: session.token,
      expires_at: session.expires_at,
      demo_mode: config.demoMode,
      user: serializeUser(newUser),
    },
    201,
  );
});

authRoutes.post('/auth/enter', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = AuthEnterRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid auth payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const config = c.get('config');
  const data = parsed.data;

  // Production mode (DEMO_MODE=false): strictly requires email_or_handle + scrypt password
  if (!config.demoMode) {
    if (!data.email_or_handle || !data.password) {
      return c.json(
        { error: 'Production mode requires email_or_handle and password' },
        401,
      );
    }

    const result = await authenticateWithPassword(db, data.email_or_handle, data.password);
    if (!result.ok) {
      return c.json(
        {
          error: result.error,
          ...(result.locked_until ? { locked_until: result.locked_until } : {}),
          ...(result.retry_after_seconds !== undefined
            ? { retry_after_seconds: result.retry_after_seconds }
            : {}),
          ...(result.remaining_attempts !== undefined
            ? { remaining_attempts: result.remaining_attempts }
            : {}),
        },
        result.status,
      );
    }

    const session = await createSessionForUser(db, result.user.id, config.sessionTtlHours);
    return c.json({
      token: session.token,
      expires_at: session.expires_at,
      demo_mode: false,
      user: serializeUser(result.user),
    });
  }

  // Demo mode: supports either password credentials OR 1-tap role/user_id entry
  if (data.email_or_handle && data.password) {
    const result = await authenticateWithPassword(db, data.email_or_handle, data.password);
    if (!result.ok) {
      return c.json(
        {
          error: result.error,
          ...(result.locked_until ? { locked_until: result.locked_until } : {}),
          ...(result.retry_after_seconds !== undefined
            ? { retry_after_seconds: result.retry_after_seconds }
            : {}),
          ...(result.remaining_attempts !== undefined
            ? { remaining_attempts: result.remaining_attempts }
            : {}),
        },
        result.status,
      );
    }

    const session = await createSessionForUser(db, result.user.id, config.sessionTtlHours);
    return c.json({
      token: session.token,
      expires_at: session.expires_at,
      demo_mode: true,
      user: serializeUser(result.user),
    });
  }

  const demoUser = await findDemoUser(db, data);
  if (!demoUser) {
    return c.json({ error: 'Requested demo user or role not found' }, 404);
  }

  const session = await createSessionForUser(db, demoUser.id, config.sessionTtlHours);
  return c.json({
    token: session.token,
    expires_at: session.expires_at,
    demo_mode: true,
    user: serializeUser(demoUser),
  });
});

authRoutes.post('/auth/logout', requireAuth, async (c) => {
  const token = c.get('sessionToken');
  if (token) {
    await c.get('db').delete(authSessions).where(eq(authSessions.token, token));
  }
  return c.json({ logged_out: true });
});

authRoutes.get('/me', requireAuth, (c) => {
  const user = c.get('user')!;
  const config = c.get('config');
  return c.json({
    user: serializeUser(user),
    demo_mode: config.demoMode,
    current_time: c.get('effectiveNowIso'),
  });
});

authRoutes.patch('/me/preferences', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateMyPreferencesRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid preferences update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const current = c.get('user')!;
  const data = parsed.data;

  const targetSectionId = data.section_id !== undefined ? data.section_id : current.section_id;
  const targetBatch = data.lab_batch !== undefined ? data.lab_batch : current.lab_batch;

  if (targetSectionId && (data.section_id !== undefined || data.lab_batch !== undefined)) {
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

  const mergedPrefs = {
    ...parseUserPreferences(current.preferences_json),
    ...(data.preferences ?? {}),
  };

  await db
    .update(users)
    .set({
      preferences_json: JSON.stringify(mergedPrefs),
      academic_mode: data.academic_mode ?? current.academic_mode,
      section_id: targetSectionId,
      lab_batch: targetBatch,
      roll_number: data.roll_number !== undefined ? data.roll_number : current.roll_number,
    })
    .where(eq(users.id, current.id));

  const updated = (await db.select().from(users).where(eq(users.id, current.id)).limit(1))[0]!;
  return c.json({ user: serializeUser(updated) });
});

authRoutes.post('/demo/switch-role', async (c) => {
  const config = c.get('config');
  if (!config.demoMode) {
    return c.json({ error: 'Demo mode is disabled' }, 403);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = DemoSwitchRoleRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid role switch payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const target = await findDemoUser(db, parsed.data);
  if (!target) {
    return c.json({ error: 'Target demo role/user not found' }, 404);
  }

  // Invalidate previous session token if provided
  const oldToken = c.get('sessionToken');
  if (oldToken) {
    await db.delete(authSessions).where(eq(authSessions.token, oldToken));
  }

  const session = await createSessionForUser(db, target.id, config.sessionTtlHours);
  return c.json({
    token: session.token,
    expires_at: session.expires_at,
    demo_mode: true,
    user: serializeUser(target),
  });
});

authRoutes.post('/demo/reset', async (c) => {
  const config = c.get('config');
  if (!config.demoMode) {
    return c.json({ error: 'Demo mode is disabled' }, 403);
  }

  const db = c.get('db');
  const currentUserId = c.get('user')?.id ?? SEED_IDS.users.puskar;
  await resetAndSeedDatabase(db);

  const restoredUser =
    (
      await db
        .select()
        .from(users)
        .where(and(eq(users.id, currentUserId), eq(users.is_deleted, false)))
        .limit(1)
    )[0] ??
    (await db.select().from(users).where(eq(users.id, SEED_IDS.users.puskar)).limit(1))[0]!;

  const session = await createSessionForUser(db, restoredUser.id, config.sessionTtlHours);
  return c.json({
    reset: true,
    token: session.token,
    expires_at: session.expires_at,
    user: serializeUser(restoredUser),
  });
});
