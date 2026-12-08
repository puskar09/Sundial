/**
 * Typed Bearer-token client for the V0 Hono API. Same-origin `/api/*` in dev (Vite proxy);
 * set VITE_API_URL (no trailing slash, no `/api`) when the API is hosted elsewhere.
 *
 * Demo Time-Travel: while a simulated clock is active, every request carries
 * `X-Simulated-Time` (honored by the server only when DEMO_MODE=true).
 */
import type {
  AuthRegisterRequestSchema,
  CheckConflictsRequestSchema,
  CommitDraftRequestSchema,
  CreateAttendanceSessionRequestSchema,
  CreateCalendarEventRequestSchema,
  CreateOverrideRequestSchema,
  CreateSectionRequestSchema,
  CreateSlotRequestSchema,
  CreateSpaceItemRequestSchema,
  CreateSubjectRequestSchema,
  CreateSwapRequestSchema,
  CreateUserRequestSchema,
  DraftSlotDTO,
  PinSpaceItemRequestSchema,
  RespondSwapRequestSchema,
  SectionLiveStatusDTO,
  UpdateAttendanceSessionRequestSchema,
  UpdateCalendarEventRequestSchema,
  UpdateMyPreferencesRequestSchema,
  UpdateSectionRequestSchema,
  UpdateSlotRequestSchema,
  UpdateUserRequestSchema,
  VotePollRequestSchema,
  detectSlotConflicts,
} from '@smart-timetable/shared';
import type { z } from 'zod';
import type {
  AttendanceSessionDTO,
  AttendanceSessionWithRecordsDTO,
  CalendarEventDTO,
  FacultySwapRequestDTO,
  MutationAuditLogDTO,
  RoutineCushionApiResponse,
  SectionDTO,
  SectionPresenceTodayResponse,
  SectionRosterResponse,
  SectionSpaceItemDTO,
  SlotOverrideDTO,
  StudentAttendanceSummaryResponse,
  SubjectDTO,
  TimetableSlotDTO,
  UserDTO,
  UserRole,
} from './types';

export const API_BASE_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiError extends Error {
  readonly status: number;
  readonly details: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

// --- Session state (module-level so every consumer shares one source of truth) ---
let authToken: string | null = null;
let simulatedTime: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}
export function getAuthToken(): string | null {
  return authToken;
}
export function setSimulatedTime(iso: string | null): void {
  simulatedTime = iso;
}
export function getSimulatedTime(): string | null {
  return simulatedTime;
}
/** Called once on any 401 from an authenticated request (token expired / revoked). */
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

type Query = Record<string, string | number | boolean | null | undefined>;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Query;
  /** Override the stored token (e.g. right after login, before state commits). */
  token?: string | null;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
  }
  const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
  return `${API_BASE_URL}/api${path}${suffix}`;
}

/** Headers that authenticate + time-travel a request. Reusable by feature modules. */
export function buildHeaders(token: string | null = authToken, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (simulatedTime) headers.set('X-Simulated-Time', simulatedTime);
  return headers;
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const token = opts.token === undefined ? authToken : opts.token;
  const headers = buildHeaders(token);
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method: opts.method ?? 'GET',
      headers,
      body,
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the timetable server. Is it running on :3001?', 0);
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const obj = (data && typeof data === 'object' ? data : {}) as { error?: string; details?: unknown };
    if (res.status === 401 && token && unauthorizedHandler) unauthorizedHandler();
    throw new ApiError(obj.error ?? `Request failed (${res.status})`, res.status, obj.details);
  }
  return data as T;
}

// --- Response shapes ---------------------------------------------------------
export interface HealthResponse {
  status: string;
  stage: string;
  demo_mode: boolean;
  current_time: string;
}
export interface PublicSectionOption {
  id: string;
  code: string;
  department: string;
  semester_or_grade: string;
  batches: string[];
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  demo_mode: boolean;
  user: UserDTO;
}
export interface MeResponse {
  user: UserDTO;
  demo_mode: boolean;
  current_time: string;
}
export type ConflictCheckResult = ReturnType<typeof detectSlotConflicts>;
export interface ParseUploadResponse {
  drafts?: DraftSlotDTO[];
  slots?: DraftSlotDTO[];
  warnings?: string[];
  [key: string]: unknown;
}
export interface CommitDraftResponse {
  committed_count: number;
  slots: TimetableSlotDTO[];
  action_ids: string[];
}
export interface MutationAck {
  action_id: string;
}

type Input<S extends z.ZodTypeAny> = z.input<S>;

// --- Endpoints ---------------------------------------------------------------
export const api = {
  health: () => request<HealthResponse>('/health', { token: null }),

  // Auth / demo
  publicSections: () =>
    request<{ sections: PublicSectionOption[] }>('/auth/sections', { token: null }),
  register: (body: Input<typeof AuthRegisterRequestSchema>) =>
    request<AuthResponse>('/auth/register', { method: 'POST', body, token: null }),
  enter: (body: { role?: UserRole; user_id?: string; email_or_handle?: string; password?: string }) =>
    request<AuthResponse>('/auth/enter', { method: 'POST', body, token: null }),
  logout: () => request<{ logged_out: boolean }>('/auth/logout', { method: 'POST' }),
  me: (token?: string | null) => request<MeResponse>('/me', { token }),
  updatePreferences: (body: Input<typeof UpdateMyPreferencesRequestSchema>) =>
    request<{ user: UserDTO }>('/me/preferences', { method: 'PATCH', body }),
  switchRole: (body: { role?: UserRole; user_id?: string }) =>
    request<AuthResponse>('/demo/switch-role', { method: 'POST', body }),
  resetDemo: () =>
    request<{ reset: boolean; token: string; expires_at: string; user: UserDTO }>('/demo/reset', {
      method: 'POST',
    }),

  // Sections
  listSections: () => request<{ sections: SectionDTO[] }>('/sections'),
  sectionStatus: (id: string) =>
    request<{ status: SectionLiveStatusDTO }>(`/sections/${encodeURIComponent(id)}/status`),
  sectionRoster: (id: string) =>
    request<SectionRosterResponse>(`/sections/${encodeURIComponent(id)}/roster`),
  sectionPresenceToday: (id: string, query?: { date?: string }) =>
    request<SectionPresenceTodayResponse>(
      `/sections/${encodeURIComponent(id)}/presence/today`,
      { query },
    ),
  createSection: (body: Input<typeof CreateSectionRequestSchema>) =>
    request<{ section: SectionDTO } & MutationAck>('/sections', { method: 'POST', body }),
  updateSection: (id: string, body: Input<typeof UpdateSectionRequestSchema>) =>
    request<{ section: SectionDTO } & MutationAck>(`/sections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    }),
  deleteSection: (id: string) =>
    request<{ deleted: boolean; section_id: string } & MutationAck>(
      `/sections/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),

  // Subjects / users
  listSubjects: (query?: { section_id?: string; teacher_id?: string }) =>
    request<{ subjects: SubjectDTO[] }>('/subjects', { query }),
  createSubject: (body: Input<typeof CreateSubjectRequestSchema>) =>
    request<{ subject: SubjectDTO } & MutationAck>('/subjects', { method: 'POST', body }),
  listUsers: (query?: { role?: UserRole; section_id?: string }) =>
    request<{ users: UserDTO[] }>('/users', { query }),
  createUser: (body: Input<typeof CreateUserRequestSchema>) =>
    request<{ user: UserDTO } & MutationAck>('/users', { method: 'POST', body }),
  updateUser: (id: string, body: Input<typeof UpdateUserRequestSchema>) =>
    request<{ user: UserDTO } & MutationAck>(`/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    }),
  deleteUser: (id: string) =>
    request<{ deleted: boolean; user_id: string } & MutationAck>(
      `/users/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),

  // Timetable slots
  listSlots: (query?: { section_id?: string; teacher_id?: string; day_of_week?: number; lab_batch?: string }) =>
    request<{ slots: TimetableSlotDTO[] }>('/timetables/slots', { query }),
  checkConflicts: (body: Input<typeof CheckConflictsRequestSchema>) =>
    request<ConflictCheckResult>('/timetables/check-conflicts', { method: 'POST', body }),
  createSlot: (body: Input<typeof CreateSlotRequestSchema>) =>
    request<{ slot: TimetableSlotDTO } & MutationAck>('/timetables/slots', { method: 'POST', body }),
  updateSlot: (id: string, body: Input<typeof UpdateSlotRequestSchema>) =>
    request<{ slot: TimetableSlotDTO } & MutationAck>(`/timetables/slots/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    }),
  deleteSlot: (id: string) =>
    request<{ deleted: boolean; slot_id: string } & MutationAck>(
      `/timetables/slots/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  parseUpload: (payload: FormData | { text?: string; content_base64?: string; filename?: string; mime_type?: string }) =>
    request<ParseUploadResponse>('/timetables/parse-upload', { method: 'POST', body: payload }),
  commitDraft: (body: Input<typeof CommitDraftRequestSchema>) =>
    request<CommitDraftResponse>('/timetables/commit-draft', { method: 'POST', body }),

  // Overrides
  listOverrides: (query?: { section_id?: string; target_date?: string }) =>
    request<{ overrides: SlotOverrideDTO[] }>('/overrides', { query }),
  createOverride: (body: Input<typeof CreateOverrideRequestSchema>) =>
    request<{ override: SlotOverrideDTO } & MutationAck>('/overrides', { method: 'POST', body }),
  verifyOverride: (id: string) =>
    request<{ override: SlotOverrideDTO } & MutationAck>(`/overrides/${encodeURIComponent(id)}/verify`, {
      method: 'PATCH',
    }),
  revertOverride: (id: string) =>
    request<{ override: SlotOverrideDTO } & MutationAck>(`/overrides/${encodeURIComponent(id)}/revert`, {
      method: 'PATCH',
    }),

  // Realtime
  realtimeTicket: (sectionId: string) =>
    request<{ ticket: string; expires_at?: string; channel: string; section_id: string }>(
      '/realtime/ticket',
      { method: 'POST', body: { section_id: sectionId } },
    ),

  // Attendance (V2 Official Roll-Call + Student Summary)
  listAttendanceSessions: (query?: { section_id?: string; subject_id?: string; session_date?: string }) =>
    request<{ sessions: AttendanceSessionWithRecordsDTO[] }>('/attendance/sessions', { query }),
  createAttendanceSession: (body: Input<typeof CreateAttendanceSessionRequestSchema>) =>
    request<{ session: AttendanceSessionDTO; records_saved: number } & MutationAck>(
      '/attendance/sessions',
      { method: 'POST', body },
    ),
  updateAttendanceSession: (id: string, body: Input<typeof UpdateAttendanceSessionRequestSchema>) =>
    request<{ session: AttendanceSessionDTO } & MutationAck>(
      `/attendance/sessions/${encodeURIComponent(id)}`,
      { method: 'PATCH', body },
    ),
  deleteAttendanceSession: (id: string) =>
    request<{ deleted: boolean; session_id: string } & MutationAck>(
      `/attendance/sessions/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  studentAttendanceSummary: (
    studentId: string,
    query?: { whatIfAttend?: number; whatIfMiss?: number },
  ) =>
    request<StudentAttendanceSummaryResponse>(
      `/attendance/student/${encodeURIComponent(studentId)}/summary`,
      { query },
    ),
  sectionAttendanceAggregate: (sectionId: string) =>
    request<{
      section_id: string;
      section_code: string;
      conducted_sessions: number;
      total_subjects: number;
      aggregate_percentage: number;
    }>(`/attendance/section/${encodeURIComponent(sectionId)}/aggregate`),

  // Calendar & Shovel-style Free-Time Cushion + Alarms (V2)
  listCalendarEvents: (query?: { section_id?: string; scope?: 'campus_global' | 'section' | 'personal' }) =>
    request<{ events: CalendarEventDTO[] }>('/calendar/events', { query }),
  createCalendarEvent: (body: Input<typeof CreateCalendarEventRequestSchema>) =>
    request<{ event: CalendarEventDTO } & MutationAck>('/calendar/events', {
      method: 'POST',
      body,
    }),
  updateCalendarEvent: (id: string, body: Input<typeof UpdateCalendarEventRequestSchema>) =>
    request<{ event: CalendarEventDTO } & MutationAck>(
      `/calendar/events/${encodeURIComponent(id)}`,
      { method: 'PATCH', body },
    ),
  deleteCalendarEvent: (id: string) =>
    request<{ deleted: boolean; event_id: string } & MutationAck>(
      `/calendar/events/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  routineCushion: (query?: { date?: string; section_id?: string }) =>
    request<RoutineCushionApiResponse>('/routine/cushion', { query }),

  // Audit / universal undo
  recentAudit: (limit = 50) => request<{ actions: MutationAuditLogDTO[] }>('/audit/recent', { query: { limit } }),
  undoAction: (actionId: string) =>
    request<{
      undone: boolean;
      action: MutationAuditLogDTO;
      restored_entity_type: string;
      restored_entity_id: string;
    }>(`/audit/${encodeURIComponent(actionId)}/undo`, { method: 'POST' }),

  // Faculty-to-Faculty Direct Slot Swaps (V3)
  listSwaps: () => request<{ swaps: FacultySwapRequestDTO[] }>('/swaps'),
  createSwap: (body: Input<typeof CreateSwapRequestSchema>) =>
    request<{ swap: FacultySwapRequestDTO } & MutationAck>('/swaps', { method: 'POST', body }),
  respondSwap: (id: string, body: Input<typeof RespondSwapRequestSchema>) =>
    request<{ swap: FacultySwapRequestDTO; overrides?: SlotOverrideDTO[] } & MutationAck>(
      `/swaps/${encodeURIComponent(id)}/respond`,
      { method: 'PATCH', body },
    ),

  // Section Spaces & CR Timing Polls (V3)
  listSpaceItems: (sectionId: string) =>
    request<{ items: SectionSpaceItemDTO[] }>(
      `/spaces/${encodeURIComponent(sectionId)}/items`,
    ),
  createSpaceItem: (sectionId: string, body: Input<typeof CreateSpaceItemRequestSchema>) =>
    request<{ item: SectionSpaceItemDTO } & MutationAck>(
      `/spaces/${encodeURIComponent(sectionId)}/items`,
      { method: 'POST', body },
    ),
  deleteSpaceItem: (sectionId: string, id: string) =>
    request<{ deleted: boolean; item_id: string } & MutationAck>(
      `/spaces/${encodeURIComponent(sectionId)}/items/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  voteSpacePoll: (pollId: string, body: Input<typeof VotePollRequestSchema>) =>
    request<{ item: SectionSpaceItemDTO }>(`/spaces/polls/${encodeURIComponent(pollId)}/vote`, {
      method: 'POST',
      body,
    }),
  pinSpaceItem: (itemId: string, body: Input<typeof PinSpaceItemRequestSchema>) =>
    request<{ item: SectionSpaceItemDTO } & MutationAck>(
      `/spaces/items/${encodeURIComponent(itemId)}/pin`,
      { method: 'PATCH', body },
    ),
};
