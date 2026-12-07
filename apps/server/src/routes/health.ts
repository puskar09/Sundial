import { Hono } from 'hono';
import type { AppEnv } from '../middleware/context.js';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/health', (c) => {
  const config = c.get('config');
  return c.json({
    status: 'ok',
    stage: 'V0',
    demo_mode: config.demoMode,
    current_time: c.get('effectiveNowIso'),
  });
});
