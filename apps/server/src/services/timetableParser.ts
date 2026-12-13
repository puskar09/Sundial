import { parseTimeToMinutes, TIME_REGEX, type DraftSlotDTO, type SessionType } from '@smart-timetable/shared';
import { createId } from './crypto.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB guard for 512 MB free tier RAM

export type ParserMode = 'pdfjs' | 'tesseract' | 'text' | 'custom_adapter' | 'gemini_vision';
export type AgentEngine = 'gemini_vision' | 'local_2d_ocr';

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
  // PNG: 89 50 4E 47 0D 0A 1A 0A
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
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }
  // WebP: RIFF....WEBP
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
  // BMP: 42 4D ("BM")
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return true;
  }
  // GIF: GIF87a / GIF89a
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
        // Group text items by rounded Y coordinate and insert column delimiters on wide X gaps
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

const TIME_RANGE_REGEX =
  /(\d{1,2}):(\d{2})\s*(AM|PM)?\s*(?:-|–|—|to)\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i;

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
  // If no explicit AM/PM and range crosses 12→1 (e.g. 12:30-1:30 or 11:30-1:00) or sits in 1:00..6:59 afternoon window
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

function buildDraftSlotFromText(params: {
  day: number;
  startTime: string;
  endTime: string;
  cellText: string;
  baseConfidence: number;
  dayExplicit: boolean;
  existingCount: number;
}): DraftSlotDTO {
  const { day, startTime, endTime, cellText, baseConfidence, dayExplicit, existingCount } = params;

  const roomMatch =
    /\b((?:LAB|CR|LH|R|C|ROOM|HALL)[-\s]?[A-Z0-9-]+)\b/i.exec(cellText) ?? null;
  const room = roomMatch ? roomMatch[1]!.replace(/\s+/g, '-').toUpperCase() : 'TBD';

  const batchMatch = /\b(B[1-9]|ALL)\b/i.exec(cellText);
  const labBatch = batchMatch ? batchMatch[1]!.toUpperCase() : 'ALL';

  const teacherMatch = /\b((?:Prof\.?|Dr\.?|Mr\.?|Ms\.?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/.exec(
    cellText,
  );
  const teacherHint = teacherMatch ? teacherMatch[1]!.trim() : null;

  const codeMatch = /\b([A-Z]{2,5}\d{3}L?)\b/.exec(cellText);
  const subjectCodeHint = codeMatch ? codeMatch[1]! : null;

  let cleaned = cellText
    .replace(TIME_RANGE_REGEX, ' ')
    .replace(
      /\b(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b/gi,
      ' ',
    );
  if (roomMatch) cleaned = cleaned.replace(roomMatch[0], ' ');
  if (batchMatch) cleaned = cleaned.replace(batchMatch[0], ' ');
  if (teacherMatch) cleaned = cleaned.replace(teacherMatch[0], ' ');
  if (codeMatch) cleaned = cleaned.replace(codeMatch[0], ' ');

  cleaned = cleaned
    .replace(/[|,;:/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const subjectName = cleaned.length >= 2 ? cleaned : subjectCodeHint ?? 'Untitled Subject';
  const sessionType: SessionType = /\blab\b/i.test(cellText)
    ? 'lab'
    : /\btutorial\b/i.test(cellText)
      ? 'tutorial'
      : 'lecture';

  let score = baseConfidence;
  if (room === 'TBD') score -= 0.12;
  if (!dayExplicit && existingCount === 0) score -= 0.1;
  if (subjectName === 'Untitled Subject' || subjectName.length < 3) score -= 0.25;
  if (cellText.includes('?') || /[^\x20-\x7E]/.test(cellText)) score -= 0.15;

  const confidence = Math.round(Math.max(0.1, Math.min(1, score)) * 100) / 100;

  return {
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
    raw_text: cellText,
  };
}

/**
 * Pass A: 2D College Matrix / Grid Timetable Detector.
 * Recognizes header rows with >= 2 time ranges (e.g. "Day | 09:00-10:00 | 10:15-11:15 | 01:30-02:30")
 * followed by weekday rows ("Mon | OS C-301 | ML C-301 | OS Lab LAB-2").
 */
function tryParseMatrixGrid(
  lines: string[],
  baseConfidence: number,
): { draft_slots: DraftSlotDTO[]; warnings: string[] } | null {
  const globalTimeRegex =
    /(\d{1,2}):(\d{2})\s*(AM|PM)?\s*(?:-|–|—|to)\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/gi;

  let headerIdx = -1;
  let headerRanges: Array<{ start: string; end: string }> = [];

  for (let i = 0; i < Math.min(lines.length, 8); i += 1) {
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
        if (TIME_REGEX.test(start) && TIME_REGEX.test(end) && parseTimeToMinutes(start) < parseTimeToMinutes(end)) {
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
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    if (cols.length < 2) continue;

    const firstDay = detectDayOfWeek(cols[0]!, -1);
    if (!firstDay.matched) continue;

    const cells = cols.slice(1);
    for (let colIdx = 0; colIdx < Math.min(cells.length, headerRanges.length); colIdx += 1) {
      const cell = cells[colIdx]!;
      if (/^(?:-|–|—|free|break|lunch|recess|holiday|none|nil|x)$/i.test(cell)) {
        continue;
      }
      const range = headerRanges[colIdx]!;
      draftSlots.push(
        buildDraftSlotFromText({
          day: firstDay.day,
          startTime: range.start,
          endTime: range.end,
          cellText: cell,
          baseConfidence: Math.min(0.95, baseConfidence),
          dayExplicit: true,
          existingCount: draftSlots.length,
        }),
      );
    }
  }

  return draftSlots.length > 0 ? { draft_slots: draftSlots, warnings } : null;
}

/**
 * Pure read-only parser converting extracted timetable text (2D matrix OR line-by-line)
 * into structured Draft Review slots. Low-confidence rows (< 0.75) are flagged.
 */
export function parseLinesToDraftSlots(
  rawText: string,
  baseConfidence: number,
): { draft_slots: DraftSlotDTO[]; warnings: string[]; detected_layout?: 'matrix_2d' | 'line_list' } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // Pass A: Try 2D College Matrix Grid first
  const matrixResult = tryParseMatrixGrid(lines, baseConfidence);
  if (matrixResult) {
    return { ...matrixResult, detected_layout: 'matrix_2d' };
  }

  // Pass B: Line-by-line parser
  const draftSlots: DraftSlotDTO[] = [];
  const warnings: string[] = [];
  let currentDay = 1; // Default Monday until a day token is encountered

  for (const line of lines) {
    const dayMatch = detectDayOfWeek(line, currentDay);
    if (dayMatch.matched) {
      currentDay = dayMatch.day;
    }

    const timeMatch = TIME_RANGE_REGEX.exec(line);
    if (!timeMatch) {
      continue;
    }

    // Keep strict behavior on explicitly inverted 24-hour times (like 15:00-14:00),
    // while smartly lifting daytime college afternoon ranges (e.g. 01:30-02:30 -> 13:30-14:30)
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
      buildDraftSlotFromText({
        day: currentDay,
        startTime,
        endTime,
        cellText: line,
        baseConfidence,
        dayExplicit: dayMatch.matched,
        existingCount: draftSlots.length,
      }),
    );
  }

  if (draftSlots.length === 0) {
    warnings.push(
      'No time-range timetable rows were automatically detected. Please review or enter slots manually.',
    );
  }

  return { draft_slots: draftSlots, warnings, detected_layout: 'line_list' };
}

interface GeminiRawSlot {
  day_of_week?: unknown;
  start_time?: unknown;
  end_time?: unknown;
  subject_name?: unknown;
  subject_code_hint?: unknown;
  room?: unknown;
  teacher_hint?: unknown;
  lab_batch?: unknown;
  session_type?: unknown;
  confidence?: unknown;
}

/**
 * Engine 1: Multimodal Gemini Vision / PDF Timetable Parsing Agent.
 * Reads messy college timetable PDFs and PNG/JPEG screenshots natively via Gemini free-tier API,
 * validates every slot strictly, and returns structured DraftSlotDTO rows.
 */
async function parseWithGeminiVisionAgent(params: {
  buffer: Uint8Array;
  mimeType: string;
  filename: string;
  apiKey: string;
  model: string;
}): Promise<{ draft_slots: DraftSlotDTO[]; warnings: string[]; trace: string[] }> {
  const { buffer, mimeType, filename, apiKey, model } = params;
  const trace: string[] = [
    `Invoked Gemini Vision Agent (${model}) on ${filename} (${Math.round(buffer.byteLength / 1024)} KB)`,
  ];

  const prompt = [
    'You are Sundial Timetable Parsing Agent. Extract EVERY class/lecture/lab/tutorial slot from this college or school timetable PDF/image.',
    'Return ONLY valid JSON with shape: { "slots": [...], "warnings": [...] }.',
    'Each slot MUST include:',
    '- day_of_week: integer 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday',
    '- start_time: 24-hour "HH:MM" (e.g. "09:00", "14:00"; convert afternoon 1:00-6:00 classes to 13:00-18:00)',
    '- end_time: 24-hour "HH:MM" strictly after start_time',
    '- subject_name: clean human-readable subject name',
    '- subject_code_hint: short course code like "OS501" or null',
    '- room: room or lab name (e.g. "C-301", "LAB-2") or "TBD"',
    '- teacher_hint: teacher name/initials or null',
    '- lab_batch: "ALL", "B1", "B2", etc. (default "ALL")',
    '- session_type: one of "lecture", "lab", "tutorial", "period"',
    '- confidence: number between 0.1 and 1.0',
    'Skip lunch breaks, recess, empty cells, and free periods. Do not invent classes that are not shown.',
  ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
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
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini Vision API responded with HTTP ${res.status}`);
  }

  const payload = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsedObj = JSON.parse(cleanedJson) as { slots?: GeminiRawSlot[]; warnings?: string[] };

  const validSlots: DraftSlotDTO[] = [];
  const warnings = Array.isArray(parsedObj.warnings)
    ? parsedObj.warnings.filter((w): w is string => typeof w === 'string')
    : [];

  for (const item of parsedObj.slots ?? []) {
    const dow = Number(item.day_of_week);
    const start = typeof item.start_time === 'string' ? item.start_time.trim() : '';
    const end = typeof item.end_time === 'string' ? item.end_time.trim() : '';
    const subName = typeof item.subject_name === 'string' ? item.subject_name.trim() : '';

    if (
      !Number.isInteger(dow) ||
      dow < 0 ||
      dow > 6 ||
      !TIME_REGEX.test(start) ||
      !TIME_REGEX.test(end) ||
      parseTimeToMinutes(start) >= parseTimeToMinutes(end) ||
      subName.length < 1
    ) {
      continue;
    }

    const rawType = typeof item.session_type === 'string' ? item.session_type.toLowerCase() : 'lecture';
    const sessionType: SessionType =
      rawType === 'lab' || rawType === 'tutorial' || rawType === 'period' ? rawType : 'lecture';
    const rawConf = typeof item.confidence === 'number' ? item.confidence : 0.9;
    const confidence = Math.round(Math.max(0.1, Math.min(1, rawConf)) * 100) / 100;

    validSlots.push({
      temp_id: createId('draft'),
      day_of_week: dow,
      start_time: start,
      end_time: end,
      subject_name: subName,
      subject_code_hint:
        typeof item.subject_code_hint === 'string' && item.subject_code_hint.trim()
          ? item.subject_code_hint.trim().toUpperCase()
          : null,
      room: typeof item.room === 'string' && item.room.trim() ? item.room.trim() : 'TBD',
      teacher_hint:
        typeof item.teacher_hint === 'string' && item.teacher_hint.trim()
          ? item.teacher_hint.trim()
          : null,
      lab_batch:
        typeof item.lab_batch === 'string' && item.lab_batch.trim()
          ? item.lab_batch.trim().toUpperCase()
          : 'ALL',
      session_type: sessionType,
      confidence,
      low_confidence: confidence < 0.75,
      raw_text: `${subName} ${start}-${end}`,
    });
  }

  trace.push(`Validated ${validSlots.length} structured slots via Sundial Zod & time-range guard`);
  return { draft_slots: validSlots, warnings, trace };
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
        `Extracted & normalized ${parsed.draft_slots.length} timetable slots`,
      ],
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
      draft_slots: [],
      warnings: ['Uploaded file is empty. Use the Structured Slot Builder fallback.'],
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

  // Engine 1: Try Multimodal Gemini Vision Agent first when GEMINI_API_KEY is configured
  const extraWarnings: string[] = [];
  if (geminiApiKey && (isPdf || isImage)) {
    if (!isImage || hasValidRasterImageSignature(buffer)) {
      try {
        const vision = await parseWithGeminiVisionAgent({
          buffer,
          mimeType: resolvedMime,
          filename,
          apiKey: geminiApiKey,
          model: geminiModel || 'gemini-2.5-flash',
        });
        if (vision.draft_slots.length > 0) {
          return {
            filename,
            parser_mode: 'gemini_vision',
            agent_engine: 'gemini_vision',
            agent_trace: vision.trace,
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

  // Engine 2: Free Local PDF / Tesseract OCR + 2D-Grid Matrix Agent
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
      draft_slots: [],
      warnings: [
        ...extraWarnings,
        `Could not parse uploaded file (${reason}). Use the Structured Slot Builder manual fallback.`,
      ],
    };
  }

  const parsed = parseLinesToDraftSlots(extraction.text, extraction.confidence);
  return {
    filename,
    parser_mode: extraction.parser_mode,
    agent_engine: 'local_2d_ocr',
    agent_trace: [
      `Validated ${isPdf ? 'PDF document' : isImage ? 'raster image signature' : 'text upload'} (${Math.round(buffer.byteLength / 1024)} KB)`,
      `Extracted raw text via ${extraction.parser_mode} (${Math.round(extraction.confidence * 100)}% OCR confidence)`,
      `Detected ${parsed.detected_layout === 'matrix_2d' ? '2D college grid matrix' : 'line-by-line schedule'} layout`,
      `Normalized ${parsed.draft_slots.length} editable draft slot${parsed.draft_slots.length === 1 ? '' : 's'}`,
    ],
    draft_slots: parsed.draft_slots,
    warnings: [...extraWarnings, ...parsed.warnings],
  };
}
