import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { DraftSlotSchema } from '@smart-timetable/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { loadDotEnvIfPresent, loadServerConfig } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { sections } from './db/schema.js';
import { SEED_IDS, seedCampusDatabase } from './db/seed.js';
import { RealtimeBus } from './services/realtimeBus.js';
import {
  FreeLocalOcrAdapter,
  parseLinesToDraftSlots,
  parseTimetableUpload,
} from './services/timetableParser.js';

interface AdversarialHarness {
  handle: DatabaseHandle;
  app: ReturnType<typeof createApp>['app'];
  bus: RealtimeBus;
  req: (
    url: string,
    init?: RequestInit & { token?: string; simTime?: string },
  ) => Promise<Response>;
  login: (params: { role?: string; user_id?: string }) => Promise<{
    token: string;
    user: { id: string; role: string };
  }>;
}

async function createHarness(options?: {
  sseHeartbeatMs?: number;
}): Promise<AdversarialHarness> {
  const handle = await createDatabase(':memory:');
  await migrateDatabase(handle.client);
  await seedCampusDatabase(handle.db);

  const bus = new RealtimeBus();
  const { app } = createApp({
    db: handle.db,
    config: loadServerConfig({
      databaseUrl: ':memory:',
      demoMode: true,
      sseHeartbeatMs: options?.sseHeartbeatMs ?? 60_000,
    }),
    bus,
  });

  const req: AdversarialHarness['req'] = (url, init) => {
    const headers = new Headers(init?.headers);
    if (init?.token) headers.set('Authorization', `Bearer ${init.token}`);
    if (init?.simTime) headers.set('X-Simulated-Time', init.simTime);
    if (init?.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return Promise.resolve(app.request(url, { ...init, headers }));
  };

  const login: AdversarialHarness['login'] = async (params) => {
    const res = await req('/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { token: string; user: { id: string; role: string } };
  };

  return { handle, app, bus, req, login };
}

describe('Stage V0 Adversarial Security, Undo, Concurrency, OCR & Live TCP Verification', () => {
  const tempPaths: string[] = [];

  afterEach(() => {
    for (const p of tempPaths.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.rmSync(`${p}${suffix}`, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      }
    }
  });

  it('blocks unassigned teacher privacy leaks & privilege escalation across attendance, rosters, users, sections, subjects, slots, and calendar', async () => {
    const h = await createHarness();
    try {
      // teacherCn teaches AIMLB, CSCA, CSCC — NOT assigned to AIMLA or CSCB!
      const teacherCn = await h.login({ user_id: SEED_IDS.users.teacherCn });
      const teacherOs = await h.login({ user_id: SEED_IDS.users.teacherOs });
      const aimlbCr = await h.login({ user_id: SEED_IDS.users.aimlbCr });
      const admin = await h.login({ role: 'admin' });

      // Seed an attendance session in AIMLA (unassigned to teacherCn)
      const aimlaAttRes = await h.req('/api/attendance/sessions', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          subject_id: SEED_IDS.subjects.aimlaOs,
          section_id: SEED_IDS.sections.AIMLA,
          session_date: '2026-12-03',
          records: [{ student_id: SEED_IDS.users.aimlaStudent, present: false }],
        }),
      });
      expect(aimlaAttRes.status).toBe(201);

      // 1. GET /api/attendance/sessions WITHOUT section_id MUST NOT leak AIMLA sessions to teacherCn
      const allSessRes = await h.req('/api/attendance/sessions', { token: teacherCn.token });
      expect(allSessRes.status).toBe(200);
      const { sessions } = (await allSessRes.json()) as {
        sessions: Array<{ section_id: string }>;
      };
      expect(sessions.some((s) => s.section_id === SEED_IDS.sections.AIMLA)).toBe(false);

      // 2. GET /api/sections/AIMLA/roster MUST strip private fields for unassigned teacherCn
      const unassignedRosterRes = await h.req(`/api/sections/${SEED_IDS.sections.AIMLA}/roster`, {
        token: teacherCn.token,
      });
      expect(unassignedRosterRes.status).toBe(200);
      const unassignedRoster = (await unassignedRosterRes.json()) as {
        members: Array<Record<string, unknown>>;
      };
      for (const m of unassignedRoster.members) {
        expect(m).not.toHaveProperty('email_or_handle');
        expect(m).not.toHaveProperty('preferences_json');
      }

      // Assigned teacherOs DOES receive full roster DTOs for AIMLA
      const assignedRosterRes = await h.req(`/api/sections/${SEED_IDS.sections.AIMLA}/roster`, {
        token: teacherOs.token,
      });
      const assignedRoster = (await assignedRosterRes.json()) as {
        members: Array<Record<string, unknown>>;
      };
      expect(assignedRoster.members[0]).toHaveProperty('email_or_handle');

      // 3. GET /api/users & /api/users/:id block unassigned section students and Admin profile
      const usersUnassignedSec = await h.req(`/api/users?section_id=${SEED_IDS.sections.AIMLA}`, {
        token: teacherCn.token,
      });
      expect(usersUnassignedSec.status).toBe(403);

      const usersAll = await h.req('/api/users', { token: teacherCn.token });
      expect(usersAll.status).toBe(200);
      const { users } = (await usersAll.json()) as { users: Array<{ id: string; role: string }> };
      expect(users.some((u) => u.id === SEED_IDS.users.aimlaStudent)).toBe(false);
      expect(users.some((u) => u.role === 'admin')).toBe(false);

      const inspectUnassignedStudent = await h.req(`/api/users/${SEED_IDS.users.aimlaStudent}`, {
        token: teacherCn.token,
      });
      expect(inspectUnassignedStudent.status).toBe(403);

      const inspectAdmin = await h.req(`/api/users/${SEED_IDS.users.admin}`, {
        token: teacherCn.token,
      });
      expect(inspectAdmin.status).toBe(403);

      // 4. Privilege escalation blocked: teacherCn cannot add subject/slot or edit unassigned AIMLA
      const escalateSubject = await h.req('/api/subjects', {
        method: 'POST',
        token: teacherCn.token,
        body: JSON.stringify({
          section_id: SEED_IDS.sections.AIMLA,
          code: 'HACK101',
          name: 'Privilege Escalation',
          teacher_id: SEED_IDS.users.teacherCn,
        }),
      });
      expect(escalateSubject.status).toBe(403);

      const escalateSlot = await h.req('/api/timetables/slots', {
        method: 'POST',
        token: teacherCn.token,
        body: JSON.stringify({
          section_id: SEED_IDS.sections.AIMLA,
          subject_id: SEED_IDS.subjects.aimlaOs,
          teacher_id: SEED_IDS.users.teacherCn,
          day_of_week: 6,
          start_time: '09:00',
          end_time: '10:00',
          room: 'C-999',
        }),
      });
      expect(escalateSlot.status).toBe(403);

      const patchUnassignedSec = await h.req(`/api/sections/${SEED_IDS.sections.AIMLA}`, {
        method: 'PATCH',
        token: teacherCn.token,
        body: JSON.stringify({ attendance_threshold: 0.5 }),
      });
      expect(patchUnassignedSec.status).toBe(403);

      // 5. Cross-section calendar edit/delete blocked for foreign CR and unassigned teacher
      const aimlaCalRes = await h.req('/api/calendar/events', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          scope: 'section',
          section_id: SEED_IDS.sections.AIMLA,
          title: 'AIMLA Internal Quiz',
          event_type: 'exam',
          start_datetime: '2026-12-14T10:00:00Z',
          end_datetime: '2026-12-14T11:00:00Z',
        }),
      });
      expect(aimlaCalRes.status).toBe(201);
      const { event: aimlaEv } = (await aimlaCalRes.json()) as { event: { id: string } };

      const foreignCrEdit = await h.req(`/api/calendar/events/${aimlaEv.id}`, {
        method: 'PATCH',
        token: aimlbCr.token,
        body: JSON.stringify({ title: 'Tampered by AIMLB CR' }),
      });
      expect(foreignCrEdit.status).toBe(403);

      const unassignedTeacherDel = await h.req(`/api/calendar/events/${aimlaEv.id}`, {
        method: 'DELETE',
        token: teacherCn.token,
      });
      expect(unassignedTeacherDel.status).toBe(403);

      // Inverted start/end datetime on PATCH rejected with 400
      const invertedPatch = await h.req(`/api/calendar/events/${aimlaEv.id}`, {
        method: 'PATCH',
        token: admin.token,
        body: JSON.stringify({
          start_datetime: '2026-12-14T12:00:00Z',
          end_datetime: '2026-12-14T10:00:00Z',
        }),
      });
      expect(invertedPatch.status).toBe(400);
    } finally {
      h.handle.close();
    }
  });

  it('reconciles cascading Universal Undo cleanly for holidays, overrides (preserving conducted roll-calls), faculty swaps, attendance records, and concurrent double-undo', async () => {
    const h = await createHarness();
    try {
      const admin = await h.login({ role: 'admin' });
      const teacherOs = await h.login({ user_id: SEED_IDS.users.teacherOs });
      const teacherMl = await h.login({ user_id: SEED_IDS.users.teacherMl });
      const cr = await h.login({ user_id: SEED_IDS.users.aimlbCr });
      const puskar = await h.login({ user_id: SEED_IDS.users.puskar });

      const getOsSummary = async () => {
        const res = await h.req(`/api/attendance/student/${SEED_IDS.users.puskar}/summary`, {
          token: puskar.token,
        });
        const json = (await res.json()) as {
          subjects: Array<{
            subject_id: string;
            attended_units: number;
            total_units: number;
            excluded_holiday_sessions: number;
            excluded_cancelled_sessions: number;
          }>;
        };
        return json.subjects.find((s) => s.subject_id === SEED_IDS.subjects.aimlbOs)!;
      };

      const initialOs = await getOsSummary();
      expect(initialOs.total_units).toBe(2);
      expect(initialOs.attended_units).toBe(2);

      // 1. Holiday Create -> Undo reverts auto_excluded_holiday sessions back to conducted!
      const pubHol = await h.req('/api/calendar/events', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          scope: 'campus_global',
          title: 'Accidental Holiday',
          event_type: 'holiday',
          start_datetime: '2026-11-30T00:00:00Z',
          end_datetime: '2026-11-30T23:59:59Z',
          excludes_attendance: true,
        }),
      });
      expect(pubHol.status).toBe(201);
      const { action_id: holActionId } = (await pubHol.json()) as { action_id: string };
      expect((await getOsSummary()).total_units).toBe(1);
      expect((await getOsSummary()).excluded_holiday_sessions).toBe(1);

      // Concurrent double-undo on holiday creation: strictly ONE 200 and ONE 409!
      const [undoA, undoB] = await Promise.all([
        h.req(`/api/audit/${holActionId}/undo`, { method: 'POST', token: admin.token }),
        h.req(`/api/audit/${holActionId}/undo`, { method: 'POST', token: admin.token }),
      ]);
      expect([undoA.status, undoB.status].sort()).toEqual([200, 409]);

      const afterHolidayUndo = await getOsSummary();
      expect(afterHolidayUndo.total_units).toBe(2);
      expect(afterHolidayUndo.excluded_holiday_sessions).toBe(0);

      // 1b. Holiday DELETE -> reverts auto_excluded_holiday; Undo DELETE -> re-applies auto_excluded_holiday!
      const pubHol2 = await h.req('/api/calendar/events', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          scope: 'campus_global',
          title: 'Second Holiday',
          event_type: 'holiday',
          start_datetime: '2026-11-30T00:00:00Z',
          end_datetime: '2026-11-30T23:59:59Z',
          excludes_attendance: true,
        }),
      });
      const { event: hol2 } = (await pubHol2.json()) as { event: { id: string } };
      expect((await getOsSummary()).excluded_holiday_sessions).toBe(1);

      const delHol2 = await h.req(`/api/calendar/events/${hol2.id}`, {
        method: 'DELETE',
        token: admin.token,
      });
      expect(delHol2.status).toBe(200);
      const { action_id: delHolActionId } = (await delHol2.json()) as { action_id: string };
      expect((await getOsSummary()).excluded_holiday_sessions).toBe(0);
      expect((await getOsSummary()).total_units).toBe(2);

      const undoDelHol2 = await h.req(`/api/audit/${delHolActionId}/undo`, {
        method: 'POST',
        token: admin.token,
      });
      expect(undoDelHol2.status).toBe(200);
      expect((await getOsSummary()).excluded_holiday_sessions).toBe(1);
      expect((await getOsSummary()).total_units).toBe(1);

      // Clean up hol2 so subsequent assertions start from clean 2/2 OS sessions
      await h.req(`/api/calendar/events/${hol2.id}`, { method: 'DELETE', token: admin.token });
      expect((await getOsSummary()).total_units).toBe(2);

      // 2. Pre-existing conducted session -> verified cancel -> revert MUST restore session (NOT soft-delete!)
      const cancelExisting = await h.req('/api/overrides', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          slot_id: SEED_IDS.slots.aimlbMonOs,
          section_id: SEED_IDS.sections.AIMLB,
          target_date: '2026-11-30', // Has seeded conducted session with 7 student records!
          override_type: 'cancelled',
          reason_code: 'class_cancelled',
        }),
      });
      expect(cancelExisting.status).toBe(201);
      const { override: cancelOvr } = (await cancelExisting.json()) as {
        override: { id: string };
      };
      expect((await getOsSummary()).total_units).toBe(1);
      expect((await getOsSummary()).excluded_cancelled_sessions).toBe(1);

      const revertExisting = await h.req(`/api/overrides/${cancelOvr.id}/revert`, {
        method: 'PATCH',
        token: teacherOs.token,
      });
      expect(revertExisting.status).toBe(200);
      // Session & Puskar's present record MUST be restored intact!
      const afterRevertExisting = await getOsSummary();
      expect(afterRevertExisting.total_units).toBe(2);
      expect(afterRevertExisting.attended_units).toBe(2);
      expect(afterRevertExisting.excluded_cancelled_sessions).toBe(0);

      // 3. Decision #4 Undo Verify: CR cancel -> Teacher Verify -> Undo Verify restores pending_teacher_ack & removes exclusion
      const crCancel = await h.req('/api/overrides', {
        method: 'POST',
        token: cr.token,
        body: JSON.stringify({
          slot_id: SEED_IDS.slots.aimlbMonOs,
          section_id: SEED_IDS.sections.AIMLB,
          target_date: '2026-12-07',
          override_type: 'cancelled',
          reason_code: 'faculty_meeting',
        }),
      });
      const { override: crOvr } = (await crCancel.json()) as { override: { id: string } };
      const verifyRes = await h.req(`/api/overrides/${crOvr.id}/verify`, {
        method: 'PATCH',
        token: teacherOs.token,
      });
      const { action_id: verifyActionId } = (await verifyRes.json()) as { action_id: string };
      expect((await getOsSummary()).excluded_cancelled_sessions).toBe(1);

      const undoVerify = await h.req(`/api/audit/${verifyActionId}/undo`, {
        method: 'POST',
        token: teacherOs.token,
      });
      expect(undoVerify.status).toBe(200);
      expect((await getOsSummary()).excluded_cancelled_sessions).toBe(0);

      // 4. Attendance Session PATCH records undo restores student Present/Absent mark!
      const patchAtt = await h.req('/api/attendance/sessions/att_sess_os_1', {
        method: 'PATCH',
        token: teacherOs.token,
        body: JSON.stringify({
          records: [{ student_id: SEED_IDS.users.puskar, present: false }],
        }),
      });
      expect(patchAtt.status).toBe(200);
      const { action_id: attPatchActionId } = (await patchAtt.json()) as { action_id: string };
      expect((await getOsSummary()).attended_units).toBe(1);

      const undoAttPatch = await h.req(`/api/audit/${attPatchActionId}/undo`, {
        method: 'POST',
        token: teacherOs.token,
      });
      expect(undoAttPatch.status).toBe(200);
      expect((await getOsSummary()).attended_units).toBe(2);

      // 5. Faculty Swap Accept Undo reverts BOTH paired slot_overrides and emits SSE audit.undone!
      const swapEvents: string[] = [];
      const unsub = h.bus.subscribe(SEED_IDS.sections.AIMLB, (ev) => swapEvents.push(ev.event_type));
      const createSwap = await h.req('/api/swaps', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          from_slot_id: SEED_IDS.slots.aimlbThuOs,
          to_slot_id: SEED_IDS.slots.aimlbThuMl,
          target_date: '2026-12-10',
        }),
      });
      const { swap } = (await createSwap.json()) as { swap: { id: string } };
      const acceptSwap = await h.req(`/api/swaps/${swap.id}/respond`, {
        method: 'PATCH',
        token: teacherMl.token,
        body: JSON.stringify({ action: 'accept' }),
      });
      expect(acceptSwap.status).toBe(200);
      const { action_id: swapAcceptActionId } = (await acceptSwap.json()) as { action_id: string };

      const undoSwap = await h.req(`/api/audit/${swapAcceptActionId}/undo`, {
        method: 'POST',
        token: admin.token,
      });
      expect(undoSwap.status).toBe(200);
      expect(swapEvents).toContain('audit.undone');

      const ovsAfterSwapUndo = await h.req(
        `/api/overrides?section_id=${SEED_IDS.sections.AIMLB}&target_date=2026-12-10`,
        { token: admin.token },
      );
      const { overrides } = (await ovsAfterSwapUndo.json()) as {
        overrides: Array<{ override_type: string; verification_state: string }>;
      };
      const swappedOvs = overrides.filter((o) => o.override_type === 'swapped');
      expect(swappedOvs).toHaveLength(2);
      expect(swappedOvs.every((o) => o.verification_state === 'reverted')).toBe(true);
      unsub();
    } finally {
      h.handle.close();
    }
  });

  it('preserves PRAGMA foreign_keys=ON after transactions on file-backed SQLite and handles concurrent poll votes without lost updates', async () => {
    const dbFile = path.join(os.tmpdir(), `smart-timetable-fk-${Date.now()}.db`);
    tempPaths.push(dbFile);
    const url = `file:${dbFile.replace(/\\/g, '/')}`;

    const handle = await createDatabase(url);
    try {
      await migrateDatabase(handle.client);
      await seedCampusDatabase(handle.db);

      // Run a transaction first
      await handle.db.transaction(async (tx) => {
        await tx.select({ id: sections.id }).from(sections).limit(1);
      });

      // Verify PRAGMA foreign_keys is STILL 1 after transaction commit!
      const fkCheck = await handle.client.execute('PRAGMA foreign_keys;');
      expect(Number(fkCheck.rows[0]?.[0])).toBe(1);

      // Verify invalid FK insert is actively rejected by SQLite
      await expect(
        handle.client.execute({
          sql: `INSERT INTO subjects (id, section_id, code, name, session_type, unit_weight, accent_color_token, is_deleted, created_at)
                VALUES ('sub_bad_fk', 'nonexistent_section', 'BAD', 'Bad FK', 'lecture', 1, 'amber', 0, '2026-12-01T00:00:00Z')`,
          args: [],
        }),
      ).rejects.toThrow();

      // Test 5 concurrent poll votes via Promise.all on the file-backed DB (zero lost updates!)
      const { app } = createApp({
        db: handle.db,
        config: loadServerConfig({ databaseUrl: url, demoMode: true }),
      });

      const voterIds = [
        SEED_IDS.users.puskar,
        SEED_IDS.users.aimlbCr,
        SEED_IDS.users.aimlbBackupCr,
        SEED_IDS.users.aimlbStudentB1,
        SEED_IDS.users.aimlbStudentB2a,
      ];

      const tokens = await Promise.all(
        voterIds.map(async (uid) => {
          const res = await app.request('/api/auth/enter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: uid }),
          });
          return ((await res.json()) as { token: string }).token;
        }),
      );

      const voteResponses = await Promise.all(
        tokens.map((tok, idx) =>
          app.request('/api/spaces/polls/space_aimlb_poll_1/vote', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tok}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ option_id: idx % 2 === 0 ? 'opt_1' : 'opt_2' }),
          }),
        ),
      );
      expect(voteResponses.every((r) => r.status === 200)).toBe(true);

      // Inspect final poll tally: must have ALL 5 votes (3 for opt_1, 2 for opt_2)
      const itemsRes = await app.request(`/api/spaces/${SEED_IDS.sections.AIMLB}/items`, {
        headers: { Authorization: `Bearer ${tokens[0]!}` },
      });
      const { items } = (await itemsRes.json()) as {
        items: Array<{
          id: string;
          poll_results: { total_votes: number; counts: Record<string, number> };
        }>;
      };
      const poll = items.find((i) => i.id === 'space_aimlb_poll_1')!;
      expect(poll.poll_results.total_votes).toBe(5);
      expect(poll.poll_results.counts.opt_1).toBe(3);
      expect(poll.poll_results.counts.opt_2).toBe(2);
    } finally {
      handle.close();
    }
  });

  it('returns graceful manual fallback on corrupt PDF/disguised PNG, filters invalid OCR time ranges, and loads .env overrides cleanly', async () => {
    const adapter = new FreeLocalOcrAdapter();

    // 1. Corrupt PDF returns graceful fallback instead of crashing
    const corruptPdf = await parseTimetableUpload({
      buffer: new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff]),
      filename: 'corrupt.pdf',
      mimeType: 'application/pdf',
      adapter,
    });
    expect(corruptPdf.draft_slots).toHaveLength(0);
    expect(corruptPdf.warnings.length).toBeGreaterThan(0);

    // 2. Non-image junk disguised as image/png fails fast on signature check without spawning WASM
    const fakePng = await parseTimetableUpload({
      buffer: new Uint8Array(Buffer.from('<html>not a png image at all</html>', 'utf8')),
      filename: 'disguised.png',
      mimeType: 'image/png',
      adapter,
    });
    expect(fakePng.draft_slots).toHaveLength(0);
    expect(fakePng.warnings[0]).toContain('signature');

    // 3. Invalid/inverted OCR times are skipped with warnings; valid lines pass DraftSlotSchema
    const parsedLines = parseLinesToDraftSlots(
      [
        'Monday 25:70-26:00 Out of Range Course C-101',
        'Monday 14:00-13:00 Inverted Time Course C-102',
        'Monday 09:00-10:00 OS501 Operating Systems C-301',
      ].join('\n'),
      0.9,
    );
    expect(parsedLines.draft_slots).toHaveLength(1);
    expect(parsedLines.warnings).toHaveLength(2);
    expect(DraftSlotSchema.safeParse(parsedLines.draft_slots[0]).success).toBe(true);

    // 4. .env loader honors DATABASE_URL & DEMO_MODE without clobbering existing process env
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-tt-env-'));
    tempPaths.push(tmpDir);
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'DATABASE_URL="file:C:/custom/path.db"\nDEMO_MODE=false\nPORT=4040\n',
      'utf8',
    );
    const mockEnv: NodeJS.ProcessEnv = { PORT: '9999' };
    const loadedFrom = loadDotEnvIfPresent([tmpDir], mockEnv);
    expect(loadedFrom).toBe(path.join(tmpDir, '.env'));
    expect(mockEnv.DATABASE_URL).toBe('file:C:/custom/path.db');
    expect(mockEnv.DEMO_MODE).toBe('false');
    expect(mockEnv.PORT).toBe('9999'); // Existing env var preserved!
  });

  it('prevents cross-date false ringing alarms, clamps multi-day personal blocks, and rejects duplicate/invalid payloads with 400/409', async () => {
    const h = await createHarness();
    try {
      const admin = await h.login({ role: 'admin' });
      const puskar = await h.login({ user_id: SEED_IDS.users.puskar });
      const teacherOs = await h.login({ user_id: SEED_IDS.users.teacherOs });

      // 1. Tomorrow's classes (Tuesday 2026-12-08) must NOT be Ringing when clock is Monday 08:50!
      const tomorrowRoutine = await h.req('/api/routine/cushion?date=2026-12-08', {
        token: puskar.token,
        simTime: '2026-12-07T08:50:00Z',
      });
      expect(tomorrowRoutine.status).toBe(200);
      const tomorrowJson = (await tomorrowRoutine.json()) as {
        alarms: Array<{ state: string }>;
      };
      expect(tomorrowJson.alarms.length).toBeGreaterThan(0);
      expect(tomorrowJson.alarms.every((a) => a.state === 'Scheduled')).toBe(true);

      // Past class today (Monday 09:00 OS at 10:30) evaluates to Dismissed (slot_already_started)
      const midDayRoutine = await h.req('/api/routine/cushion?date=2026-12-07', {
        token: puskar.token,
        simTime: '2026-12-07T10:30:00Z',
      });
      const midDayJson = (await midDayRoutine.json()) as {
        alarms: Array<{ slot_id: string; state: string; reason: string }>;
      };
      const pastOs = midDayJson.alarms.find((a) => a.slot_id === SEED_IDS.slots.aimlbMonOs)!;
      expect(pastOs.state).toBe('Dismissed');
      expect(pastOs.reason).toBe('slot_already_started');

      // 2. Multi-day personal routine block clamps cleanly on intermediate date
      const multiDay = await h.req('/api/calendar/events', {
        method: 'POST',
        token: puskar.token,
        body: JSON.stringify({
          scope: 'personal',
          title: 'Hackathon Sprint',
          event_type: 'routine_block',
          start_datetime: '2026-12-08T18:00:00Z',
          end_datetime: '2026-12-10T10:00:00Z',
        }),
      });
      expect(multiDay.status).toBe(201);
      const midHack = await h.req('/api/routine/cushion?date=2026-12-09', {
        token: puskar.token,
        simTime: '2026-12-09T07:00:00Z',
      });
      const midHackJson = (await midHack.json()) as { total_free_minutes: number };
      expect(midHackJson.total_free_minutes).toBe(0);

      // 3. Duplicate section code / duplicate user email / invalid attendance student -> 409/400 (never 500)
      const dupSec = await h.req(`/api/sections/${SEED_IDS.sections.AIMLA}`, {
        method: 'PATCH',
        token: admin.token,
        body: JSON.stringify({ code: 'AIMLB' }),
      });
      expect(dupSec.status).toBe(409);

      const dupUser = await h.req(`/api/users/${SEED_IDS.users.aimlaStudent}`, {
        method: 'PATCH',
        token: admin.token,
        body: JSON.stringify({ email_or_handle: 'puskar.mishra@campus.edu' }),
      });
      expect(dupUser.status).toBe(409);

      const badAttStudent = await h.req('/api/attendance/sessions', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          subject_id: SEED_IDS.subjects.aimlbOs,
          section_id: SEED_IDS.sections.AIMLB,
          session_date: '2026-12-08',
          records: [{ student_id: SEED_IDS.users.aimlaStudent, present: true }],
        }),
      });
      expect(badAttStudent.status).toBe(400);

      const negWhatIf = await h.req(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary?whatIfMiss=-2`,
        { token: puskar.token },
      );
      expect(negWhatIf.status).toBe(400);
    } finally {
      h.handle.close();
    }
  });

  it('serves live TCP HTTP + real SSE heartbeat timer + real-time override broadcast via @hono/node-server', async () => {
    const h = await createHarness({ sseHeartbeatMs: 120 });
    const server = serve({
      fetch: h.app.fetch,
      port: 0,
      hostname: '127.0.0.1',
    });

    try {
      await new Promise<void>((resolve) => {
        if (server.listening) {
          resolve();
        } else {
          server.once('listening', () => resolve());
        }
      });

      const addr = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      // 1. Live TCP health check
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { status: string; stage: string };
      expect(healthJson).toMatchObject({ status: 'ok', stage: 'V0' });

      // 2. Login as student & teacher over live HTTP
      const studentLogin = await fetch(`${baseUrl}/api/auth/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'student' }),
      });
      const { token: studentToken } = (await studentLogin.json()) as { token: string };

      const teacherLogin = await fetch(`${baseUrl}/api/auth/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: SEED_IDS.users.teacherOs }),
      });
      const { token: teacherToken } = (await teacherLogin.json()) as { token: string };

      // 3. Obtain single-use SSE ticket & open live TCP SSE stream
      const ticketRes = await fetch(`${baseUrl}/api/realtime/ticket`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ section_id: SEED_IDS.sections.AIMLB }),
      });
      expect(ticketRes.status).toBe(200);
      const { ticket } = (await ticketRes.json()) as { ticket: string };

      const abortController = new AbortController();
      const sseRes = await fetch(
        `${baseUrl}/api/realtime/sections/${SEED_IDS.sections.AIMLB}/stream?ticket=${ticket}`,
        { signal: abortController.signal },
      );
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let accumulated = '';

      // Trigger a live override after 50ms while waiting for connected + heartbeat + override.created
      const triggerTimer = setTimeout(() => {
        void fetch(`${baseUrl}/api/overrides`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${teacherToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            slot_id: SEED_IDS.slots.aimlbMonOs,
            section_id: SEED_IDS.sections.AIMLB,
            target_date: '2026-12-07',
            override_type: 'room_shifted',
            reason_code: 'room_shifted',
            new_room: 'C-409',
          }),
        });
      }, 50);

      try {
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const { value, done } = await reader.read();
          if (done) break;
          accumulated += decoder.decode(value, { stream: true });
          if (
            accumulated.includes('event: connected') &&
            accumulated.includes('event: heartbeat') &&
            accumulated.includes('event: override.created')
          ) {
            break;
          }
        }
      } finally {
        clearTimeout(triggerTimer);
        abortController.abort();
        await reader.cancel().catch(() => undefined);
      }

      expect(accumulated).toContain('event: connected');
      expect(accumulated).toContain('event: heartbeat');
      expect(accumulated).toContain('event: override.created');
      expect(accumulated).toContain('C-409');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      h.handle.close();
    }
  });
});
