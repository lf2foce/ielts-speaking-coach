"use client";

import { useState } from "react";
import Link from "next/link";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import { WritingResultView } from "@/components/writing/writing-result";
import { submitWriting, type WritingResult } from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

type Step = "intro" | "grading" | "result";

export default function WritePage() {
  const [step, setStep] = useState<Step>("intro");
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<WritingResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getAuthHeaders = useAuthHeaders();
  const canSubmit = prompt.trim().length > 0 && file !== null;

  const submit = async () => {
    if (!file) return;
    setError(null);
    setStep("grading");
    try {
      setResult(await submitWriting(prompt, file, await getAuthHeaders()));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setStep("result");
  };

  const reset = () => {
    setPrompt("");
    setFile(null);
    setResult(null);
    setError(null);
    setStep("intro");
  };

  if (step === "grading") {
    return (
      <Shell>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <div
            className="h-8 w-8 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy"
            role="status"
            aria-label="Grading in progress"
          />
          <h1 className="text-xl font-bold text-total-navy-dark">Reading your writing…</h1>
          <p className="text-sm text-total-gray">Grading against the four IELTS criteria.</p>
        </div>
      </Shell>
    );
  }

  if (step === "result") {
    return (
      <Shell>
        <WritingResultView result={result} error={error} onDone={reset} />
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="flex flex-1 flex-col">
        <Logo />
        <p className="text-center text-[11px] font-bold uppercase tracking-wider text-total-gold">
          Writing · IELTS bands
        </p>
        <h1 className="mt-3 text-center text-2xl font-bold text-total-navy-dark">
          Grade a piece of writing
        </h1>
        <p className="mt-2 text-center text-sm text-total-gray">
          Paste the question you were answering, upload your essay, and get a band for each of the
          four IELTS Writing criteria.
        </p>

        <div className="mt-6 flex flex-1 flex-col gap-3">
          <label className="text-xs font-semibold text-total-navy-dark">
            The writing task
            <textarea
              className="mt-1 h-24 w-full resize-none rounded-xl border border-total-navy/20 px-3 py-2 text-sm font-normal outline-none focus:border-total-navy"
              placeholder="Paste the essay question or prompt here…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>

          <label className="cursor-pointer rounded-xl border border-dashed border-total-navy/30 px-4 py-4 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5">
            <input
              type="file"
              accept=".docx,.pdf,.txt"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {file ? file.name : "Upload your essay (.docx, .pdf, .txt)"}
          </label>

          {error && <p className="text-center text-xs font-semibold text-red-600">{error}</p>}

          <div className="mt-auto flex flex-col gap-2 pt-4">
            <PrimaryButton onClick={submit} disabled={!canSubmit}>
              Grade my writing →
            </PrimaryButton>
            <Link
              href="/"
              className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Back to start
            </Link>
          </div>
        </div>
      </div>
    </Shell>
  );
}
