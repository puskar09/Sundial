import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ServerConfig {
  port: number;
  host: string;
  databaseUrl: string;
  databaseAuthToken?: string;
  demoMode: boolean;
  corsOrigin: string;
  sessionTtlHours: number;
  sseTicketTtlSeconds: number;
  sseHeartbeatMs: number;
  ocrEnabled: boolean;
  geminiApiKey?: string;
  geminiModel: string;
}

/**
 * Loads key=value pairs from `.env` (checking cwd and monorepo root) without overwriting
 * variables already set in `targetEnv`. Zero external dependencies.
 */
export function loadDotEnvIfPresent(
  searchDirs: string[] = [process.cwd(), path.resolve(process.cwd(), '..', '..')],
  targetEnv: NodeJS.ProcessEnv = process.env,
): string | null {
  for (const dir of searchDirs) {
    const candidate = path.join(dir, '.env');
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key && targetEnv[key] === undefined) {
        targetEnv[key] = value;
      }
    }
    return candidate;
  }
  return null;
}

/**
 * Pure resolver for a safe local SQLite URL outside OneDrive by default:
 * - If DATABASE_URL is explicitly set, uses it (supports :memory:, file:..., libsql://...).
 * - In test environments (NODE_ENV=test or VITEST), uses :memory:.
 * - On Windows, defaults to %LOCALAPPDATA%\smart-timetable\dev.db.
 * - On POSIX, defaults to ~/.local/share/smart-timetable/dev.db.
 */
export function resolveDefaultDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL && env.DATABASE_URL.trim().length > 0) {
    return env.DATABASE_URL.trim();
  }

  if (env.NODE_ENV === 'test' || env.VITEST === 'true' || env.VITEST === '1') {
    return ':memory:';
  }

  const baseDir =
    process.platform === 'win32'
      ? env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : path.join(os.homedir(), '.local', 'share');

  const dbPath = path.join(baseDir, 'smart-timetable', 'dev.db').replace(/\\/g, '/');
  return `file:${dbPath}`;
}

export function loadServerConfig(
  overrides: Partial<ServerConfig> = {},
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const demoRaw = env.DEMO_MODE ?? 'true';
  return {
    port: overrides.port ?? Number(env.PORT ?? 3001),
    host: overrides.host ?? env.HOST ?? '0.0.0.0',
    databaseUrl: overrides.databaseUrl ?? resolveDefaultDatabaseUrl(env),
    databaseAuthToken: overrides.databaseAuthToken ?? env.DATABASE_AUTH_TOKEN,
    demoMode: overrides.demoMode ?? (demoRaw.toLowerCase() === 'true' || demoRaw === '1'),
    corsOrigin: overrides.corsOrigin ?? env.CORS_ORIGIN ?? 'http://localhost:5173',
    sessionTtlHours: overrides.sessionTtlHours ?? Number(env.SESSION_TTL_HOURS ?? 168),
    sseTicketTtlSeconds: overrides.sseTicketTtlSeconds ?? Number(env.SSE_TICKET_TTL_SECONDS ?? 60),
    sseHeartbeatMs: overrides.sseHeartbeatMs ?? Number(env.SSE_HEARTBEAT_MS ?? 25000),
    ocrEnabled: overrides.ocrEnabled ?? (env.OCR_ENABLED ?? 'true').toLowerCase() !== 'false',
    geminiApiKey: overrides.geminiApiKey ?? (env.GEMINI_API_KEY?.trim() || undefined),
    geminiModel: overrides.geminiModel ?? (env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite'),
  };
}
