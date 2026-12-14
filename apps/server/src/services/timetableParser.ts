import {
  detectSlotConflicts,
  parseTimeToMinutes,
  TIME_REGEX,
  type DraftSlotDTO,
  type SessionType,
} from '@smart-timetable/shared';
import { createId } from './crypto.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB guard for 512 MB free tier RAM

export type ParserMode = 'pdfjs' | 'tesseract' | 'text' | 'custom_adapter' | 'gemini_vision';
export type AgentEngine = 'gemini_vision' | 'local_2d_ocr';

export interface TableMetadataDTO {
  institution: string | null;
  section_code: string | null;
  default_room: string | null;
  columns_detected: number;
}

export interface OcrExtractionResult {
  text: string;
  confidence: number;
  parser_mode: Exclude<ParserMode, 'gemini_vision'>;
}

export interface OcrAdapter {
  extractTextFromPdf(buffer: Uint8Array): Promise<OcrExtractionResult>;
  extractTextFromImage(buffer: Uint8Array, mimeType: string): Promise<OcrExtractionResult>;
}

/**
 * Checks leading magic bytes for common raster image formats (PNG, JPEG, WebP, BMP, GIF)
 * so corrupt/disguised non-image files fail fast without spawning a heavy WASM OCR worker.
 */
export function hasValidRasterImageSignature(buffer: Uint8Array): boolean {
  if (buffer.byteLength < 12) return false;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return true;
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return true;
  }
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return true;
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return true;
  }
  return false;
}

/**
 * Serialized single-worker queue to keep Tesseract.js strictly within 512 MB RAM (Render Free).
 */
class SerializedOcrQueue {
  private chain: Promise<unknown> = Promise.resolve();

  public enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

export class FreeLocalOcrAdapter implements OcrAdapter {
  private queue = new SerializedOcrQueue();

  public async extractTextFromPdf(buffer: Uint8Array): Promise<OcrExtractionResult> {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjs.getDocument({
      data: buffer,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });
    const doc = await loadingTask.promise;
    try {
      const lines: string[] = [];

      for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
        const page = await doc.getPage(pageNum);
        const content = await page.getTextContent();
        const rowBuckets = new Map<number, Array<{ x: number; w: number; str: string }>>();

        for (const item of content.items) {
          if (!('str' in item) || !item.str.trim()) continue;
          const transform = item.transform as number[];
          const x = transform[4] ?? 0;
          const y = Math.round((transform[5] ?? 0) / 4) * 4;
          const w = 'width' in item && typeof item.width === 'number' ? item.width : 0;
          let bucket = rowBuckets.get(y);
          if (!bucket) {
            bucket = [];
            rowBuckets.set(y, bucket);
          }
          bucket.push({ x, w, str: item.str.trim() });
        }

        const sortedYs = [...rowBuckets.keys()].sort((a, b) => b - a);
        for (const y of sortedYs) {
          const parts = rowBuckets.get(y)!.sort((a, b) => a.x - b.x);
          let line = '';
          for (let i = 0; i < parts.length; i += 1) {
            const cur = parts[i]!;
            if (i === 0) {
              line = cur.str;
            } else {
              const prev = parts[i - 1]!;
              const gap = cur.x - (prev.x + prev.w);
              line += gap > 22 ? ' | ' + cur.str : ' ' + cur.str;
            }
          }
          lines.push(line);
        }
      }

      const text = lines.join('\n').trim();
      return {
        text,
        confidence: text.length > 0 ? 0.92 : 0.2,
        parser_mode: 'pdfjs',
      };
    } finally {
      await doc.destroy().catch(() => undefined);
    }
  }

  public async extractTextFromImage(
    buffer: Uint8Array,
    _mimeType: string,
  ): Promise<OcrExtractionResult> {
    if (!hasValidRasterImageSignature(buffer)) {
      throw new Error('Uploaded file does not have a valid PNG/JPEG/WebP/BMP/GIF image signature');
    }
    return this.queue.enqueue(async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng');
      try {
        const result = await worker.recognize(Buffer.from(buffer));
        const rawConfidence = typeof result.data.confidence === 'number' ? result.data.confidence : 50;
        return {
          text: (result.data.text ?? '').trim(),
          confidence: Math.max(0.1, Math.min(1, rawConfidence / 100)),
          parser_mode: 'tesseract',
        };
      } finally {
        await worker.terminate();
      }
    });
  }
}

const DAY_PATTERNS: Array<{ regex: RegExp; day: number }> = [
  { regex: /\b(sun(?:day)?)\b/i, day: 0 },
  { regex: /\b(mon(?:day)?)\b/i, day: 1 },
  { regex: /\b(tue(?:s|sday)?)\b/i, day: 2 },
  { regex: /\b(wed(?:nesday)?)\b/i, day: 3 },
  { regex: /\b(thu(?:r|rs|rsday)?)\b/i, day: 4 },
  { regex: /\b(fri(?:day)?)\b/i, day: 5 },
  { regex: /\b(sat(?:urday)?)\b/i, day: 6 },
];

// Supports BOTH colons (09:00-10:00) AND college dot times (8.15 AM to 9.05 AM / 12.55 PM - 1.45 PM)
const TIME_RANGE_REGEX =
  /(\d{1,2})[:.](\d{2})\s*(AM|PM)?\s*(?:-|–|—|to)\s*(\d{1,2})[:.](\d{2})\s*(AM|PM)?/i;

const SINGLE_TIME_REGEX = /^(\d{1,2})[:.](\d{2})\s*(AM|PM)?$/i;

export function normalizeSingleTime(raw: string, inferAfternoon = false): string | null {
  const m = SINGLE_TIME_REGEX.exec(raw.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (Number.isNaN(h) || Number.isNaN(min) || min < 0 || min > 59 || h < 0 || h > 23) return null;
  const mer = m[3]?.toUpperCase();
  if (mer === 'PM' && h < 12) h += 12;
  else if (mer === 'AM' && h === 12) h = 0;
  else if (!mer && inferAfternoon && h >= 1 && h <= 6) h += 12;
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function to24Hour(hourStr: string, minStr: string, meridiem?: string, inferAfternoon = false): string {
  let h = Number(hourStr);
  const m = Number(minStr);
  if (meridiem) {
    const upper = meridiem.toUpperCase();
    if (upper === 'PM' && h < 12) h += 12;
    if (upper === 'AM' && h === 12) h = 0;
  } else if (inferAfternoon && h >= 1 && h <= 6) {
    h += 12;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function normalizeCollegeRange(
  h1: string,
  m1: string,
  mer1: string | undefined,
  h2: string,
  m2: string,
  mer2: string | undefined,
  allowAfternoonInference: boolean,
): { start: string; end: string } {
  const n1 = Number(h1);
  const n2 = Number(h2);
  const inferStart = allowAfternoonInference && !mer1 && !mer2 && n1 >= 1 && n1 <= 6;
  const inferEnd =
    allowAfternoonInference &&
    !mer1 &&
    !mer2 &&
    ((n2 >= 1 && n2 <= 6 && (n1 >= 11 || inferStart)) || (inferStart && n2 < 12));

  const start = to24Hour(h1, m1, mer1, inferStart);
  const end = to24Hour(h2, m2, mer2, inferEnd);
  return { start, end };
}

function detectDayOfWeek(line: string, fallbackDay: number): { day: number; matched: boolean } {
  for (const entry of DAY_PATTERNS) {
    if (entry.regex.test(line)) {
      return { day: entry.day, matched: true };
    }
  }
  return { day: fallbackDay, matched: false };
}

function normalizeRoomCode(raw: string | null | undefined, defaultRoom: string | null): string {
  const cleaned = (raw ?? '')
    .replace(/^[\s[\]()]+|[\s[\]()]+$/g, '')
    .replace(/^room\s*(?:no\.?|#|:)?\s*/i, '')
    .replace(/\s+/g, '-')
    .toUpperCase();
  if (cleaned && cleaned !== 'TBD' && cleaned !== 'TBA' && cleaned !== '-') {
    return cleaned;
  }
  return defaultRoom ?? 'TBD';
}

function extractHeaderMetadata(rawText: string): TableMetadataDTO {
  const roomMatch = /\bRoom\s*(?:No\.?|#)?\s*[:-]?\s*([A-Z]{1,4}\s*-?\s*\d{2,4}[A-Z]?)\b/i.exec(rawText);
  const secMatch = /\bSection\s*[:-]?\s*([A-Z0-9-]{1,12})\b/i.exec(rawText);
  const instMatch = /\b(RUAS|B\.?\s*Tech\.?\s+in\s+[A-Z0-9\s&-]{2,24})\b/i.exec(rawText);
  return {
    institution: instMatch ? instMatch[1]!.trim() : null,
    section_code: secMatch ? secMatch[1]!.trim().toUpperCase() : null,
    default_room: roomMatch ? roomMatch[1]!.replace(/\s+/g, '-').toUpperCase() : null,
    columns_detected: 0,
  };
}

function isNonClassCell(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  return /^(?:-|–|—|free|break|tea\s*break|lunch|lunch\s*break|recess|holiday|none|nil|x|tba)$/i.test(t);
}

/**
 * Splits a single cell containing parallel batch labs (e.g.,
 * "AIC301A : Basics of OS [CAC007] [B1] / CSD301A : CN LAB [CAC008] [B2]")
 * into separate clean sub-cells, pairing matching teachers separated by "/" if provided.
 */
function splitCompoundBatchCell(
  cellText: string,
  facultyText?: string | null,
): Array<{ text: string; teacher: string | null }> {
  const hasMultipleBatches = /\bB1\b/i.test(cellText) && /\bB2\b/i.test(cellText) && cellText.includes('/');
  if (!hasMultipleBatches) {
    return [{ text: cellText, teacher: facultyText?.trim() || null }];
  }

  const parts = cellText
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const teachers = (facultyText ?? '')
    .split(/\s*\/\s*/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !/^tba$/i.test(t));

  if (parts.length < 2) {
    return [{ text: cellText, teacher: facultyText?.trim() || null }];
  }

  // If the cell has explicit B1/B2 segments plus trailing stray faculty fragments (e.g. "A Dixit" / "J T"),
  // retain only the batch-bearing segments so teacher sub-rows never become phantom lecture slots.
  const batchParts = parts.filter((p) => /\bB[12]\b/i.test(p));
  const effectiveParts = batchParts.length >= 2 ? batchParts : parts;

  return effectiveParts.map((p, idx) => ({
    text: p,
    teacher: teachers[idx] ?? teachers[0] ?? null,
  }));
}

function buildDraftSlotsFromCell(params: {
  day: number;
  startTime: string;
  endTime: string;
  cellText: string;
  facultyText?: string | null;
  defaultRoom: string | null;
  baseConfidence: number;
  dayExplicit: boolean;
  existingCount: number;
}): DraftSlotDTO[] {
  const {
    day,
    startTime,
    endTime,
    cellText,
    facultyText,
    defaultRoom,
    baseConfidence,
    dayExplicit,
    existingCount,
  } = params;

  const segments = splitCompoundBatchCell(cellText, facultyText);
  const out: DraftSlotDTO[] = [];

  for (const seg of segments) {
    const text = seg.text;
    // Bracketed rooms like [CAC007] or [A103H] take highest precedence
    const bracketRoom = /\[([A-Z]{1,5}[-]?\d{2,4}[A-Z]?)\]/i.exec(text);
    const inlineRoom =
      /\b((?:LAB|CR|LH|CAC|R|C|ROOM|HALL)[-\s]?[A-Z0-9-]{2,})\b/i.exec(text) ?? null;
    const room = bracketRoom
      ? normalizeRoomCode(bracketRoom[1], defaultRoom)
      : inlineRoom
        ? normalizeRoomCode(inlineRoom[1], defaultRoom)
        : defaultRoom ?? 'TBD';

    const batchMatch = /\[?(B[1-9]|ALL)\]?/i.exec(text);
    const labBatch = batchMatch ? batchMatch[1]!.toUpperCase() : 'ALL';

    const teacherMatch = /\b((?:Prof\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z.]+){0,3})/.exec(
      text,
    );
    const teacherHint =
      seg.teacher && !/^tba$/i.test(seg.teacher)
        ? seg.teacher
        : teacherMatch
          ? teacherMatch[1]!.trim()
          : null;

    // Supports standard codes like OS501, AIC205A, CSD301A, PTU301A, BNE101A
    const codeMatch = /\b([A-Z]{2,5}\d{3}[A-Z]?L?)\b/.exec(text);
    const subjectCodeHint = codeMatch ? codeMatch[1]! : null;

    let cleaned = text
      .replace(TIME_RANGE_REGEX, ' ')
      .replace(
        /\b(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b/gi,
        ' ',
      );
    if (bracketRoom) cleaned = cleaned.replace(bracketRoom[0], ' ');
    if (inlineRoom) cleaned = cleaned.replace(inlineRoom[0], ' ');
    if (batchMatch) cleaned = cleaned.replace(batchMatch[0], ' ');
    if (teacherMatch) cleaned = cleaned.replace(teacherMatch[0], ' ');
    if (codeMatch) cleaned = cleaned.replace(codeMatch[0], ' ');

    cleaned = cleaned
      .replace(/[|,;:[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const subjectName = cleaned.length >= 2 ? cleaned : subjectCodeHint ?? 'Untitled Subject';
    const sessionType: SessionType =
      /\blab\b/i.test(text) || labBatch !== 'ALL'
        ? 'lab'
        : /\btutorial\b/i.test(text)
          ? 'tutorial'
          : 'lecture';

    let score = baseConfidence;
    if (room === 'TBD') score -= 0.1;
    if (!dayExplicit && existingCount === 0) score -= 0.1;
    if (subjectName === 'Untitled Subject' || subjectName.length < 3) score -= 0.25;
    if (text.includes('?') || /[^\x20-\x7E]/.test(text)) score -= 0.15;

    const confidence = Math.round(Math.max(0.1, Math.min(1, score)) * 100) / 100;

    out.push({
      temp_id: createId('draft'),
      day_of_week: day,
      start_time: startTime,
      end_time: endTime,
      subject_name: subjectName,
      subject_code_hint: subjectCodeHint,
      room,
      teacher_hint: teacherHint,
      lab_batch: labBatch,
      session_type: sessionType,
      confidence,
      low_confidence: confidence < 0.75,
      raw_text: text,
    });
  }

  return out;
}

/**
 * Stage 3: Agentic Value-Adjustment & Self-Repair Pass.
 * - Normalizes rooms & subject codes
 * - Merges consecutive or overlapping identical-subject slots (e.g. split 2-period lectures)
 * - Auto-separates overlapping distinct slots into B1/B2 batches with amber low_confidence flag
 *   so atomic DB commit never fails unexpectedly on valid parallel batch classes
 */
export function adjustAndVerifyDraftSlots(
  rawSlots: DraftSlotDTO[],
  defaultRoom: string | null,
): { draft_slots: DraftSlotDTO[]; adjustments: string[]; warnings: string[] } {
  const adjustments: string[] = [];
  const warnings: string[] = [];

  // Sort chronologically by day -> start_time -> end_time
  const sorted = [...rawSlots]
    .filter(
      (s) =>
        Number.isInteger(s.day_of_week) &&
        s.day_of_week >= 0 &&
        s.day_of_week <= 6 &&
        TIME_REGEX.test(s.start_time) &&
        TIME_REGEX.test(s.end_time) &&
        parseTimeToMinutes(s.start_time) < parseTimeToMinutes(s.end_time),
    )
    .map((s) => {
      const nextRoom = normalizeRoomCode(s.room, defaultRoom);
      if (s.room === 'TBD' && nextRoom !== 'TBD') {
        adjustments.push(`Applied table header room ${nextRoom} to ${s.subject_name}`);
      }
      return { ...s, room: nextRoom };
    })
    .sort((a, b) =>
      a.day_of_week !== b.day_of_week
        ? a.day_of_week - b.day_of_week
        : parseTimeToMinutes(a.start_time) - parseTimeToMinutes(b.start_time),
    );

  // Merge exact duplicate or adjacent identical-subject slots on same day & batch
  const merged: DraftSlotDTO[] = [];
  for (const slot of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.day_of_week === slot.day_of_week &&
      prev.lab_batch === slot.lab_batch &&
      prev.subject_name.toLowerCase() === slot.subject_name.toLowerCase()
    ) {
      const prevEnd = parseTimeToMinutes(prev.end_time);
      const curStart = parseTimeToMinutes(slot.start_time);
      const curEnd = parseTimeToMinutes(slot.end_time);
      if (curStart <= prevEnd) {
        if (curEnd > prevEnd) {
          prev.end_time = slot.end_time;
          adjustments.push(
            `Merged contiguous/overlapping ${prev.subject_name} into ${prev.start_time}-${prev.end_time}`,
          );
        } else {
          adjustments.push(`Removed duplicate ${slot.subject_name} (${slot.start_time}-${slot.end_time})`);
        }
        continue;
      }
    }
    merged.push({ ...slot });
  }

  // Conflict check & safe batch auto-adjustment
  const verified: DraftSlotDTO[] = [];
  for (const candidate of merged) {
    const virtualExisting = verified.map((v, i) => ({
      id: `v_${i}`,
      section_id: 'draft',
      subject_id: v.subject_name,
      teacher_id: null,
      day_of_week: v.day_of_week,
      start_time: v.start_time,
      end_time: v.end_time,
      room: v.room,
      lab_batch: v.lab_batch,
      source: 'ocr_draft' as const,
      is_deleted: false,
      created_at: '',
    }));

    const check = detectSlotConflicts(
      {
        section_id: 'draft',
        teacher_id: null,
        day_of_week: candidate.day_of_week,
        start_time: candidate.start_time,
        end_time: candidate.end_time,
        room: candidate.room,
        lab_batch: candidate.lab_batch,
      },
      virtualExisting,
    );

    if (!check.has_conflicts) {
      verified.push(candidate);
      continue;
    }

    // Auto-resolve parallel overlap (common when two batch labs share a cell)
    const clashIdx = Number(check.conflicts[0]?.conflicting_slot_id?.replace('v_', ''));
    const existing = Number.isInteger(clashIdx) ? verified[clashIdx] : undefined;
    if (existing && existing.lab_batch === 'ALL' && candidate.lab_batch === 'ALL') {
      existing.lab_batch = 'B1';
      candidate.lab_batch = 'B2';
      // Ensure distinct rooms if identical so room_clash is resolved cleanly too
      if (existing.room === candidate.room && candidate.room !== 'TBD') {
        candidate.room = `${candidate.room}-B2`;
      }
      existing.confidence = Math.min(existing.confidence, 0.72);
      existing.low_confidence = true;
      candidate.confidence = Math.min(candidate.confidence, 0.72);
      candidate.low_confidence = true;
      adjustments.push(
        `Auto-split overlapping ${existing.subject_name} & ${candidate.subject_name} (${candidate.start_time}-${candidate.end_time}) into B1 / B2 — review amber cells`,
      );
      verified.push(candidate);
    } else {
      candidate.confidence = Math.min(candidate.confidence, 0.6);
      candidate.low_confidence = true;
      warnings.push(
        `Potential overlap detected for ${candidate.subject_name} (${candidate.start_time}-${candidate.end_time}); review before committing.`,
      );
      verified.push(candidate);
    }
  }

  return { draft_slots: verified, adjustments, warnings };
}

/**
 * Pass A: 2D College Matrix / Grid Timetable Detector.
 * Handles colon AND dot time headers (e.g. "Day | 8.15 AM to 9.05 AM | 9.05 AM to 9.55 AM | ...")
 * plus weekday rows (and optional faculty sub-rows directly underneath!).
 */
function tryParseMatrixGrid(
  lines: string[],
  baseConfidence: number,
  defaultRoom: string | null,
): { draft_slots: DraftSlotDTO[]; warnings: string[]; columnsDetected: number } | null {
  const globalTimeRegex =
    /(\d{1,2})[:.](\d{2})\s*(AM|PM)?\s*(?:-|–|—|to)\s*(\d{1,2})[:.](\d{2})\s*(AM|PM)?/gi;

  let headerIdx = -1;
  let headerRanges: Array<{ start: string; end: string }> = [];

  for (let i = 0; i < Math.min(lines.length, 10); i += 1) {
    const matches = [...lines[i]!.matchAll(globalTimeRegex)];
    if (matches.length >= 2) {
      const ranges: Array<{ start: string; end: string }> = [];
      for (const m of matches) {
        const { start, end } = normalizeCollegeRange(
          m[1]!,
          m[2]!,
          m[3],
          m[4]!,
          m[5]!,
          m[6],
          true,
        );
        if (
          TIME_REGEX.test(start) &&
          TIME_REGEX.test(end) &&
          parseTimeToMinutes(start) < parseTimeToMinutes(end)
        ) {
          ranges.push({ start, end });
        }
      }
      if (ranges.length >= 2) {
        headerIdx = i;
        headerRanges = ranges;
        break;
      }
    }
  }

  if (headerIdx === -1) return null;

  const draftSlots: DraftSlotDTO[] = [];
  const warnings: string[] = [];

  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    const cols = line
      .split(/\s*\|\s*|\t+|\s{2,}/)
      .map((c) => c.trim());
    if (cols.length < 2) continue;

    const firstDay = detectDayOfWeek(cols[0]!, -1);
    if (!firstDay.matched) continue;

    // Peek next line to check if it is a faculty sub-row (starts blank or with Dr./Ms./Mr./Prof./TBA)
    let facultyCells: string[] = [];
    const nextLine = lines[i + 1];
    if (nextLine) {
      const nextCols = nextLine.split(/\s*\|\s*|\t+|\s{2,}/).map((c) => c.trim());
      const nextIsDay = detectDayOfWeek(nextCols[0] ?? '', -1).matched;
      if (!nextIsDay && /\b(Dr\.?|Ms\.?|Mr\.?|Mrs\.?|Prof\.?|TBA|Contact Hour)\b/i.test(nextLine)) {
        facultyCells = nextCols[0] === '' ? nextCols.slice(1) : nextCols;
        i += 1;
      }
    }

    const cells = cols.slice(1);
    for (let colIdx = 0; colIdx < Math.min(cells.length, headerRanges.length); colIdx += 1) {
      const cell = cells[colIdx]!;
      if (isNonClassCell(cell)) continue;
      const range = headerRanges[colIdx]!;
      const fac = facultyCells[colIdx] ?? null;
      draftSlots.push(
        ...buildDraftSlotsFromCell({
          day: firstDay.day,
          startTime: range.start,
          endTime: range.end,
          cellText: cell,
          facultyText: fac,
          defaultRoom,
          baseConfidence: Math.min(0.95, baseConfidence),
          dayExplicit: true,
          existingCount: draftSlots.length,
        }),
      );
    }
  }

  return draftSlots.length > 0
    ? { draft_slots: draftSlots, warnings, columnsDetected: headerRanges.length }
    : null;
}

/**
 * Pure read-only parser converting extracted timetable text (2D matrix OR line-by-line)
 * into structured Draft Review slots + value adjustments.
 */
export function parseLinesToDraftSlots(
  rawText: string,
  baseConfidence: number,
): {
  draft_slots: DraftSlotDTO[];
  warnings: string[];
  adjustments: string[];
  table_metadata: TableMetadataDTO;
  detected_layout: 'matrix_2d' | 'line_list';
} {
  const metadata = extractHeaderMetadata(rawText);
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const matrixResult = tryParseMatrixGrid(lines, baseConfidence, metadata.default_room);
  if (matrixResult) {
    metadata.columns_detected = matrixResult.columnsDetected;
    const adjusted = adjustAndVerifyDraftSlots(matrixResult.draft_slots, metadata.default_room);
    return {
      draft_slots: adjusted.draft_slots,
      warnings: [...matrixResult.warnings, ...adjusted.warnings],
      adjustments: adjusted.adjustments,
      table_metadata: metadata,
      detected_layout: 'matrix_2d',
    };
  }

  const draftSlots: DraftSlotDTO[] = [];
  const warnings: string[] = [];
  let currentDay = 1;

  for (const line of lines) {
    const dayMatch = detectDayOfWeek(line, currentDay);
    if (dayMatch.matched) {
      currentDay = dayMatch.day;
    }

    const timeMatch = TIME_RANGE_REGEX.exec(line);
    if (!timeMatch) continue;

    const rawH1 = Number(timeMatch[1]!);
    const rawH2 = Number(timeMatch[4]!);
    const shouldInferAfternoon =
      !timeMatch[3] &&
      !timeMatch[6] &&
      rawH1 >= 1 &&
      rawH1 <= 6 &&
      rawH2 >= rawH1 &&
      rawH2 <= 7;

    const { start: startTime, end: endTime } = normalizeCollegeRange(
      timeMatch[1]!,
      timeMatch[2]!,
      timeMatch[3],
      timeMatch[4]!,
      timeMatch[5]!,
      timeMatch[6],
      shouldInferAfternoon,
    );

    if (
      !TIME_REGEX.test(startTime) ||
      !TIME_REGEX.test(endTime) ||
      parseTimeToMinutes(startTime) >= parseTimeToMinutes(endTime)
    ) {
      warnings.push(`Skipped line with invalid time range "${startTime}-${endTime}": "${line}"`);
      continue;
    }

    draftSlots.push(
      ...buildDraftSlotsFromCell({
        day: currentDay,
        startTime,
        endTime,
        cellText: line,
        defaultRoom: metadata.default_room,
        baseConfidence,
        dayExplicit: dayMatch.matched,
        existingCount: draftSlots.length,
      }),
    );
  }

  const adjusted = adjustAndVerifyDraftSlots(draftSlots, metadata.default_room);
  const allWarnings = [...warnings, ...adjusted.warnings];
  if (adjusted.draft_slots.length === 0) {
    allWarnings.push(
      'No time-range timetable rows were automatically detected. Please review or enter slots manually.',
    );
  }

  return {
    draft_slots: adjusted.draft_slots,
    warnings: allWarnings,
    adjustments: adjusted.adjustments,
    table_metadata: metadata,
    detected_layout: 'line_list',
  };
}

export interface VisionTableGeometryPayload {
  institution?: unknown;
  section_code?: unknown;
  default_room?: unknown;
  time_columns?: Array<{
    col_index?: unknown;
    start_time?: unknown;
    end_time?: unknown;
    is_break?: unknown;
  }>;
  cells?: Array<{
    day_of_week?: unknown;
    start_col?: unknown;
    end_col?: unknown;
    start_time?: unknown;
    end_time?: unknown;
    raw_text?: unknown;
    subject_name?: unknown;
    subject_code_hint?: unknown;
    room?: unknown;
    teacher_hint?: unknown;
    lab_batch?: unknown;
    session_type?: unknown;
    confidence?: unknown;
  }>;
  warnings?: unknown;
}

/**
 * Deterministic Table-Geometry Compiler (Stage 2 of the Agentic Pipeline).
 * Takes structured table columns + merged cells (e.g. from Gemini Vision), computes exact
 * start/end times across merged multi-column spans, splits B1/B2 compound lab cells, inherits
 * default header rooms (e.g. Room No: A 306), and runs the Value-Adjuster conflict pass.
 */
export function compileVisionTableGeometry(payload: VisionTableGeometryPayload): {
  draft_slots: DraftSlotDTO[];
  warnings: string[];
  adjustments: string[];
  table_metadata: TableMetadataDTO;
  trace: string[];
} {
  const trace: string[] = [];
  const defaultRoom =
    typeof payload.default_room === 'string' && payload.default_room.trim()
      ? normalizeRoomCode(payload.default_room, null)
      : null;

  const colMap = new Map<number, { start: string; end: string; isBreak: boolean }>();
  for (const col of payload.time_columns ?? []) {
    const idx = Number(col.col_index);
    const start = typeof col.start_time === 'string' ? normalizeSingleTime(col.start_time, false) : null;
    const end = typeof col.end_time === 'string' ? normalizeSingleTime(col.end_time, false) : null;
    if (Number.isInteger(idx) && start && end && parseTimeToMinutes(start) < parseTimeToMinutes(end)) {
      colMap.set(idx, { start, end, isBreak: Boolean(col.is_break) });
    }
  }

  const metadata: TableMetadataDTO = {
    institution: typeof payload.institution === 'string' ? payload.institution.trim() || null : null,
    section_code:
      typeof payload.section_code === 'string' ? payload.section_code.trim().toUpperCase() || null : null,
    default_room: defaultRoom,
    columns_detected: colMap.size,
  };

  trace.push(
    `Mapped ${colMap.size} timetable time columns${defaultRoom ? ` · default header room ${defaultRoom}` : ''}`,
  );

  const rawDrafts: DraftSlotDTO[] = [];
  let mergedSpanCount = 0;
  let splitBatchCount = 0;

  for (const cell of payload.cells ?? []) {
    const dow = Number(cell.day_of_week);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) continue;

    let start: string | null = null;
    let end: string | null = null;
    const startCol = Number(cell.start_col);
    const endCol = Number(cell.end_col ?? cell.start_col);

    if (Number.isInteger(startCol) && colMap.has(startCol)) {
      const firstCol = colMap.get(startCol)!;
      const lastCol = Number.isInteger(endCol) && colMap.has(endCol) ? colMap.get(endCol)! : firstCol;
      if (firstCol.isBreak && lastCol.isBreak) continue;
      start = firstCol.start;
      end = lastCol.end;
      if (endCol > startCol) mergedSpanCount += 1;
    }

    if (!start && typeof cell.start_time === 'string') {
      start = normalizeSingleTime(cell.start_time, false);
    }
    if (!end && typeof cell.end_time === 'string') {
      end = normalizeSingleTime(cell.end_time, false);
    }
    if (!start || !end || parseTimeToMinutes(start) >= parseTimeToMinutes(end)) continue;

    const rawText = typeof cell.raw_text === 'string' ? cell.raw_text.trim() : '';
    const explicitTeacher =
      typeof cell.teacher_hint === 'string' && cell.teacher_hint.trim() && !/^tba$/i.test(cell.teacher_hint.trim())
        ? cell.teacher_hint.trim()
        : null;
    const rawConf = typeof cell.confidence === 'number' ? cell.confidence : 0.92;
    const confidence = Math.round(Math.max(0.1, Math.min(1, rawConf)) * 100) / 100;

    // If raw_text contains compound B1/B2 lab split, use our deterministic splitter!
    if (rawText && /\bB1\b/i.test(rawText) && /\bB2\b/i.test(rawText) && rawText.includes('/')) {
      const splitSlots = buildDraftSlotsFromCell({
        day: dow,
        startTime: start,
        endTime: end,
        cellText: rawText,
        facultyText: explicitTeacher,
        defaultRoom,
        baseConfidence: confidence,
        dayExplicit: true,
        existingCount: rawDrafts.length,
      });
      splitBatchCount += splitSlots.length;
      rawDrafts.push(...splitSlots);
      continue;
    }

    const subName =
      typeof cell.subject_name === 'string' && cell.subject_name.trim()
        ? cell.subject_name.trim()
        : rawText;
    if (!subName || isNonClassCell(subName)) continue;

    const rawType = typeof cell.session_type === 'string' ? cell.session_type.toLowerCase() : 'lecture';
    const sessionType: SessionType =
      rawType === 'lab' || rawType === 'tutorial' || rawType === 'period'
        ? rawType
        : /\blab\b/i.test(subName + ' ' + rawText)
          ? 'lab'
          : 'lecture';

    rawDrafts.push({
      temp_id: createId('draft'),
      day_of_week: dow,
      start_time: start,
      end_time: end,
      subject_name: subName,
      subject_code_hint:
        typeof cell.subject_code_hint === 'string' && cell.subject_code_hint.trim()
          ? cell.subject_code_hint.trim().toUpperCase()
          : null,
      room: normalizeRoomCode(typeof cell.room === 'string' ? cell.room : null, defaultRoom),
      teacher_hint: explicitTeacher,
      lab_batch:
        typeof cell.lab_batch === 'string' && cell.lab_batch.trim()
          ? cell.lab_batch.trim().toUpperCase()
          : 'ALL',
      session_type: sessionType,
      confidence,
      low_confidence: confidence < 0.75,
      raw_text: rawText || `${subName} ${start}-${end}`,
    });
  }

  trace.push(
    `Compiled ${rawDrafts.length} slots (${mergedSpanCount} merged multi-period spans${splitBatchCount > 0 ? `, ${splitBatchCount} split B1/B2 batch labs` : ''})`,
  );

  const adjusted = adjustAndVerifyDraftSlots(rawDrafts, defaultRoom);
  if (adjusted.adjustments.length > 0) {
    trace.push(`Value-Adjuster applied ${adjusted.adjustments.length} automatic normalization/conflict fix(es)`);
  }

  const visionWarnings = Array.isArray(payload.warnings)
    ? payload.warnings.filter((w): w is string => typeof w === 'string')
    : [];

  return {
    draft_slots: adjusted.draft_slots,
    warnings: [...visionWarnings, ...adjusted.warnings],
    adjustments: adjusted.adjustments,
    table_metadata: metadata,
    trace,
  };
}

export const GEMINI_VISION_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-3.5-flash',
  'gemini-flash-latest',
] as const;

function buildGeminiModelChain(preferred?: string): string[] {
  const normalized = (preferred ?? '')
    .trim()
    .replace(/^models\//i, '');
  const list = [
    ...(normalized ? [normalized] : []),
    ...GEMINI_VISION_FALLBACK_MODELS,
  ];
  return Array.from(new Set(list));
}

function extractSafeGoogleErrorMessage(rawBody: string, status: number): string {
  try {
    const parsed = JSON.parse(rawBody) as { error?: { message?: string } };
    const msg = parsed?.error?.message?.trim();
    if (msg) return `HTTP ${status}: ${msg.slice(0, 140)}`;
  } catch {
    // ignore JSON parse errors
  }
  return `HTTP ${status}`;
}

/**
 * Stage 1: Multimodal Gemini Vision Table Geometry Extractor Agent.
 * Reads real photographed / PNG / PDF college timetables (merged cells, dot-times like
 * "8.15 AM to 9.05 AM", 2-sub-row faculty names, [B1]/[B2] labs, top-right Room No)
 * and hands structured geometry to Stage 2+3 deterministic compiler & value adjuster.
 * Automatically fails over across active Gemini Flash models on 404/429/503 responses.
 */
async function parseWithGeminiVisionAgent(params: {
  buffer: Uint8Array;
  mimeType: string;
  filename: string;
  apiKey: string;
  model: string;
}): Promise<{
  draft_slots: DraftSlotDTO[];
  warnings: string[];
  adjustments: string[];
  table_metadata: TableMetadataDTO;
  trace: string[];
}> {
  const { buffer, mimeType, filename, apiKey, model } = params;
  const candidates = buildGeminiModelChain(model);
  const trace: string[] = [];

  const prompt = [
    'You are Sundial Vision Table-Geometry Agent. Carefully inspect this college/school timetable image or PDF.',
    'Do NOT guess or skip merged columns! First read the table header & time columns left-to-right, then every day row.',
    'Return ONLY valid JSON with this exact schema:',
    '{',
    '  "institution": string | null,',
    '  "section_code": string | null,',
    '  "default_room": string | null,  // e.g. top-right "Room No: A 306" -> "A-306"',
    '  "time_columns": [',
    '    { "col_index": 1, "start_time": "08:15", "end_time": "09:05", "is_break": false }',
    '  ],',
    '  "cells": [',
    '    {',
    '      "day_of_week": 1,           // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat',
    '      "start_col": 2,             // starting col_index from time_columns',
    '      "end_col": 3,               // ending col_index if cell spans multiple periods!',
    '      "start_time": "09:05",      // 24-hour HH:MM',
    '      "end_time": "10:45",        // 24-hour HH:MM',
    '      "raw_text": "exact cell text including [ROOM] and [B1]/[B2]",',
    '      "subject_name": "clean subject name without course code or room",',
    '      "subject_code_hint": "AIC205A" | null,',
    '      "room": "A-306" | "CAC007" | null,',
    '      "teacher_hint": "Dr. Swetha K B" | null, // read the faculty sub-row directly below the subject!',
    '      "lab_batch": "ALL" | "B1" | "B2",',
    '      "session_type": "lecture" | "lab" | "tutorial" | "period",',
    '      "confidence": 0.95',
    '    }',
    '  ],',
    '  "warnings": []',
    '}',
    'Rules:',
    '- Convert ALL times including dot times ("8.15 AM to 9.05 AM", "12.55 PM to 1.45 PM", "2.30 PM to 3.20 PM") to strict 24-hour "HH:MM".',
    '- Mark Tea Break / Lunch Break columns with "is_break": true and do NOT emit class cells for breaks or empty cells.',
    '- When one cell contains BOTH B1 and B2 labs separated by "/", either emit TWO separate cell objects (one for B1 with its [ROOM] & teacher, one for B2 with its [ROOM] & teacher) OR preserve the exact raw_text with "/" so our splitter splits them.',
    '- When a cell spans 2 or 3 columns horizontally, set start_col and end_col accurately AND set start_time / end_time to cover the full merged span.',
  ].join('\n');

  const requestBody = JSON.stringify({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: mimeType,
              data: Buffer.from(buffer).toString('base64'),
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });

  let lastError = 'Gemini Vision API unavailable';
  for (const candidate of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: AbortSignal.timeout(25_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'network timeout';
      lastError = `${candidate}: ${msg}`;
      trace.push(`Vision failover: ${candidate} failed (${msg}), trying next model`);
      continue;
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const detail = extractSafeGoogleErrorMessage(errBody, res.status);
      lastError = `${candidate} (${detail})`;
      // Retry on deprecated/unavailable/rate-limited/overloaded models
      if ([404, 429, 500, 502, 503, 504].includes(res.status)) {
        trace.push(`Vision failover: ${candidate} returned HTTP ${res.status}, trying next model`);
        continue;
      }
      // Hard auth error (401/403) or bad request — fail immediately
      throw new Error(`Gemini Vision API rejected request (${detail})`);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    if (!cleanedJson) {
      lastError = `${candidate} returned empty JSON`;
      trace.push(`Vision failover: ${candidate} returned empty output, trying next model`);
      continue;
    }

    let parsedGeometry: VisionTableGeometryPayload;
    try {
      parsedGeometry = JSON.parse(cleanedJson) as VisionTableGeometryPayload;
    } catch {
      lastError = `${candidate} returned malformed JSON`;
      trace.push(`Vision failover: ${candidate} returned malformed JSON, trying next model`);
      continue;
    }

    trace.push(
      `Stage 1: Invoked Gemini Vision Table Agent (${candidate}) on ${filename} (${Math.round(buffer.byteLength / 1024)} KB)`,
    );
    const compiled = compileVisionTableGeometry(parsedGeometry);
    return {
      draft_slots: compiled.draft_slots,
      warnings: compiled.warnings,
      adjustments: compiled.adjustments,
      table_metadata: compiled.table_metadata,
      trace: [...trace, ...compiled.trace],
    };
  }

  throw new Error(`Gemini Vision API failed across all models (${lastError})`);
}

export async function parseTimetableUpload(params: {
  buffer?: Uint8Array;
  rawText?: string;
  filename: string;
  mimeType: string;
  adapter: OcrAdapter;
  geminiApiKey?: string;
  geminiModel?: string;
}): Promise<{
  filename: string;
  parser_mode: ParserMode;
  agent_engine: AgentEngine;
  agent_trace: string[];
  agent_adjustments: string[];
  table_metadata: TableMetadataDTO;
  needs_vision_key?: boolean;
  draft_slots: DraftSlotDTO[];
  warnings: string[];
}> {
  const { buffer, rawText, filename, mimeType, adapter, geminiApiKey, geminiModel } = params;

  if (rawText !== undefined) {
    const parsed = parseLinesToDraftSlots(rawText, 0.9);
    return {
      filename,
      parser_mode: 'text',
      agent_engine: 'local_2d_ocr',
      agent_trace: [
        `Received pasted timetable text (${rawText.length} chars)`,
        `Detected ${parsed.detected_layout === 'matrix_2d' ? '2D college grid matrix' : 'line-by-line schedule'} layout`,
        `Normalized ${parsed.draft_slots.length} editable draft slots${parsed.adjustments.length > 0 ? ` (${parsed.adjustments.length} value adjustments)` : ''}`,
      ],
      agent_adjustments: parsed.adjustments,
      table_metadata: parsed.table_metadata,
      draft_slots: parsed.draft_slots,
      warnings: parsed.warnings,
    };
  }

  if (!buffer || buffer.byteLength === 0) {
    return {
      filename,
      parser_mode: 'text',
      agent_engine: 'local_2d_ocr',
      agent_trace: ['Rejected empty 0-byte upload'],
      agent_adjustments: [],
      table_metadata: { institution: null, section_code: null, default_room: null, columns_detected: 0 },
      draft_slots: [],
      warnings: ['Uploaded file is empty. Use the Manual Slot Builder fallback.'],
    };
  }

  const lowerMime = mimeType.toLowerCase();
  const lowerName = filename.toLowerCase();
  const isPdf = lowerMime.includes('pdf') || lowerName.endsWith('.pdf');
  const isImage = lowerMime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(lowerName);
  const resolvedMime = isPdf
    ? 'application/pdf'
    : lowerMime.startsWith('image/')
      ? lowerMime
      : lowerName.endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';

  // Engine 1: Full Agentic Vision Table-Geometry Pipeline when GEMINI_API_KEY is available
  const extraWarnings: string[] = [];
  if (geminiApiKey && (isPdf || isImage)) {
    if (!isImage || hasValidRasterImageSignature(buffer)) {
      try {
        const vision = await parseWithGeminiVisionAgent({
          buffer,
          mimeType: resolvedMime,
          filename,
          apiKey: geminiApiKey,
          model: geminiModel || 'gemini-3.5-flash-lite',
        });
        if (vision.draft_slots.length > 0) {
          return {
            filename,
            parser_mode: 'gemini_vision',
            agent_engine: 'gemini_vision',
            agent_trace: vision.trace,
            agent_adjustments: vision.adjustments,
            table_metadata: vision.table_metadata,
            draft_slots: vision.draft_slots,
            warnings: vision.warnings,
          };
        }
        extraWarnings.push(
          'Gemini Vision Agent found 0 slots; automatically fell back to Local 2D-Grid OCR Agent.',
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Vision API unavailable';
        extraWarnings.push(
          `Gemini Vision Agent unavailable (${msg}); automatically fell back to Local 2D-Grid OCR Agent.`,
        );
      }
    }
  }

  // Engine 2: Free Local PDF / Tesseract OCR + 2D-Grid Matrix + Value Adjuster
  let extraction: OcrExtractionResult;
  try {
    if (isPdf) {
      extraction = await adapter.extractTextFromPdf(buffer);
    } else if (isImage) {
      extraction = await adapter.extractTextFromImage(buffer, resolvedMime);
    } else {
      extraction = {
        text: Buffer.from(buffer).toString('utf8'),
        confidence: 0.9,
        parser_mode: 'text',
      };
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unreadable or corrupted file';
    const fallbackMode: OcrExtractionResult['parser_mode'] = isPdf
      ? 'pdfjs'
      : isImage
        ? 'tesseract'
        : 'text';
    return {
      filename,
      parser_mode: fallbackMode,
      agent_engine: 'local_2d_ocr',
      agent_trace: [`File signature / OCR extraction failed: ${reason}`],
      agent_adjustments: [],
      table_metadata: { institution: null, section_code: null, default_room: null, columns_detected: 0 },
      draft_slots: [],
      warnings: [
        ...extraWarnings,
        `Could not parse uploaded file (${reason}). Use the Manual Slot Builder fallback.`,
      ],
    };
  }

  const parsed = parseLinesToDraftSlots(extraction.text, extraction.confidence);
  const needsVisionKey =
    isImage && !geminiApiKey && (parsed.draft_slots.length === 0 || extraction.confidence < 0.65);

  const combinedWarnings = [...extraWarnings, ...parsed.warnings];
  if (needsVisionKey) {
    combinedWarnings.unshift(
      'Dense photographed/PNG grid tables have very small text for local Tesseract OCR. Paste a free Gemini Vision API key (from aistudio.google.com/apikey) in the Vision Agent box above — or set GEMINI_API_KEY on Render — to parse merged college tables with ~99% accuracy.',
    );
  }

  return {
    filename,
    parser_mode: extraction.parser_mode,
    agent_engine: 'local_2d_ocr',
    agent_trace: [
      `Validated ${isPdf ? 'PDF document' : isImage ? 'raster image signature' : 'text upload'} (${Math.round(buffer.byteLength / 1024)} KB)`,
      `Extracted raw text via ${extraction.parser_mode} (${Math.round(extraction.confidence * 100)}% OCR confidence)`,
      `Detected ${parsed.detected_layout === 'matrix_2d' ? '2D college grid matrix' : 'line-by-line schedule'} layout`,
      `Normalized ${parsed.draft_slots.length} editable draft slot${parsed.draft_slots.length === 1 ? '' : 's'}${parsed.adjustments.length > 0 ? ` · ${parsed.adjustments.length} auto-adjusted` : ''}`,
    ],
    agent_adjustments: parsed.adjustments,
    table_metadata: parsed.table_metadata,
    needs_vision_key: needsVisionKey,
    draft_slots: parsed.draft_slots,
    warnings: combinedWarnings,
  };
}
