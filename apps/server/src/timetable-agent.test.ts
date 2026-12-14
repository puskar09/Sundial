import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { loadServerConfig } from './db/config.js';
import { migrateDatabase } from './db/migrate.js';
import { seedCampusDatabase } from './db/seed.js';
import {
  compileVisionTableGeometry,
  FreeLocalOcrAdapter,
  parseLinesToDraftSlots,
  parseTimetableUpload,
  type VisionTableGeometryPayload,
} from './services/timetableParser.js';

describe('4-Stage Agentic Table Geometry Compiler & Value Adjuster (RUAS AIML Table)', () => {
  it('compiles merged multi-column spans, dot-times, default Room A-306, and [B1]/[B2] dual-batch labs cleanly', () => {
    // Modeled 1-to-1 on the real RUAS B.Tech in AIML Section B timetable
    const ruasGeometry: VisionTableGeometryPayload = {
      institution: 'RUAS - B.Tech in AIML',
      section_code: 'B',
      default_room: 'A 306',
      time_columns: [
        { col_index: 1, start_time: '8.15 AM', end_time: '9.05 AM', is_break: false },
        { col_index: 2, start_time: '9.05 AM', end_time: '9.55 AM', is_break: false },
        { col_index: 3, start_time: '9.55 AM', end_time: '10.45 AM', is_break: false },
        { col_index: 4, start_time: '10.45 AM', end_time: '11.15 AM', is_break: true }, // Tea Break
        { col_index: 5, start_time: '11.15 AM', end_time: '12.05 PM', is_break: false },
        { col_index: 6, start_time: '12.05 PM', end_time: '12.55 PM', is_break: false },
        { col_index: 7, start_time: '12.55 PM', end_time: '1.45 PM', is_break: false },
        { col_index: 8, start_time: '1.45 PM', end_time: '2.30 PM', is_break: true }, // Lunch Break
        { col_index: 9, start_time: '2.30 PM', end_time: '3.20 PM', is_break: false },
        { col_index: 10, start_time: '3.20 PM', end_time: '4.10 PM', is_break: false },
        { col_index: 11, start_time: '4.10 PM', end_time: '5.00 PM', is_break: false },
      ],
      cells: [
        // Monday: merged 2-column Machine Learning-2 (09:05-10:45), merged 2-col CN (11:15-12:55), CV (12:55-13:45), OS (14:30-15:20)
        {
          day_of_week: 1,
          start_col: 2,
          end_col: 3,
          subject_code_hint: 'AIC205A',
          subject_name: 'Machine Learning-2',
          teacher_hint: 'Dr. Swetha K B',
          room: null, // Should inherit A-306!
        },
        {
          day_of_week: 1,
          start_col: 5,
          end_col: 6,
          subject_code_hint: 'CSD301A',
          subject_name: 'Computer Networks',
          teacher_hint: 'Dr. Thirukrishna J T',
          room: null,
        },
        {
          day_of_week: 1,
          start_col: 7,
          end_col: 7,
          subject_code_hint: 'AIC304A',
          subject_name: 'Computer Vision and applications',
          teacher_hint: 'Dr. Subarna Chatterjee',
          room: null,
        },
        {
          day_of_week: 1,
          start_col: 9,
          end_col: 9,
          subject_code_hint: 'AIC301A',
          subject_name: 'Basics of Operating System',
          teacher_hint: 'Ms. Ambika',
          room: null,
        },
        // Tuesday dual-batch lab cell spanning cols 9..10 (14:30-16:10) with B1 [CAC007] & B2 [CAC008]
        {
          day_of_week: 2,
          start_col: 9,
          end_col: 10,
          raw_text:
            'AIC301A : Basics of operating System [CAC007] [B1] / CSD301A : Computer Networks LAB [CAC008] [B2]',
          teacher_hint: 'Mr. Ravi Bandla / Mrs. Deepali A Dixit',
        },
        // Wednesday dual-batch lab cell spanning cols 2..3 (09:05-10:45) with B2 [A103H] & B1 [CAC003]
        {
          day_of_week: 3,
          start_col: 2,
          end_col: 3,
          raw_text:
            'AIC301A : Basics of operating System [A103H] [B2] / CSD301A : Computer Networks LAB [CAC003] [B1]',
          teacher_hint: 'Ms. Parinita Bora / Dr. Thirukrishna J T',
        },
        // Tea break column should be skipped automatically
        {
          day_of_week: 1,
          start_col: 4,
          end_col: 4,
          subject_name: 'Tea Break',
        },
      ],
    };

    const compiled = compileVisionTableGeometry(ruasGeometry);
    expect(compiled.table_metadata.default_room).toBe('A-306');
    expect(compiled.table_metadata.columns_detected).toBe(11);
    // 4 Monday lectures + 2 split Tuesday labs + 2 split Wednesday labs = 8 valid slots (Tea Break skipped!)
    expect(compiled.draft_slots.length).toBe(8);

    const monMl = compiled.draft_slots.find((s) => s.day_of_week === 1 && s.subject_code_hint === 'AIC205A');
    expect(monMl?.start_time).toBe('09:05');
    expect(monMl?.end_time).toBe('10:45');
    expect(monMl?.room).toBe('A-306');
    expect(monMl?.teacher_hint).toBe('Dr. Swetha K B');

    const tueLabs = compiled.draft_slots.filter((s) => s.day_of_week === 2);
    expect(tueLabs.length).toBe(2);
    expect(tueLabs.find((s) => s.lab_batch === 'B1')?.room).toBe('CAC007');
    expect(tueLabs.find((s) => s.lab_batch === 'B2')?.room).toBe('CAC008');
    expect(tueLabs.find((s) => s.lab_batch === 'B1')?.start_time).toBe('14:30');
    expect(tueLabs.find((s) => s.lab_batch === 'B1')?.end_time).toBe('16:10');
  });

  it('parses dot-time 2D college grid text with default room, faculty sub-rows, and B1/B2 splits and commits cleanly to DB', async () => {
    const rawGrid = [
      'RUAS B.Tech in AIML | Section: B | Room No: A 306',
      'Day | 9.05 AM to 10.45 AM | 10.45 AM to 11.15 AM | 11.15 AM to 12.55 PM | 2.30 PM to 4.10 PM',
      'Monday | AIC205A : Machine Learning-2 | Tea Break | CSD301A : Computer Networks | AIC301A : Basics of Operating System',
      ' | Dr. Swetha K B | | Dr. Thirukrishna J T | Ms. Ambika',
      'Tuesday | CSD301A : Computer Networks | Tea Break | AIC305A : Graph Theory | AIC301A : OS Lab [CAC007] [B1] / CSD301A : CN Lab [CAC008] [B2]',
      ' | Dr. Thirukrishna J T | | Ms. Lakshmi Priya S | Mr. Ravi Bandla / Mrs. Deepali A Dixit',
    ].join('\n');

    const parsed = parseLinesToDraftSlots(rawGrid, 0.92);
    expect(parsed.detected_layout).toBe('matrix_2d');
    expect(parsed.table_metadata.default_room).toBe('A-306');
    // 3 Mon + 2 Tue lectures + 2 split Tue labs = 7 slots (Tea Break skipped)
    expect(parsed.draft_slots.length).toBe(7);
    expect(parsed.draft_slots.every((s) => s.room !== 'TBD')).toBe(true);

    // Verify all 7 agent-parsed slots commit atomically via /api/timetables/student-import
    const handle = await createDatabase(':memory:');
    await migrateDatabase(handle.client);
    await seedCampusDatabase(handle.db);
    try {
      const config = loadServerConfig({ demoMode: false, databaseUrl: ':memory:' });
      const { app } = createApp({ db: handle.db, config });
      const login = await app.request('/api/auth/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_or_handle: 'puskar.mishra@campus.edu', password: 'campus123' }),
      });
      const { token } = (await login.json()) as { token: string };

      const commit = await app.request('/api/timetables/student-import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          replace_existing: true,
          slots: parsed.draft_slots.map((s) => ({
            subject_name: s.subject_name,
            subject_code: s.subject_code_hint ?? undefined,
            session_type: s.session_type,
            day_of_week: s.day_of_week,
            start_time: s.start_time,
            end_time: s.end_time,
            room: s.room,
            lab_batch: s.lab_batch,
          })),
        }),
      });
      expect(commit.status).toBe(201);
      const data = (await commit.json()) as { committed_count: number };
      expect(data.committed_count).toBe(7);
    } finally {
      handle.client.close();
    }
  });

  it('automatically fails over across deprecated (404) and overloaded (503) Gemini Vision models', async () => {
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const calls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calls.push(url);
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'Deprecated model' } }), { status: 404 });
      }
      if (calls.length === 2) {
        return new Response(JSON.stringify({ error: { code: 503, message: 'High demand' } }), { status: 503 });
      }
      const visionPayload: VisionTableGeometryPayload = {
        default_room: 'A 306',
        time_columns: [{ col_index: 1, start_time: '09:05', end_time: '10:45', is_break: false }],
        cells: [
          {
            day_of_week: 1,
            start_col: 1,
            end_col: 1,
            subject_code_hint: 'AIC205A',
            subject_name: 'Machine Learning-2',
            teacher_hint: 'Dr. Swetha K B',
          },
        ],
      };
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(visionPayload) }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      const res = await parseTimetableUpload({
        buffer: fakePng,
        filename: 'ruas.png',
        mimeType: 'image/png',
        adapter: new FreeLocalOcrAdapter(),
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-2.5-flash',
      });
      expect(res.agent_engine).toBe('gemini_vision');
      expect(res.draft_slots.length).toBe(1);
      expect(res.draft_slots[0]?.subject_name).toBe('Machine Learning-2');
      expect(res.draft_slots[0]?.room).toBe('A-306');
      expect(calls.length).toBe(3);
      expect(res.agent_trace.some((t) => t.includes('returned HTTP 404'))).toBe(true);
      expect(res.agent_trace.some((t) => t.includes('returned HTTP 503'))).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
