import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { loadDotEnvIfPresent, loadServerConfig } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { seedCampusDatabase } from './db/seed.js';

async function bootstrap() {
  loadDotEnvIfPresent();
  const config = loadServerConfig();
  const handle = await createDatabase(config.databaseUrl, config.databaseAuthToken);
  await migrateDatabase(handle.client);
  await seedCampusDatabase(handle.db);

  const { app } = createApp({ db: handle.db, config });

  serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
    },
    (info) => {
      console.log(
        `[smart-timetable/server] Stage V0 listening on http://${info.address}:${info.port} (DEMO_MODE=${config.demoMode}, DB=${config.databaseUrl})`,
      );
    },
  );
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
