import { createDatabase } from './client.js';
import { loadDotEnvIfPresent, loadServerConfig } from './config.js';
import { migrateDatabase } from './migrate.js';
import { seedCampusDatabase } from './seed.js';

async function main() {
  loadDotEnvIfPresent();
  const config = loadServerConfig();
  const handle = await createDatabase(config.databaseUrl, config.databaseAuthToken);
  try {
    await migrateDatabase(handle.client);
    await seedCampusDatabase(handle.db);
    console.log(`Seeded database at ${config.databaseUrl}`);
  } finally {
    handle.close();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
