# TOTAL Voice Placement Test — Speaking Marking Guidelines Spec

> **Version:** 1.0 · **Status:** System Architect output, ready for Builder mode
> **Sources of authority (verbatim, never paraphrased into prompts):**
> 1. Pathways 2e Placement Test Answer Key & Rubrics (speaking rubric, /25)
> 2. IELTS Speaking Band Descriptors (public version, bands 0–9)
> 3. IELTS Speaking Key Assessment Criteria (official indicator definitions)
> 4. British Council Speaking infographics ×4 (feedback language only — NOT grading logic)

---

## 1. Dual-Grader Architecture

Every completed test is graded twice, independently, from the same evidence pack:

- **Grader A — Pathways:** Parts 1–5 scored 0–3 each (exact rubric wording) + 5 Overall criteria scored 0–2 each → total /25 → Pathways level → Senior Points (via Academic mapping table, versioned).
- **Grader B — IELTS:** Four criteria (Fluency & Coherence, Lexical Resource, Grammatical Range & Accuracy, Pronunciation), each banded 0–9 per the public descriptors, then overall suggested band. Rating rules encoded from the descriptor notes: (i) a candidate must fully fit the positive features of a descriptor level to be awarded it; (ii) rate on average performance across all parts.
- **Consistency gate:** Pathways level and IELTS band must land in compatible zones per the Nat Geo course-level correlation (L4=C1/7.0+, L3=B2/5.5–6.5, L2=B1–B2/4.5–6.0, L1=A2–B1/≤5.5, Foundations=A1–A2). Incompatible pair → auto-hold for human review.

## 2. Evidence Pack (inputs to both graders)

Per part, the graders receive:
1. **Transcript** with word-level timestamps and STT confidence
2. **Computed fluency features** (deterministic, code not LLM):
   - speech rate (wpm, articulation rate excluding pauses)
   - pause inventory: count, duration, and **position class** (see §3)
   - false starts, functionless repetitions, self-corrections (pattern-matched + LLM-verified)
   - filler ratio (um/uh/like per 100 words)
3. **Computed lexical features:** type-token ratio (length-corrected), word-frequency profile, candidate collocations detected
4. **Computed grammar features:** clause count, subordination ratio, verb-phrase complexity tags, error density (errors per 100 words, LLM-extracted then counted by code)
5. **Acoustic pronunciation scores** (vendor engine): word/phoneme accuracy, prosody/rhythm score, pitch contour summary
6. **Audio-quality metadata:** SNR, clipping, dropouts (feeds hold logic, not scoring)

## 3. Pause Taxonomy (critical fairness rule)

From the official Key Assessment Criteria: hesitation penalizes fluency **only when the candidate is searching for words/grammar**, not when preparing content ideas.

Classify every pause ≥ 0.5s:
- **Turn-initial / post-prompt** (before first clause): idea-planning → NOT penalized (within reason; >8s triggers task-fulfilment note, not fluency penalty)
- **Clause-boundary pause** (after completed spoken sentence, final intonation): staging → NOT penalized; appropriate pausing is a *positive* coherence indicator
- **Mid-clause pause** followed by basic-lexis retrieval, restart, or paraphrase attempt: word-search → penalized per descriptor level
- **Mid-clause pause + abandonment** (clause never completed): breakdown → penalized, coherence impact noted

The fluency grader may not award/deduct for hesitation without citing pause classes from the computed inventory.

## 4. Criterion → Indicator → Signal Map

### 4.1 Fluency & Coherence
| Official indicator | Signal |
|---|---|
| Speech rate | computed |
| Speech continuity (false starts, backtracking, functionless repetition, word-search pausing) | computed + pause taxonomy |
| Logical sequencing of spoken sentences | LLM (transcript) |
| Clear marking of stages (discourse markers, appropriate pausing) | LLM + pause positions |
| Relevance of sentences to purpose of turn | LLM vs. prompt |
| Cohesive devices (connectors, pronouns, conjunctions) — variety, not repetition of the same ones | LLM; flag overuse of a single connective (band-5 marker) |

### 4.2 Lexical Resource
| Official indicator | Signal |
|---|---|
| Variety of words | computed TTR + LLM |
| Referential precision, style, collocation, attitude marking | LLM |
| Paraphrase ability (circumlocution around gaps, with/without hesitation) | LLM — paraphrase attempts are POSITIVE evidence even when imperfect |

### 4.3 Grammatical Range & Accuracy
| Official indicator | Signal |
|---|---|
| Spoken-sentence length; subordination; verb-phrase complexity (aspect, modality, passive); pre/post-modification; structure variety | computed tags + LLM |
| Error density | LLM-extract → code-count |
| Communicative effect of error (intelligibility/precision impact) | LLM judgment |
| Spoken-sentence definition: apply the official note — verbless/elliptical structures with sentence-like function are VALID spoken sentences, not errors | prompt rule |

### 4.4 Pronunciation
| Official indicator | Signal |
|---|---|
| Chunking into meaningful utterances | acoustic prosody + pause positions |
| Rhythm, stress-timing, linking/elision | acoustic engine |
| Emphatic/contrastive stress and intonation enhancing meaning | acoustic pitch contour + LLM fusion |
| Word/phoneme production and listener effort | acoustic engine |
| Overall effect of accent on intelligibility | fusion judgment — ACCENT ALONE IS NOT PENALIZED; only intelligibility impact is (bands 8–9 explicitly allow accent). Vietnamese-accent fairness rule: where acoustic phoneme score and LLM intelligibility read diverge by ≥2 band-equivalents, hold for human review rather than trust the vendor engine |

## 5. Prompting Rules for Both Graders

1. **Evidence-first:** graders receive computed features and may interpret but never contradict them. Every awarded score must cite at least two named indicators with evidence (quote or metric).
2. **Verbatim rubrics:** the exact rubric/descriptor text is embedded; no paraphrase layer.
3. **Temperature 0, structured JSON output** (per-criterion score, cited evidence, confidence 0–1).
4. **Transcript-only identity:** no student name, DOB, school in any grader prompt.
5. **Average-performance rule (Grader B):** band per criterion reflects the whole test, not the best part.
6. **Full-fit rule (Grader B):** award a band only if positive features are fully met; otherwise the band below.

## 6. Hold Triggers (auto-hold → human review queue)

- Grader A vs. Grader B outside compatible zone (§1)
- Any grader self-reported confidence < 0.6 on any criterion
- Audio quality below floor (SNR/clipping/dropout thresholds) on any part
- Part duration below floor or missing audio
- ≥30% non-English speech detected
- **Memorization signature:** flat pitch contour + high fluency metrics + low prompt-relevance simultaneously
- Pronunciation divergence rule (§4.4)

## 7. Feedback Layer (report language — sourced from BC infographics, grading-independent)

The improvement section of the student/parent report draws phrasing and advice ONLY from the four British Council infographics, mapped to the weakest criteria:

- **F&C weak:** expand-and-build habit; signposting phrases ("In my view, there are two main differences…"); vary linking words instead of repeating and/but/so; it's fine to pause to think of ideas — avoid pausing mid-sentence to hunt for words (mirror of §3).
- **LR weak:** collocation awareness (make/do families); paraphrasing as a skill ("It's a kind of…", "It's something you use to…"); build synonym range.
- **GRA weak:** target structures list — comparatives, conditionals, modals, perfect tenses, future forms, passives; practice complex sentences (multiple information units).
- **P weak:** word stress (reputation/certificate/assumption pattern), sentence stress changing meaning, chunking practice, intonation variety — note that monotone delivery reads as memorized.

Feedback is generated AFTER scores are final and cannot alter them. Tone: encouraging, specific, 3 priorities max, bilingual (Vietnamese primary for parents, English terms kept for criteria names).

## 8. Traceability (AI Law / PDPL file)

Every released result stores: rubric versions, mapping-table version, grader model + prompt version, evidence pack hash, computed features, both graders' cited evidence, hold/release decision + reason. Retention: scores/transcripts kept; raw audio auto-deleted per retention policy (default 90 days).
