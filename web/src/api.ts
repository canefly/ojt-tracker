export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'x-ojt': '1', ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.code);
  return data as T;
}

export const api = {
  get: <T>(p: string) => call<T>('GET', p),
  post: <T>(p: string, b?: unknown) => call<T>('POST', p, b ?? {}),
  put: <T>(p: string, b?: unknown) => call<T>('PUT', p, b ?? {}),
  patch: <T>(p: string, b?: unknown) => call<T>('PATCH', p, b ?? {}),
  del: <T>(p: string, b?: unknown) => call<T>('DELETE', p, b),
  upload: <T>(p: string, file: File) => { const f = new FormData(); f.append('file', file); return call<T>('POST', p, f); },
};

// ---- Types shared with the server ----

export type Status = 'onsite' | 'absent' | 'class_suspension' | 'storm_suspension' | 'holiday';

export interface PublicUser { id: number; username: string; displayName: string; avatarUrl: string | null }

export interface Settings {
  paper_cap_hours: number; lunch_minutes: number; lunch_threshold_hours: number; lunch_start: string;
  paper_default_in: string; usual_in: string; usual_out: string; spill_weekdays: number[];
  spill_mode: 'forward' | 'same_week_first'; spill_shift: 'whole' | 'morning' | 'afternoon'; correction_threshold_minutes: number;
}

export interface Me extends PublicUser {
  workplace: 'government' | 'private'; ojtStartDate: string | null; ojtEndDate: string | null;
  mainGroupId: number | null; isSuperAdmin: boolean; settings: Settings; overrides: Partial<Settings>;
  needsLegal: boolean; ui: { toursDone?: string[] };
}

export interface Transfer { date: string; min: number }
export interface PaperDay {
  date: string; kind: 'onsite' | 'spill'; open: boolean; realIn: string | null; realOut: string | null;
  workedMin: number; lunchApplied: boolean; paperMin: number; paperIn: string | null; paperOut: string | null;
  extraMin: number; spillTo: Transfer[]; spillFrom: Transfer[]; fromBank: number; projected: boolean;
}
/** Extra hours that didn't fit a morning or afternoon window, waiting for someone to pick a day. */
export interface Bank { totalMin: number; placedMin: number; leftMin: number; since: string | null; droppedDates: string[] }
export interface Log {
  date: string; status: Status; realIn: string | null; realOut: string | null;
  originalIn: string | null; originalOut: string | null; updatedBy: number; updatedAt: string;
}
export interface CalEvent { id: number; date: string; type: string; name: string; scope: 'global' | 'group'; group_id: number | null; source: string; disabled?: number }

export interface RecordData {
  user: PublicUser; isSelf: boolean; today: string; settings: Settings;
  days: Record<string, PaperDay>; logs: Record<string, Log>; events: CalEvent[];
  extras: Record<string, { note: boolean; photos: number }>;
  completedMin: number; bankedMin: number; unplacedMin: number; bank: Bank;
  group: { id: number; name: string; targetMin: number } | null;
}

export interface Dashboard {
  today: string; now: string; todayLog: Log | null; todayPaper: PaperDay | null; todayEvents: CalEvent[];
  suggestions: { realIn: string; realOut: string; paperOut: string | null };
  completedMin: number; bankedMin: number; unplacedMin: number; bank: Bank;
  group: { id: number; name: string; targetMin: number } | null; remainingMin: number | null;
  forgotOut: string[]; nextSpill: PaperDay | null; pendingInvites: number; unreadNotifications: number;
  /** An admin of a group with "Admins can set any time" on: today's IN/OUT may be later than now. */
  anyTime: boolean;
  /** Rough finish date for the group target, skipping holidays and suspensions. Null with no group or once done. */
  finish: {
    date: string; workDays: number; perDayMin: number; paceFrom: 'recent' | 'paper'; paceDays: number; weekdays: number[]; weeksSeen: number;
    skipped: { date: string; name: string; type: string }[]; fasterDate: string | null; afterEnd: boolean;
  } | null;
}

export interface Photo { id: number; url: string; width: number; height: number }
