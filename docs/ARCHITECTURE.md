# Architecture

How the TOTAL Speaking Placement test is put together, why it's shaped this way,
and what you need to know before changing it.

Companion documents:
- [`TOTAL_Speaking_Marking_Guidelines_Spec_v1.md`](./TOTAL_Speaking_Marking_Guidelines_Spec_v1.md) — the marking spec. It is the authority; this document explains how the code implements it.
- [`../README.md`](../README.md) — how to run it, and the known gaps.

---

## 1. The one idea that shapes everything

A placement test is a **fairness instrument**, not a chatbot. Two candidates of
the same ability must get the same score, and when a parent asks *"why did my
child get 4.5?"*, someone has to be able to answer with evidence.

That single requirement rules out the obvious design — "send the audio to an LLM
and ask for a band" — and produces the three-layer split the whole codebase is
organised around:

| Layer | Who decides | Property it must have |
|---|---|---|
| **Measurement** | code (`audio_features`, `text_features`) | deterministic — same audio, same numbers, every time |
| **Judgement** | two independent LLM graders | must cite the measurements; may interpret them, may never contradict them |
| **Release** | code (`holds`) | conservative — anything doubtful goes to a human, not to the student |

This isn't theoretical. During development the IELTS grader cited *"noticeable
pauses"* as grounds to deduct — while the measurement layer recorded **zero**
pauses ≥ 0.5s in every part. It was marking a student down for hesitation that
never happened. Because the measurements exist independently, the contradiction
was visible and the prompt was fixed; the band moved 4.5 → 5.5. With an
LLM-only design, nobody would ever have known.

**If you take one thing from this document: never let the model that judges also
be the thing that measures.**

---

## 2. The three services

```
┌──────────────┐   audio per part    ┌────────────────────────────┐
│   web/       │ ──────────────────► │   api/                     │
│   Next.js 16 │                     │   FastAPI                  │
│              │ ◄────────────────── │                            │
│  the test    │   score + evidence  │  measure → grade → gate    │
└──────────────┘                     └────────────┬───────────────┘
                                                  │
                                       ┌──────────▼──────────┐
                                       │  Gemini             │
                                       │  transcribe · grade │
                                       └─────────────────────┘

┌──────────────┐
│   bot/       │   Pipecat + Gemini Live. A conversational examiner.
│              │   NOT wired into the test. See §8.
└──────────────┘
```

**`web/`** owns the candidate's experience: reading each question aloud,
recording the answer, keeping time, and uploading. It holds no scoring logic at
all — it doesn't know what a band is.

**`api/`** owns everything that touches a score. It is deliberately the only
place a number is produced, so there is exactly one thing to audit.

**`bot/`** is currently orphaned — nothing calls it. It exists because Part 2
needs it (§8).

---

## 3. The test itself (5 parts)

From the "2a" wireframe. The structure is **not** classic IELTS Speaking — don't
"fix" it toward Part 1 / cue card / Part 3.

| Step | Component | Scored | Mechanic |
|---|---|---|---|
| Welcome | `welcome-step.tsx` | — | name, email, program, location |
| Warm-up | `sequential-qa.tsx` | **no** | 2 fixed questions; doubles as the mic check |
| Part 1 · Icebreakers | `sequential-qa.tsx` | 0–3 | one set of 4, rotated per sitting |
| Part 2 · Surprise me | `part2-step.tsx` | 0–3 | **role reversal** — the candidate *asks* 2–3 questions |
| Part 3 · Pick a card | `part3-pick-step.tsx` → `timed-speak-step.tsx` | 0–3 | pick 1 of 4 topic pairs; 1 min prep, 1 min talk |
| Part 4 · Discussion | `sequential-qa.tsx` | 0–3 | fixed topic, 2 of 3 questions |
| Part 5 · Lucky draw | `part5-draw-step.tsx` → `timed-speak-step.tsx` | 0–3 | random card from a deck of 8; up to 2 min |
| Scoring | `scoring-step.tsx` | — | real wait on the API — not a fake progress bar |
| Result | `result-step.tsx` | — | score, or a "teacher is confirming" notice if held |

The warm-up is recorded but **never uploaded** — it's the mic check, not
evidence.

Question content lives in **one** file, `web/src/content/question-bank.json`,
read by both the web app and `bot/question_bank.py`. It has to sit under `web/`
because Next's bundler won't import JSON from outside its project root.

---

## 4. Recording — the non-obvious constraints

Four rules the recording code follows. Each exists because breaking it produced
a real bug.

**Record only after the question has finished playing.** `useSpeak` returns a
promise that resolves on `onend`; the recorder starts after it. Otherwise the
spoken question is baked into the candidate's audio and corrupts every metric
computed from it — speech rate, filler ratio, the lot.

**Never call `speechSynthesis.speak()` right after `cancel()`.** Chrome wedges:
the utterance never speaks and never fires `onend`. React's StrictMode runs
effects twice in development, so a naive "cancel then speak" hits this on every
question. `useSpeak` instead *joins* an in-flight utterance of the same text.
Worse, a wedged engine survives page reloads — only quitting Chrome clears it.

**A part is one continuous turn, not N clips.** The rubric scores Part 1 as a
whole, not four separate questions. `sequential-qa.tsx` produces one clip per
question, and the server joins them (§6).

**No answer is zero seconds long.** Tapping "Done" the instant recording starts
leaves MediaRecorder with a container header and no audio frames — an
undecodable file. The Done button waits for `MIN_ANSWER_SECONDS` (1.5s), and the
server drops undecodable clips rather than failing the whole part.

Uploads are **fire-and-forget per part**, tracked in a ref, and awaited before
scoring — so a connection drop late in the test doesn't cost the earlier parts,
but a part still in flight can't be missed by the graders.

---

## 5. Scoring pipeline

`api/app/services/pipeline.py`, in order. The order is load-bearing.

```
storage.list_parts(session)
        │
        ├─► for each part, concurrently:
        │     audio_features.extract()   ← code. pauses, rates, SNR, clipping
        │     gemini.transcribe()        ← LLM. verbatim, fillers kept
        │     gemini.pronunciation_read()← LLM. by-ear only. always holds.
        │           │
        │     text_features.extract()    ← code. TTR, fillers, repetitions
        │           │
        │           ▼
        │     ═══ EVIDENCE PACK ═══
        │
        ├─► graders run CONCURRENTLY and INDEPENDENTLY:
        │     graders/pathways.py  → /25 → level
        │     graders/ielts.py     → 0–9 × 4 → overall band
        │        (neither receives the other's output — that's the whole point)
        │
        ├─► holds.evaluate()   ← code. release or hold?
        │
        ├─► feedback.build()   ← runs AFTER scores are final; cannot change them
        │
        └─► storage.save_result()  ← + traceability (§7)
```

Bounded by `SCORING_TIMEOUT_SECONDS` (300s), with a per-call Gemini timeout
(`GEMINI_TIMEOUT_MS`, 120s). A scoring request with no ceiling once hung
forever, leaving the candidate staring at "Marking…" — the recordings are
already stored, so failing loudly costs a rescore, not a sitting.

### What the graders are forced to do

`graders/schemas.py` encodes the spec's rules as **schema constraints**, not
suggestions:

```python
class CriterionScore(BaseModel):
    score: float
    confidence: float = Field(ge=0.0, le=1.0)
    cited_evidence: list[Evidence] = Field(min_length=2)   # spec §5.1
```

A grader that returns a score without two cited indicators **fails validation**.
It cannot quietly return an unsupported number.

Scores are named fields, not a dict — Gemini's structured output rejects
open-ended maps (`additionalProperties`), and naming each one also means a
grader can't silently omit a criterion.

**The Pathways total is computed in code, not trusted to the model.** Summing
ten numbers is arithmetic, not judgement, and models slip on sums. The level is
then re-derived from the corrected total.

---

## 6. Audio handling

The browser records **webm/opus**. Neither Gemini nor the feature extractor can
read it. `ffmpeg` is a hard dependency.

Clips are decoded **one at a time** to 16 kHz mono PCM and joined in Python:

```
clip 0 ──ffmpeg──► PCM ┐
clip 1 ──ffmpeg──► PCM ├──► concat ──► part_N.wav (16 kHz mono)
clip 2 ──✗ undecodable │       (dropped, logged)
clip 3 ──ffmpeg──► PCM ┘
```

Both of ffmpeg's own concat mechanisms were tried and rejected:
- the **concat demuxer** stream-copies Matroska headers and fails intermittently
  (`End of file`, exit 187) — the worst kind of bug;
- the **concat filter** takes the whole part down when any single input is
  unreadable.

Decoding each clip in isolation means one unusable answer costs that answer, not
the part. If nothing decodes, `NoDecodableAudio` → HTTP 422 → the part is
missing → scoring holds the result.

### Measurement (deterministic, no LLM)

`audio_features.py` runs an energy-based pass over the waveform. The speech/
silence threshold is anchored to **each clip's own noise floor** (10th and 95th
percentile) — a fixed cutoff would read a quiet recording as pure silence and a
noisy one as wall-to-wall speech.

Leading silence (hasn't started) and trailing silence (has stopped) are
deliberately **not** counted as pauses — they aren't hesitation.

`text_features.py` computes TTR both raw and length-corrected (Guiraud's index,
`types / √tokens`). Raw TTR falls as a text grows, so a long Part 5 answer would
look lexically poorer than a short Part 1 one. That would be a bug that
systematically punishes the candidates who spoke most.

---

## 7. Data structures

### SQLite — `api/storage/sessions.db`

```sql
sessions(id PK, created_at, candidate_json, status)
    status: 'collecting' | 'held' | 'released'

parts(session_id, part_id, prompt, audio_path, created_at)
    PRIMARY KEY (session_id, part_id)     -- re-upload overwrites
    part_id: 'part_1'..'part_5'           -- warm-up is never stored

results(session_id PK, created_at,
        evidence_hash,                     -- sha256 of the evidence pack
        rubric_version, mapping_table_version,
        grader_model, prompt_version,      -- ← traceability, spec §8
        evidence_json, pathways_json, ielts_json, feedback_json,
        held, hold_reasons_json)
```

Audio: `api/storage/audio/{session_id}/part_N.wav`.

**Why the version stamps.** A score released today may be challenged next term,
after the rubric and the prompts have moved on. Without recording *which*
rubric, *which* prompt and *which* model produced it, the score can't be
defended or reproduced. Bump `RUBRIC_VERSION` / `PROMPT_VERSION` in `config.py`
whenever the corresponding artefact changes — a stale stamp is worse than none.

### The evidence pack (per part)

This is what a grader sees. Note what is **absent**: no name, no email, no
school. Spec §5.4 — identity never reaches a grader prompt, and
`format_evidence_pack()` is the single place that rule is enforced.

```jsonc
{
  "part_id": "part_3",
  "prompt": "Video games versus social media — which do you prefer, and why?",
  "transcript": "I prefer video game than social media because, um, ...",

  "audio_features": {              // deterministic, from code
    "duration_s": 24.1, "speech_s": 18.4, "silence_s": 5.7,
    "pauses": [{ "start_s": 4.2, "end_s": 5.1, "duration_s": 0.9,
                 "position_class": null }],   // ← see the gap below
    "pause_count": 1, "pause_total_s": 0.9, "longest_pause_s": 0.9,
    "snr_db": 21.4, "clipping_ratio": 0.0,
    "pause_classification_available": false   // ← honest marker
  },

  "text_features": {               // deterministic, from code
    "word_count": 36, "unique_word_count": 27,
    "type_token_ratio": 0.75, "corrected_type_token_ratio": 4.5,
    "filler_count": 2, "filler_ratio_per_100": 5.6,
    "immediate_repetition_count": 0,
    "speech_rate_wpm": 156.6,        // whole turn, pauses included
    "articulation_rate_wpm": 208.5,  // speech only — the gap between these
    "most_common_words": [["i", 4], ...]  //   two IS the hesitation signal
  },

  "pronunciation": {               // LLM by ear — NOT an acoustic engine
    "intelligibility_band": 6, "listener_effort": "slight",
    "observations": [...], "confidence": 0.7,
    "engine": "gemini-listening",
    "phoneme_scores_available": false   // ← forces a hold, always
  }
}
```

`position_class` is `null` and `pause_classification_available` is `false`
because Gemini gives no word-level timings. That flag is **read by the grader
prompt**: when it's false, the grader is told it may not deduct for hesitation at
all, and — if zero pauses were measured — that it may not cite pausing as
evidence either. Both guards were added after the graders were caught doing
exactly those things.

### Grader output

```jsonc
// Pathways (/25)
{ "part_1": { "score": 2.0, "confidence": 1.0,
              "cited_evidence": [{ "indicator": "...", "evidence": "..." }, ...] },
  ... part_2..part_5 (0–3 each) ...,
  "fluency": {...}, "grammar": {...}, "vocabulary": {...},
  "pronunciation": {...}, "task_fulfilment": {...},   // 0–2 each
  "total": 19.0,        // recomputed in code
  "level": "Level 3" }  // re-derived from the corrected total

// IELTS (0–9)
{ "fluency_coherence": {...}, "lexical_resource": {...},
  "grammatical_range_accuracy": {...}, "pronunciation": {...},
  "overall_band": 5.5 }
```

---

## 8. The release gate — `holds.py`

The only place that decides whether a number reaches a student. Every trigger
holds:

| Trigger | Why |
|---|---|
| **Missing part** | A grader will happily score 4 parts and return a confident number. The absence must be caught here, not inferred from the score. |
| **Grader disagreement** | Pathways level ↔ IELTS band must land in a compatible zone (Nat Geo correlation). Disagreement means the two graders don't agree about *the candidate* — a human decides. |
| **Low confidence** | Any criterion below 0.6 from either grader. |
| **Audio below floor** | < 3s speech, SNR < 10 dB, clipping > 1%, no transcript. |
| **No acoustic engine** | Permanent, until one is wired. The pronunciation band rests on an LLM listening by ear. |

That last one means **every result is currently held.** That is correct, not a
bug: spec §4.4 has a Vietnamese-accent fairness rule that cross-checks an
acoustic engine against the LLM's read, and holds when they diverge. With no
engine, there is nothing to cross-check — so the LLM must not release a score
alone. Removing that hold without adding an engine would silently discard the
protection.

**The gate is worth more than the graders.** It caught a real disagreement during
testing (Pathways said Level 3 ⇒ IELTS 5.5–6.5; IELTS said 4.5) and refused to
release. Be very careful about loosening it.

---

## 9. Extending this — read before you build

### Adding an STT with word timings (the highest-value change)

Fills in `position_class` and turns on the spec's core fairness rule (§3):
hesitation is only penalised when the candidate is **searching for words**, never
when they are **planning ideas**. Right now that distinction can't be drawn, so
the graders are forbidden from deducting for hesitation at all — which is safe,
but blunt.

The seam already exists: `Pause.position_class` and
`AudioFeatures.pause_classification_available`. Populate them and both grader
prompts change behaviour automatically. Nothing downstream needs touching.

Candidates: Deepgram, Google STT (Chirp), AssemblyAI — all give word-level
timestamps and confidence.

### Adding an acoustic pronunciation engine

The other permanent hold. Set `phoneme_scores_available: true` in the
pronunciation dict and the hold clears. **Also implement §4.4's divergence rule
at the same time**: where the acoustic score and the LLM's intelligibility read
differ by ≥2 band-equivalents, hold rather than trust the vendor. That rule
exists specifically to stop a vendor engine mistaking a Vietnamese accent for
poor pronunciation — shipping the engine without it makes the system *less* fair,
not more.

Candidates: Azure Pronunciation Assessment, Speechace.

### Dropping in the real rubrics

`api/app/rubrics/*.md` are **placeholders written to exercise the pipeline**.
Replace with the verbatim official text — spec §5.2 forbids a paraphrase layer —
and bump `RUBRIC_VERSION`. The graders read these files at request time, so no
code changes.

Keep the *rating rules* at the top of `ielts_descriptors.md` (full-fit,
average-performance, accent, hesitation). Those aren't placeholder text; they're
the spec's rules and the graders depend on them.

Also update `LEVEL_BANDS` in `graders/pathways.py` to match the real mapping
table — it currently mirrors the placeholder.

### Part 2 has nobody on the other side

The candidate is asked to *ask the examiner questions* — and nothing answers.
This is the one part that genuinely needs a real-time conversational AI, and
`bot/` (Pipecat + Gemini Live) is exactly that. It can be mounted into the same
FastAPI app (Pipecat runs on uvicorn; expose its WebRTC offer endpoint and share
`storage.py`).

Canned answers won't work — you can't predict what a candidate will ask.

### Retention

`storage.purge_expired_audio()` raises `NotImplementedError` **on purpose**. Spec
§8 wants raw audio deleted on a policy (default 90 days) while scores and
transcripts are kept. Audio currently accumulates forever. Wire this before
production.

### Things that will bite you

- **The graders are the untrusted component.** Any new grader instruction must be
  tested against a real session, and you must read the `cited_evidence` — not
  just the score. That's where fabrication shows up.
- **Adding a hold is cheap; removing one is dangerous.** A hold costs a
  reviewer's time. A wrong placement costs a student a term in the wrong class.
- **Don't let the LLM compute anything.** Totals, rates, ratios, counts — all
  code. If you catch yourself asking a model for a number that could be
  calculated, you've reintroduced the problem this architecture exists to solve.
- **Browser TTS (`useSpeak`) is a prototype crutch.** Voices differ per machine,
  which means two candidates hear the questions differently. Pre-render the
  question audio to files before this is used for real placement.
