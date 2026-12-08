import type { CalendarEventDTO, CulturalThemeTag } from '@smart-timetable/shared';

export interface CulturalMoodPreset {
  tag: CulturalThemeTag;
  shortLabel: string;
  title: string;
  chipLabel: string;
  description: string;
  swatchOklch: string;
  secondaryOklch: string;
}

export const CULTURAL_MOOD_ORDER: ReadonlyArray<CulturalThemeTag> = [
  'diwali',
  'holi',
  'exam_zen',
  'campus_fest',
  'monsoon',
];

export const MOOD_PRESETS: Readonly<Record<CulturalThemeTag, CulturalMoodPreset>> = {
  diwali: {
    tag: 'diwali',
    shortLabel: 'Diwali',
    title: 'Warm Brass & Lamp Glow',
    chipLabel: 'Diwali Week · Warm Brass Glow',
    description: 'Burnished brass hairline luminance and soft sandalwood warmth.',
    swatchOklch: 'oklch(0.68 0.13 72)',
    secondaryOklch: 'oklch(0.76 0.11 58)',
  },
  holi: {
    tag: 'holi',
    shortLabel: 'Holi',
    title: 'Soft Mineral Pigment Wash',
    chipLabel: 'Holi Season · Soft Pigment Horizon',
    description: 'Restrained mineral rose, ochre, and celadon horizon wash.',
    swatchOklch: 'oklch(0.65 0.12 18)',
    secondaryOklch: 'oklch(0.68 0.085 182)',
  },
  exam_zen: {
    tag: 'exam_zen',
    shortLabel: 'Exam Zen',
    title: 'Calm Monochrome Focus',
    chipLabel: 'Exam-Week Zen · Calm Focus',
    description: 'Low-chroma warm stone framing designed for uninterrupted study.',
    swatchOklch: 'oklch(0.54 0.015 70)',
    secondaryOklch: 'oklch(0.68 0.012 78)',
  },
  campus_fest: {
    tag: 'campus_fest',
    shortLabel: 'Campus Fest',
    title: 'Editorial Crimson & Gold Pulse',
    chipLabel: 'Campus Fest · Live Countdown',
    description: 'Deep editorial crimson edge glow balanced with burnished gold.',
    swatchOklch: 'oklch(0.56 0.145 22)',
    secondaryOklch: 'oklch(0.74 0.12 76)',
  },
  monsoon: {
    tag: 'monsoon',
    shortLabel: 'Monsoon',
    title: 'Cool Slate Rain Mist',
    chipLabel: 'Monsoon · Cool Slate Calm',
    description: 'Quiet cerulean-slate mist and soft eucalyptus horizon light.',
    swatchOklch: 'oklch(0.58 0.068 228)',
    secondaryOklch: 'oklch(0.64 0.05 196)',
  },
};

export type ManualMoodSetting = CulturalThemeTag | 'auto' | 'off';

export interface ResolvedMood {
  tag: CulturalThemeTag | null;
  sourceEventTitle: string | null;
  isManual: boolean;
}

const UPCOMING_WINDOW_DAYS = 7;
const MS_PER_DAY = 86_400_000;
const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;

function extractIsoDate(value: string): string | null {
  const match = ISO_DATE_PREFIX.exec(value.trim());
  if (match) {
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getUTCFullYear();
  const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const d = String(parsed.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isoDateToUtcMs(isoDate: string): number | null {
  const match = ISO_DATE_PREFIX.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  return Date.UTC(year, month - 1, day);
}

function scopePriority(scope: CalendarEventDTO['scope']): number {
  if (scope === 'campus_global') return 0;
  if (scope === 'section') return 1;
  return 2;
}

interface CandidateMatch {
  event: CalendarEventDTO;
  tag: CulturalThemeTag;
  daysUntil: number;
  scopeRank: number;
}

export function resolveActiveMood(
  events: ReadonlyArray<CalendarEventDTO>,
  activeDate: string,
  manualPreview: ManualMoodSetting,
  enabled: boolean,
): ResolvedMood {
  if (!enabled || manualPreview === 'off') {
    return { tag: null, sourceEventTitle: null, isManual: false };
  }

  if (manualPreview !== 'auto') {
    return { tag: manualPreview, sourceEventTitle: null, isManual: true };
  }

  const activeIso = extractIsoDate(activeDate);
  const activeMs = activeIso ? isoDateToUtcMs(activeIso) : null;
  if (activeMs === null) {
    return { tag: null, sourceEventTitle: null, isManual: false };
  }

  let bestActive: CandidateMatch | null = null;
  let bestUpcoming: CandidateMatch | null = null;

  for (const event of events) {
    if (event.is_deleted || !event.cultural_theme_tag) continue;

    const startIso = extractIsoDate(event.start_datetime);
    const endIso = extractIsoDate(event.end_datetime) ?? startIso;
    if (!startIso || !endIso) continue;

    const startMs = isoDateToUtcMs(startIso);
    const endMs = isoDateToUtcMs(endIso);
    if (startMs === null || endMs === null) continue;

    const normalizedEndMs = endMs >= startMs ? endMs : startMs;
    const rank = scopePriority(event.scope);

    // Priority 1: Event actively covers activeDate
    if (activeMs >= startMs && activeMs <= normalizedEndMs) {
      const candidate: CandidateMatch = {
        event,
        tag: event.cultural_theme_tag,
        daysUntil: 0,
        scopeRank: rank,
      };
      if (!bestActive || candidate.scopeRank < bestActive.scopeRank) {
        bestActive = candidate;
      }
      continue;
    }

    // Priority 2: Upcoming cultural/exam event starting within the next 7 days
    const daysUntil = Math.round((startMs - activeMs) / MS_PER_DAY);
    if (daysUntil > 0 && daysUntil <= UPCOMING_WINDOW_DAYS) {
      const candidate: CandidateMatch = {
        event,
        tag: event.cultural_theme_tag,
        daysUntil,
        scopeRank: rank,
      };
      if (
        !bestUpcoming ||
        candidate.daysUntil < bestUpcoming.daysUntil ||
        (candidate.daysUntil === bestUpcoming.daysUntil &&
          candidate.scopeRank < bestUpcoming.scopeRank)
      ) {
        bestUpcoming = candidate;
      }
    }
  }

  const winner = bestActive ?? bestUpcoming;
  if (!winner) {
    return { tag: null, sourceEventTitle: null, isManual: false };
  }

  return {
    tag: winner.tag,
    sourceEventTitle: winner.event.title,
    isManual: false,
  };
}
