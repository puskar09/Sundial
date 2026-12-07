import { parseTimeToMinutes, TIME_REGEX, type DraftSlotDTO, type SessionType } from '@smart-timetable/shared';
import { createId } from './crypto.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB guard for 512 MB free tier RAM

export interface OcrExtractionResult {
  text: string;
  confidence: number;
  parser_mode: 'pdfjs' | 'tesseract' | 'text' | 'custom_adapter';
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
        // Group text items by rounded Y coordinate so table rows reconstruct cleanly
        const rowBuckets = new Map<number, Array<{ x: number; str: string }>>();

        for (const item of content.items) {
          if (!('str' in item) || !item.str.trim()) continue;
          const transform = item.transform as number[];
          const x = transform[4] ?? 0;
          const y = Math.round((transform[5] ?? 0) / 4) * 4;
          let bucket = rowBuckets.get(y);
          if (!bucket) {
            bucket = [];
            rowBuckets.set(y, bucket);
          }
          bucket.push({ x, str: item.str.trim() });
        }

        const sortedYs = [...rowBuckets.keys()].sort((a, b) => b - a);
        for (const y of sortedYs) {
          const parts = rowBuckets.get(y)!.sort((a, b) => a.x - b.x);
          lines.push(parts.map((p) => p.str).join(' '));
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

function to24Hour(hourStr: string, minStr: string, meridiem?: string): string {
  let h = Number(hourStr);
  const m = Number(minStr);
  if (meridiem) {
    const upper = meridiem.toUpperCase();
    if (upper === 'PM' && h < 12) h += 12;
    if (upper === 'AM' && h === 12) h = 0;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function detectDayOfWeek(line: string, fallbackDay: number): { day: number; matched: boolean } {
  for (const entry of DAY_PATTERNS) {
    if (entry.regex.test(line)) {
      return { day: entry.day, matched: true };
    }
  }
  return { day: fallbackDay, matched: false };
}

/**
 * Pure read-only parser converting extracted timetable lines into structured Draft Review slots.
 * Low-confidence rows (< 0.75) are flagged with `low_confidence: true`.
 */
export function parseLinesToDraftSlots(
  rawText: string,
  baseConfidence: number,
): { draft_slots: DraftSlotDTO[]; warnings: string[] } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const draftSlots: DraftSlotDTO[] = [];
  const warnings: string[] = [];
  let currentDay = 1; // Default Monday until a day token is encountered

  const timeRangeRegex =
    /(\d{1,2}):(\d{2})\s*(AM|PM)?\s*(?:-|–|to)\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i;

  for (const line of lines) {
    const dayMatch = detectDayOfWeek(line, currentDay);
    if (dayMatch.matched) {
      currentDay = dayMatch.day;
    }

    const timeMatch = timeRangeRegex.exec(line);
    if (!timeMatch) {
      continue;
    }

    const startTime = to24Hour(timeMatch[1]!, timeMatch[2]!, timeMatch[3]);
    const endTime = to24Hour(timeMatch[4]!, timeMatch[5]!, timeMatch[6]);

    if (
      !TIME_REGEX.test(startTime) ||
      !TIME_REGEX.test(endTime) ||
      parseTimeToMinutes(startTime) >= parseTimeToMinutes(endTime)
    ) {
      warnings.push(`Skipped line with invalid time range "${startTime}-${endTime}": "${line}"`);
      continue;
    }

    // Extract optional structured tokens
    const roomMatch =
      /\b((?:LAB|CR|LH|R|C|ROOM|HALL)[-\s]?[A-Z0-9-]+)\b/i.exec(line) ?? null;
    const room = roomMatch ? roomMatch[1]!.replace(/\s+/g, '-').toUpperCase() : 'TBD';

    const batchMatch = /\b(B[1-9]|ALL)\b/i.exec(line);
    const labBatch = batchMatch ? batchMatch[1]!.toUpperCase() : 'ALL';

    const teacherMatch = /\b((?:Prof\.?|Dr\.?|Mr\.?|Ms\.?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/.exec(
      line,
    );
    const teacherHint = teacherMatch ? teacherMatch[1]!.trim() : null;

    const codeMatch = /\b([A-Z]{2,5}\d{3}L?)\b/.exec(line);
    const subjectCodeHint = codeMatch ? codeMatch[1]! : null;

    // Clean remaining subject name
    let cleaned = line
      .replace(timeRangeRegex, ' ')
      .replace(/\b(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b/gi, ' ');
    if (roomMatch) cleaned = cleaned.replace(roomMatch[0], ' ');
    if (batchMatch) cleaned = cleaned.replace(batchMatch[0], ' ');
    if (teacherMatch) cleaned = cleaned.replace(teacherMatch[0], ' ');
    if (codeMatch) cleaned = cleaned.replace(codeMatch[0], ' ');

    cleaned = cleaned
      .replace(/[|,;:/]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const subjectName = cleaned.length >= 2 ? cleaned : subjectCodeHint ?? 'Untitled Subject';
    const sessionType: SessionType = /\blab\b/i.test(line)
      ? 'lab'
      : /\btutorial\b/i.test(line)
        ? 'tutorial'
        : 'lecture';

    // Confidence scoring
    let score = baseConfidence;
    if (room === 'TBD') score -= 0.12;
    if (!dayMatch.matched && draftSlots.length === 0) score -= 0.1;
    if (subjectName === 'Untitled Subject' || subjectName.length < 3) score -= 0.25;
    if (line.includes('?') || /[^\x20-\x7E]/.test(line)) score -= 0.15;

    const confidence = Math.round(Math.max(0.1, Math.min(1, score)) * 100) / 100;

    draftSlots.push({
      temp_id: createId('draft'),
      day_of_week: currentDay,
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
      raw_text: line,
    });
  }

  if (draftSlots.length === 0) {
    warnings.push(
      'No time-range timetable rows were automatically detected. Please review or enter slots manually.',
    );
  }

  return { draft_slots: draftSlots, warnings };
}

export async function parseTimetableUpload(params: {
  buffer?: Uint8Array;
  rawText?: string;
  filename: string;
  mimeType: string;
  adapter: OcrAdapter;
}): Promise<{
  filename: string;
  parser_mode: OcrExtractionResult['parser_mode'];
  draft_slots: DraftSlotDTO[];
  warnings: string[];
}> {
  const { buffer, rawText, filename, mimeType, adapter } = params;

  if (rawText !== undefined) {
    const parsed = parseLinesToDraftSlots(rawText, 0.9);
    return {
      filename,
      parser_mode: 'text',
      ...parsed,
    };
  }

  if (!buffer || buffer.byteLength === 0) {
    return {
      filename,
      parser_mode: 'text',
      draft_slots: [],
      warnings: ['Uploaded file is empty. Use the Structured Slot Builder fallback.'],
    };
  }

  const lowerMime = mimeType.toLowerCase();
  const lowerName = filename.toLowerCase();

  let extraction: OcrExtractionResult;
  try {
    if (lowerMime.includes('pdf') || lowerName.endsWith('.pdf')) {
      extraction = await adapter.extractTextFromPdf(buffer);
    } else if (lowerMime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(lowerName)) {
      extraction = await adapter.extractTextFromImage(buffer, mimeType);
    } else {
      extraction = {
        text: Buffer.from(buffer).toString('utf8'),
        confidence: 0.9,
        parser_mode: 'text',
      };
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unreadable or corrupted file';
    const fallbackMode: OcrExtractionResult['parser_mode'] =
      lowerMime.includes('pdf') || lowerName.endsWith('.pdf')
        ? 'pdfjs'
        : lowerMime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(lowerName)
          ? 'tesseract'
          : 'text';
    return {
      filename,
      parser_mode: fallbackMode,
      draft_slots: [],
      warnings: [
        `Could not parse uploaded file (${reason}). Use the Structured Slot Builder manual fallback.`,
      ],
    };
  }

  const parsed = parseLinesToDraftSlots(extraction.text, extraction.confidence);
  return {
    filename,
    parser_mode: extraction.parser_mode,
    ...parsed,
  };
}
