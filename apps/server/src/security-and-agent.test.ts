import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { loadServerConfig } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { seedCampusDatabase, SEED_IDS } from './db/seed.js';

async function createLockedServer() {
  const handle = await createDatabase(':memory:');
  await migrateDatabase(handle.client);
  await seedCampusDatabase(handle.db);
  const config = loadServerConfig({ demoMode: false, databaseUrl: ':memory:' });
  const { app } = createApp({ db: handle.db, config });
  return { app, handle };
}

describe('DB Account Lockout (423) & Dual-Engine Student Timetable Import', () => {
  it('enforces 5-strike DB account lockout (423 Locked) even against subsequent valid password', async () => {
    const { app, handle } = await createLockedServer();
    try {
      const regRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Locked Test Student',
          email_or_handle: 'locktest@campus.edu',
          password: 'correct-password',
          role: 'student',
          section_id: SEED_IDS.sections.AIMLB,
        }),
      });
      expect(regRes.status).toBe(201);

      // 4 failed attempts return 401 with decreasing remaining_attempts
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const failRes = await app.request('/api/auth/enter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email_or_handle: 'locktest@campus.edu',
            password: `wrong-${attempt}`,
          }),
        });
        expect(failRes.status).toBe(401);
        const failJson = (await failRes.json()) as { remaining_attempts?: number };
        expect(failJson.remaining_attempts).toBe(5 - attempt);
      }

      // 5th failed attempt locks account in DB -> 423 Locked
      const lockRes = await app.request('/api/auth/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email_or_handle: 'locktest@campus.edu',
          password: 'wrong-5',
        }),
      });
      expect(lockRes.status).toBe(423);
      const lockJson = (await lockRes.json()) as { locked_until?: string; retry_after_seconds?: number };
      expect(lockJson.locked_until).toBeTruthy();
      expect(lockJson.retry_after_seconds).toBeGreaterThan(0);

      // Even the CORRECT password is rejected with 423 while DB lock is active
      const blockedValidRes = await app.request('/api/auth/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email_or_handle: 'locktest@campus.edu',
          password: 'correct-password',
        }),
      });
      expect(blockedValidRes.status).toBe(423);
    } finally {
      handle.client.close();
    }
  });

  it('parses a 2D college matrix timetable with afternoon normalization and imports directly for a student', async () => {
    const { app, handle } = await createLockedServer();
    try {
      const regRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Priya Sharma',
          email_or_handle: 'priya.student@campus.edu',
          password: 'student-pass-123',
          role: 'student',
          section_id: SEED_IDS.sections.AIMLB,
          lab_batch: 'B1',
        }),
      });
      expect(regRes.status).toBe(201);
      const { token } = (await regRes.json()) as { token: string };

      // Parse a 2D matrix college timetable (including afternoon 01:30-02:30 -> 13:30-14:30 & Lunch skip)
      const matrixText = [
        'Day | 09:00-10:00 | 10:15-11:15 | 12:30-01:30 | 01:30-02:30',
        'Mon | OS501 Operating Systems C-301 | ML502 Machine Learning C-302 | Lunch | OS Lab LAB-2 B1',
        'Tue | DBMS504 Database Systems C-301 | Free | Lunch | CN503 Computer Networks C-304',
      ].join('\n');

      const parseRes = await app.request('/api/timetables/parse-upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: matrixText, filename: 'college-grid.txt' }),
      });
      expect(parseRes.status).toBe(200);
      const parsed = (await parseRes.json()) as {
        agent_engine: string;
        agent_trace: string[];
        draft_slots: Array<{
          day_of_week: number;
          start_time: string;
          end_time: string;
          subject_name: string;
          room: string;
          lab_batch: string;
          session_type: string;
        }>;
      };
      expect(parsed.agent_engine).toBe('local_2d_ocr');
      expect(parsed.agent_trace.length).toBeGreaterThanOrEqual(2);
      expect(parsed.draft_slots.length).toBe(5);
      // Verify afternoon 01:30-02:30 normalized cleanly to 13:30-14:30
      const afternoonLab = parsed.draft_slots.find((s) => s.start_time === '13:30');
      expect(afternoonLab).toBeTruthy();
      expect(afternoonLab?.end_time).toBe('14:30');
      expect(afternoonLab?.session_type).toBe('lab');

      // Student imports directly into their personal DB timetable without hitting 403 on shared AIMLB
      const importRes = await app.request('/api/timetables/student-import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          replace_existing: true,
          slots: parsed.draft_slots.map((s) => ({
            subject_name: s.subject_name,
            session_type: s.session_type,
            day_of_week: s.day_of_week,
            start_time: s.start_time,
            end_time: s.end_time,
            room: s.room,
            lab_batch: s.lab_batch,
          })),
        }),
      });
      expect(importRes.status).toBe(201);
      const imported = (await importRes.json()) as {
        committed_count: number;
        section: { id: string; code: string };
        user: { section_id: string };
      };
      expect(imported.committed_count).toBe(5);
      expect(imported.user.section_id).toBe(imported.section.id);

      // Verify slots persisted in DB for the student's imported section
      const slotsRes = await app.request(
        `/api/timetables/slots?section_id=${encodeURIComponent(imported.section.id)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(slotsRes.status).toBe(200);
      const slotsJson = (await slotsRes.json()) as { slots: unknown[] };
      expect(slotsJson.slots.length).toBe(5);
    } finally {
      handle.client.close();
    }
  });

  it('allows ALL 4 roles (Student, CR, Teacher, Admin) to parse and commit uploaded timetables cleanly', async () => {
    const { app, handle } = await createLockedServer();
    try {
      const roles: Array<{
        label: string;
        email: string;
        endpoint: '/api/timetables/student-import' | '/api/timetables/commit-draft';
        sectionId: string;
        roomPrefix: string;
      }> = [
        { label: 'student', email: 'puskar.mishra@campus.edu', endpoint: '/api/timetables/student-import', sectionId: SEED_IDS.sections.AIMLB, roomPrefix: 'C-3' },
        { label: 'cr', email: 'aarav.verma@campus.edu', endpoint: '/api/timetables/commit-draft', sectionId: SEED_IDS.sections.AIMLB, roomPrefix: 'C-3' },
        { label: 'teacher', email: 'r.sharma@campus.edu', endpoint: '/api/timetables/commit-draft', sectionId: SEED_IDS.sections.AIMLB, roomPrefix: 'C-3' },
        { label: 'admin', email: 'admin@campus.edu', endpoint: '/api/timetables/commit-draft', sectionId: SEED_IDS.sections.CSCA, roomPrefix: 'C-4' },
      ];

      for (const r of roles) {
        const roleSampleText = [
          'Monday',
          `09:00-10:00 Operating Systems ${r.roomPrefix}01`,
          `10:15-11:15 Machine Learning ${r.roomPrefix}02`,
        ].join('\n');
        const loginRes = await app.request('/api/auth/enter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email_or_handle: r.email, password: 'campus123' }),
        });
        expect(loginRes.status, `${r.label} login`).toBe(200);
        const { token } = (await loginRes.json()) as { token: string };

        const parseRes = await app.request('/api/timetables/parse-upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: roleSampleText, filename: `${r.label}-tt.txt` }),
        });
        expect(parseRes.status, `${r.label} parse-upload`).toBe(200);
        const parsed = (await parseRes.json()) as {
          draft_slots: Array<{
            day_of_week: number;
            start_time: string;
            end_time: string;
            subject_name: string;
            room: string;
            lab_batch: string;
            session_type: string;
          }>;
        };
        expect(parsed.draft_slots.length).toBe(2);

        const payload =
          r.endpoint === '/api/timetables/student-import'
            ? { replace_existing: true, slots: parsed.draft_slots }
            : { section_id: r.sectionId, replace_existing: true, slots: parsed.draft_slots };

        const commitRes = await app.request(r.endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        expect(commitRes.status, `${r.label} commit`).toBe(201);
        const committed = (await commitRes.json()) as { committed_count: number };
        expect(committed.committed_count).toBe(2);
      }
    } finally {
      handle.client.close();
    }
  });
});
