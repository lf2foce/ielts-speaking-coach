import type { CandidateInfo } from "@/components/test-steps/welcome-step";
import { getMockPrincipalId } from "@/lib/principal";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000";

/** Identifies the caller to the API. A mock id for now; the Clerk JWT later. Sent
 * on anything that creates a session or reads a history, so the work is stamped
 * to — and listed for — the right person. */
function principalHeader(): Record<string, string> {
  const id = getMockPrincipalId();
  return id ? { "X-Principal-Id": id } : {};
}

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

/** A short-lived, single-use credential for the browser's own line to Gemini.
 * The real API key stays on the server — a key in client JavaScript is a key on
 * the internet. */
export async function fetchVoiceToken(): Promise<{ token: string; model: string }> {
  const res = await fetch(`${API_BASE}/voice-token`, { method: "POST" });
  if (!res.ok) throw new Error("Couldn't reach the voice service.");
  return res.json();
}

export async function createPracticeSession(): Promise<string> {
  const res = await fetch(`${API_BASE}/practice/sessions`, {
    method: "POST",
    headers: principalHeader(),
  });
  if (!res.ok) throw new Error(`Couldn't start the conversation (${res.status})`);
  return (await res.json()).session_id as string;
}

export interface HistoryItem {
  session_id: string;
  mode: "placement" | "practice";
  created_at: string;
  status: string;
  result?: {
    pathways_total: number;
    pathways_level: string;
    ielts_band: number | null;
    held: boolean;
  };
  review?: { summary: string };
}

export async function fetchHistory(): Promise<HistoryItem[]> {
  const res = await fetch(`${API_BASE}/history`, { headers: principalHeader() });
  if (!res.ok) throw new Error(`Couldn't load your history (${res.status})`);
  return res.json();
}

export async function getResult(sessionId: string): Promise<ScoreResult> {
  const res = await fetch(`${API_BASE}/sessions/${sessionId}/result`);
  if (!res.ok) throw new Error(`Couldn't load that result (${res.status})`);
  return res.json();
}

export async function getReview(sessionId: string): Promise<PracticeReview> {
  const res = await fetch(`${API_BASE}/practice/${sessionId}/review`, { method: "GET" });
  if (!res.ok) throw new Error(`Couldn't load that review (${res.status})`);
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

export async function createSession(candidate: CandidateInfo): Promise<string> {
  const res = await fetch(`${API_BASE}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...principalHeader() },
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
