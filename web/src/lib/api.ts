import type { CandidateInfo } from "@/components/test-steps/welcome-step";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000";

/** Identifies the caller to the API — a Clerk bearer token when signed in, else
 * the guest id. Resolved on the client by `useAuthHeaders()` (it needs the Clerk
 * hook and a fresh short-lived token) and passed into every call that stamps or
 * reads a person's work, so `api.ts` itself stays framework-agnostic. */
export type AuthHeaders = Record<string, string>;

export interface Evidence {
  indicator: string;
  evidence: string;
}

export interface CriterionScore {
  score: number;
  confidence: number;
  cited_evidence: Evidence[];
}

/** One weakest-criterion entry. `advice_vi` (Vietnamese, the parent-facing
 * report's primary language) exists on results scored after the bilingual
 * feedback landed — readers fall back to the English `advice`. */
export interface FeedbackPriority {
  criterion: string;
  band: number;
  advice: string[];
  advice_vi?: string[];
}

/** Per-part evidence stored with a scored placement — the report renders the
 * transcript from it. Present on results fetched via GET (stored row); the
 * immediate /score response carries it too. */
export interface EvidencePart {
  part_id: string;
  prompt: string;
  transcript: string;
}

export interface ScoreResult {
  session_id: string;
  created_at?: string;
  held: boolean;
  hold_reasons: string[];
  pathways: Record<string, CriterionScore | number | string> & {
    total: number;
    level: string;
  };
  ielts: {
    fluency_coherence: CriterionScore;
    lexical_resource: CriterionScore;
    grammatical_range_accuracy: CriterionScore;
    pronunciation: CriterionScore;
    overall_band: number;
  };
  feedback: {
    strongest: string;
    priorities: FeedbackPriority[];
  };
  rubric_version: string;
  grader_model: string;
  evidence?: EvidencePart[];
  /** Typed-in display details from the welcome form — never identity. */
  candidate?: { full_name?: string; email?: string; program?: string; location?: string };
}

export interface PracticeReview {
  transcript: string;
  features: {
    speaking_time_s: number;
    total_time_s: number;
    word_count: number;
    speech_rate_wpm: number;
    pause_count: number;
    filler_count: number;
  };
  coaching: {
    summary: string;
    strengths: string[];
    pronunciation: { word: string; heard_as: string; tip: string }[];
    word_choice: { said: string; better: string; why: string }[];
    grammar: { said: string; correction: string; pattern: string }[];
    fluency_note: string;
    work_on_next: string[];
  };
}

/** A short-lived, single-use credential for the browser's own line to Gemini.
 * The real API key stays on the server — a key in client JavaScript is a key on
 * the internet. */
export async function fetchVoiceToken(
  auth: AuthHeaders
): Promise<{ token: string; model: string }> {
  const res = await fetch(`${API_BASE}/voice-token`, { method: "POST", headers: auth });
  if (!res.ok) throw new Error("Couldn't reach the voice service.");
  return res.json();
}

export async function createPracticeSession(auth: AuthHeaders): Promise<string> {
  const res = await fetch(`${API_BASE}/practice/sessions`, {
    method: "POST",
    headers: auth,
  });
  if (!res.ok) throw new Error(`Couldn't start the conversation (${res.status})`);
  return (await res.json()).session_id as string;
}

export interface HistoryItem {
  session_id: string;
  mode: "placement" | "practice" | "writing";
  created_at: string;
  status: string;
  result?: {
    pathways_total: number;
    pathways_level: string;
    ielts_band: number | null;
    held: boolean;
  };
  review?: { summary: string };
  writing?: { overall_band: number; held: boolean };
}

export async function fetchHistory(auth: AuthHeaders): Promise<HistoryItem[]> {
  const res = await fetch(`${API_BASE}/history`, { headers: auth });
  if (!res.ok) throw new Error(`Couldn't load your history (${res.status})`);
  return res.json();
}

export async function getResult(sessionId: string, auth: AuthHeaders): Promise<ScoreResult> {
  const res = await fetch(`${API_BASE}/sessions/${sessionId}/result`, { headers: auth });
  if (!res.ok) throw new Error(`Couldn't load that result (${res.status})`);
  return res.json();
}

export async function getReview(sessionId: string, auth: AuthHeaders): Promise<PracticeReview> {
  const res = await fetch(`${API_BASE}/practice/${sessionId}/review`, { headers: auth });
  if (!res.ok) throw new Error(`Couldn't load that review (${res.status})`);
  return res.json();
}

/** Merge the guest sessions identified by `guestId` into the signed-in account.
 * Called once on sign-in by ClaimOnLogin; returns how many sessions moved. */
export async function claimGuestSessions(guestId: string, auth: AuthHeaders): Promise<number> {
  const res = await fetch(`${API_BASE}/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ guest_id: guestId }),
  });
  if (!res.ok) throw new Error(`Couldn't merge your guest history (${res.status})`);
  return (await res.json()).claimed as number;
}

// --- teacher review queue ----------------------------------------------------

export interface HeldItem {
  session_id: string;
  created_at: string;
  hold_reasons: string[];
  candidate: {
    full_name?: string;
    email?: string;
    program?: string;
    location?: string;
  };
}

/** Thrown when the caller isn't a reviewer, so the review page can show "you're
 * not a teacher" rather than a generic failure. */
export class NotAReviewerError extends Error {}

export async function fetchReviewQueue(auth: AuthHeaders): Promise<HeldItem[]> {
  const res = await fetch(`${API_BASE}/review-queue`, { headers: auth });
  if (res.status === 403) throw new NotAReviewerError("Reviewer access only.");
  if (!res.ok) throw new Error(`Couldn't load the review queue (${res.status})`);
  return res.json();
}

/** A teacher confirms a held result stands, releasing it to the student. */
export async function releaseResult(sessionId: string, auth: AuthHeaders): Promise<void> {
  const res = await fetch(`${API_BASE}/sessions/${sessionId}/release`, {
    method: "POST",
    headers: auth,
  });
  if (!res.ok) throw new Error(`Couldn't release that result (${res.status})`);
}

export interface PartRef {
  part_id: string;
  prompt: string;
}

/** The recorded parts of a session, so a reviewer can pick one to hear. */
export async function fetchParts(sessionId: string, auth: AuthHeaders): Promise<PartRef[]> {
  const res = await fetch(`${API_BASE}/sessions/${sessionId}/parts`, { headers: auth });
  if (!res.ok) throw new Error(`Couldn't load the recordings (${res.status})`);
  return res.json();
}

/** Fetch one part's recording and return an object URL to play it. The audio is
 * private, so it's fetched with the caller's auth and turned into a local blob URL
 * — the caller owns that URL and must revoke it when done. */
export async function fetchPartAudio(
  sessionId: string,
  partId: string,
  auth: AuthHeaders
): Promise<string> {
  const res = await fetch(`${API_BASE}/sessions/${sessionId}/parts/${partId}/audio`, {
    headers: auth,
  });
  if (!res.ok) throw new Error(`Couldn't load that recording (${res.status})`);
  return URL.createObjectURL(await res.blob());
}

// --- writing assessment ------------------------------------------------------

export interface WritingResult {
  session_id: string;
  created_at?: string;
  writing: {
    task_response: CriterionScore;
    coherence_cohesion: CriterionScore;
    lexical_resource: CriterionScore;
    grammatical_range_accuracy: CriterionScore;
    overall_band: number;
  };
  feedback: {
    strongest: string;
    priorities: FeedbackPriority[];
  };
  held: boolean;
  hold_reasons: string[];
  rubric_version?: string;
  grader_model?: string;
  candidate?: { full_name?: string };
}

/** Grading transcribes nothing but still runs a grader over the essay — tens of
 * seconds — so it's bounded, like scoring and review. */
const WRITING_TIMEOUT_MS = 5 * 60 * 1000;

/** Upload an essay (docx/pdf/txt) with its prompt and get an IELTS Writing band. */
export async function submitWriting(
  prompt: string,
  file: File,
  auth: AuthHeaders
): Promise<WritingResult> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("file", file, file.name);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/writing/submissions`, {
      method: "POST",
      headers: auth, // no Content-Type — fetch sets the multipart boundary itself
      body: form,
      signal: AbortSignal.timeout(WRITING_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new Error("Grading is taking longer than expected. Please try again.");
    }
    throw new Error("We couldn't reach the grading service.");
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `Grading failed (${res.status}).`);
  }
  return res.json();
}

export async function getWriting(sessionId: string, auth: AuthHeaders): Promise<WritingResult> {
  const res = await fetch(`${API_BASE}/writing/${sessionId}`, { headers: auth });
  if (!res.ok) throw new Error(`Couldn't load that writing result (${res.status})`);
  return res.json();
}

// --- staff dashboard ---------------------------------------------------------

export interface DashboardStats {
  totals: {
    placements: number;
    practices: number;
    writings: number;
    pending_review: number;
    writing_indicative: number;
    students: number;
    last_7_days: number;
  };
  speaking_levels: Record<string, number>;
  writing_bands: Record<string, number>;
  weaknesses: { criterion: string; count: number }[];
  weekly: { week: string; count: number }[];
  recent: {
    session_id: string;
    mode: "placement" | "practice" | "writing";
    name: string | null;
    outcome: string;
    held: boolean;
    created_at: string;
  }[];
}

export async function fetchDashboard(auth: AuthHeaders): Promise<DashboardStats> {
  const res = await fetch(`${API_BASE}/dashboard`, { headers: auth });
  if (res.status === 403) throw new NotAReviewerError("Staff access only.");
  if (!res.ok) throw new Error(`Couldn't load the dashboard (${res.status})`);
  return res.json();
}

// --- manager: members & roles ------------------------------------------------

export type MemberRole = "student" | "teacher" | "manager" | "owner";

export interface Member {
  principal_id: string;
  email: string | null;
  clerk_user_id: string;
  role: MemberRole;
}

/** Thrown when the caller isn't a manager, so the manage page can say so. */
export class NotAManagerError extends Error {}

export async function fetchMembers(auth: AuthHeaders): Promise<Member[]> {
  const res = await fetch(`${API_BASE}/members`, { headers: auth });
  if (res.status === 403) throw new NotAManagerError("Manager access only.");
  if (!res.ok) throw new Error(`Couldn't load members (${res.status})`);
  return res.json();
}

export async function setMemberRole(
  principalId: string,
  role: MemberRole,
  auth: AuthHeaders
): Promise<void> {
  const res = await fetch(`${API_BASE}/members/${principalId}/role`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ role }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `Couldn't change that role (${res.status})`);
  }
}

// --- identity: who am I, where am I acting -----------------------------------

export interface Membership {
  tenant_id: string;
  role: MemberRole | null;
  name: string | null;
  kind: "centre" | "personal" | null;
}

export interface Me {
  principal_id: string;
  is_guest: boolean;
  is_platform_admin: boolean;
  tenant: Membership;
  memberships: Membership[];
}

/** Thrown when the stored active tenant isn't one of the caller's centres any
 * more (removed, or stale localStorage) — the switcher heals by clearing it. */
export class NotAMemberError extends Error {}

/** Who am I, my role at the active centre, and every centre I belong to.
 * Fetched independently of page data, so a data error never hides a permission
 * the user has. */
export async function fetchMe(auth: AuthHeaders): Promise<Me> {
  const res = await fetch(`${API_BASE}/me`, { headers: auth });
  if (res.status === 403) throw new NotAMemberError("Not a member of that centre.");
  if (!res.ok) throw new Error(`Couldn't load your account (${res.status})`);
  return res.json();
}

// --- invites (manager → teachers/students) -----------------------------------

export interface Invite {
  invite_id: string;
  email: string;
  role: MemberRole;
  created_at: string;
}

export async function fetchInvites(auth: AuthHeaders): Promise<Invite[]> {
  const res = await fetch(`${API_BASE}/invites`, { headers: auth });
  if (res.status === 403) throw new NotAManagerError("Manager access only.");
  if (!res.ok) throw new Error(`Couldn't load invites (${res.status})`);
  return res.json();
}

export async function createInvite(
  email: string,
  role: MemberRole,
  auth: AuthHeaders
): Promise<void> {
  const res = await fetch(`${API_BASE}/invites`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ email, role }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `Couldn't send that invite (${res.status})`);
  }
}

export async function revokeInvite(inviteId: string, auth: AuthHeaders): Promise<void> {
  const res = await fetch(`${API_BASE}/invites/${inviteId}`, {
    method: "DELETE",
    headers: auth,
  });
  if (!res.ok) throw new Error(`Couldn't revoke that invite (${res.status})`);
}

// --- platform tier (the SaaS operator) ---------------------------------------

export interface Centre {
  tenant_id: string;
  kind: "centre" | "personal";
  name: string;
  created_at: string;
  members: number;
  open_invites: number;
}

export async function fetchCentres(auth: AuthHeaders): Promise<Centre[]> {
  const res = await fetch(`${API_BASE}/platform/tenants`, { headers: auth });
  if (res.status === 403) throw new NotAManagerError("Platform operator access only.");
  if (!res.ok) throw new Error(`Couldn't load centres (${res.status})`);
  return res.json();
}

export async function createCentre(
  name: string,
  ownerEmail: string,
  auth: AuthHeaders
): Promise<{ tenant_id: string; owner_email: string }> {
  const res = await fetch(`${API_BASE}/platform/tenants`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ name, owner_email: ownerEmail }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `Couldn't create that centre (${res.status})`);
  }
  return res.json();
}

/** Reviewing means transcribing the whole conversation, measuring it and
 * listening to it again — tens of seconds — but never unbounded. */
const REVIEW_TIMEOUT_MS = 5 * 60 * 1000;

export async function reviewPractice(sessionId: string): Promise<PracticeReview> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/practice/${sessionId}/review`, {
      method: "POST",
      signal: AbortSignal.timeout(REVIEW_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new Error("The review is taking longer than expected. Your recording is saved.");
    }
    throw new Error("We couldn't reach the review service.");
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `The review failed (${res.status}).`);
  }
  return res.json();
}

export async function createSession(
  candidate: CandidateInfo,
  auth: AuthHeaders
): Promise<string> {
  const res = await fetch(`${API_BASE}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({
      full_name: candidate.fullName,
      email: candidate.email,
      program: candidate.program,
      location: candidate.location,
    }),
  });
  if (!res.ok) throw new Error(`Could not start the session (${res.status})`);
  const data = await res.json();
  return data.session_id as string;
}

/** Uploaded as soon as each part finishes, so a connection drop late in the
 * test doesn't cost the parts already recorded. A part may be several clips
 * (Part 1 is four questions); the server joins them into one turn. */
export async function uploadPart(
  sessionId: string,
  partId: string,
  prompt: string,
  blobs: Blob[]
): Promise<void> {
  const form = new FormData();
  form.append("prompt", prompt);
  blobs.forEach((blob, i) => form.append("audio", blob, `${partId}_${i}.webm`));

  const res = await fetch(`${API_BASE}/sessions/${sessionId}/parts/${partId}`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(`Upload of ${partId} failed (${res.status})`);
}

/** Scoring runs transcription, feature extraction and two graders, so it takes
 * tens of seconds — but never longer than this. A request with no ceiling can
 * hang for good, and the candidate would sit watching a "Marking…" screen that
 * never resolves. */
const SCORING_TIMEOUT_MS = 5 * 60 * 1000;

export async function scoreSession(sessionId: string): Promise<ScoreResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/sessions/${sessionId}/score`, {
      method: "POST",
      signal: AbortSignal.timeout(SCORING_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new Error("Marking is taking longer than expected. A teacher will score this test.");
    }
    throw new Error("We couldn't reach the marking service.");
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `Marking failed (${res.status}).`);
  }
  return res.json();
}
