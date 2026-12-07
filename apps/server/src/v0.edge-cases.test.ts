import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { loadServerConfig } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { SEED_IDS, seedCampusDatabase } from './db/seed.js';
import { FreeLocalOcrAdapter, parseTimetableUpload } from './services/timetableParser.js';

/**
 * Generates a minimal valid PDF 1.4 document containing a single text stream so we can test
 * the real `pdfjs-dist` extraction pipeline offline without external fixtures.
 */
function buildMinimalPdfBuffer(textLines: string[]): Uint8Array {
  const escaped = textLines.map((l) => l.replace(/([()\\])/g, '\\$1'));
  const streamCommands = [
    'BT',
    '/F1 12 Tf',
    ...escaped.map((line, idx) => `1 0 0 1 50 ${720 - idx * 24} Tm (${line}) Tj`),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamCommands, 'utf8')} >>\nstream\n${streamCommands}\nendstream\nendobj\n`,
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objects.length + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    body += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, 'utf8'));
}

describe('Stage V0 Edge Cases, Real pdfjs-dist & File-Backed SQLite Verification', () => {
  const tempFiles: string[] = [];

  afterEach(() => {
    for (const file of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(`${file}${suffix}`);
        } catch {
          // ignore cleanup errors
        }
      }
    }
  });

  it('extracts timetable rows from a real PDF binary via pdfjs-dist FreeLocalOcrAdapter', async () => {
    const pdfBytes = buildMinimalPdfBuffer([
      'Monday 09:00-10:00 OS501 Operating Systems C-301 Prof. Rajesh Sharma',
      'Monday 14:00-16:00 OS501L Operating Systems Lab LAB-OS-1 B1',
    ]);
    const adapter = new FreeLocalOcrAdapter();
    const result = await parseTimetableUpload({
      buffer: pdfBytes,
      filename: 'campus-schedule.pdf',
      mimeType: 'application/pdf',
      adapter,
    });

    expect(result.parser_mode).toBe('pdfjs');
    expect(result.draft_slots).toHaveLength(2);
    expect(result.draft_slots[0]).toMatchObject({
      day_of_week: 1,
      start_time: '09:00',
      end_time: '10:00',
      room: 'C-301',
      subject_code_hint: 'OS501',
      low_confidence: false,
    });
    expect(result.draft_slots[1]).toMatchObject({
      day_of_week: 1,
      start_time: '14:00',
      end_time: '16:00',
      lab_batch: 'B1',
      session_type: 'lab',
    });
  });

  it('supports demo reset, extra_class override + attendance, delayed alarm shift, What-If API, and RBAC-scoped /audit/recent', async () => {
    const handle = await createDatabase(':memory:');
    try {
      await migrateDatabase(handle.client);
      await seedCampusDatabase(handle.db);
      const { app } = createApp({
        db: handle.db,
        config: loadServerConfig({ databaseUrl: ':memory:', demoMode: true }),
      });

      const req = (url: string, init?: RequestInit & { token?: string; simTime?: string }) => {
        const headers = new Headers(init?.headers);
        if (init?.token) headers.set('Authorization', `Bearer ${init.token}`);
        if (init?.simTime) headers.set('X-Simulated-Time', init.simTime);
        if (init?.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
          headers.set('Content-Type', 'application/json');
        }
        return app.request(url, { ...init, headers });
      };

      const login = async (params: { role?: string; user_id?: string }) => {
        const res = await req('/api/auth/enter', { method: 'POST', body: JSON.stringify(params) });
        return (await res.json()) as { token: string; user: { id: string } };
      };

      const admin = await login({ role: 'admin' });
      const teacherOs = await login({ user_id: SEED_IDS.users.teacherOs });
      const puskar = await login({ user_id: SEED_IDS.users.puskar });

      // 1. Extra class override (slot_id: null) + official attendance session linked via override_id
      const extraRes = await req('/api/overrides', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          slot_id: null,
          section_id: SEED_IDS.sections.AIMLB,
          target_date: '2026-12-08',
          override_type: 'extra_class',
          reason_code: 'custom',
          custom_note: 'OS Viva Prep Extra Session',
          new_start_time: '16:30',
          new_end_time: '17:30',
          new_room: 'C-305',
          extra_subject_id: SEED_IDS.subjects.aimlbOs,
          extra_teacher_id: SEED_IDS.users.teacherOs,
          extra_lab_batch: 'ALL',
        }),
      });
      expect(extraRes.status).toBe(201);
      const { override: extraOvr } = (await extraRes.json()) as { override: { id: string } };

      const extraAttRes = await req('/api/attendance/sessions', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          slot_id: null,
          override_id: extraOvr.id,
          subject_id: SEED_IDS.subjects.aimlbOs,
          section_id: SEED_IDS.sections.AIMLB,
          lab_batch: 'ALL',
          session_date: '2026-12-08',
          unit_weight: 1,
          records: [{ student_id: SEED_IDS.users.puskar, present: true }],
        }),
      });
      expect(extraAttRes.status).toBe(201);

      // 2. Delayed override shifts alarm time (09:00 -> 09:30 => alarm_time 09:15, state Shifted)
      const delayRes = await req('/api/overrides', {
        method: 'POST',
        token: teacherOs.token,
        body: JSON.stringify({
          slot_id: SEED_IDS.slots.aimlbMonOs,
          section_id: SEED_IDS.sections.AIMLB,
          target_date: '2026-12-07',
          override_type: 'delayed',
          reason_code: 'delayed_15m',
          new_start_time: '09:30',
          new_end_time: '10:15',
        }),
      });
      expect(delayRes.status).toBe(201);

      const cushionRes = await req('/api/routine/cushion?date=2026-12-07', {
        token: puskar.token,
        simTime: '2026-12-07T08:00:00Z',
      });
      const cushion = (await cushionRes.json()) as {
        alarms: Array<{ slot_id: string; state: string; alarm_time: string }>;
      };
      const shiftedAlarm = cushion.alarms.find((a) => a.slot_id === SEED_IDS.slots.aimlbMonOs);
      expect(shiftedAlarm?.state).toBe('Shifted');
      expect(shiftedAlarm?.alarm_time).toBe('09:15');

      // 3. Official Attendance API: weighted B1 lab (unit_weight=2), B2 excluded, What-If projection
      const attSummaryRes = await req(
        `/api/attendance/student/${SEED_IDS.users.puskar}/summary?whatIfMiss=2`,
        { token: puskar.token },
      );
      expect(attSummaryRes.status).toBe(200);
      const attSummary = (await attSummaryRes.json()) as {
        subjects: Array<{
          subject_id: string;
          attended_units: number;
          total_units: number;
          what_if_projection?: { percentage: number; risk_band: string };
        }>;
      };
      const osLab = attSummary.subjects.find((s) => s.subject_id === SEED_IDS.subjects.aimlbOsLab);
      expect(osLab?.attended_units).toBe(2);
      expect(osLab?.total_units).toBe(2); // B2 lab session excluded for B1 student Puskar!
      expect(osLab?.what_if_projection?.percentage).toBe(50);
      expect(osLab?.what_if_projection?.risk_band).toBe('Danger');

      // 4. Audit recent RBAC scoping: Student sees ONLY own mutations, not Teacher/Admin mutations
      await req('/api/calendar/events', {
        method: 'POST',
        token: puskar.token,
        body: JSON.stringify({
          scope: 'personal',
          title: 'Puskar Gym',
          event_type: 'routine_block',
          start_datetime: '2026-12-07T18:00:00Z',
          end_datetime: '2026-12-07T19:00:00Z',
        }),
      });
      const studentAuditRes = await req('/api/audit/recent', { token: puskar.token });
      const studentAudit = (await studentAuditRes.json()) as {
        actions: Array<{ actor_id: string }>;
      };
      expect(studentAudit.actions.length).toBeGreaterThanOrEqual(1);
      expect(studentAudit.actions.every((a) => a.actor_id === SEED_IDS.users.puskar)).toBe(true);

      // 5. Demo Reset restores clean seed cleanly
      const delSec = await req(`/api/sections/${SEED_IDS.sections.CSCC}`, {
        method: 'DELETE',
        token: admin.token,
      });
      expect(delSec.status).toBe(200);

      const resetRes = await req('/api/demo/reset', { method: 'POST', token: admin.token });
      expect(resetRes.status).toBe(200);
      const resetJson = (await resetRes.json()) as { reset: boolean; token: string };
      expect(resetJson.reset).toBe(true);

      const secsAfterReset = await req('/api/sections', { token: resetJson.token });
      const { sections } = (await secsAfterReset.json()) as { sections: Array<{ code: string }> };
      expect(sections.some((s) => s.code === 'CSCC')).toBe(true);
    } finally {
      handle.close();
    }
  });

  it('migrates, seeds idempotently, and commits transactions cleanly on a real file-backed SQLite DB', async () => {
    const dbFile = path.join(os.tmpdir(), `smart-timetable-v0-${Date.now()}.db`);
    tempFiles.push(dbFile);
    const url = `file:${dbFile.replace(/\\/g, '/')}`;

    const handle = await createDatabase(url);
    try {
      await migrateDatabase(handle.client);
      await seedCampusDatabase(handle.db);
      // Idempotent second seed call must not throw or duplicate rows
      await seedCampusDatabase(handle.db);

      const { app } = createApp({
        db: handle.db,
        config: loadServerConfig({ databaseUrl: url, demoMode: true }),
      });

      const enter = await app.request('/api/auth/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'admin' }),
      });
      const { token } = (await enter.json()) as { token: string };

      const patch = await app.request(`/api/timetables/slots/${SEED_IDS.slots.aimlbFriCn}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ room: 'C-777' }),
      });
      expect(patch.status).toBe(200);
      const { action_id } = (await patch.json()) as { action_id: string };

      const undo = await app.request(`/api/audit/${action_id}/undo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(undo.status).toBe(200);
    } finally {
      handle.close();
    }
  });
});
