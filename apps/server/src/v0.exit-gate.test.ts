import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { loadServerConfig, resolveDefaultDatabaseUrl } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { SEED_DEFAULT_PASSWORD, SEED_IDS, seedCampusDatabase } from './db/seed.js';
import { RealtimeBus } from './services/realtimeBus.js';
import type { OcrAdapter } from './services/timetableParser.js';

interface TestHarness {
  handle: DatabaseHandle;
  app: ReturnType<typeof createApp>['app'];
  bus: RealtimeBus;
  loginDemo: (params: { role?: string; user_id?: string }) => Promise<{
    token: string;
    user: Record<string, unknown>;
  }>;
  request: (
    path: string,
    init?: RequestInit & { token?: string; simTime?: string },
  ) => Promise<Response>;
}

const mockOcrAdapter: OcrAdapter = {
  async extractTextFromPdf() {
    return {
      text: [
        'Monday 09:00-10:00 OS501 Operating Systems C-401 Prof. Rajesh Sharma ALL',
        'Monday 10:15-11:15 ML502 Machine Learning C-401 Dr. Ananya Nair ALL',
        'Tuesday 14:00-16:00 ??? B1',
      ].join('\n'),
      confidence: 0.92,
      parser_mode: 'custom_adapter',
    };
  },
  async extractTextFromImage() {
    return {
      text: [
        'Wednesday 09:00 - 10:00 CN503 Computer Networks C-402',
        'Wednesday 11:00 - 12:00 ??',
      ].join('\n'),
      confidence: 0.78,
      parser_mode: 'custom_adapter',
    };
  },
};

async function createTestHarness(options?: { demoMode?: boolean }): Promise<TestHarness> {
  const handle = await createDatabase(':memory:');
  await migrateDatabase(handle.client);
  await seedCampusDatabase(handle.db);

  const config = loadServerConfig({
    databaseUrl: ':memory:',
    demoMode: options?.demoMode ?? true,
    sseHeartbeatMs: 60_000,
    sseTicketTtlSeconds: 60,
  });

  const bus = new RealtimeBus();
  const { app } = createApp({
    db: handle.db,
    config,
    bus,
    ocrAdapter: mockOcrAdapter,
  });

  const request: TestHarness['request'] = (path, init) => {
    const headers = new Headers(init?.headers);
    if (init?.token) {
      headers.set('Authorization', `Bearer ${init.token}`);
    }
    if (init?.simTime) {
      headers.set('X-Simulated-Time', init.simTime);
    }
    if (init?.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return Promise.resolve(app.request(path, { ...init, headers }));
  };

  const loginDemo: TestHarness['loginDemo'] = async (params) => {
    const res = await request('/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { token: string; user: Record<string, unknown> };
  };

  return { handle, app, bus, loginDemo, request };
}

describe('Stage V0 Exit Gate — Full Structural Backbone Verification', () => {
  let h: TestHarness;

  beforeEach(async () => {
    h = await createTestHarness({ demoMode: true });
  });

  afterEach(() => {
    h.handle.close();
  });

  describe('1. OneDrive-Safe DB Config, Editable Seed & Dual-Mode Auth', () => {
    it('resolves local dev DB safely outside OneDrive and honors :memory: in tests', () => {
      const testUrl = resolveDefaultDatabaseUrl({ NODE_ENV: 'test' });
      expect(testUrl).toBe(':memory:');

      const explicitUrl = resolveDefaultDatabaseUrl({ DATABASE_URL: 'libsql://demo.turso.io' });
      expect(explicitUrl).toBe('libsql://demo.turso.io');

      const devUrl = resolveDefaultDatabaseUrl({
        LOCALAPPDATA: 'C:\\Users\\TestUser\\AppData\\Local',
      });
      expect(devUrl).toContain('smart-timetable/dev.db');
      expect(devUrl.toLowerCase()).not.toContain('onedrive');
    });

    it('seeds all 6 editable sections (CSCA/B/C, AIMLA/B/C), Puskar Mishra (AIMLB B1), multi-section teachers, CRs, Admin', async () => {
      const { token } = await h.loginDemo({ role: 'admin' });
      const secRes = await h.request('/api/sections', { token });
      expect(secRes.status).toBe(200);
      const { sections } = (await secRes.json()) as { sections: Array<{ code: string; batches: string[] }> };
      expect(sections.map((s) => s.code).sort()).toEqual([
        'AIMLA',
        'AIMLB',
        'AIMLC',
        'CSCA',
        'CSCB',
        'CSCC',
      ]);

      // Verify Puskar Mishra demo student entry
      const studentAuth = await h.loginDemo({ role: 'student' });
      expect(studentAuth.user.name).toBe('Puskar Mishra');
      expect(studentAuth.user.section_id).toBe(SEED_IDS.sections.AIMLB);
      expect(studentAuth.user.lab_batch).toBe('B1');
      expect(
        (studentAuth.user.preferences_json as Record<string, unknown>).allow_cross_branch_discovery,
      ).toBe(false);

      // Verify dynamic batches: Admin can append B3 to AIMLB and reject invalid B9
      const patchRes = await h.request(`/api/sections/${SEED_IDS.sections.AIMLB}`, {
        method: 'PATCH',
        token,
        body: JSON.stringify({ batches: ['B1', 'B2', 'B3'] }),
      });
      expect(patchRes.status).toBe(200);

      const okBatch = await h.request('/api/me/preferences', {
        method: 'PATCH',
        token: studentAuth.token,
        body: JSON.stringify({ lab_batch: 'B3' }),
      });
      expect(okBatch.status).toBe(200);

      const badBatch = await h.request('/api/me/preferences', {
        method: 'PATCH',
        token: studentAuth.token,
        body: JSON.stringify({ lab_batch: 'B9' }),
      });
      expect(badBatch.status).toBe(400);
    });

    it('supports DEMO_MODE=true switching, time travel, and reset; locks down strictly in DEMO_MODE=false', async () => {
      // Demo mode time travel + switch role + reset
      const student = await h.loginDemo({ role: 'student' });
      const simIso = '2026-12-07T09:30:00Z';
      const meSim = await h.request('/api/me', { token: student.token, simTime: simIso });
      expect(meSim.status).toBe(200);
      expect(((await meSim.json()) as { current_time: string }).current_time).toBe(simIso);

      const switched = await h.request('/api/demo/switch-role', {
        method: 'POST',
        token: student.token,
        body: JSON.stringify({ role: 'teacher' }),
      });
      expect(switched.status).toBe(200);
      const switchedData = (await switched.json()) as { user: { role: string }; token: string };
      expect(switchedData.user.role).toBe('teacher');

      // Production mode (DEMO_MODE=false)
      const prod = await createTestHarness({ demoMode: false });
      try {
        // Passwordless role entry must fail with 401
        const noPass = await prod.request('/api/auth/enter', {
          method: 'POST',
          body: JSON.stringify({ role: 'student' }),
        });
        expect(noPass.status).toBe(401);

        // Wrong password fails with 401
        const badPass = await prod.request('/api/auth/enter', {
          method: 'POST',
          body: JSON.stringify({
            email_or_handle: 'puskar.mishra@campus.edu',
            password: 'wrong-password',
          }),
        });
        expect(badPass.status).toBe(401);

        // Valid scrypt credentials succeed
        const okLogin = await prod.request('/api/auth/enter', {
          method: 'POST',
          body: JSON.stringify({
            email_or_handle: 'puskar.mishra@campus.edu',
            password: SEED_DEFAULT_PASSWORD,
          }),
        });
        expect(okLogin.status).toBe(200);
        const { token: prodToken } = (await okLogin.json()) as { token: string };

        // Demo endpoints return 403 when DEMO_MODE=false
        const switchForbidden = await prod.request('/api/demo/switch-role', {
          method: 'POST',
          token: prodToken,
          body: JSON.stringify({ role: 'admin' }),
        });
        expect(switchForbidden.status).toBe(403);

        const resetForbidden = await prod.request('/api/demo/reset', {
          method: 'POST',
          token: prodToken,
        });
        expect(resetForbidden.status).toBe(403);

        // Simulated time header is strictly ignored in production mode
        const meProd = await prod.request('/api/me', {
          token: prodToken,
          simTime: '2020-01-01T00:00:00Z',
        });
        const meProdJson = (await meProd.json()) as { current_time: string };
        expect(meProdJson.current_time).not.toBe('2020-01-01T00:00:00Z');

        // Logout invalidates token
        const logoutRes = await prod.request('/api/auth/logout', {
          method: 'POST',
          token: prodToken,
        });
        expect(logoutRes.status).toBe(200);
        const afterLogout = await prod.request('/api/me', { token: prodToken });
        expect(afterLogout.status).toBe(401);
      } finally {
        prod.handle.close();
      }
    });
  });

  describe('2. Full CRUD + Soft-Delete + RBAC-Scoped Universal Undo', () => {
    it('supports append/update/soft-delete/undo, rejects double-undo (409) & unauthorized undo (403), and broadcasts compensating SSE', async () => {
      const admin = await h.loginDemo({ role: 'admin' });
      const student = await h.loginDemo({ role: 'student' });
      const cr = await h.loginDemo({ role: 'cr' });

      const events: Array<{ event_type: string; payload: Record<string, unknown> }> = [];
      const unsub = h.bus.subscribe(SEED_IDS.sections.AIMLB, (ev) => events.push(ev));

      // Admin updates a timetable slot room
      const patchSlot = await h.request(`/api/timetables/slots/${SEED_IDS.slots.aimlbFriCn}`, {
        method: 'PATCH',
        token: admin.token,
        body: JSON.stringify({ room: 'C-505' }),
      });
      expect(patchSlot.status).toBe(200);
      const { action_id: updateActionId } = (await patchSlot.json()) as { action_id: string };

      // Student & CR cannot undo Admin's action -> 403
      const studentUndo = await h.request(`/api/audit/${updateActionId}/undo`, {
        method: 'POST',
        token: student.token,
      });
      expect(studentUndo.status).toBe(403);

      const crUndo = await h.request(`/api/audit/${updateActionId}/undo`, {
        method: 'POST',
        token: cr.token,
      });
      expect(crUndo.status).toBe(403);

      // Admin undoes update -> room reverts to C-301 and emits audit.undone
      const undoOk = await h.request(`/api/audit/${updateActionId}/undo`, {
        method: 'POST',
        token: admin.token,
      });
      expect(undoOk.status).toBe(200);

      const slotsAfterUndo = await h.request(
        `/api/timetables/slots?section_id=${SEED_IDS.sections.AIMLB}`,
        { token: admin.token },
      );
      const { slots } = (await slotsAfterUndo.json()) as {
        slots: Array<{ id: string; room: string }>;
      };
      expect(slots.find((s) => s.id === SEED_IDS.slots.aimlbFriCn)?.room).toBe('C-301');
      expect(events.some((e) => e.event_type === 'audit.undone')).toBe(true);

      // Double-undo must return 409 Conflict
      const doubleUndo = await h.request(`/api/audit/${updateActionId}/undo`, {
        method: 'POST',
        token: admin.token,
      });
      expect(doubleUndo.status).toBe(409);

      // Soft-delete slot -> hidden from GET -> undo restores it!
      const delRes = await h.request(`/api/timetables/slots/${SEED_IDS.slots.aimlbFriDbms}`, {
        method: 'DELETE',
        token: admin.token,
      });
      expect(delRes.status).toBe(200);
      const { action_id: deleteActionId } = (await delRes.json()) as { action_id: string };

      const afterDelete = await h.request(
        `/api/timetables/slots?section_id=${SEED_IDS.sections.AIMLB}`,
        { token: admin.token },
      );
      const slotsAfterDel = ((await afterDelete.json()) as { slots: Array<{ id: string }> }).slots;
      expect(slotsAfterDel.some((s) => s.id === SEED_IDS.slots.aimlbFriDbms)).toBe(false);

      const undoDelete = await h.request(`/api/audit/${deleteActionId}/undo`, {
        method: 'POST',
        token: admin.token,
      });
      expect(undoDelete.status).toBe(200);

      const afterRestore = await h.request(
        `/api/timetables/slots?section_id=${SEED_IDS.sections.AIMLB}`,
        { token: admin.token },
      );
      const slotsRestored = ((await afterRestore.json()) as { slots: Array<{ id: string }> }).slots;
      expect(slotsRestored.some((s) => s.id === SEED_IDS.slots.aimlbFriDbms)).toBe(true);

      unsub();
    });
  });

  describe('3. Privacy Firewall & RBAC Negative Tests', () => {
    it('enforces strict privacy stripping on rosters, blocks peer attendance & personal calendar leaks, and restricts student writes', async () => {
      const puskar = await h.loginDemo({ user_id: SEED_IDS.users.puskar });
      const peer = await h.loginDemo({ user_id: SEED_IDS.users.aimlbStudentB2a });
      const cr = await h.loginDemo({ user_id: SEED_IDS.users.aimlbCr });
      const teacherOs = await h.loginDemo({ user_id: SEED_IDS.users.teacherOs });
      const teacherCn = await h.loginDemo({ user_id: SEED_IDS.users.teacherCn });

      // 1. Student reading peer's official attendance -> 403
      const peerAtt = await h.request(
        `/api/attendance/student/${SEED_IDS.users.aimlbStudentB2a}/summary`,
        { token: puskar.token },
      );
      expect(peerAtt.status).toBe(403);

      // CR reading peer's official attendance -> 403
      const crPeerAtt = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: cr.token },
      );
      expect(crPeerAtt.status).toBe(403);

      // Student reading OWN official attendance -> 200
      const selfAtt = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: puskar.token },
      );
      expect(selfAtt.status).toBe(200);

      // Teacher reading student in ASSIGNED section (teacherOs teaches AIMLB) -> 200
      const teacherAssignedAtt = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: teacherOs.token },
      );
      expect(teacherAssignedAtt.status).toBe(200);

      // Teacher reading student in UNASSIGNED section (teacherCn does NOT teach AIMLA) -> 403
      const teacherUnassignedAtt = await h.request(
        `/api/attendance/student/${SEED_IDS.users.aimlaStudent}/summary`,
        { token: teacherCn.token },
      );
      expect(teacherUnassignedAtt.status).toBe(403);

      // 2. Roster privacy stripping for Student callers
      const studentRosterRes = await h.request(
        `/api/sections/${SEED_IDS.sections.AIMLB}/roster`,
        { token: puskar.token },
      );
      expect(studentRosterRes.status).toBe(200);
      const studentRoster = (await studentRosterRes.json()) as {
        total_joined: number;
        members: Array<Record<string, unknown>>;
      };
      expect(studentRoster.total_joined).toBeGreaterThanOrEqual(7);
      for (const m of studentRoster.members) {
        expect(m).not.toHaveProperty('email_or_handle');
        expect(m).not.toHaveProperty('preferences_json');
        expect(m).not.toHaveProperty('password_hash');
        expect(m).not.toHaveProperty('attendance');
        expect(m).toHaveProperty('name');
        expect(m).toHaveProperty('roll_number');
      }

      // 3. Aggregate presence returns counts only, never individual student IDs
      const presenceRes = await h.request(
        `/api/sections/${SEED_IDS.sections.AIMLB}/presence/today?date=2026-11-30`,
        { token: puskar.token },
      );
      expect(presenceRes.status).toBe(200);
      const presence = (await presenceRes.json()) as Record<string, unknown>;
      expect(presence.present_count).toBe(6);
      expect(presence.total_students).toBe(7);
      expect(presence).not.toHaveProperty('records');
      expect(presence).not.toHaveProperty('student_ids');

      // 4. Personal calendar isolation: peer cannot see, edit, or delete Puskar's personal routine block
      const peerCalRes = await h.request('/api/calendar/events', { token: peer.token });
      const { events: peerEvents } = (await peerCalRes.json()) as {
        events: Array<{ id: string }>;
      };
      expect(peerEvents.some((e) => e.id === 'cal_personal_puskar_study')).toBe(false);

      const peerEditPuskarCal = await h.request('/api/calendar/events/cal_personal_puskar_study', {
        method: 'PATCH',
        token: peer.token,
        body: JSON.stringify({ title: 'Hacked' }),
      });
      expect(peerEditPuskarCal.status).toBe(403);

      // 5. Student write restrictions in Spaces, Overrides, Attendance
      const studentAnnounce = await h.request(
        `/api/spaces/${SEED_IDS.sections.AIMLB}/items`,
        {
          method: 'POST',
          token: puskar.token,
          body: JSON.stringify({ item_type: 'announcement', content: 'Not allowed' }),
        },
      );
      expect(studentAnnounce.status).toBe(403);

      const studentChat = await h.request(
        `/api/spaces/${SEED_IDS.sections.AIMLB}/items`,
        {
          method: 'POST',
          token: puskar.token,
          body: JSON.stringify({ item_type: 'chat_note', content: 'Anyone studying OS?' }),
        },
      );
      expect(studentChat.status).toBe(201);

      const studentVote = await h.request('/api/spaces/polls/space_aimlb_poll_1/vote', {
        method: 'POST',
        token: puskar.token,
        body: JSON.stringify({ option_id: 'opt_2' }),
      });
      expect(studentVote.status).toBe(200);
      const voted = (await studentVote.json()) as {
        item: { poll_results: { counts: Record<string, number>; my_vote: string } };
      };
      expect(voted.item.poll_results.my_vote).toBe('opt_2');
      expect(voted.item.poll_results.counts.opt_2).toBe(1);

      const studentPin = await h.request('/api/spaces/items/space_aimlb_pin_1/pin', {
        method: 'PATCH',
        token: puskar.token,
        body: JSON.stringify({ is_pinned: false }),
      });
      expect(studentPin.status).toBe(403);

      const studentMarkAtt = await h.request('/api/attendance/sessions', {
        method: 'POST',
        token: puskar.token,
        body: JSON.stringify({
          subject_id: SEED_IDS.subjects.aimlbOs,
          section_id: SEED_IDS.sections.AIMLB,
          session_date: '2026-12-07',
          records: [],
        }),
      });
      expect(studentMarkAtt.status).toBe(403);

      // 6. Student timetable draft commit: 403 on seeded AIMLB, 201 on unseeded own section!
      const studentSeededCommit = await h.request('/api/timetables/commit-draft', {
        method: 'POST',
        token: puskar.token,
        body: JSON.stringify({
          section_id: SEED_IDS.sections.AIMLB,
          slots: [
            {
              subject_name: 'Extra Seminar',
              day_of_week: 6,
              start_time: '09:00',
              end_time: '10:00',
              room: 'C-900',
            },
          ],
        }),
      });
      expect(studentSeededCommit.status).toBe(403);

      // Admin creates a fresh unseeded section and places a student in it
      const admin = await h.loginDemo({ role: 'admin' });
      const freshSecRes = await h.request('/api/sections', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          code: 'AIMLD',
          department: 'AIML',
          semester_or_grade: '5th Semester',
        }),
      });
      const { section: freshSec } = (await freshSecRes.json()) as { section: { id: string } };

      const freshStudentRes = await h.request('/api/users', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          name: 'Fresh Student',
          email_or_handle: 'fresh@campus.edu',
          role: 'student',
          section_id: freshSec.id,
          lab_batch: 'B1',
        }),
      });
      const { user: freshStudent } = (await freshStudentRes.json()) as { user: { id: string } };
      const freshAuth = await h.loginDemo({ user_id: freshStudent.id });

      const unseededCommit = await h.request('/api/timetables/commit-draft', {
        method: 'POST',
        token: freshAuth.token,
        body: JSON.stringify({
          section_id: freshSec.id,
          slots: [
            {
              subject_name: 'Compiler Design',
              day_of_week: 1,
              start_time: '09:00',
              end_time: '10:00',
              room: 'C-410',
            },
          ],
        }),
      });
      expect(unseededCommit.status).toBe(201);
    });
  });

  describe('4. Live SSE Broadcast, Single-Use Tickets & CR pending_teacher_ack Semantics (Decision #4)', () => {
    it('immediately auto-mutes alarms on CR cancel, keeps official attendance exclusion pending until Teacher Verify, and streams SSE over single-use ticket', async () => {
      const cr = await h.loginDemo({ user_id: SEED_IDS.users.aimlbCr });
      const teacherOs = await h.loginDemo({ user_id: SEED_IDS.users.teacherOs });
      const puskar = await h.loginDemo({ user_id: SEED_IDS.users.puskar });

      // 1. Issue single-use SSE ticket and connect stream
      const ticketRes = await h.request('/api/realtime/ticket', {
        method: 'POST',
        token: puskar.token,
        body: JSON.stringify({ section_id: SEED_IDS.sections.AIMLB }),
      });
      expect(ticketRes.status).toBe(200);
      const { ticket } = (await ticketRes.json()) as { ticket: string };

      const abortController = new AbortController();
      const streamRes = await h.app.request(
        `/api/realtime/sections/${SEED_IDS.sections.AIMLB}/stream?ticket=${ticket}`,
        { signal: abortController.signal },
      );
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get('content-type')).toContain('text/event-stream');

      // Reusing the same single-use ticket MUST fail with 401
      const replayRes = await h.request(
        `/api/realtime/sections/${SEED_IDS.sections.AIMLB}/stream?ticket=${ticket}`,
      );
      expect(replayRes.status).toBe(401);

      const reader = streamRes.body!.getReader();
      const decoder = new TextDecoder();

      // Read initial `connected` event
      const firstChunk = await reader.read();
      expect(decoder.decode(firstChunk.value)).toContain('event: connected');

      // 2. CR posts cancellation -> pending_teacher_ack
      const crCancelRes = await h.request('/api/overrides', {
        method: 'POST',
        token: cr.token,
        body: JSON.stringify({
          slot_id: SEED_IDS.slots.aimlbMonOs,
          section_id: SEED_IDS.sections.AIMLB,
          target_date: '2026-12-07',
          override_type: 'cancelled',
          reason_code: 'faculty_meeting',
          custom_note: 'Prof stuck in department senate',
        }),
      });
      expect(crCancelRes.status).toBe(201);
      const crCancelData = (await crCancelRes.json()) as {
        override: { id: string; verification_state: string };
        alarm_action: string;
        official_attendance_excluded: boolean;
      };
      expect(crCancelData.override.verification_state).toBe('pending_teacher_ack');
      expect(crCancelData.alarm_action).toBe('auto_mute');
      expect(crCancelData.official_attendance_excluded).toBe(false);

      // Verify SSE stream immediately received override.created
      const secondChunk = await reader.read();
      const sseText = decoder.decode(secondChunk.value);
      expect(sseText).toContain('event: override.created');
      expect(sseText).toContain('pending_teacher_ack');
      expect(sseText).toContain('auto_mute');

      // Verify student's alarm is IMMEDIATELY AutoMuted via /api/routine/cushion
      const cushionRes = await h.request('/api/routine/cushion?date=2026-12-07', {
        token: puskar.token,
        simTime: '2026-12-07T08:40:00Z',
      });
      const cushionData = (await cushionRes.json()) as {
        alarms: Array<{ slot_id: string; state: string }>;
      };
      const osAlarm = cushionData.alarms.find((a) => a.slot_id === SEED_IDS.slots.aimlbMonOs);
      expect(osAlarm?.state).toBe('AutoMuted');

      // Verify official attendance summary has 0 excluded_cancelled_sessions BEFORE Teacher verify
      const attBeforeVerifyRes = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: puskar.token },
      );
      const attBeforeVerify = (await attBeforeVerifyRes.json()) as {
        subjects: Array<{ subject_id: string; excluded_cancelled_sessions: number }>;
      };
      const osSubBefore = attBeforeVerify.subjects.find(
        (s) => s.subject_id === SEED_IDS.subjects.aimlbOs,
      );
      expect(osSubBefore?.excluded_cancelled_sessions).toBe(0);

      // CR cannot self-verify -> 403
      const crVerify = await h.request(`/api/overrides/${crCancelData.override.id}/verify`, {
        method: 'PATCH',
        token: cr.token,
      });
      expect(crVerify.status).toBe(403);

      // 3. Teacher taps Verify -> flips to teacher_verified AND applies official auto_excluded_cancelled
      const verifyRes = await h.request(`/api/overrides/${crCancelData.override.id}/verify`, {
        method: 'PATCH',
        token: teacherOs.token,
      });
      expect(verifyRes.status).toBe(200);
      const verifyData = (await verifyRes.json()) as {
        override: { verification_state: string };
        official_attendance_excluded: boolean;
      };
      expect(verifyData.override.verification_state).toBe('teacher_verified');
      expect(verifyData.official_attendance_excluded).toBe(true);

      const thirdChunk = await reader.read();
      expect(decoder.decode(thirdChunk.value)).toContain('event: override.verified');

      const attAfterVerifyRes = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: puskar.token },
      );
      const attAfterVerify = (await attAfterVerifyRes.json()) as {
        subjects: Array<{ subject_id: string; excluded_cancelled_sessions: number }>;
      };
      const osSubAfter = attAfterVerify.subjects.find(
        (s) => s.subject_id === SEED_IDS.subjects.aimlbOs,
      );
      expect(osSubAfter?.excluded_cancelled_sessions).toBe(1);

      // 4. Teacher taps Revert -> reverts override, restores alarm & removes auto-excluded session
      const revertRes = await h.request(`/api/overrides/${crCancelData.override.id}/revert`, {
        method: 'PATCH',
        token: teacherOs.token,
      });
      expect(revertRes.status).toBe(200);
      const fourthChunk = await reader.read();
      expect(decoder.decode(fourthChunk.value)).toContain('event: override.reverted');

      const attAfterRevertRes = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: puskar.token },
      );
      const attAfterRevert = (await attAfterRevertRes.json()) as {
        subjects: Array<{ subject_id: string; excluded_cancelled_sessions: number }>;
      };
      expect(
        attAfterRevert.subjects.find((s) => s.subject_id === SEED_IDS.subjects.aimlbOs)
          ?.excluded_cancelled_sessions,
      ).toBe(0);

      abortController.abort();
      await reader.cancel().catch(() => undefined);
    });
  });

  describe('5. Conflict Detector & Atomic Faculty Swap Rollback', () => {
    it('detects clashes cleanly and rolls back atomic faculty swaps on cross-section teacher clash', async () => {
      const teacherOs = await h.loginDemo({ user_id: SEED_IDS.users.teacherOs });
      const teacherMl = await h.loginDemo({ user_id: SEED_IDS.users.teacherMl });

      // Conflict check endpoint catches cross-section teacher & room clashes (AIMLA has no Mon 09:00 slot)
      const clashCheck = await h.request('/api/timetables/check-conflicts', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          section_id: SEED_IDS.sections.AIMLA,
          teacher_id: SEED_IDS.users.teacherOs,
          day_of_week: 1,
          start_time: '09:15',
          end_time: '09:45',
          room: 'C-301',
          lab_batch: 'ALL',
        }),
      });
      expect(clashCheck.status).toBe(200);
      const clashJson = (await clashCheck.json()) as {
        has_conflicts: boolean;
        conflicts: Array<{ type: string }>;
      };
      expect(clashJson.has_conflicts).toBe(true);
      expect(clashJson.conflicts.map((c) => c.type).sort()).toEqual([
        'room_clash',
        'teacher_clash',
      ]);

      // 3-way clash check on CSCC (which also has Mon 09:00 slot)
      const tripleClash = await h.request('/api/timetables/check-conflicts', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          section_id: SEED_IDS.sections.CSCC,
          teacher_id: SEED_IDS.users.teacherOs,
          day_of_week: 1,
          start_time: '09:15',
          end_time: '09:45',
          room: 'C-301',
          lab_batch: 'ALL',
        }),
      });
      const tripleJson = (await tripleClash.json()) as {
        has_conflicts: boolean;
        conflicts: Array<{ type: string }>;
      };
      expect(tripleJson.conflicts.map((c) => c.type).sort()).toEqual([
        'room_clash',
        'section_batch_clash',
        'teacher_clash',
      ]);

      // Monday swap: teacherMl ALREADY teaches AIMLC at Mon 09:00 -> accept MUST roll back atomically (409)!
      const createBadSwap = await h.request('/api/swaps', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          from_slot_id: SEED_IDS.slots.aimlbMonOs,
          to_slot_id: SEED_IDS.slots.aimlbMonMl,
          target_date: '2026-12-07', // Monday
          note: 'Try swapping Monday slots',
        }),
      });
      expect(createBadSwap.status).toBe(201);
      const { swap: badSwap } = (await createBadSwap.json()) as { swap: { id: string } };

      const acceptBadSwap = await h.request(`/api/swaps/${badSwap.id}/respond`, {
        method: 'PATCH',
        token: teacherMl.token,
        body: JSON.stringify({ action: 'accept' }),
      });
      expect(acceptBadSwap.status).toBe(409);
      const badResp = (await acceptBadSwap.json()) as { rolled_back: boolean; conflicts: unknown[] };
      expect(badResp.rolled_back).toBe(true);
      expect(badResp.conflicts.length).toBeGreaterThan(0);

      // Verify swap remained pending and ZERO overrides were written
      const swapsList = await h.request('/api/swaps', { token: teacherOs.token });
      const { swaps } = (await swapsList.json()) as { swaps: Array<{ id: string; status: string }> };
      expect(swaps.find((s) => s.id === badSwap.id)?.status).toBe('pending');

      const ovCheck = await h.request(
        `/api/overrides?section_id=${SEED_IDS.sections.AIMLB}&target_date=2026-12-07`,
        { token: teacherOs.token },
      );
      expect(((await ovCheck.json()) as { overrides: unknown[] }).overrides).toHaveLength(0);

      // Thursday swap: clash-free -> atomically accepted with 2 paired swapped overrides!
      const createGoodSwap = await h.request('/api/swaps', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          from_slot_id: SEED_IDS.slots.aimlbThuOs,
          to_slot_id: SEED_IDS.slots.aimlbThuMl,
          target_date: '2026-12-10', // Thursday
          note: 'Thursday faculty exchange',
        }),
      });
      expect(createGoodSwap.status).toBe(201);
      const { swap: goodSwap } = (await createGoodSwap.json()) as { swap: { id: string } };

      const acceptGoodSwap = await h.request(`/api/swaps/${goodSwap.id}/respond`, {
        method: 'PATCH',
        token: teacherMl.token,
        body: JSON.stringify({ action: 'accept' }),
      });
      expect(acceptGoodSwap.status).toBe(200);
      const goodResp = (await acceptGoodSwap.json()) as {
        swap: { status: string };
        overrides: Array<{ override_type: string; verification_state: string }>;
      };
      expect(goodResp.swap.status).toBe('accepted');
      expect(goodResp.overrides).toHaveLength(2);
      expect(goodResp.overrides.every((o) => o.override_type === 'swapped')).toBe(true);
    });
  });

  describe('6. Global Holiday Exclusion, Free-Time Cushion & Section 8.2 Live Status', () => {
    it('auto-excludes attendance and pauses alarms on global holidays, computes Free-Time Cushions, and resolves Section 8.2 status', async () => {
      const admin = await h.loginDemo({ role: 'admin' });
      const puskar = await h.loginDemo({ user_id: SEED_IDS.users.puskar });

      // Regular Monday 09:30 -> Section 8.2 status is in_class
      const statusInClass = await h.request(`/api/sections/${SEED_IDS.sections.AIMLB}/status`, {
        token: puskar.token,
        simTime: '2026-12-07T09:30:00Z',
      });
      expect(statusInClass.status).toBe(200);
      expect(
        ((await statusInClass.json()) as { status: { current_state: string } }).status
          .current_state,
      ).toBe('in_class');

      // Regular Monday 10:05 -> free_cushion before ML at 10:15
      const statusCushion = await h.request(`/api/sections/${SEED_IDS.sections.AIMLB}/status`, {
        token: puskar.token,
        simTime: '2026-12-07T10:05:00Z',
      });
      const cushionJson = (await statusCushion.json()) as {
        status: { current_state: string; next_subject_label: string };
      };
      expect(cushionJson.status.current_state).toBe('free_cushion');
      expect(cushionJson.status.next_subject_label).toBe('Machine Learning');

      // Free-Time Cushion endpoint includes Puskar's personal routine block (12:45-13:30)
      const routineRes = await h.request('/api/routine/cushion?date=2026-12-07', {
        token: puskar.token,
        simTime: '2026-12-07T08:00:00Z',
      });
      expect(routineRes.status).toBe(200);
      const routine = (await routineRes.json()) as {
        busy_blocks: Array<{ source: string; label: string }>;
        free_cushions: Array<{ duration_minutes: number }>;
        total_free_minutes: number;
      };
      expect(routine.busy_blocks.some((b) => b.source === 'personal_routine')).toBe(true);
      expect(routine.free_cushions.length).toBeGreaterThan(0);
      expect(routine.total_free_minutes).toBeGreaterThan(0);

      // Admin publishes a global holiday on 2026-11-30 (which already has conducted seeded sessions!)
      const holidayEvents: string[] = [];
      const unsub = h.bus.subscribe(SEED_IDS.sections.AIMLB, (ev) =>
        holidayEvents.push(ev.event_type),
      );

      const pubHoliday = await h.request('/api/calendar/events', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          scope: 'campus_global',
          title: 'Emergency Rain Holiday',
          event_type: 'holiday',
          start_datetime: '2026-11-30T00:00:00Z',
          end_datetime: '2026-11-30T23:59:59Z',
          cultural_theme_tag: 'monsoon',
          excludes_attendance: true,
        }),
      });
      expect(pubHoliday.status).toBe(201);
      expect(holidayEvents).toContain('calendar.holiday_published');

      // Verify sessions on 2026-11-30 are now excluded as auto_excluded_holiday in student attendance summary!
      const attAfterHoliday = await h.request(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary`,
        { token: puskar.token },
      );
      const attJson = (await attAfterHoliday.json()) as {
        subjects: Array<{
          subject_id: string;
          excluded_holiday_sessions: number;
          total_units: number;
        }>;
      };
      const osSummary = attJson.subjects.find((s) => s.subject_id === SEED_IDS.subjects.aimlbOs);
      expect(osSummary?.excluded_holiday_sessions).toBe(1);
      expect(osSummary?.total_units).toBe(1); // Only 2026-12-01 remains conducted

      // Verify Section 8.2 status & alarms on seeded holiday 2026-12-11
      const holidayStatus = await h.request(`/api/sections/${SEED_IDS.sections.AIMLB}/status`, {
        token: puskar.token,
        simTime: '2026-12-11T09:30:00Z',
      });
      expect(
        ((await holidayStatus.json()) as { status: { current_state: string } }).status
          .current_state,
      ).toBe('holiday');

      const holidayRoutine = await h.request('/api/routine/cushion?date=2026-12-11', {
        token: puskar.token,
        simTime: '2026-12-11T08:45:00Z',
      });
      const holidayRoutineJson = (await holidayRoutine.json()) as {
        is_holiday: boolean;
        alarms: Array<{ state: string }>;
      };
      expect(holidayRoutineJson.is_holiday).toBe(true);
      expect(holidayRoutineJson.alarms.every((a) => a.state === 'HolidayPaused')).toBe(true);

      unsub();
    });
  });

  describe('7. OCR/PDF Read-Only Parse-Upload & Atomic Commit-Draft', () => {
    it('parses PDF/image uploads read-only with confidence flags and commits drafts atomically', async () => {
      const admin = await h.loginDemo({ role: 'admin' });

      const slotsBefore = await h.request('/api/timetables/slots', { token: admin.token });
      const countBefore = ((await slotsBefore.json()) as { slots: unknown[] }).slots.length;

      // Multipart PDF upload via injectable OCR adapter
      const formData = new FormData();
      formData.append(
        'file',
        new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'aimlb.pdf', {
          type: 'application/pdf',
        }),
      );
      const parseRes = await h.app.request('/api/timetables/parse-upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.token}` },
        body: formData,
      });
      expect(parseRes.status).toBe(200);
      const parsed = (await parseRes.json()) as {
        draft_slots: Array<{
          subject_name: string;
          low_confidence: boolean;
          confidence: number;
        }>;
      };
      expect(parsed.draft_slots).toHaveLength(3);
      expect(parsed.draft_slots[0]!.low_confidence).toBe(false);
      // Row 3 has "???" and missing room -> must be flagged low_confidence!
      expect(parsed.draft_slots[2]!.low_confidence).toBe(true);

      // Verify ZERO DB mutations happened during parse-upload
      const slotsAfterParse = await h.request('/api/timetables/slots', { token: admin.token });
      const countAfterParse = ((await slotsAfterParse.json()) as { slots: unknown[] }).slots.length;
      expect(countAfterParse).toBe(countBefore);

      // Atomic commit-draft: if slot #2 conflicts with slot #1, ZERO slots are inserted (409)
      const secRes = await h.request('/api/sections', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          code: 'CSCD',
          department: 'CSE',
          semester_or_grade: '5th Semester',
        }),
      });
      const { section: newSec } = (await secRes.json()) as { section: { id: string } };

      const conflictingDraft = await h.request('/api/timetables/commit-draft', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          section_id: newSec.id,
          slots: [
            {
              subject_name: 'Algorithms',
              day_of_week: 6,
              start_time: '09:00',
              end_time: '10:00',
              room: 'C-601',
            },
            {
              subject_name: 'Systems Lab',
              day_of_week: 6,
              start_time: '09:30', // Clashes with slot #1!
              end_time: '10:30',
              room: 'C-602',
            },
          ],
        }),
      });
      expect(conflictingDraft.status).toBe(409);

      // Verify ZERO partial inserts occurred
      const afterConflict = await h.request(`/api/timetables/slots?section_id=${newSec.id}`, {
        token: admin.token,
      });
      expect(((await afterConflict.json()) as { slots: unknown[] }).slots).toHaveLength(0);

      // Clean commit succeeds atomically
      const cleanDraft = await h.request('/api/timetables/commit-draft', {
        method: 'POST',
        token: admin.token,
        body: JSON.stringify({
          section_id: newSec.id,
          slots: [
            {
              subject_name: 'Algorithms',
              day_of_week: 6,
              start_time: '09:00',
              end_time: '10:00',
              room: 'C-601',
            },
            {
              subject_name: 'Systems Lab',
              session_type: 'lab',
              unit_weight: 2,
              day_of_week: 6,
              start_time: '10:15',
              end_time: '12:15',
              room: 'LAB-SYS-1',
              lab_batch: 'B1',
            },
          ],
        }),
      });
      expect(cleanDraft.status).toBe(201);
      const committed = (await cleanDraft.json()) as { committed_count: number };
      expect(committed.committed_count).toBe(2);
    });
  });
});
