// src/lib/api.ts
// Full API client for EvaluLabs Django backend.
// Handles JWT access/refresh tokens, typed responses, and auto-refresh on 401.

import { getAttribution } from "@/lib/attribution";
import type { AdminDirectory, AdminOverview, AdminTimeline, AdminUserActivity } from "./adminInsightsTypes";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

// ── Token storage ─────────────────────────────────────────────────────────────

export const tokens = {
  getAccess: (): string | null =>
    typeof window !== "undefined" ? localStorage.getItem("ix_access") : null,
  getRefresh: (): string | null =>
    typeof window !== "undefined" ? localStorage.getItem("ix_refresh") : null,
  set: (access: string, refresh: string) => {
    localStorage.setItem("ix_access", access);
    localStorage.setItem("ix_refresh", refresh);
  },
  clear: () => {
    localStorage.removeItem("ix_access");
    localStorage.removeItem("ix_refresh");
  },
};

// Dispatched whenever a token refresh fails (refresh token expired/invalid/
// blacklisted). AuthContext listens for this to clear its `user` state and
// the `ix_user` localStorage snapshot — without it, tokens.clear() wipes the
// tokens but the app still looks logged in (stale ix_user), so every
// subsequent request fails the same way with no path back to /login.
export const AUTH_EXPIRED_EVENT = "ix:auth-expired";
function notifyAuthExpired() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface User {
  id: number;
  email: string;
  username: string;
  subscription_plan: "free" | "pro" | "premium" | "max";
  monthly_limit?: number | null;
  interviews_this_month?: number;
  bonus_interviews?: number;
  is_email_verified?: boolean;
  is_staff?: boolean;
  is_partner?: boolean;
  can_view_analytics?: boolean;
  auth_provider?: "email" | "google";
  platform_free?: boolean;
  ats_unlimited?: boolean;
  /** Product-tour progress, one entry per tour (see lib/tours/). */
  tour_state?: TourState;
}

export type TourKey = "candidate" | "enterprise";
export type TourStatus = "started" | "completed" | "skipped";

export interface TourEntry {
  status: TourStatus;
  version: number;
  /** Last step index reached (resume point for a skipped tour). */
  step: number;
  /** ISO timestamp, set by the server. */
  at?: string;
}

export type TourState = Partial<Record<TourKey, TourEntry>>;

export interface AuthResponse {
  access: string;
  refresh: string;
  user: User;
  /** Google sign-in only: true when this request created the account. */
  is_new_user?: boolean;
}

export interface AdminField {
  default?: unknown;
  widget?: string;
  name: string;
  label: string;
  type: string;
  required: boolean;
  readonly: boolean;
  help_text: string;
  choices: { value: string; label: string }[];
  options: { value: number; label: string }[];
  is_m2m: boolean;
}

export interface AdminFieldset {
  title: string;
  field_names: string[];
}

export interface AdminInline {
  app_label: string;
  model_name: string;
  label: string;
  fk_name: string;
}

export interface AdminListFilter {
  name: string;
  label: string;
  choices: { value: string; label: string }[];
}

export interface AdminModel {
  app_label: string;
  model: string;
  label: string;
  fields: AdminField[];
  list_display: string[];
  search_fields: string[];
  list_filter: AdminListFilter[];
  fieldsets: AdminFieldset[];
  add_fields: AdminField[];
  add_fieldsets: AdminFieldset[];
  inlines: AdminInline[];
  actions: { name: string; label: string }[];
  can_view: boolean;
  can_add: boolean;
  can_change: boolean;
  can_delete: boolean;
}

export interface AdminObject {
  id: number;
  [key: string]: unknown;
}

export interface AdminHistoryEntry {
  id: number;
  timestamp: string;
  user: string;
  action: string;
  change_message: string;
}

export interface AdminDeletePreview {
  objects: string[];
  model_count: Record<string, number>;
  protected: string[];
  perms_needed: string[];
}

export interface AdminLookupResult {
  value: number;
  label: string;
}

export interface AdminInsights {
  referrals: Record<string, number>;
  new_users: { month: string; count: number }[];
  monthly_active_users: { month: string; count: number }[];
  plans: Record<string, number>;
  companies: number;
  revenue: Record<"day" | "week" | "month" | "quarter" | "year", number>;
  revenue_daily: { day: string; amount: number }[];
}

export type AnalyticsPeriod = "day" | "week" | "month" | "quarter";
export type AnalyticsProduct = "all" | "practice" | "enterprise";

export interface ProductAnalytics {
  period: AnalyticsPeriod;
  product: AnalyticsProduct;
  window_days: number;
  sources: {
    revenue: string;
    users: string;
    features: string;
    acquisition: string;
  };
  revenue: {
    total_paise: number;
    by_plan: Record<string, number>;
    daily: { day: string; amount: number }[];
  };
  users: {
    new: number;
    active: number;
    retained: number;
  };
  acquisition: Record<string, number>;
  plans: Record<string, number>;
  features: Record<string, number>;
  practice: {
    interviews_started: number;
    interviews_completed: number;
  };
  enterprise: {
    invites_sent: number;
    interviews_started: number;
    interviews_completed: number;
  };
}

export interface RegisterResponse {
  detail: string;
  email: string;
  requires_verification: true;
  /** Send back with the code (verify / resend); the code works only with it. */
  signup_token: string;
}

// One planned question's grade. "skipped": asked but not answered (scores 0);
// "not_reached": never asked (null score; counts as 0 only in recruiter
// assessments, which measure every candidate on the whole question set).
export interface QuestionResult {
  index: number;
  question: string;
  type: string;
  status: "answered" | "skipped" | "not_reached";
  score: number | null;
  covered: string;
  missed: string;
  /** Factually wrong claims the candidate made on this question (empty if none). */
  wrong?: string;
  /** Topics the question tests (absent on interviews graded before tags existed). */
  tags?: string[];
  /** Answered questions with a generated checklist: which key points the answer covered. */
  key_points?: { point: string; covered: boolean }[];
  /** Scored automatically from key-point coverage because AI grading failed (recruiter reports only). */
  auto?: boolean;
}

export interface InterviewInsights {
  questions?: QuestionResult[];
  evidence?: string[];
  topics?: { name: string; score: number; note: string }[];
  improvement_areas?: { area: string; suggestion: string }[];
  /** Set when some or all question scores are automatic estimates (AI grading failed). */
  provisional?: { auto_questions: number; reason: "partial" | "ai_unavailable" };
}

// A code/system-design submission attached to a transcript turn, or (with
// no `content`) the AI's signal to open the workspace before one exists.
export interface WorkspacePayload {
  type: "coding" | "system_design";
  content?: string;
  language?: string;
  starter_code?: string;
  draft?: boolean;
}

/** Dashboard numbers over every practice session (GET /api/interviews/summary/). */
export interface InterviewSummary {
  total: number;
  completed: number;
  average_overall: number | null;
  average_communication: number | null;
  average_technical: number | null;
  best_overall: number | null;
  overall_trend: number[]; // oldest to newest, latest 12
  ongoing: InterviewSession | null;
  last_completed: InterviewSession | null;
}

export interface InterviewSession {
  id: number;
  round: number;
  company_name?: string;
  role_title?: string;
  status: "in_progress" | "scoring" | "completed" | "abandoned";
  scoring_error?: string;
  transcript: { role: "user" | "ai"; text: string; ts: string; workspace?: WorkspacePayload }[];
  scores: {
    communication?: number;
    technical?: number;
    problem_solving?: number;
    overall?: number;
  };
  feedback: string;
  insights?: InterviewInsights;
  duration_minutes: number;
  started_at: string;
  deadline_at?: string | null;
  // Recruiter invites: the session exists but its clock hasn't started yet
  // (it starts on interviews.begin(), from the full-screen start button).
  awaiting_begin?: boolean;
  ended_at: string | null;
  time_expired: boolean;
  active_workspace?: WorkspacePayload | null;
  // True only for sessions started via an org candidate invite
  // (apps.enterprise.OrgCandidateInvite) — gates webcam-based proctoring.
  is_proctored?: boolean;
  // Superuser-only opt-in (Organization.live_camera_enabled) — gates
  // WebRTC-publishing this candidate's camera for org members to watch live.
  live_camera_enabled?: boolean;
}

export interface InviteDetails {
  // ready: not begun yet (nothing has run) · in_progress: begun, clock running
  // finished: submitted · expired: link window passed · unavailable: anything else
  state: "ready" | "in_progress" | "finished" | "expired" | "unavailable";
  organization_name: string;
  company_name: string;
  role_title: string;
  round_title: string;
  question_count: number;
  duration_minutes: { min: number; max: number };
  expires_at: string;
  candidate_email: string;
  session_id: number | null;
  seconds_left: number | null;
}

export type ProctoringEventType =
  | "no_face"
  | "multiple_faces"
  | "gaze_away"
  | "tab_switch"
  | "low_light"
  | "phone_detected"
  | "other";

export interface Company {
  id: number;
  name: string;
  tone_style: string;
  description?: string;
  is_free?: boolean;
  kind?: "company" | "skill";
  category?: string;
  question_count?: number;
}

export interface Round {
  id: number;
  title: string;
  round_type: string;
}

export interface Role {
  id: number;
  title: string;
  rounds: Round[];
}

export interface CompanyDetail extends Company {
  roles: Role[];
}

export interface StartInterviewResponse {
  session_id: number;
  ai_message: string;
  open_workspace: WorkspacePayload | null;
  session: InterviewSession;
}

export interface RealInterviewRound {
  round_name: string;
  topics: string;
  // Literal questions the candidate was asked in this round, if they chose
  // to share them. Verified submissions earn 5 extra bonus interviews
  // (once per report) for users currently on a paid plan.
  questions?: string[];
}

export interface RealInterviewReportPayload {
  had_recent_interview: "yes" | "no";
  name?: string;
  email?: string;
  company_name?: string;
  role_title?: string;
  round_name?: string;
  questions?: string[];
  rounds?: RealInterviewRound[];
  can_provide_proof?: boolean;
  // Which of the user's own completed sessions this was submitted
  // alongside, if any (omit when submitted on-demand from the dashboard).
  session?: number;
}

export interface RealInterviewReport extends RealInterviewReportPayload {
  id: number;
  user: number;
  status: "pending" | "approved" | "rejected";
  reviewed_at: string | null;
  created_at: string;
}

// ── Core fetch wrapper ───────────────────────────────────────────────────────

let isRefreshing = false;
let refreshQueue: Array<(token: string) => void> = [];

// One refresh at a time: refresh tokens may rotate, so two concurrent refreshes
// with the same token would get the second one blacklisted.
let inflightRefresh: Promise<string | null> | null = null;

function refreshAccessToken(): Promise<string | null> {
  if (!inflightRefresh) {
    inflightRefresh = doRefreshAccessToken().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

// For callers outside the fetch wrapper (the live-camera WebSocket) that need
// a new access token after the server rejected the old one.
export function getFreshAccessToken(): Promise<string | null> {
  return refreshAccessToken().catch(() => null);
}

async function doRefreshAccessToken(): Promise<string | null> {
  const refresh = tokens.getRefresh();
  if (!refresh) return null;

  const res = await fetch(`${API_URL}/api/auth/token/refresh/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh }),
  });

  if (!res.ok) {
    tokens.clear();
    notifyAuthExpired();
    return null;
  }

  const data = await res.json();
  // The backend may rotate refresh tokens (SIMPLE_JWT ROTATE_REFRESH_TOKENS);
  // if it sends a new one back, it must replace ours — reusing the old one
  // after rotation gets it blacklisted and permanently breaks future refreshes.
  tokens.set(data.access, data.refresh ?? refresh);
  return data.access;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
    public code?: string,
    public body?: unknown
  ) {
    super(detail);
  }
}

// DRF error bodies come in two shapes: {"detail": "..."} for most view-level
// errors, or {"field": ["msg", ...], ...} for serializer validation errors —
// the latter has no "detail" key, so without this the UI fell back to a bare
// status code for every validation error (e.g. registering with a taken email).
function extractDetail(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const obj = body as Record<string, unknown>;
  if (typeof obj.detail === "string" && obj.detail) return obj.detail;
  if (obj.errors && typeof obj.errors === "object") {
    return Object.entries(obj.errors).map(([key, errors]) => {
      const label = key === "__all__" ? "Record" : key.replaceAll("_", " ");
      return label.charAt(0).toUpperCase() + label.slice(1) + " — " + (Array.isArray(errors) ? errors.join(" ") : String(errors));
    }).join("\n");
  }
  for (const value of Object.values(obj)) {
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    if (typeof value === "string" && value) return value;
  }
  return undefined;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retry = true,
  authRequired = true
): Promise<T> {
  const access = authRequired ? tokens.getAccess() : null;
  const headers: Record<string, string> = {
    ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
    ...(options.headers as Record<string, string>),
  };
  if (access) headers["Authorization"] = `Bearer ${access}`;

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });

  // Auto-refresh on 401. Public endpoints (authRequired=false) never attach a
  // token in the first place, so a 401 from them is a real auth error (e.g.
  // invalid credentials) — let it fall through to the generic error handling
  // below instead of being swallowed by the refresh/retry flow.
  if (authRequired && res.status === 401 && retry) {
    if (!isRefreshing) {
      isRefreshing = true;
      const newToken = await refreshAccessToken();
      isRefreshing = false;
      refreshQueue.forEach((cb) => cb(newToken ?? ""));
      refreshQueue = [];

      if (!newToken) throw new ApiError(401, "Session expired. Please log in again.");
      return request<T>(path, options, false);
    }

    // Queue concurrent requests during refresh
    return new Promise((resolve, reject) => {
      refreshQueue.push((token: string) => {
        if (!token) {
          reject(new ApiError(401, "Session expired. Please log in again."));
        } else {
          request<T>(path, options, false).then(resolve).catch(reject);
        }
      });
    });
  }

  if (!res.ok) {
    let code: string | undefined;
    let body: unknown;
    try {
      body = await res.json();
    } catch {}
    if (body && typeof body === "object") {
      code = (body as any).code;
    }
    // Only reached when the backend sent nothing usable (network-level
    // failure, non-JSON body, or an empty error payload) — surface the raw
    // status rather than inventing wording the backend never sent.
    const detail = extractDetail(body) || `Request failed (${res.status})`;
    throw new ApiError(res.status, detail, code, body);
  }

  // 204 No Content
  if (res.status === 204) return undefined as unknown as T;
  return res.json();
}

// ── Auth endpoints ────────────────────────────────────────────────────────────

export const auth = {
  register: (email: string, username: string, password: string, password2: string) =>
    request<RegisterResponse>(
      "/api/auth/register/",
      {
        method: "POST",
        body: JSON.stringify({
          email,
          username,
          password,
          password2,
          attribution: getAttribution(),
        }),
      },
      true,
      false
    ),

  verifyEmail: (email: string, code: string, signup_token: string) =>
    request<AuthResponse>(
      "/api/auth/verify-email/",
      { method: "POST", body: JSON.stringify({ email, code, signup_token }) },
      true,
      false
    ),

  resendOtp: (email: string, signup_token: string) =>
    request<{ detail: string; code?: string }>(
      "/api/auth/resend-otp/",
      { method: "POST", body: JSON.stringify({ email, signup_token }) },
      true,
      false
    ),

  login: (email: string, password: string) =>
    request<AuthResponse>(
      "/api/auth/login/",
      { method: "POST", body: JSON.stringify({ email, password }) },
      true,
      false
    ),

  google: (id_token: string) =>
    request<AuthResponse>(
      "/api/auth/google/",
      { method: "POST", body: JSON.stringify({ id_token, attribution: getAttribution() }) },
      true,
      false
    ),

  googleAdmin: (id_token: string) =>
    request<AuthResponse>(
      "/api/auth/google-admin/",
      { method: "POST", body: JSON.stringify({ id_token }) },
      true,
      false
    ),

  me: () => request<User>("/api/auth/me/"),

  saveTour: (tour: TourKey, entry: Omit<TourEntry, "at">) =>
    request<{ tour_state: TourState }>("/api/auth/tour/", {
      method: "POST",
      body: JSON.stringify({ tour, ...entry }),
    }),

  forgotPassword: (email: string) =>
    request<{ detail: string }>(
      "/api/auth/forgot-password/",
      { method: "POST", body: JSON.stringify({ email }) },
      true,
      false
    ),

  resetPassword: (
    email: string,
    code: string,
    new_password: string,
    new_password2: string
  ) =>
    request<AuthResponse>(
      "/api/auth/reset-password/",
      { method: "POST", body: JSON.stringify({ email, code, new_password, new_password2 }) },
      true,
      false
    ),
};

export const productAnalyticsApi = {
  dashboard: (period: AnalyticsPeriod, product: AnalyticsProduct = "all") =>
    request<ProductAnalytics>(
      `/api/analytics/product/?period=${period}&product=${product}`,
    ),
};

export function recordActivity(kind: "page_view" | "feature", name: string) {
  const access = tokens.getAccess();
  if (!access || typeof globalThis.crypto?.randomUUID !== "function") return;
  const body = JSON.stringify({ id: crypto.randomUUID(), kind, name });
  void fetch(API_URL + "/api/analytics/activity/", {
    method: "POST",
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}

export const adminInsightsApi = {
  overview: (days: number, signal?: AbortSignal) =>
    request<AdminOverview>(`/api/admin/insights/overview/?days=${days}`, { signal }),
  users: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminDirectory>(`/api/admin/insights/users/?${params}`, { signal }),
  user: (id: number, category: string, signal?: AbortSignal) =>
    request<AdminUserActivity>(`/api/admin/insights/users/${id}/?${new URLSearchParams({ category })}`, { signal }),
  timeline: (id: number, category: string, cursor: string) =>
    request<AdminTimeline>(`/api/admin/insights/users/${id}/?${new URLSearchParams({ category, cursor })}`),
};

function adminRecordBody(data: Record<string, unknown>) {
  const files = Object.entries(data).filter((entry): entry is [string, File] => entry[1] instanceof File);
  if (!files.length) return JSON.stringify(data);
  const form = new FormData();
  const values = { ...data };
  for (const [name, file] of files) {
    form.append(name, file);
    delete values[name];
  }
  form.append("record_data", JSON.stringify(values));
  return form;
}

export const adminApi = {
  get: (model: AdminModel, id: number) =>
    request<{ object: AdminObject }>(`/api/admin/${model.app_label}/${model.model}/${id}/`),
  insights: () => request<AdminInsights>("/api/analytics/referral/dashboard/"),
  schema: () => request<{ groups: { app_label: string; models: AdminModel[] }[] }>("/api/admin/schema/"),
  list: (model: AdminModel, page: number, search: string, filters?: Record<string, string>) => {
    const params = new URLSearchParams({ page: String(page), search });
    Object.entries(filters ?? {}).forEach(([key, value]) => {
      if (value) params.set(`filter_${key}`, value);
    });
    return request<{ results: AdminObject[]; page: number; page_size: number; total: number }>(
      `/api/admin/${model.app_label}/${model.model}/?${params.toString()}`
    );
  },
  create: (model: AdminModel, data: Record<string, unknown>) =>
    request<{ object: AdminObject }>(`/api/admin/${model.app_label}/${model.model}/`, { method: "POST", body: adminRecordBody(data) }),
  update: (model: AdminModel, id: number, data: Record<string, unknown>) =>
    request<{ object: AdminObject }>(`/api/admin/${model.app_label}/${model.model}/${id}/`, { method: "PATCH", body: adminRecordBody(data) }),
  remove: (model: AdminModel, id: number) =>
    request<void>(`/api/admin/${model.app_label}/${model.model}/${id}/`, { method: "DELETE" }),
  // Fetches one parent's inline children (e.g. the Roles under a Company),
  // filtered server-side by the real FK field name — unlike `list`'s
  // `filter_<name>` params, this isn't restricted to list_filter membership.
  listChildren: (model: AdminModel, fkName: string, parentId: number) =>
    request<{ results: AdminObject[]; total: number }>(
      `/api/admin/${model.app_label}/${model.model}/?page=1&search=&${encodeURIComponent(fkName)}=${parentId}`
    ),
  deletePreview: (model: AdminModel, id: number) =>
    request<AdminDeletePreview>(`/api/admin/${model.app_label}/${model.model}/${id}/delete-preview/`),
  action: (model: AdminModel, action: string, ids: number[]) =>
    request<{ detail: string }>(`/api/admin/${model.app_label}/${model.model}/${action}/`, { method: "POST", body: JSON.stringify({ ids }) }),
  lookup: (appLabel: string, modelName: string, q: string) =>
    request<{ results: AdminLookupResult[] }>(`/api/admin/${appLabel}/${modelName}/lookup/?q=${encodeURIComponent(q)}`),
  relation: (model: AdminModel, field: string, q: string) =>
    request<{ results: AdminLookupResult[] }>(
      `/api/admin/${model.app_label}/${model.model}/relations/${field}/?q=${encodeURIComponent(q)}`,
    ),
  history: (model: AdminModel, id: number) =>
    request<{ entries: AdminHistoryEntry[] }>(`/api/admin/${model.app_label}/${model.model}/${id}/history/`),

  // Bypasses the shared request() wrapper (same reason as
  // organizations.uploadQuestions): a multipart body needs its own
  // browser-set Content-Type boundary, not the wrapper's fixed JSON header.
  uploadSpreadsheet: async (file: File): Promise<{ detail: string }> => {
    const access = tokens.getAccess();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_URL}/api/admin/companies/company/upload-spreadsheet/`, {
      method: "POST",
      headers: access ? { Authorization: `Bearer ${access}` } : {},
      body: form,
    });
    const body = await res.json().catch(() => undefined);
    if (!res.ok) throw new ApiError(res.status, extractDetail(body) || `Request failed (${res.status})`, undefined, body);
    return body;
  },

  uploadSponsorshipEmails: async (campaignId: number, file: File): Promise<{ detail: string }> => {
    const access = tokens.getAccess();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_URL}/api/admin/subscriptions/sponsorshipcampaign/${campaignId}/upload-emails/`, {
      method: "POST",
      headers: access ? { Authorization: `Bearer ${access}` } : {},
      body: form,
    });
    const body = await res.json().catch(() => undefined);
    if (!res.ok) throw new ApiError(res.status, extractDetail(body) || `Request failed (${res.status})`, undefined, body);
    return body;
  },
};

// ── Company endpoints ─────────────────────────────────────────────────────────

export const companies = {
  list: (kind?: "company" | "skill") =>
    request<Company[]>(`/api/companies/${kind ? `?kind=${kind}` : ""}`),
  detail: (id: number) => request<CompanyDetail>(`/api/companies/${id}/`),
};

// Skills are Company rows with kind="skill" — same detail/roles/rounds shape.
export const skills = {
  list: () => request<Company[]>("/api/companies/?kind=skill"),
  detail: (id: number) => request<CompanyDetail>(`/api/companies/${id}/`),
};

// ── Progress dashboard types ────────────────────────────────────────────────────

export interface ProgressHistoryEntryFree {
  date: string;
  company: string;
  overall: number | null;
}

export interface ProgressHistoryEntryDetailed {
  id: number;
  date: string;
  company: string;
  role: string;
  round: string;
  scores: InterviewSession["scores"];
  time_expired: boolean;
}

export interface ProgressTopic {
  name: string;
  /** Recency-weighted average of the question scores on this topic. */
  average: number;
  /** Graded questions on this topic. */
  attempts: number;
  trend: number[];
  /** "early" until there are 2 graded questions on the topic. */
  level: "weak" | "ok" | "strong" | "early";
  /** Key points the latest answer on this topic missed. */
  missed_points: string[];
  /** A practice round with questions on this topic, for the weakest topics. */
  practice: { round_id: number; round: string; role: string; company: string; kind: string } | null;
}

export interface ProgressCompany {
  company: string;
  average: number;
  attempts: number;
  ready: boolean;
}

export interface ProgressResponseFree {
  locked: true;
  total_completed: number;
  overall_trend: number[];
  momentum: number | null;
  consistency: "high" | "medium" | "low" | null;
  history: ProgressHistoryEntryFree[];
}

export interface ProgressResponseDetailed {
  locked: false;
  total_completed: number;
  overall_trend: number[];
  momentum: number | null;
  consistency: "high" | "medium" | "low" | null;
  dimension_trends: {
    communication: (number | null)[];
    technical: (number | null)[];
    problem_solving: (number | null)[];
    overall: (number | null)[];
  };
  history: ProgressHistoryEntryDetailed[];
  topics: ProgressTopic[];
  companies: ProgressCompany[];
}

export type ProgressResponse = ProgressResponseFree | ProgressResponseDetailed;

// ── Interview endpoints ───────────────────────────────────────────────────────

export type BrowserInterviewEndReason = "fullscreen_exit" | "tab_hidden" | "camera_required" | "proctoring_limit";

export const interviews = {
  list: (params: { page: number; page_size: number; status?: InterviewSession["status"]; q?: string }) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, String(value)); });
    return request<Paged<InterviewSession>>(`/api/interviews/?${query}`);
  },

  summary: () => request<InterviewSummary>("/api/interviews/summary/"),
  detail: (id: number) => request<InterviewSession>(`/api/interviews/${id}/`),

  start: (round_id: number) =>
    request<StartInterviewResponse>("/api/interviews/start/", {
      method: "POST",
      body: JSON.stringify({ round_id }),
    }),

  status: (sessionId: number) =>
    request<Pick<InterviewSession, "status" | "scoring_error">>(`/api/interviews/${sessionId}/status/`),

  // Starts the clock on a session that is waiting for the candidate. Safe to repeat.
  begin: (sessionId: number) =>
    request<InterviewSession>(`/api/interviews/${sessionId}/begin/`, { method: "POST" }),

  chat: (
    sessionId: number,
    message: string,
    workspace: WorkspacePayload | undefined,
    turnId: string,
    expectedVersion: number,
  ) =>
    request<{ ai_message: string; open_workspace: WorkspacePayload | null; finished: boolean; version: number }>(
      `/api/interviews/${sessionId}/chat/`,
      {
        method: "POST",
        body: JSON.stringify({ message, workspace, turn_id: turnId, expected_version: expectedVersion }),
      }
    ),

  end: (sessionId: number, reason?: BrowserInterviewEndReason) =>
    request<InterviewSession>(`/api/interviews/${sessionId}/end/`, {
      method: "POST",
      body: reason ? JSON.stringify({ reason }) : undefined,
    }),

  // Enterprise-only: reports a flagged proctoring moment (and optionally a
  // short clip) for an org-invite session. The backend 404s this for any
  // non-org-linked session, so it's a no-op to call for a consumer session.
  reportProctoringEvent: async (
    session_id: number,
    event_type: ProctoringEventType,
    opts?: { confidence?: number; note?: string; clip?: Blob }
  ): Promise<void> => {
    const form = new FormData();
    form.append("event_type", event_type);
    if (opts?.confidence !== undefined) form.append("confidence", String(opts.confidence));
    if (opts?.note) form.append("note", opts.note);
    if (opts?.clip) form.append("clip", opts.clip, "clip.webm");
    await request<unknown>(
      `/api/enterprise/sessions/${session_id}/proctoring-events/`,
      { method: "POST", body: form },
    );
  },

  progress: () => request<ProgressResponse>("/api/interviews/progress/"),

  realReports: (page: number) =>
    request<Paged<RealInterviewReport>>(`/api/interviews/real-reports/?page=${page}`),

  submitRealReport: (payload: RealInterviewReportPayload) =>
    request<RealInterviewReport>("/api/interviews/real-reports/", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

// ── Subscription endpoints ────────────────────────────────────────────────────

export interface PayUCheckoutResponse {
  action: string;
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  phone: string;
  surl: string;
  furl: string;
  hash: string;
  currency: string;
}

export type BillingPeriod = "monthly" | "yearly";

export interface CreateOrderResponse extends PayUCheckoutResponse {
  plan: string;
  billing: BillingPeriod;
}

export interface CreateTopupOrderResponse extends PayUCheckoutResponse {
  pack: string;
  credits: number;
}

export const subscriptions = {
  createOrder: (plan: "pro" | "premium" | "max", partnerCode?: string, billing: BillingPeriod = "monthly") =>
    request<CreateOrderResponse>("/api/subscriptions/create-order/", {
      method: "POST",
      body: JSON.stringify({
        plan,
        billing,
        ...(partnerCode ? { partner_code: partnerCode } : {}),
      }),
    }),

  createTopupOrder: (pack: "spark" | "boost" | "power", partnerCode?: string) =>
    request<CreateTopupOrderResponse>("/api/subscriptions/topup/create-order/", {
      method: "POST",
      body: JSON.stringify({
        pack,
        ...(partnerCode ? { partner_code: partnerCode } : {}),
      }),
    }),
};

// ── Enterprise (org dashboard) endpoints ────────────────────────────────────

export interface OrgQuestion {
  id: number;
  question_text: string;
  question_type: string;
  ideal_answer: string;
  starter_code: string;
  language: string;
}

export interface OrgRound {
  id: number;
  title: string;
  order: number;
  round_type: string;
  questions: OrgQuestion[];
}

export interface OrgRole {
  id: number;
  title: string;
  rounds: OrgRound[];
}

export interface Organization {
  id: number;
  name: string;
  candidate_quota: number;
  candidates_used: number;
  contract_ends: string;
  is_active: boolean;
  // Superuser-only opt-in (set via Django admin) — lets this org's members
  // watch a candidate's live camera feed while their interview is live.
  live_camera_enabled: boolean;
}

export interface OrgInviteWeek {
  week_start: string;
  count: number;
}

export interface OrgActivityItem {
  text: string;
  when: string;
  live: boolean;
}

export interface OrgRoundTopics {
  round_id: number;
  role: string;
  round: string;
  /** Finished candidates with graded questions on this round. */
  candidates: number;
  /** Weakest first; each graded for at least 2 candidates. */
  topics: { name: string; average: number; candidates: number; weak: number }[];
}

export interface OrgTopicInsights {
  rounds: OrgRoundTopics[];
}

export interface OrgDashboard {
  organization: Organization;
  role: "admin" | "recruiter";
  question_bank: OrgRole[];
  invite_counts: Record<string, number>;
  invite_series: OrgInviteWeek[];
  recent_activity: OrgActivityItem[];
  /** Interviews table columns, in order (apps/enterprise/dashboard.py). */
  interview_columns?: OrgTableColumn[];
}

export interface OrgTableColumn {
  /** An invite field, or a cell the table builds itself (e.g. live_view). */
  key: string;
  label: string;
  sortable: boolean;
  /** CSS grid track, e.g. "1.4fr" or "90px". */
  width: string;
  align?: "right";
  /** Stage filters the column applies to; any other stage hides it. Absent = every stage. */
  stages?: OrgCandidateInvite["candidate_status"][];
}

export interface OrgQuestionUploadResult {
  rows_seen: number;
  rows_skipped: number;
  skipped_examples: string[];
  roles_created: number;
  rounds_created: number;
  questions_created: number;
  questions_skipped_duplicate: number;
}

export type InviteDecision = "" | "selected" | "rejected";

export type OpeningStatus = "draft" | "live" | "archived";
export type OpeningQuestionType = "short" | "long" | "yes_no" | "choice" | "number";
export type ApplicantStatus = "new" | "shortlisted" | "rejected" | "invited";
export type OpeningWorkMode = "" | "remote" | "hybrid" | "onsite";
export type EmploymentType = "full_time" | "part_time" | "internship" | "contract";

export interface OpeningQuestion {
  id: string;
  type: OpeningQuestionType;
  label: string;
  required: boolean;
  options?: string[];
}

export interface OpeningInput {
  title: string;
  location: string;
  work_mode: OpeningWorkMode;
  employment_type: EmploymentType;
  exp_min: number | null;
  exp_max: number | null;
  description: string;
  skills: string[];
  questions: OpeningQuestion[];
}

export interface PublicOpening extends OpeningInput {
  id: number;
  organization: string;
  published_at: string | null;
  /** When the posting archives itself (published + 60 days). */
  valid_through: string | null;
  /** "IN" when the location names India; "" when the country isn't stated. */
  country_code: "IN" | "";
}

export interface OrgOpening extends PublicOpening {
  status: OpeningStatus;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** Days until auto-archive (live) or deletion (archived); null for drafts. */
  days_left: number | null;
  applicant_count: number | null;
  counts: ({ total: number } & Partial<Record<ApplicantStatus, number>>) | null;
}

/** One page of a list the backend pages (core/paging.py). */
export interface Paged<T> {
  results: T[];
  count: number; // rows on every page together
  page: number;
  page_size: number;
}

export interface OrgInviteList extends Paged<OrgCandidateInvite> {
  total: number; // every invite the organization has sent, whatever the filters
  shortlist_counts: Record<string, number>; // selected, finished candidates by round id
}

export interface OrgOpeningList extends Paged<OrgOpening> {
  status_counts: Record<OpeningStatus, number>;
  purge_days: number;
  max_live_days: number;
}

/** What a recruiter sees of an applicant: never their email or phone. */
export interface ApplicantCard {
  id: number;
  name: string;
  headline: string;
  location: string;
  experience_years: number | null;
  current_role: string;
  match_score: number | null;
  matched_skills: string[];
  status: ApplicantStatus;
  invited: boolean;
  applied_at: string;
}

export type ApplicantPage = Paged<ApplicantCard>;

export interface ApplicantDetail extends ApplicantCard {
  profile: Partial<ApplicantProfile>;
  answers: { id: string; label: string; type: OpeningQuestionType; value: string | number }[];
  resume_filename: string;
  /** The resume's text, with emails and phone numbers hidden. No resume file is ever served. */
  resume_text: string;
  opening: { id: number; title: string };
}

/** The profile copy an application is made of (prefilled from /profile). */
export interface ApplicantProfile {
  full_name: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  total_experience_years: number | null;
  skills: string[];
  experience: { title?: string; company?: string; start?: string; end?: string; description?: string }[];
  education: { degree?: string; institution?: string; start?: string; end?: string }[];
  linkedin_url: string;
  github_url: string;
  portfolio_url: string;
}

export interface OpeningApplyInfo {
  opening: PublicOpening;
  profile: ApplicantProfile;
  /** File name of the resume on the candidate's profile, or "". */
  profile_resume: string;
  applied_at: string | null;
}

export interface OrgCandidateInvite {
  id: number;
  candidate_email: string;
  round: number;
  round_title: string;
  role_title: string;
  token: string;
  status: "pending" | "started" | "completed" | "expired";
  // Pending/Live/Finished/Expired — derived from the linked session's own
  // status rather than `status` above (see OrgCandidateInviteSerializer).
  candidate_status: "pending" | "live" | "finished" | "expired";
  scores: Record<string, number> | null;
  // Only from invites.detail(): the list leaves feedback and insights out so
  // the table (and its polling) stays small; they load when a row is expanded.
  feedback?: string | null;
  session_status: "in_progress" | "scoring" | "completed" | "abandoned" | null;
  scoring_error?: string;
  /** The score is (partly) an automatic estimate because AI grading failed; Retry can replace it. */
  scoring_provisional?: boolean;
  email_delivery?: "pending" | "sent" | "failed" | null;
  end_reason: string | null;
  // Time from pressing Begin to the end; null until the interview has ended.
  duration_seconds?: number | null;
  /** The recruiter's hiring call on a finished interview; "" = undecided. */
  decision?: InviteDecision;
  insights?: InterviewInsights | null;
  session: number | null;
  created_at: string;
  expires_at: string;
}

interface TalentProfile {
  id: number;
  name: string;
  headline: string;
  location: string;
  experience_years: number | null;
  current_role: string;
  education: string;
  contact: { email: string; phone: string; linkedin_url: string; github_url: string; portfolio_url: string };
  updated_at: string;
}

export interface TalentSuggestion extends TalentProfile {
  skills: string[];
}

export interface TalentCandidate extends TalentProfile {
  score: number; // 0–100 ATS fit against the pasted JD
  matched_skills: string[];
  missing_skills: string[];
  breakdown: { key: string; label: string; score: number; weight: number }[];
}

export interface TalentSearchResult {
  results: TalentCandidate[];
  matched_count: number; // candidates with any fit
  pool_size: number; // candidates open to recruiters
  required_skills: string[];
}

/** A finished interview as the recruiter reads it (no drafts, no private rubric). */
export interface InviteTranscript {
  questions: { index: number; question: string }[];
  turns: {
    speaker: "interviewer" | "candidate";
    text: string;
    /** "", "follow_up", "clarification", "nudge", "skip", "no_response", … */
    kind: string;
    question: number | null;
    at: string | null;
    workspace?: { type: string; language: string };
  }[];
}

export const organizations = {
  dashboard: () => request<OrgDashboard>("/api/enterprise/dashboard/"),

  // The organization's own job postings and their applicants.
  openings: {
    list: (status: OpeningStatus, page: number) =>
      request<OrgOpeningList>(`/api/enterprise/openings/?status=${status}&page=${page}`),
    // Every opening that has applicants, for a dropdown.
    withApplicants: () =>
      request<{ results: { id: number; title: string; applicant_count: number }[] }>("/api/enterprise/openings/?picker=1"),
    get: (id: number) => request<OrgOpening>(`/api/enterprise/openings/${id}/`),
    create: (body: OpeningInput) =>
      request<OrgOpening>("/api/enterprise/openings/", { method: "POST", body: JSON.stringify(body) }),
    update: (id: number, body: Partial<OpeningInput>) =>
      request<OrgOpening>(`/api/enterprise/openings/${id}/`, { method: "PATCH", body: JSON.stringify(body) }),
    remove: (id: number) => request<void>(`/api/enterprise/openings/${id}/`, { method: "DELETE" }),
    setStatus: (id: number, status: OpeningStatus) =>
      request<OrgOpening>(`/api/enterprise/openings/${id}/status/`, { method: "POST", body: JSON.stringify({ status }) }),
    applications: (id: number, params: { status?: ApplicantStatus | ""; q?: string; sort?: "match" | "recent"; page?: number } = {}) => {
      const query = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, String(value)); });
      return request<ApplicantPage>(`/api/enterprise/openings/${id}/applications/?${query}`);
    },
    application: (appId: number) => request<ApplicantDetail>(`/api/enterprise/openings/applications/${appId}/`),
    setApplicationStatus: (appId: number, status: "new" | "shortlisted" | "rejected") =>
      request<ApplicantCard>(`/api/enterprise/openings/applications/${appId}/`, {
        method: "PATCH", body: JSON.stringify({ status }),
      }),
  },
  topicInsights: () => request<OrgTopicInsights>("/api/enterprise/topic-insights/"),

  retryAssessment: (inviteId: number) =>
    request<{ status: "queued" }>(`/api/enterprise/invites/${inviteId}/retry-assessment/`, { method: "POST" }),
  inviteTranscript: (inviteId: number) =>
    request<InviteTranscript>(`/api/enterprise/invites/${inviteId}/transcript/`),

  talentSearch: (description: string, title = "", limit = 20) =>
    request<TalentSearchResult>("/api/enterprise/talent-search/", {
      method: "POST",
      body: JSON.stringify({ description, title, limit }),
    }),
  talentSuggestions: (signal?: AbortSignal) =>
    request<{ results: TalentSuggestion[] }>("/api/enterprise/talent-search/", { signal }),

  // Bypasses the shared request() wrapper: it always sets
  // Content-Type: application/json, which breaks a multipart file upload
  // (the browser needs to set its own boundary on the Content-Type header).
  downloadQuestionTemplate: (): Promise<void> =>
    downloadFile("/api/enterprise/question-bank/template/", "evalulabs-question-bank-template.xlsx"),

  uploadQuestions: async (file: File): Promise<OrgQuestionUploadResult> => {
    const access = tokens.getAccess();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_URL}/api/enterprise/question-bank/upload/`, {
      method: "POST",
      headers: access ? { Authorization: `Bearer ${access}` } : {},
      body: form,
    });
    const body = await res.json().catch(() => undefined);
    if (!res.ok) {
      throw new ApiError(res.status, extractDetail(body) || `Request failed (${res.status})`, undefined, body);
    }
    return body;
  },

  invites: {
    // One page of the Interviews table. `sort` is "<column>-asc|desc".
    list: (params: { page: number; page_size: number; stage: string; decision: string; q: string; sort: string }) => {
      const query = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => { if (value && value !== "all") query.set(key, String(value)); });
      return request<OrgInviteList>(`/api/enterprise/invites/?${query}`);
    },

    // Just these invites (at most 200), for polling the rows that are still
    // live or being scored.
    poll: (ids: number[], signal?: AbortSignal) =>
      request<OrgCandidateInvite[]>(`/api/enterprise/invites/?ids=${ids.join(",")}`, { signal }),

    // One invite with its AI feedback and insights.
    detail: (id: number) => request<OrgCandidateInvite>(`/api/enterprise/invites/${id}/`),

    // Select / reject a finished interview ("" clears). Returns the updated table row.
    setDecision: (id: number, decision: InviteDecision) =>
      request<OrgCandidateInvite>(`/api/enterprise/invites/${id}/decision/`, {
        method: "PATCH",
        body: JSON.stringify({ decision }),
      }),

    // The shortlist (Selected candidates) as a CSV, built by the backend.
    exportShortlist: (round?: number) =>
      downloadFile(`/api/enterprise/invites/export/${round ? `?round=${round}` : ""}`, "shortlist.csv"),

    create: (round: number, candidate_email: string, expires_at: string) =>
      request<OrgCandidateInvite>("/api/enterprise/invites/", {
        method: "POST",
        body: JSON.stringify({ round, candidate_email, expires_at }),
      }),

    // Invite job-opening applicants; the server uses their account emails and
    // returns counts only (recruiters never see applicants' contact details).
    fromApplications: (round: number, application_ids: number[], expires_at: string) =>
      request<{ created_count: number; skipped_count: number }>("/api/enterprise/invites/from-applications/", {
        method: "POST",
        body: JSON.stringify({ round, application_ids, expires_at }),
      }),

    createBulk: (round: number, candidate_emails: string[], expires_at: string) =>
      request<{ created: OrgCandidateInvite[]; created_count: number; errors: unknown[] }>(
        "/api/enterprise/invites/bulk/",
        {
          method: "POST",
          body: JSON.stringify({ round, candidate_emails, expires_at }),
        }
      ),

    // What the candidate's landing screen shows. Has no side effects.
    details: (token: string) => request<InviteDetails>(`/api/enterprise/invites/${token}/start/`),

    start: (token: string) =>
      request<StartInterviewResponse>(`/api/enterprise/invites/${token}/start/`, {
        method: "POST",
      }),
  },
};

// ── B2B partner referral endpoints ──────────────────────────────────────────

export interface PartnerDashboard {
  partner: {
    name: string;
    code: string;
    commission_rate: string;
    payout_days: number;
  };
  summary: {
    referred_organizations: number;
    open_leads: number;
    earned_paise: number;
    pending_paise: number;
    paid_paise: number;
  };
}

export interface PartnerOrganization {
  organization_id: number;
  organization_name: string;
  attributed_at: string;
  expires_at: string;
  source: string;
}

export interface PartnerLead {
  id: number;
  company_name: string;
  contact_email: string;
  seats_needed: number;
  status: string;
  created_at: string;
}

export interface PartnerCommission {
  id: number;
  organization_name: string | null;
  gross_amount_paise: number;
  commission_amount_paise: number;
  commission_rate: string;
  status: "pending" | "approved" | "paid" | "void";
  created_at: string;
  paid_at: string | null;
}

export const partnerReferrals = {
  capture: (code: string) =>
    request<{ code: string; discount_percent?: number }>("/api/enterprise/referrals/capture/", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  submitLead: (payload: {
    company_name: string;
    contact_email: string;
    contact_name?: string;
    seats_needed?: number;
    referral_code?: string;
    message?: string;
  }) =>
    request<{
      id: number;
      detail: string;
      referral_partner: string | null;
      converted: boolean;
      organization_id: number | null;
    }>("/api/enterprise/leads/", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  register: (payload: {
    name?: string;
    contact_phone: string;
    preferred_code?: string;
    payout_notes?: string;
  }) =>
    request<{
      created: boolean;
      status?: string;
      detail: string;
      partner?: {
        name: string;
        code: string;
        commission_rate: string;
        payout_days: number;
      };
    }>("/api/enterprise/partner/register/", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  dashboard: () => request<PartnerDashboard>("/api/enterprise/partner/dashboard/"),
  organizations: (page: number) =>
    request<Paged<PartnerOrganization>>(`/api/enterprise/partner/lists/organizations/?page=${page}`),
  leads: (page: number) => request<Paged<PartnerLead>>(`/api/enterprise/partner/lists/leads/?page=${page}`),
  commissions: (page: number) =>
    request<Paged<PartnerCommission>>(`/api/enterprise/partner/lists/commissions/?page=${page}`),
};

// ── Review endpoints ────────────────────────────────────────────────────────

export interface ReviewPayload {
  rating: number;
  comment?: string;
  session?: number;
}

export interface Review {
  id: number;
  session: number | null;
  rating: number;
  comment: string;
  plan_at_time: string;
  created_at: string;
}

// ── Site help chatbot ───────────────────────────────────────────────────────

export interface SupportChatMessagePayload {
  role: "user" | "assistant";
  content: string;
}

export const supportChat = {
  send: (messages: SupportChatMessagePayload[]) =>
    request<{ reply: string }>(
      "/api/support/chat/",
      {
        method: "POST",
        body: JSON.stringify({ messages }),
      },
      true,
      false
    ),
};

// ── Review endpoints ────────────────────────────────────────────────────────

export const reviews = {
  promptStatus: () =>
    request<{ show: boolean; completed_count: number }>("/api/reviews/prompt-status/"),

  submit: (payload: ReviewPayload) =>
    request<Review>("/api/reviews/", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export { API_URL };
// ── Careers: live jobs, ATS resume check, practice ─────────────────────────────

// Free accounts get a daily number of *jobs* (re-running on a job already
// used today is free); ATS Unlimited removes the cap.
export interface AtsQuota {
  limit: number | null; // null = unlimited
  used: number;
}

export type WorkMode = "remote" | "hybrid" | "onsite";
export type JobLevel = "entry" | "mid" | "senior";
export type ApplicationStatus = "applied" | "interviewing" | "offer" | "rejected" | "withdrawn";

export interface Job {
  id: number;
  title: string;
  company: string;
  location: string;
  url: string;
  tags: string[];
  posted_at: string;
  source: string;
  work_mode: WorkMode | "";
  level: JobLevel | "";
  exp_min: number | null; // years of experience asked for
  exp_max: number | null; // null = open-ended ("5+ years")
  skills: string[];
  stack_more: number; // further postings of this same role at this company, stacked behind this one
  saved: boolean;
  application_status: ApplicationStatus | null;
  match: number | null; // 0-100 vs the candidate profile; null without a profile
  description?: string;
  /** Set for an organization's own posting on EvaluLabs: apply at /openings/<id>/apply. */
  opening_id?: number | null;
}

export interface JobFilters {
  region?: "india" | ""; // "india": located in India or remote-open to India
  q?: string[]; // roles / skills / companies — a job matches any of them
  location?: string[]; // a job matches any of them
  company?: string;
  exact_title?: string; // show every posting of one stacked role
  work_mode?: WorkMode[];
  level?: JobLevel[];
  exp_min?: number; // years range; exp_max === 15 means "15+"
  exp_max?: number;
  best_match?: boolean; // only jobs relevant to the profile (a filter, independent of sort)
  posted?: "" | "1" | "3" | "7";
  sort?: "recent" | "match";
  page?: number;
}

export interface JobListResponse {
  results: Job[];
  count: number;
  page: number;
  page_size: number;
  sort: "recent" | "match";
  best_match: boolean;
  search_relaxed?: boolean;  // nothing matched every keyword, so one keyword was allowed to miss
  last_refreshed_at: string | null;
  refreshing: boolean;
  stats: { jobs: number; companies: number; india_jobs: number; india_companies: number };
  has_profile: boolean;
  ats_quota: AtsQuota;
  tailor_quota: AtsQuota; // "Match this JD" jobs used today
}

export interface ExperienceEntry { title: string; company: string; location: string; start: string; end: string; description: string }
export interface EducationEntry { degree: string; institution: string; start: string; end: string; grade: string }
export interface ProjectEntry { name: string; description: string; link: string }

export interface CandidateProfile {
  full_name: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  linkedin_url: string;
  github_url: string;
  portfolio_url: string;
  total_experience_years: string | number | null;
  skills: string[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
  projects: ProjectEntry[];
  certifications: string[];
  target_roles: string[];
  preferred_locations: string[];
  work_modes: WorkMode[];
  experience_level: JobLevel | "";
  has_resume: boolean;
  resume_filename: string;
  resume_uploaded_at: string | null;
  resume_parsed_by: "" | "ai" | "rules";
  has_latex_resume: boolean; // LaTeX source saved for "Match this JD"
  resume_latex_filename: string;
  resume_latex_uploaded_at: string | null;
  updated_at: string;
}

export interface LatexResumeStatus {
  has_latex_resume: boolean;
  latex_resume_filename: string;
  latex_resume_uploaded_at: string | null;
  pdf_available: boolean; // server can compile LaTeX to PDF
  warning: string; // saved, but e.g. it doesn't compile on our PDF builder
}

export interface TailorScore {
  ats_score: number;
  breakdown: AtsBreakdownPart[];
  matched_keywords: string[];
  missing_keywords: string[];
}

export interface TailoredResumeResult {
  id: number;
  job_id: number;
  title: string;
  company: string;
  pdf_available: boolean;
  created_at: string;
  before: TailorScore;
  after: TailorScore;
  changes: string[]; // human-readable list of every edit made
  added_skills: { skill: string; label: string; reason: string }[];
  respelled: { from: string; to: string; count: number }[];
  // Posting skills found nowhere on the resume or profile — only the candidate can say they have them.
  confirmable: { skill: string; label: string; importance: AtsKeyword["importance"] }[];
  unchanged_reasons: string[];
  // Compiled-PDF check (null when the server can't compile): same page count, every word readable.
  layout: { verified: boolean; pages_before: number; pages_after: number; words_checked: number; unreadable: string[] } | null;
  suggested_summary: string; // set when the resume has no summary section to name the role in
  tailor_quota: AtsQuota;
}

export interface TrackedJob {
  id: number;
  job_id: number | null;
  is_live: boolean; // false once the company closed the posting
  title: string;
  company: string;
  location: string;
  url: string;
}

export interface SavedJob extends TrackedJob {
  saved_at: string;
  work_mode: WorkMode | "";
  posted_at: string | null;
}

export interface JobApplication extends TrackedJob {
  status: ApplicationStatus;
  notes: string;
  applied_at: string;
  updated_at: string;
}

export interface ApplicationList extends Paged<JobApplication> {
  status_counts: Record<ApplicationStatus, number>; // over every page
}

export interface AtsKeyword {
  skill: string; // canonical id ("postgresql", or "java or python" for an either-or requirement)
  label: string; // display name ("PostgreSQL")
  importance: "required" | "general" | "preferred";
  status: "matched" | "implied" | "missing"; // implied = covered by a related skill but not written out
}

export interface AtsBreakdownPart {
  key: "keywords" | "experience" | "title" | "education" | "structure";
  label: string;
  score: number; // 0-100
  weight: number; // % of the overall score; parts the posting says nothing about are left out
}

export interface ResumeCheckResult {
  ats_score: number;
  matched_keywords: string[];
  missing_keywords: string[];
  implied_keywords: string[];
  keywords: AtsKeyword[];
  breakdown: AtsBreakdownPart[];
  experience: { required_years: number | null; resume_years: number | null };
  suggestions: string[];
  ai_assisted: boolean;
  ai_fit?: number; // 0-100, present only when the Jev second opinion ran
  ats_quota: AtsQuota;
}

export type PracticeCategory = "coding" | "technical" | "system_design" | "behavioral";

export interface PracticeQuestion {
  id: number | string; // bank questions are numeric; static library ones are "lib:<key>"
  question_text: string;
  question_type: string;
  category: PracticeCategory;
  source: string; // "Google · Software Engineer", a skill track ("React"), "Role fit", ...
  language: string; // coding questions only
  starter_code: string;
}

export interface RolePracticeSet {
  application: { id: number; title: string; company: string; status: ApplicationStatus };
  family: string;
  company_bank: boolean; // questions from this company's own bank are included
  sources: string[];
  questions: PracticeQuestion[];
}

export interface PracticeResult {
  score: number;
  covered: string[];
  missing: string[];
  ideal_answer: string;
}

// Multipart uploads bypass request() (fixed JSON Content-Type) — same as
// organizations.uploadQuestions.
async function postForm<T>(path: string, form: FormData): Promise<T> {
  const access = tokens.getAccess();
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: access ? { Authorization: `Bearer ${access}` } : {},
    body: form,
  });
  const body = await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiError(res.status, extractDetail(body) || `Request failed (${res.status})`, (body as any)?.code, body);
  return body;
}

// GET a file and save it under the server's filename (Content-Disposition).
async function downloadFile(path: string, fallbackName: string) {
  const access = tokens.getAccess();
  const res = await fetch(`${API_URL}${path}`, { headers: access ? { Authorization: `Bearer ${access}` } : {} });
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw new ApiError(res.status, extractDetail(body) || "Download failed.", (body as any)?.code, body);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || fallbackName;
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  URL.revokeObjectURL(href);
}

function jobQuery(f: JobFilters): string {
  const p = new URLSearchParams();
  p.set("page", String(f.page ?? 1));
  if (f.region) p.set("region", f.region);
  f.q?.forEach((t) => p.append("q", t));
  f.location?.forEach((t) => p.append("location", t));
  if (f.company) p.set("company", f.company);
  if (f.exact_title) p.set("exact_title", f.exact_title);
  if (f.work_mode?.length) p.set("work_mode", f.work_mode.join(","));
  if (f.level?.length) p.set("level", f.level.join(","));
  if (f.exp_min !== undefined) p.set("exp_min", String(f.exp_min));
  if (f.exp_max !== undefined) p.set("exp_max", String(f.exp_max));
  if (f.best_match) p.set("best_match", "1");
  if (f.posted) p.set("posted", f.posted);
  if (f.sort) p.set("sort", f.sort);
  return p.toString();
}

// Organizations' job postings, for candidates.
export const jobOpenings = {
  get: (id: number) => request<PublicOpening>(`/api/openings/${id}/`, {}, true, false),
  applyInfo: (id: number) => request<OpeningApplyInfo>(`/api/openings/${id}/apply/`),
  apply: (id: number, form: FormData) => postForm<{ applied_at: string }>(`/api/openings/${id}/apply/`, form),
};

export const careers = {
  jobs: (filters: JobFilters = {}) => request<JobListResponse>(`/api/careers/jobs/?${jobQuery(filters)}`),
  job: (jobId: number) => request<Job>(`/api/careers/jobs/${jobId}/`),
  saveJob: (jobId: number) => request<{ saved: boolean }>(`/api/careers/jobs/${jobId}/save/`, { method: "POST" }),
  unsaveJob: (jobId: number) => request<{ saved: boolean }>(`/api/careers/jobs/${jobId}/save/`, { method: "DELETE" }),
  savedJobs: (page: number) => request<Paged<SavedJob>>(`/api/careers/saved/?page=${page}`),
  removeSaved: (savedId: number) => request<void>(`/api/careers/saved/?id=${savedId}`, { method: "DELETE" }),
  applications: (page: number) => request<ApplicationList>(`/api/careers/applications/?page=${page}`),
  markApplied: (jobId: number) =>
    request<JobApplication>("/api/careers/applications/", { method: "POST", body: JSON.stringify({ job_id: jobId }) }),
  addApplication: (a: { title: string; company: string; location?: string; url?: string; status?: ApplicationStatus; notes?: string }) =>
    request<JobApplication>("/api/careers/applications/", { method: "POST", body: JSON.stringify(a) }),
  updateApplication: (id: number, patch: { status?: ApplicationStatus; notes?: string }) =>
    request<JobApplication>(`/api/careers/applications/${id}/`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteApplication: (id: number) => request<void>(`/api/careers/applications/${id}/`, { method: "DELETE" }),
  profile: () => request<CandidateProfile>("/api/careers/profile/"),
  updateProfile: (patch: Partial<CandidateProfile>) =>
    request<CandidateProfile>("/api/careers/profile/", { method: "PATCH", body: JSON.stringify(patch) }),
  uploadResume: (file: File) => {
    const form = new FormData();
    form.append("resume_file", file);
    return postForm<CandidateProfile>("/api/careers/profile/resume/", form);
  },
  deleteResume: () => request<void>("/api/careers/profile/resume/", { method: "DELETE" }),
  downloadResume: async (filename: string) => {
    const access = tokens.getAccess();
    const res = await fetch(`${API_URL}/api/careers/profile/resume/`, {
      headers: access ? { Authorization: `Bearer ${access}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Could not download your resume.");
    const href = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = href;
    a.download = filename || "resume";
    a.click();
    URL.revokeObjectURL(href);
  },
  // Sends a file, pasted text, or neither — then the profile's saved resume is used.
  checkResume: (jobId: number, resume: { file?: File | null; text?: string }) => {
    const path = `/api/careers/jobs/${jobId}/resume-check/`;
    if (resume.file) {
      const form = new FormData();
      form.append("resume_file", resume.file);
      return postForm<ResumeCheckResult>(path, form);
    }
    // JSON, never an empty FormData: daphne's HTTP layer (Twisted) rejects a
    // multipart body with no parts with a bare 400 before Django (and CORS)
    // sees it, which the browser reports as a network error. An empty
    // resume_text means "use the resume saved on my profile".
    return request<ResumeCheckResult>(path, {
      method: "POST",
      body: JSON.stringify({ resume_text: resume.text ?? "" }),
    });
  },
  // LaTeX source of the resume, used only by "Match this JD"; a file or pasted text.
  uploadLatexResume: (source: File | string) => {
    if (typeof source === "string") {
      return request<LatexResumeStatus>("/api/careers/profile/resume-latex/", {
        method: "POST",
        body: JSON.stringify({ latex: source }),
      });
    }
    const form = new FormData();
    form.append("latex_file", source);
    return postForm<LatexResumeStatus>("/api/careers/profile/resume-latex/", form);
  },
  deleteLatexResume: () => request<void>("/api/careers/profile/resume-latex/", { method: "DELETE" }),
  downloadLatexResume: () => downloadFile("/api/careers/profile/resume-latex/", "resume.tex"),
  // "Match this JD": a tailored copy of the profile's LaTeX resume (the original is never changed).
  // add_summary_section adds a new Summary section, i.e. changes the layout — off unless the candidate opts in.
  tailorResume: (jobId: number, confirmedSkills: string[] = [], addSummarySection = false) =>
    request<TailoredResumeResult>(`/api/careers/jobs/${jobId}/tailor-resume/`, {
      method: "POST",
      body: JSON.stringify({ confirmed_skills: confirmedSkills, add_summary_section: addSummarySection }),
    }),
  downloadTailored: (id: number, format: "pdf" | "tex") =>
    downloadFile(`/api/careers/tailored/${id}/${format}/`, `resume.${format}`),
  practiceQuestions: (type = "") =>
    request<PracticeQuestion[]>(`/api/careers/practice/questions/${type ? `?type=${type}` : ""}`),
  rolePractice: (applicationId: number) =>
    request<RolePracticeSet>(`/api/careers/practice/applications/${applicationId}/`),
  validateAnswer: (questionId: number | string, answer: string) =>
    request<PracticeResult>("/api/careers/practice/validate/", {
      method: "POST",
      body: JSON.stringify({ question_id: questionId, answer }),
    }),
};
