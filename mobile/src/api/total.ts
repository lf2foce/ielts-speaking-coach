import { authHeaders } from "../auth/auth-headers";
import { ApiError, LONG_JOB_TIMEOUT_MS, authed, request } from "./client";

/** Every call the app makes — the phone's copy of `web/src/lib/api.ts`.
 *
 * Deliberately the SAME endpoints as the web app, not a `/mobile/*` fork. A
 * session is a session whether it came from a browser or a phone; forking the
 * API per platform doubles the surface and guarantees the two drift
 * (IDENTITY doc §7). If a shape here disagrees with `web/src/lib/api.ts`, one of
 * the two is wrong.
 */

// --- shared result shapes ----------------------------------------------------

export interface Evidence {
  indicator: string;
  evidence: string;
}

export interface CriterionScore {
  score: number;
  confidence: number;
  cited_evidence: Evidence[];
}

export interface ScoreResult {
  session_id: string;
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
    priorities: { criterion: string; band: number; advice: string[] }[];
  };
  rubric_version: string;
  grader_model: string;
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

export interface WritingResult {
  session_id: string;
  writing: {
    task_response: CriterionScore;
    coherence_cohesion: CriterionScore;
    lexical_resource: CriterionScore;
    grammatical_range_accuracy: CriterionScore;
    overall_band: number;
  };
  feedback: {
    strongest: string;
    priorities: { criterion: string; band: number; advice: string[] }[];
  };
  held: boolean;
  hold_reasons: string[];
}

export interface CandidateInfo {
  fullName: string;
  email: string;
  program: "Senior English" | "SIMPLE IELTS";
  location: "At center" | "At home";
}

// --- the live conversation ---------------------------------------------------

/** A short-lived, single-use credential for the phone's own line to Gemini. The
 * real API key stays on the server — a key in a shipped app binary is a key on
 * the internet, and unlike a web bundle you can't rotate it by redeploying. */
export async function fetchVoiceToken(): Promise<{ token: string; model: string }> {
  return authed("/voice-token", {
    method: "POST",
    errorPrefix: "We couldn't reach the voice service",
  });
}

// --- placement ---------------------------------------------------------------

export async function createSession(candidate: CandidateInfo): Promise<string> {
  const data = await authed<{ session_id: string }>("/sessions", {
    json: {
      full_name: candidate.fullName,
      email: candidate.email,
      program: candidate.program,
      location: candidate.location,
    },
    errorPrefix: "Could not start the session",
  });
  return data.session_id;
}

/** One recorded clip on disk, ready to upload. The recorder writes WAV files
 * rather than holding audio in memory: a two-minute Part 5 is several megabytes,
 * and a phone will kill the app for far less. */
export interface RecordedClip {
  /** `file://…` path to a 16 kHz mono WAV. */
  uri: string;
  durationMs: number;
}

/** Uploaded as soon as each part finishes, so a connection drop late in the test
 * doesn't cost the parts already recorded. A part may be several clips (Part 1
 * is four questions); the server joins them into the one continuous turn the
 * rubric scores. */
export async function uploadPart(
  sessionId: string,
  partId: string,
  prompt: string,
  clips: RecordedClip[]
): Promise<void> {
  const form = new FormData();
  form.append("prompt", prompt);
  clips.forEach((clip, i) => {
    // React Native's FormData takes a file descriptor, not a Blob: it streams
    // the file from disk natively, which is the only way a multi-megabyte
    // recording gets uploaded without first being read into JS memory.
    form.append("audio", {
      uri: clip.uri,
      name: `${partId}_${i}.wav`,
      type: "audio/wav",
    } as unknown as Blob);
  });

  await request(`/sessions/${sessionId}/parts/${partId}`, {
    form,
    // A part can be minutes of audio on a phone network.
    timeoutMs: 120_000,
    errorPrefix: `Upload of ${partId} failed`,
  });
}

/** Scoring runs transcription, feature extraction and two graders, so it takes
 * tens of seconds — but never longer than this. A request with no ceiling can
 * hang for good, and the candidate would sit watching a "Marking…" screen that
 * never resolves. */
export async function scoreSession(sessionId: string): Promise<ScoreResult> {
  try {
    return await request<ScoreResult>(`/sessions/${sessionId}/score`, {
      method: "POST",
      timeoutMs: LONG_JOB_TIMEOUT_MS,
      errorPrefix: "Marking failed",
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      throw new Error("Marking is taking longer than expected. A teacher will score this test.");
    }
    throw err;
  }
}

export async function getResult(sessionId: string): Promise<ScoreResult> {
  return authed(`/sessions/${sessionId}/result`, { errorPrefix: "Couldn't load that result" });
}

// --- practice ----------------------------------------------------------------

export async function createPracticeSession(): Promise<string> {
  const data = await authed<{ session_id: string }>("/practice/sessions", {
    method: "POST",
    errorPrefix: "Couldn't start the conversation",
  });
  return data.session_id;
}

/** Reviewing means transcribing the whole conversation, measuring it and
 * listening to it again — tens of seconds, but never unbounded. */
export async function reviewPractice(sessionId: string): Promise<PracticeReview> {
  try {
    return await request<PracticeReview>(`/practice/${sessionId}/review`, {
      method: "POST",
      timeoutMs: LONG_JOB_TIMEOUT_MS,
      errorPrefix: "The review failed",
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      throw new Error("The review is taking longer than expected. Your recording is saved.");
    }
    throw err;
  }
}

export async function getReview(sessionId: string): Promise<PracticeReview> {
  return authed(`/practice/${sessionId}/review`, { errorPrefix: "Couldn't load that review" });
}

// --- writing -----------------------------------------------------------------

/** A document the learner picked, in the shape `expo-document-picker` returns. */
export interface PickedDocument {
  uri: string;
  name: string;
  mimeType?: string | null;
}

/** Upload an essay (docx/pdf/txt) with its prompt and get an IELTS Writing band. */
export async function submitWriting(
  prompt: string,
  document: PickedDocument
): Promise<WritingResult> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("file", {
    uri: document.uri,
    name: document.name,
    type: document.mimeType || "application/octet-stream",
  } as unknown as Blob);

  try {
    return await request<WritingResult>("/writing/submissions", {
      form,
      auth: await authHeaders(),
      timeoutMs: LONG_JOB_TIMEOUT_MS,
      errorPrefix: "Grading failed",
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      throw new Error("Grading is taking longer than expected. Please try again.");
    }
    throw err;
  }
}

export async function getWriting(sessionId: string): Promise<WritingResult> {
  return authed(`/writing/${sessionId}`, { errorPrefix: "Couldn't load that writing result" });
}

// --- history -----------------------------------------------------------------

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

export async function fetchHistory(): Promise<HistoryItem[]> {
  return authed("/history", { errorPrefix: "Couldn't load your history" });
}

/** Merge the guest sessions identified by `guestId` into the signed-in account.
 * Called once on sign-in by `useClaimOnLogin`; returns how many sessions moved. */
export async function claimGuestSessions(guestId: string): Promise<number> {
  const data = await authed<{ claimed: number }>("/claim", {
    json: { guest_id: guestId },
    errorPrefix: "Couldn't merge your guest history",
  });
  return data.claimed;
}

// --- teacher: review queue ---------------------------------------------------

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

/** Thrown when the caller isn't a reviewer, so the review screen can show
 * "you're not a teacher" rather than a generic failure. */
export class NotAReviewerError extends Error {}

/** Thrown when the caller isn't a manager, so the manage screen can say so. */
export class NotAManagerError extends Error {}

export async function fetchReviewQueue(): Promise<HeldItem[]> {
  try {
    return await authed<HeldItem[]>("/review-queue", {
      errorPrefix: "Couldn't load the review queue",
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      throw new NotAReviewerError("Reviewer access only.");
    }
    throw err;
  }
}

/** A teacher confirms a held result stands, releasing it to the student. */
export async function releaseResult(sessionId: string): Promise<void> {
  await authed(`/sessions/${sessionId}/release`, {
    method: "POST",
    errorPrefix: "Couldn't release that result",
  });
}

export interface PartRef {
  part_id: string;
  prompt: string;
}

/** The recorded parts of a session, so a reviewer can pick one to hear. */
export async function fetchParts(sessionId: string): Promise<PartRef[]> {
  return authed(`/sessions/${sessionId}/parts`, { errorPrefix: "Couldn't load the recordings" });
}

/** The authenticated URL of one part's recording. The Blob store is private
 * (student audio is PII) so the bytes are proxied by the API behind the same
 * owner/teacher check — there is no public URL to hand a player. The caller must
 * download it with these headers before it can be played; see
 * `useAuthenticatedAudio`. */
export function partAudioUrl(sessionId: string, partId: string): string {
  return `/sessions/${sessionId}/parts/${partId}/audio`;
}

// --- manager: members & roles ------------------------------------------------

export type MemberRole = "student" | "teacher" | "manager" | "owner";

export interface Member {
  principal_id: string;
  email: string | null;
  clerk_user_id: string;
  role: MemberRole;
}

export async function fetchMembers(): Promise<Member[]> {
  try {
    return await authed<Member[]>("/members", { errorPrefix: "Couldn't load members" });
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      throw new NotAManagerError("Manager access only.");
    }
    throw err;
  }
}

export async function setMemberRole(principalId: string, role: MemberRole): Promise<void> {
  await authed(`/members/${principalId}/role`, {
    json: { role },
    errorPrefix: "Couldn't change that role",
  });
}

// --- staff: centre dashboard -------------------------------------------------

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

export async function fetchDashboard(): Promise<DashboardStats> {
  try {
    return await authed<DashboardStats>("/dashboard", {
      errorPrefix: "Couldn't load the dashboard",
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      throw new NotAReviewerError("Staff access only.");
    }
    throw err;
  }
}
