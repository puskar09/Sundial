import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { loadServerConfig } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { seedCampusDatabase, SEED_IDS } from './db/seed.js';

async function createTestServer(demoMode: boolean) {
  const handle = await createDatabase(':memory:');
  await migrateDatabase(handle.client);
  await seedCampusDatabase(handle.db);
  const config = loadServerConfig({ demoMode, databaseUrl: ':memory:' });
  const { app } = createApp({ db: handle.db, config });
  return { app, handle };
}

describe('Self-service Sign Up (/api/auth/register) & Login persistence', () => {
  it('registers a new student with scrypt credentials, persists in DB, blocks duplicates, and logs back in', async () => {
    const { app, handle } = await createTestServer(false);
    try {
      // Public section list requires no auth and exposes zero private user/CR IDs
      const secRes = await app.request('/api/auth/sections');
      expect(secRes.status).toBe(200);
      const secData = (await secRes.json()) as {
        sections: Array<Record<string, unknown>>;
      };
      expect(secData.sections.length).toBeGreaterThanOrEqual(6);
      expect(secData.sections[0]).not.toHaveProperty('primary_cr_user_id');

      // Register a brand new student account
      const regRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Ananya Deshmukh',
          email_or_handle: 'Ananya.New@campus.edu',
          password: 'my-secret-pass',
          role: 'student',
          section_id: SEED_IDS.sections.AIMLB,
          lab_batch: 'B1',
          roll_number: 'AIMLB-99',
        }),
      });
      expect(regRes.status).toBe(201);
      const regData = (await regRes.json()) as {
        token: string;
        user: { id: string; email_or_handle: string; role: string; section_id: string; lab_batch: string };
      };
      expect(regData.token).toBeTruthy();
      expect(regData.user.email_or_handle).toBe('ananya.new@campus.edu');
      expect(regData.user.role).toBe('student');
      expect(regData.user.section_id).toBe(SEED_IDS.sections.AIMLB);
      expect(regData.user.lab_batch).toBe('B1');

      // Duplicate email/handle is rejected case-insensitively with 409
      const dupRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Duplicate User',
          email_or_handle: 'ananya.new@campus.edu',
          password: 'another-password',
        }),
      });
      expect(dupRes.status).toBe(409);

      // Admin/CR role cannot be self-registered (400 schema validation)
      const adminRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Actor',
          email_or_handle: 'bad@campus.edu',
          password: 'password123',
          role: 'admin',
        }),
      });
      expect(adminRes.status).toBe(400);

      // Teacher self-registration blocked in strict production mode (DEMO_MODE=false)
      const prodTeacherRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Prof New',
          email_or_handle: 'prof.new@campus.edu',
          password: 'password123',
          role: 'teacher',
        }),
      });
      expect(prodTeacherRes.status).toBe(403);

      // Logout and sign back in with saved credentials
      const logoutRes = await app.request('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${regData.token}` },
      });
      expect(logoutRes.status).toBe(200);

      // Wrong password rejected (401)
      const badLogin = await app.request('/api/auth/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email_or_handle: 'ananya.new@campus.edu',
          password: 'wrong-password',
        }),
      });
      expect(badLogin.status).toBe(401);

      // Correct password succeeds (case-insensitive email) and returns authenticated session
      const loginRes = await app.request('/api/auth/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email_or_handle: 'ANANYA.NEW@campus.edu',
          password: 'my-secret-pass',
        }),
      });
      expect(loginRes.status).toBe(200);
      const loginData = (await loginRes.json()) as {
        token: string;
        user: { id: string; name: string; email_or_handle: string };
      };
      expect(loginData.user.id).toBe(regData.user.id);
      expect(loginData.user.name).toBe('Ananya Deshmukh');

      // Verify newly issued token works on /api/me
      const meRes = await app.request('/api/me', {
        headers: { Authorization: `Bearer ${loginData.token}` },
      });
      expect(meRes.status).toBe(200);
    } finally {
      handle.client.close();
    }
  });
});
