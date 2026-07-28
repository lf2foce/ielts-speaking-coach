"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { BandProfile, type BandRow } from "@/components/report/band-profile";
import { TranscriptView } from "@/components/report/transcript-view";
import {
  fetchMe,
  getResult,
  getWriting,
  type FeedbackPriority,
  type ScoreResult,
  type WritingResult,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

/** The parent-facing result report — bilingual (Vietnamese primary, English
 * criterion names kept, per spec §7), full-page, and printable: the browser's
 * print dialog turns it into the PDF a centre hands to a parent. Reachable by
 * the session's owner (guest included) or a teacher of its centre — the same
 * read rule as the raw result.
 *
 * One page serves both assessments: it tries the speaking result first, then
 * writing — whichever the session actually is.
 */

const SPEAKING_LABELS: Record<string, string> = {
  "Fluency & Coherence": "Trôi chảy & mạch lạc",
  "Lexical Resource": "Vốn từ vựng",
  "Grammatical Range & Accuracy": "Ngữ pháp",
  Pronunciation: "Phát âm",
};

const WRITING_LABELS: Record<string, string> = {
  "Task Response": "Trả lời đúng đề",
  "Coherence & Cohesion": "Mạch lạc & liên kết",
  "Lexical Resource": "Vốn từ vựng",
  "Grammatical Range & Accuracy": "Ngữ pháp",
};

const PART_TITLES: Record<string, string> = {
  part_1: "Part 1 · Icebreakers",
  part_2: "Part 2 · Surprise me",
  part_3: "Part 3 · Pick a card",
  part_4: "Part 4 · Discussion",
  part_5: "Part 5 · Lucky draw",
};

function formatDate(iso?: string): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("vi-VN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function HeroTile({ value, label, labelVi }: { value: string; label: string; labelVi: string }) {
  return (
    <div className="rounded-2xl border border-total-navy/15 p-4 text-center">
      <p className="text-3xl font-extrabold tabular-nums text-total-navy">{value}</p>
      <p className="mt-1 text-xs font-semibold text-total-navy-dark">{labelVi}</p>
      <p className="text-[10px] text-total-gray">{label}</p>
    </div>
  );
}

function SectionTitle({ vi, en }: { vi: string; en: string }) {
  return (
    <h2 className="mt-8 mb-3 text-sm font-bold uppercase tracking-wide text-total-navy-dark">
      {vi} <span className="font-normal normal-case text-total-gray">· {en}</span>
    </h2>
  );
}

/** The 3 priorities, Vietnamese first (falls back to English for results scored
 * before the bilingual feedback existed). */
function Priorities({ priorities, labels }: { priorities: FeedbackPriority[]; labels: Record<string, string> }) {
  return (
    <ol className="space-y-3">
      {priorities.map((priority, index) => (
        <li key={priority.criterion} className="rounded-2xl border border-total-navy/15 p-4">
          <p className="text-sm font-bold text-total-navy-dark">
            <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-total-navy text-[11px] font-bold text-white">
              {index + 1}
            </span>
            {priority.criterion}
            <span className="ml-1 font-normal text-total-gray">
              · {labels[priority.criterion] ?? ""} — band {priority.band}
            </span>
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-total-navy-dark">
            {(priority.advice_vi ?? priority.advice).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function HeldNotice({ text }: { text: string }) {
  return (
    <div className="mt-4 rounded-2xl border border-total-gold bg-total-gold/10 p-3 text-center text-sm font-semibold text-total-navy-dark">
      {text}
    </div>
  );
}

type Loaded =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "speaking"; result: ScoreResult }
  | { kind: "writing"; result: WritingResult };

export default function ReportPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const { isLoaded } = useAuth();
  const getAuthHeaders = useAuthHeaders();

  const [view, setView] = useState<Loaded>({ kind: "loading" });
  const [centreName, setCentreName] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoaded || !sessionId) return;
    let cancelled = false;
    (async () => {
      const headers = await getAuthHeaders();
      // Centre name is decoration — never block the report on it.
      fetchMe(headers)
        .then((me) => {
          if (!cancelled) setCentreName(me.tenant.name);
        })
        .catch(() => undefined);
      try {
        const result = await getResult(sessionId, headers);
        if (!cancelled) setView({ kind: "speaking", result });
      } catch {
        try {
          const result = await getWriting(sessionId, headers);
          if (!cancelled) setView({ kind: "writing", result });
        } catch {
          if (!cancelled)
            setView({
              kind: "error",
              message:
                "Chưa có kết quả cho bài này, hoặc bạn không có quyền xem. " +
                "Hãy đăng nhập bằng đúng tài khoản đã làm bài.",
            });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isLoaded, sessionId, getAuthHeaders]);

  const centre = centreName ?? "TOTAL";

  if (view.kind === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
      </main>
    );
  }

  if (view.kind === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="max-w-md rounded-3xl bg-white p-8 text-center shadow-sm">
          <p className="text-sm text-total-navy-dark">{view.message}</p>
          <Link
            href="/"
            className="mt-4 inline-block text-xs font-semibold text-total-navy underline-offset-2 hover:underline"
          >
            Về trang chính · Back to start
          </Link>
        </div>
      </main>
    );
  }

  const isSpeaking = view.kind === "speaking";
  const speaking = isSpeaking ? (view.result as ScoreResult) : null;
  const writing = !isSpeaking ? (view.result as WritingResult) : null;

  const bandRows: BandRow[] = speaking
    ? [
        ["Fluency & Coherence", speaking.ielts.fluency_coherence],
        ["Lexical Resource", speaking.ielts.lexical_resource],
        ["Grammatical Range & Accuracy", speaking.ielts.grammatical_range_accuracy],
        ["Pronunciation", speaking.ielts.pronunciation],
      ].map(([label, criterion]) => ({
        label: label as string,
        labelVi: SPEAKING_LABELS[label as string],
        band: (criterion as ScoreResult["ielts"]["fluency_coherence"]).score,
        confidence: (criterion as ScoreResult["ielts"]["fluency_coherence"]).confidence,
      }))
    : [
        ["Task Response", writing!.writing.task_response],
        ["Coherence & Cohesion", writing!.writing.coherence_cohesion],
        ["Lexical Resource", writing!.writing.lexical_resource],
        ["Grammatical Range & Accuracy", writing!.writing.grammatical_range_accuracy],
      ].map(([label, criterion]) => ({
        label: label as string,
        labelVi: WRITING_LABELS[label as string],
        band: (criterion as WritingResult["writing"]["task_response"]).score,
        confidence: (criterion as WritingResult["writing"]["task_response"]).confidence,
      }));

  const labels = isSpeaking ? SPEAKING_LABELS : WRITING_LABELS;
  const result = view.result;
  const studentName = result.candidate?.full_name;
  const strongest = result.feedback.strongest;

  return (
    <main className="min-h-screen bg-background py-8 print:bg-white print:py-0">
      <article className="mx-auto max-w-2xl rounded-3xl bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_32px_rgba(0,51,153,0.08)] print:max-w-none print:rounded-none print:p-0 print:shadow-none">
        {/* Screen-only toolbar */}
        <div className="mb-6 flex items-center justify-between print:hidden">
          <Link
            href="/"
            className="text-xs font-semibold text-total-gray underline-offset-2 hover:underline"
          >
            ← Về trang chính
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg bg-total-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-total-navy-dark"
          >
            In / Lưu PDF
          </button>
        </div>

        {/* Header */}
        <header className="border-b border-total-navy/15 pb-5">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-total-gold">
            Báo cáo kết quả · Result report
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-wide text-total-navy">{centre}</h1>
          <p className="mt-1 text-sm font-semibold text-total-navy-dark">
            {isSpeaking ? "Bài kiểm tra Speaking xếp lớp" : "Bài viết IELTS Writing"}
            <span className="font-normal text-total-gray">
              {" "}
              · {isSpeaking ? "Speaking placement test" : "Writing assessment"}
            </span>
          </p>
          <p className="mt-2 text-sm text-total-gray">
            {studentName && (
              <>
                Học viên: <span className="font-semibold text-total-navy-dark">{studentName}</span>
                {" · "}
              </>
            )}
            {formatDate(result.created_at)}
          </p>
        </header>

        {/* Hero numbers */}
        {speaking ? (
          <div className="mt-6 grid grid-cols-3 gap-3">
            <HeroTile
              value={`${speaking.pathways.total}/25`}
              label="Pathways score"
              labelVi="Điểm Pathways"
            />
            <HeroTile value={String(speaking.pathways.level)} label="Level" labelVi="Xếp lớp" />
            <HeroTile
              value={String(speaking.ielts.overall_band)}
              label="IELTS band (indicative)"
              labelVi="IELTS ước tính"
            />
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-3">
            <HeroTile
              value={String(writing!.writing.overall_band)}
              label="IELTS Writing band (indicative)"
              labelVi="IELTS Writing ước tính"
            />
          </div>
        )}

        {result.held && (
          <HeldNotice
            text={
              isSpeaking
                ? "Kết quả đang chờ giáo viên xác nhận trước khi chính thức."
                : "Kết quả mang tính tham khảo — giáo viên sẽ xác nhận khi xếp lớp."
            }
          />
        )}

        {/* Band profile */}
        <SectionTitle vi="Hồ sơ năng lực" en="Band profile" />
        <BandProfile rows={bandRows} />
        {strongest && (
          <p className="mt-3 text-sm text-total-navy-dark">
            <span className="font-semibold">Điểm mạnh nhất:</span> {strongest}
            {labels[strongest] ? ` (${labels[strongest]})` : ""}
          </p>
        )}

        {/* Priorities */}
        <SectionTitle vi="3 việc cần luyện tiếp" en="Work on next" />
        <Priorities priorities={result.feedback.priorities} labels={labels} />

        {/* Per-part transcripts — screen only; the printed report stays one page. */}
        {speaking?.evidence && speaking.evidence.length > 0 && (
          <div className="print:hidden">
            <SectionTitle vi="Xem lại từng phần" en="Transcripts" />
            <div className="space-y-2">
              {speaking.evidence.map((part) => (
                <details
                  key={part.part_id}
                  className="rounded-2xl border border-total-navy/15 p-3"
                >
                  <summary className="cursor-pointer text-sm font-semibold text-total-navy-dark">
                    {PART_TITLES[part.part_id] ?? part.part_id}
                  </summary>
                  <p className="mt-2 text-xs text-total-gray">{part.prompt}</p>
                  <div className="mt-2">
                    <TranscriptView text={part.transcript} />
                  </div>
                </details>
              ))}
            </div>
          </div>
        )}

        {/* Footer */}
        <footer className="mt-8 border-t border-total-navy/15 pt-4 text-[10px] leading-relaxed text-total-gray">
          <p>
            Điểm số mang tính tham khảo cho việc xếp lớp tại {centre}, không phải điểm thi IELTS
            chính thức. · Scores are indicative for class placement, not an official IELTS result.
          </p>
          <p className="mt-1">
            Chấm bởi {"grader_model" in result && result.grader_model ? result.grader_model : "AI"}
            {"rubric_version" in result && result.rubric_version
              ? ` · rubric ${result.rubric_version}`
              : ""}
            {" · "}Báo cáo tạo ngày {formatDate(new Date().toISOString())}
          </p>
        </footer>
      </article>
    </main>
  );
}
