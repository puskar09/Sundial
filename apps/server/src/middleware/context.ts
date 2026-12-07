import type { UserRole } from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppDatabase } from '../db/client.js';
import type { ServerConfig } from '../db/config.js';
import { authSessions, users, type UserRow } from '../db/schema.js';
import type { RealtimeBus } from '../services/realtimeBus.js';
import type { OcrAdapter } from '../services/timetableParser.js';

export interface AppVariables {
  db: AppDatabase;
  config: ServerConfig;
  bus: RealtimeBus;
  ocrAdapter: OcrAdapter;
  user: UserRow | null;
  sessionToken: string | null;
  effectiveNowIso: string;
}

export type AppEnv = {
  Variables: AppVariables;
};

export type AppContext = Context<AppEnv>;

export function extractBearerToken(c: AppContext): string | null {
  const auth = c.req.header('Authorization');
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim() || null;
}

/**
 * Resolves effective wall-clock time.
 * Strictly honors X-Simulated-Time / ?simTime= ONLY when DEMO_MODE=true.
 */
export function resolveEffectiveNowIso(c: AppContext): string {
  const config = c.get('config');
  if (config.demoMode) {
    const rawSim = c.req.header('X-Simulated-Time') ?? c.req.query('simTime');
    if (rawSim) {
      const parsed = new Date(rawSim);
      if (!Number.isNaN(parsed.getTime())) {
        return rawSim;
      }
    }
  }
  return new Date().toISOString();
}

export const optionalAuthMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('effectiveNowIso', resolveEffectiveNowIso(c));

  const token = extractBearerToken(c);
  if (!token) {
    c.set('user', null);
    c.set('sessionToken', null);
    await next();
    return;
  }

  const db = c.get('db');
  const rows = await db
    .select({
      session: authSessions,
      user: users,
    })
    .from(authSessions)
    .innerJoin(users, eq(authSessions.user_id, users.id))
    .where(and(eq(authSessions.token, token), eq(users.is_deleted, false)))
    .limit(1);

  const match = rows[0];
  if (!match || new Date(match.session.expires_at).getTime() <= Date.now()) {
    c.set('user', null);
    c.set('sessionToken', null);
    await next();
    return;
  }

  c.set('user', match.user);
  c.set('sessionToken', token);
  await next();
};

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  await next();
};

export function requireRoles(...allowed: UserRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Authentication required' }, 401);
    }
    if (!allowed.includes(user.role as UserRole)) {
      return c.json({ error: `Forbidden: requires role ${allowed.join(' | ')}` }, 403);
    }
    await next();
  };
}
