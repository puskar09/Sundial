import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppDatabase } from './db/client.js';
import type { ServerConfig } from './db/config.js';
import { optionalAuthMiddleware, type AppEnv } from './middleware/context.js';
import { attendanceRoutes } from './routes/attendance.js';
import { auditRoutes } from './routes/audit.js';
import { authRoutes } from './routes/auth.js';
import { calendarRoutes } from './routes/calendar.js';
import { healthRoutes } from './routes/health.js';
import { overrideRoutes } from './routes/overrides.js';
import { realtimeRoutes } from './routes/realtime.js';
import { sectionRoutes } from './routes/sections.js';
import { spaceRoutes } from './routes/spaces.js';
import { subjectRoutes } from './routes/subjects.js';
import { swapRoutes } from './routes/swaps.js';
import { timetableRoutes } from './routes/timetables.js';
import { userRoutes } from './routes/users.js';
import { RealtimeBus } from './services/realtimeBus.js';
import { FreeLocalOcrAdapter, type OcrAdapter } from './services/timetableParser.js';

export interface CreateAppOptions {
  db: AppDatabase;
  config: ServerConfig;
  bus?: RealtimeBus;
  ocrAdapter?: OcrAdapter;
}

export function createApp(options: CreateAppOptions): {
  app: Hono<AppEnv>;
  bus: RealtimeBus;
} {
  const bus = options.bus ?? new RealtimeBus();
  const ocrAdapter = options.ocrAdapter ?? new FreeLocalOcrAdapter();
  const app = new Hono<AppEnv>();

  const allowedOrigins =
    options.config.corsOrigin === '*'
      ? '*'
      : Array.from(
          new Set([
            ...options.config.corsOrigin
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            // Native Capacitor Android Studio / iOS WebView local origins
            'https://localhost',
            'http://localhost',
            'capacitor://localhost',
          ]),
        );

  app.use(
    '*',
    cors({
      origin: allowedOrigins,
      allowHeaders: ['Authorization', 'Content-Type', 'X-Simulated-Time', 'X-Gemini-Api-Key'],
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  );

  app.use('*', async (c, next) => {
    c.set('db', options.db);
    c.set('config', options.config);
    c.set('bus', bus);
    c.set('ocrAdapter', ocrAdapter);
    await next();
  });

  app.use('/api/*', optionalAuthMiddleware);

  app.route('/api', healthRoutes);
  app.route('/api', authRoutes);
  app.route('/api', sectionRoutes);
  app.route('/api', userRoutes);
  app.route('/api', subjectRoutes);
  app.route('/api', timetableRoutes);
  app.route('/api', overrideRoutes);
  app.route('/api', realtimeRoutes);
  app.route('/api', swapRoutes);
  app.route('/api', attendanceRoutes);
  app.route('/api', calendarRoutes);
  app.route('/api', spaceRoutes);
  app.route('/api', auditRoutes);

  app.notFound((c) => c.json({ error: `Route not found: ${c.req.method} ${c.req.path}` }, 404));

  app.onError((err, c) => {
    if (err instanceof RangeError) {
      return c.json({ error: err.message }, 400);
    }
    console.error('[server error]', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return { app, bus };
}
