import { createDatabase } from './client.js';
import { loadDotEnvIfPresent, loadServerConfig } from './config.js';
import { migrateDatabase } from './migrate.js';

async function main() {
  loadDotEnvIfPresent();
  const config = loadServerConfig();
  const handle = await createDatabase(config.databaseUrl, config.databaseAuthToken);
  try {
    await migrateDatabase(handle.client);
    console.log(`Migrated database at ${config.databaseUrl}`);
  } finally {
    handle.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
