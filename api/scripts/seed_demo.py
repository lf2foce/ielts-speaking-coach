"""Seed (or tear down) a self-contained DEMO CENTRE, so a sales demo opens on a
living product instead of an empty one.

    uv run python scripts/seed_demo.py                     # reset + seed
    uv run python scripts/seed_demo.py --teardown          # remove every demo row
    uv run python scripts/seed_demo.py --grant-email a@b   # + make that account a
                                                           #   manager of the demo centre

Everything this script writes is fenced twice: every session belongs to the fixed
demo tenant, and every fake person's clerk_user_id starts with ``demo_user_`` —
so teardown is exact and can never touch real data. Results are inserted straight
into the tables (no Gemini call, no cost); the numbers are drawn so levels, IELTS
bands and the hold gate tell a coherent story:

- 40 placements over 8 weeks (recent-weighted, so the weekly chart has a shape),
  4 of them held for the review queue.
- Five students take 3 placements each with rising scores (progress story).
- 12 practice conversations with coaching whose quotes appear VERBATIM in the
  transcript — the colour-annotated transcript view demos properly.
- 10 writing results, 3 of them indicative (short essay).

Feedback is built by the REAL feedback layer (`feedback.build` /
`writing_pipeline._build_feedback`), so the bilingual advice in the report is
exactly what production produces. Deterministic RNG → re-runs give identical data.

Limit worth knowing: no audio is seeded (parts stay empty), so "Listen back" on a
held demo session shows no recordings.
"""

from __future__ import annotations

import argparse
import asyncio
import random
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from psycopg.types.json import Jsonb

from app.config import (
    GRADER_MODEL,
    MAPPING_TABLE_VERSION,
    PROMPT_VERSION,
    RUBRIC_VERSION,
    WRITING_RUBRIC_VERSION,
)
from app.graders.schemas import CriterionScore, Evidence, IeltsResult, WritingResult
from app.services import feedback, storage
from app.services.writing_pipeline import _build_feedback as build_writing_feedback

DEMO_TENANT_ID = "00000000-0000-0000-0000-0000000000de"
DEMO_TENANT_NAME = "Anh ngữ Ánh Dương (Demo)"

rng = random.Random(20260728)  # deterministic: same demo every run

# --- people --------------------------------------------------------------------

STUDENT_NAMES = [
    "Nguyễn Minh Anh", "Trần Bảo Châu", "Lê Gia Hân", "Phạm Đức Huy", "Hoàng Khánh Linh",
    "Vũ Nhật Minh", "Đặng Thu Ngân", "Bùi Quang Nam", "Đỗ Phương Nhi", "Hồ Tuấn Phát",
    "Ngô Thanh Phương", "Dương Minh Quân", "Lý Ngọc Quỳnh", "Võ Anh Thư", "Phan Hữu Tín",
    "Trịnh Mai Trang", "Đinh Công Tuấn", "Lâm Hải Vy", "Tạ Quốc Việt", "Mai Tường Vy",
    "Chu Bảo An", "Tống Khải Ca", "Hà My Dung", "Kiều Trọng Đạt", "La Thúy Hằng",
    "Ông Gia Khiêm", "Quách Diễm Kiều", "Sầm Nhật Long", "Thái Hoài Nam", "Ưng Bích Ngọc",
]
STAFF = [
    ("Cô Nguyễn Thu Hà", "teacher"),
    ("Thầy Trần Văn Long", "teacher"),
    ("Cô Phạm Ngọc Bích", "teacher"),
    ("Chị Lê Quản Lý", "manager"),
    ("Anh Chủ Trung Tâm", "owner"),
]

PROGRAMS = ["Senior English", "SIMPLE IELTS"]
LOCATIONS = ["At center", "At home"]


def slug(name: str) -> str:
    ascii_name = unicodedata.normalize("NFD", name.replace("Đ", "D").replace("đ", "d"))
    ascii_name = "".join(ch for ch in ascii_name if not unicodedata.combining(ch))
    return ascii_name.lower().replace(" ", ".")


# --- level / band coherence (mirrors holds.COMPATIBLE_ZONES) -------------------

LEVELS = [
    # (level, weight, total-range, compatible IELTS band range)
    ("Foundations", 8, (2, 6), (2.5, 4.5)),
    ("Level 1", 20, (7, 11), (3.5, 5.5)),
    ("Level 2", 35, (12, 16), (4.5, 6.0)),
    ("Level 3", 27, (17, 21), (5.5, 6.5)),
    ("Level 4", 10, (22, 25), (7.0, 8.0)),
]


def half(x: float) -> float:
    return round(x * 2) / 2


def pick_level() -> tuple[str, int, float]:
    """(level, pathways total, coherent IELTS band)."""
    level, _, totals, bands = rng.choices(LEVELS, weights=[w for _, w, _, _ in LEVELS])[0]
    total = rng.randint(*totals)
    band = half(rng.uniform(*bands))
    return level, total, band


# --- evidence content ----------------------------------------------------------

PART_PROMPTS = {
    "part_1": "Icebreakers: hobbies, hometown, daily routine, weekend plans",
    "part_2": "Surprise me: ask the examiner 2-3 questions about their claim",
    "part_3": "Cats versus dogs — which do you prefer, and why?",
    "part_4": "Study Abroad & Global Opportunities",
    "part_5": "Lucky draw: describe and develop the card you drew",
}

PART_TRANSCRIPTS = {
    "part_1": [
        "Well, my hometown is, um, a small city near the sea. I like to play badminton "
        "with my friend on the weekend. Every day I go to school by bus and, yeah, "
        "I usually study English in the evening.",
        "So in my free time I like listening to music, um, mostly pop music. My daily "
        "routine is quite simple, I wake up at six and I helping my mother before school.",
    ],
    "part_2": [
        "Um, okay. Why do you think that? And, uh, can you give me one example? "
        "So how does it work in your country?",
        "That is interesting. Well, who told you about this? And what happen if it is not true?",
    ],
    "part_3": [
        "I prefer dogs because they are more friendly. Like, a dog always happy when you "
        "come home. Cats is more independent but, um, I think dog is a better friend.",
        "For me cats are better. They are, um, clean and quiet. A dog need a lot of time "
        "and my apartment is small, so cat is more suitable for my life.",
    ],
    "part_4": [
        "I think study abroad give students many opportunity. They can, um, learn new "
        "culture and improve their English. But it is very expensive so, well, not "
        "everyone can go. Maybe scholarship can help the good students.",
        "In my opinion, um, studying in another country is good for young people because "
        "they become more independent. But some students feel lonely and, yeah, they "
        "miss their family too much.",
    ],
    "part_5": [
        "Okay, so my card is about a festival. Last year I go to the flower festival in "
        "Da Lat with my family. There were, um, so many people and the flowers was very "
        "beautiful. I take a lot of photos and we eat street food together.",
        "Um, this card show a person helping other people. I remember one time my "
        "neighbour was sick and my mother cook soup for her every day. I think, well, "
        "small kindness can make a big difference.",
    ],
}

# Cited-evidence pools per IELTS criterion — indicator names from spec §4.
EVIDENCE_POOL = {
    "fluency_coherence": [
        ("Speech continuity", "Self-corrects but recovers: 'I go— I usually go by bus'"),
        ("Cohesive devices", "Relies on 'and / but / so'; few other connectors"),
        ("Logical sequencing", "Ideas follow in order: routine → study → weekend"),
        ("Speech rate", "Measured 96 wpm across parts — unhurried but continuous"),
    ],
    "lexical_resource": [
        ("Variety of words", "Repeats 'very' and 'a lot of' as intensifiers"),
        ("Paraphrase ability", "Circumlocutes 'scholarship' as 'money for good students'"),
        ("Collocation", "'take photos', 'street food' used naturally"),
    ],
    "grammatical_range_accuracy": [
        ("Error density", "Past-tense slips: 'I go to the festival' (last year)"),
        ("Subordination", "Produces because/so clauses; few relative clauses"),
        ("Verb-phrase complexity", "Mostly simple present and past; one conditional attempt"),
    ],
    "pronunciation": [
        ("Chunking", "Groups words into phrases at clause boundaries"),
        ("Word/phoneme production", "Final consonants dropped: 'frien(d)', 'differen(ce)'"),
        ("Intelligibility", "Accent present but rarely impedes understanding"),
    ],
}

PRONUNCIATION_ENGINE_REASON = (
    "No acoustic pronunciation engine configured — the pronunciation band rests on an "
    "LLM listening by ear; a reviewer should confirm it"
)

# --- practice content: coaching quotes MUST appear verbatim in the transcript ---

PRACTICES = [
    {
        "transcript": (
            "Well, I think my favorite place is, um, the beach in Da Nang. I goed there "
            "with my family last summer. We eat many seafood and, like, the weather is "
            "very nice. I want to come back there because it make me feel relax."
        ),
        "coaching": {
            "summary": (
                "A warm, willing conversation — you kept going for the whole time and "
                "your meaning was always clear. The next step is accuracy with past "
                "tense, which would lift the whole story."
            ),
            "strengths": [
                "You developed your answer without being pushed — place, people, food, feeling.",
                "Good recovery when you lost a word: you paraphrased instead of stopping.",
            ],
            "grammar": [
                {"said": "I goed there with my family", "correction": "I went there with my family",
                 "pattern": "irregular past tense — go → went"},
                {"said": "it make me feel relax", "correction": "it makes me feel relaxed",
                 "pattern": "third-person -s, and adjective form after 'feel'"},
            ],
            "word_choice": [
                {"said": "We eat many seafood", "better": "We ate a lot of seafood",
                 "why": "'seafood' is uncountable — use 'a lot of', not 'many'"},
            ],
            "pronunciation": [
                {"word": "relax", "heard_as": "re-lack", "tip": "Finish the /ks/ sound: re-LAKS"},
            ],
            "fluency_note": "Natural pace; the pauses were for ideas, not words — that's fine.",
            "work_on_next": [
                "Past tense of 10 common irregular verbs (go, eat, take…)",
                "Countable vs uncountable food words",
            ],
        },
        "speaking_s": 72,
    },
    {
        "transcript": (
            "So, in my free time I usually, uh, listen to music and hang out with my "
            "friend. Yesterday I have watched a movie about a robot who want to be "
            "human. It was very interesting for me and I think about it a lot."
        ),
        "coaching": {
            "summary": (
                "You held a real conversation and offered your own opinions without "
                "being asked — a great habit. Focus next on past-time phrases: when you "
                "say 'yesterday', the verb must change with it."
            ),
            "strengths": [
                "You extended the topic yourself — from routine to a film to your own thoughts.",
            ],
            "grammar": [
                {"said": "Yesterday I have watched a movie", "correction": "Yesterday I watched a movie",
                 "pattern": "past simple with a finished time (yesterday), not present perfect"},
                {"said": "hang out with my friend", "correction": "hang out with my friends",
                 "pattern": "plural for a general group"},
            ],
            "word_choice": [
                {"said": "It was very interesting for me", "better": "I found it fascinating",
                 "why": "'I found it…' sounds more natural than 'for me'"},
            ],
            "pronunciation": [
                {"word": "interesting", "heard_as": "in-ter-EST-ing",
                 "tip": "Stress the first syllable: IN-tres-ting (3 syllables)"},
            ],
            "fluency_note": "Fillers ('so', 'uh') are frequent at turn starts — try a breath instead.",
            "work_on_next": [
                "Past simple vs present perfect with finished-time words",
                "Word stress on 3-4 syllable adjectives",
            ],
        },
        "speaking_s": 65,
    },
    {
        "transcript": (
            "Okay, um, my job is accountant in a small company. Every day I am checking "
            "the numbers and making the reports. It is quite boring but, yeah, the "
            "salary is stable. In the future I hope I can open my own coffee shop."
        ),
        "coaching": {
            "summary": (
                "Clear, honest answers with a nice arc — from your job today to your "
                "dream. Two small grammar habits are holding the delivery back."
            ),
            "strengths": [
                "You connected present and future naturally — that's exactly what examiners want.",
            ],
            "grammar": [
                {"said": "my job is accountant", "correction": "I work as an accountant",
                 "pattern": "jobs take an article or 'work as' — 'I am an accountant'"},
                {"said": "Every day I am checking the numbers", "correction": "Every day I check the numbers",
                 "pattern": "present simple for routines, not present continuous"},
            ],
            "word_choice": [
                {"said": "making the reports", "better": "preparing reports",
                 "why": "'prepare a report' is the usual collocation"},
            ],
            "pronunciation": [
                {"word": "salary", "heard_as": "sa-LA-ry", "tip": "Stress the first syllable: SA-la-ry"},
            ],
            "fluency_note": "Steady pace throughout; clause-boundary pauses read as staging, not hesitation.",
            "work_on_next": [
                "Present simple for routines",
                "Job + article patterns (an accountant, a teacher)",
            ],
        },
        "speaking_s": 58,
    },
]

# --- writing content ------------------------------------------------------------

ESSAYS = [
    {
        "prompt": "Some people believe students should study abroad after high school. "
                  "To what extent do you agree or disagree?",
        "band": 6.0,
        "words": 240,
        "essay": (
            "In recent years, studying abroad has become a popular choice for many "
            "students after they finish high school. Although some people believe it is "
            "the best way to develop, I think it has both benefits and drawbacks.\n\n"
            "On the one hand, living in a foreign country helps young people become more "
            "independent. They must cook, manage money and solve problems without their "
            "parents. Moreover, they can improve their language skills every day because "
            "they use English in real situations, not only in the classroom. For example, "
            "my cousin studied in Melbourne and now she can work confidently with "
            "international clients.\n\n"
            "On the other hand, studying abroad is very expensive for an average family. "
            "The tuition fee and living cost in countries such as Australia or the UK are "
            "much higher than in Vietnam. In addition, some students feel lonely and "
            "cannot adapt with the new culture, which affects their study results.\n\n"
            "In conclusion, I believe studying abroad brings valuable experiences, but it "
            "is not suitable for everyone. Students and their families should consider "
            "their finance and the student's personality carefully before making this "
            "important decision. If they prepare well, the experience abroad can change "
            "their future in a positive way, and they can bring useful knowledge back to "
            "develop their own country."
        ),
    },
    {
        "prompt": "Technology has made our lives easier. Do the advantages outweigh the disadvantages?",
        "band": 5.0,
        "words": 185,
        "essay": (
            "Nowadays technology is everywhere in our life. Many people use smartphone "
            "and computer every day for working and studying. In my opinion the "
            "advantages are bigger than the disadvantages.\n\n"
            "First, technology help us save time. We can send email in one second and "
            "talk with family who live far away by video call. Second, students can "
            "learn many things free on the internet, for example language or cooking.\n\n"
            "However, there are also some problems. Some people, especially young "
            "people, spend too much time on social media and they don't talk with their "
            "family. Beside that, some information on internet is not true and people "
            "believe it easily.\n\n"
            "In conclusion, I think technology bring more good things than bad things "
            "if we use it in a smart way. People should control the time they use their "
            "phone and choose the information carefully. The government and schools also "
            "should teach children how to use internet safely from young age."
        ),
    },
    {
        "prompt": "Some people think working from home is better than working in an office. Discuss.",
        "band": 5.5,
        "words": 95,
        "essay": (
            "Working from home become popular after the pandemic. It has some good "
            "points and bad points.\n\n"
            "About the good points, people can save time because they don't travel to "
            "the office. They also feel more comfortable at home.\n\n"
            "But there are bad points too. Some people cannot focus at home because of "
            "family members. They also miss talking with colleagues.\n\n"
            "In conclusion, I think working from home is good for some people but not "
            "for everyone. Companies should let workers choose the way that suits them."
        ),
        "short": True,
    },
]

WRITING_EVIDENCE = {
    "task_response": [
        ("Position", "A clear opinion is stated in the introduction and restated in the conclusion"),
        ("Development", "Main ideas are extended with one example each"),
    ],
    "coherence_cohesion": [
        ("Paragraphing", "Clear four-paragraph structure with topic sentences"),
        ("Linkers", "Relies on 'First / Second / However / In conclusion'"),
    ],
    "lexical_resource": [
        ("Range", "Topic vocabulary present (tuition fee, adapt, independent)"),
        ("Word form", "Occasional slips: 'adapt with', 'their finance'"),
    ],
    "grammatical_range_accuracy": [
        ("Range", "Complex sentences attempted with 'because / although / which'"),
        ("Accuracy", "Agreement slips: 'technology help', 'students … their study results'"),
    ],
}

# --- builders -------------------------------------------------------------------


def _cs(score: float, confidence: float, pool: list[tuple[str, str]]) -> CriterionScore:
    picks = rng.sample(pool, 2)
    return CriterionScore(
        score=score,
        confidence=round(confidence, 2),
        cited_evidence=[Evidence(indicator=ind, evidence=ev) for ind, ev in picks],
    )


def build_ielts(band: float, low_confidence_on: str | None = None) -> IeltsResult:
    criteria = {}
    for key, pool in EVIDENCE_POOL.items():
        score = half(min(9.0, max(2.0, band + rng.choice([-0.5, 0.0, 0.0, 0.5]))))
        confidence = 0.45 if key == low_confidence_on else rng.uniform(0.68, 0.93)
        criteria[key] = _cs(score, confidence, pool)
    return IeltsResult(overall_band=band, **criteria)


def build_pathways(total: int, level: str) -> dict:
    # Part scores 0-3 (sum ~60% of total) and overall criteria 0-2 — display data.
    part_scores = {}
    remaining = min(15, max(0, round(total * 0.6)))
    for part in ("part_1", "part_2", "part_3", "part_4", "part_5"):
        score = min(3, max(0, round(remaining / 3) + rng.choice([-1, 0, 0])))
        part_scores[part] = {"score": score}
        remaining -= score
    return {"total": total, "level": level, **part_scores}


def spread_days() -> float:
    """Days ago, 0-56, weighted toward recent weeks so the chart rises."""
    return 56 * (1 - rng.betavariate(2.0, 1.2))


def session_time(now: datetime) -> datetime:
    at = now - timedelta(days=spread_days())
    return at.replace(hour=rng.randint(9, 20), minute=rng.randint(0, 59))


# --- seed -----------------------------------------------------------------------


async def teardown(conn) -> None:
    await conn.execute(
        """DELETE FROM results WHERE session_id IN
             (SELECT id FROM sessions WHERE tenant_id = %s)""",
        (DEMO_TENANT_ID,),
    )
    await conn.execute(
        """DELETE FROM reviews WHERE session_id IN
             (SELECT id FROM sessions WHERE tenant_id = %s)""",
        (DEMO_TENANT_ID,),
    )
    await conn.execute(
        """DELETE FROM writing_results WHERE session_id IN
             (SELECT id FROM sessions WHERE tenant_id = %s)""",
        (DEMO_TENANT_ID,),
    )
    await conn.execute(
        """DELETE FROM parts WHERE session_id IN
             (SELECT id FROM sessions WHERE tenant_id = %s)""",
        (DEMO_TENANT_ID,),
    )
    await conn.execute("DELETE FROM sessions WHERE tenant_id = %s", (DEMO_TENANT_ID,))
    await conn.execute("DELETE FROM pending_invites WHERE tenant_id = %s", (DEMO_TENANT_ID,))
    await conn.execute("DELETE FROM memberships WHERE tenant_id = %s", (DEMO_TENANT_ID,))
    await conn.execute(r"DELETE FROM principals WHERE clerk_user_id LIKE 'demo\_user\_%'")
    await conn.execute("DELETE FROM tenants WHERE id = %s", (DEMO_TENANT_ID,))


async def insert_person(conn, index: int, name: str, role: str) -> str:
    email = f"{slug(name)}@example.vn"
    cur = await conn.execute(
        """INSERT INTO principals (clerk_user_id, email) VALUES (%s, %s) RETURNING id""",
        (f"demo_user_{index:03d}", email),
    )
    principal_id = str((await cur.fetchone())["id"])
    await conn.execute(
        "INSERT INTO memberships (principal_id, tenant_id, role) VALUES (%s, %s, %s)",
        (principal_id, DEMO_TENANT_ID, role),
    )
    return principal_id


async def insert_placement(
    conn, session_id: str, principal_id: str, name: str, at: datetime,
    total: int, level: str, band: float, *, held: bool, hold_reasons: list[str],
    low_confidence_on: str | None = None,
) -> None:
    candidate = {
        "full_name": name,
        "email": f"{slug(name)}@example.vn",
        "program": rng.choice(PROGRAMS),
        "location": rng.choice(LOCATIONS),
    }
    await conn.execute(
        """INSERT INTO sessions (id, created_at, candidate, status, mode, principal_id, tenant_id)
           VALUES (%s, %s, %s, %s, 'placement', %s, %s)""",
        (session_id, at, Jsonb(candidate), "held" if held else "released",
         principal_id, DEMO_TENANT_ID),
    )
    evidence = [
        {
            "part_id": part,
            "prompt": PART_PROMPTS[part],
            "transcript": rng.choice(PART_TRANSCRIPTS[part]),
            "audio_features": {"duration_s": rng.randint(45, 110), "pause_count": rng.randint(2, 9)},
            "text_features": {"word_count": rng.randint(40, 110)},
        }
        for part in ("part_1", "part_2", "part_3", "part_4", "part_5")
    ]
    ielts = build_ielts(band, low_confidence_on)
    await conn.execute(
        """INSERT INTO results (
             session_id, created_at, evidence_hash, rubric_version, mapping_table_version,
             grader_model, prompt_version, evidence, pathways, ielts, feedback, held, hold_reasons
           ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (
            session_id, at + timedelta(minutes=11), storage.evidence_hash(evidence),
            RUBRIC_VERSION, MAPPING_TABLE_VERSION, GRADER_MODEL, PROMPT_VERSION,
            Jsonb(evidence), Jsonb(build_pathways(total, level)), Jsonb(ielts.model_dump()),
            Jsonb(feedback.build(ielts)), held, Jsonb(hold_reasons),
        ),
    )


async def seed(grant_email: str | None) -> None:
    now = datetime.now(timezone.utc)
    async with storage.connect() as conn:
        await teardown(conn)

        await conn.execute(
            "INSERT INTO tenants (id, kind, name) VALUES (%s, 'centre', %s)",
            (DEMO_TENANT_ID, DEMO_TENANT_NAME),
        )

        students = [
            (name, await insert_person(conn, i, name, "student"))
            for i, name in enumerate(STUDENT_NAMES)
        ]
        for j, (name, role) in enumerate(STAFF):
            await insert_person(conn, 100 + j, name, role)

        counter = 0

        def next_id(kind: str) -> str:
            nonlocal counter
            counter += 1
            return f"demo{kind}{counter:04d}"

        # --- placements: 5 progress students (3 sittings, rising) + singles ------
        placements = 0
        for name, principal_id in students[:5]:
            level_path = rng.choice([(0, 1, 1), (1, 1, 2), (1, 2, 2), (2, 2, 3)])
            for step, level_index in enumerate(level_path):
                level, _, totals, bands = LEVELS[level_index]
                total = rng.randint(*totals)
                band = half(rng.uniform(*bands))
                at = (now - timedelta(days=49 - step * 21)).replace(hour=rng.randint(9, 19))
                await insert_placement(
                    conn, next_id("plc"), principal_id, name, at,
                    total, level, band, held=False, hold_reasons=[],
                )
                placements += 1

        held_budget = [
            # 2 grader disagreements + 2 low-confidence — the review queue's work.
            "disagree", "disagree", "confidence", "confidence",
        ]
        for index, (name, principal_id) in enumerate(students[5:]):
            level, total, band = pick_level()
            # Fixed positions, not chance — the queue must have exactly 4 items.
            kind = held_budget.pop() if (index % 6 == 2 and held_budget) else None
            reasons: list[str] = []
            low_confidence_on = None
            if kind == "disagree":
                low, high = {lv: zone for lv, _, _, zone in LEVELS}[level]
                band = half(min(9.0, high + 1.5))
                reasons = [
                    f"Graders disagree: Pathways {level} expects IELTS {low}-{high}, "
                    f"but Grader B gave {band}",
                    PRONUNCIATION_ENGINE_REASON,
                ]
            elif kind == "confidence":
                low_confidence_on = rng.choice(["pronunciation", "lexical_resource"])
                pretty = feedback.CRITERION_LABELS[low_confidence_on]
                reasons = [
                    f"Low grader confidence (0.45) on {pretty}",
                    PRONUNCIATION_ENGINE_REASON,
                ]
            await insert_placement(
                conn, next_id("plc"), principal_id, name, session_time(now),
                total, level, band, held=kind is not None, hold_reasons=reasons,
                low_confidence_on=low_confidence_on,
            )
            placements += 1

        # --- practices ----------------------------------------------------------
        for _ in range(12):
            name, principal_id = rng.choice(students)
            template = rng.choice(PRACTICES)
            session_id = next_id("prc")
            at = session_time(now)
            await conn.execute(
                """INSERT INTO sessions (id, created_at, candidate, status, mode,
                                         principal_id, tenant_id)
                   VALUES (%s, %s, %s, 'reviewed', 'practice', %s, %s)""",
                (session_id, at, Jsonb({}), principal_id, DEMO_TENANT_ID),
            )
            words = len(template["transcript"].split())
            speaking_s = template["speaking_s"] + rng.randint(-8, 12)
            features = {
                "speaking_time_s": speaking_s,
                "total_time_s": speaking_s + rng.randint(20, 45),
                "word_count": words,
                "speech_rate_wpm": round(words / speaking_s * 60),
                "pause_count": rng.randint(3, 9),
                "filler_count": rng.randint(4, 9),
            }
            await conn.execute(
                """INSERT INTO reviews (session_id, created_at, transcript, features, coaching)
                   VALUES (%s, %s, %s, %s, %s)""",
                (session_id, at + timedelta(minutes=3), template["transcript"],
                 Jsonb(features), Jsonb(template["coaching"])),
            )

        # --- writings -----------------------------------------------------------
        for i in range(10):
            name, principal_id = rng.choice(students)
            essay = ESSAYS[i % len(ESSAYS)]
            session_id = next_id("wrt")
            at = session_time(now)
            held = bool(essay.get("short"))
            await conn.execute(
                """INSERT INTO sessions (id, created_at, candidate, status, mode,
                                         principal_id, tenant_id)
                   VALUES (%s, %s, %s, %s, 'writing', %s, %s)""",
                (session_id, at, Jsonb({}), "held" if held else "released",
                 principal_id, DEMO_TENANT_ID),
            )
            band = essay["band"]
            result = WritingResult(
                overall_band=band,
                **{
                    key: _cs(
                        half(min(9.0, max(3.0, band + rng.choice([-0.5, 0.0, 0.0, 0.5])))),
                        rng.uniform(0.66, 0.9),
                        WRITING_EVIDENCE[key],
                    )
                    for key in WRITING_EVIDENCE
                },
            )
            reasons = (
                [f"essay is short ({essay['words']} words) — a band this brief is indicative only"]
                if held else []
            )
            await conn.execute(
                """INSERT INTO writing_results (
                     session_id, created_at, prompt, essay, writing, feedback,
                     held, hold_reasons, rubric_version, grader_model, prompt_version
                   ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (
                    session_id, at + timedelta(minutes=2), essay["prompt"], essay["essay"],
                    Jsonb(result.model_dump()), Jsonb(build_writing_feedback(result)),
                    held, Jsonb(reasons), WRITING_RUBRIC_VERSION, GRADER_MODEL, PROMPT_VERSION,
                ),
            )

        # --- optionally let a REAL account into the demo centre ------------------
        if grant_email:
            email = grant_email.strip().lower()
            cur = await conn.execute(
                "SELECT id FROM principals WHERE lower(email) = %s "
                "AND clerk_user_id NOT LIKE 'demo\\_user\\_%%'",
                (email,),
            )
            row = await cur.fetchone()
            if row:
                await conn.execute(
                    """INSERT INTO memberships (principal_id, tenant_id, role)
                       VALUES (%s, %s, 'manager')
                       ON CONFLICT (principal_id, tenant_id) DO NOTHING""",
                    (str(row["id"]), DEMO_TENANT_ID),
                )
                print(f"Granted manager of the demo centre to {email}.")
            else:
                await conn.execute(
                    """INSERT INTO pending_invites (tenant_id, email, role)
                       VALUES (%s, %s, 'manager')
                       ON CONFLICT (tenant_id, email) WHERE redeemed_at IS NULL
                         DO UPDATE SET role = excluded.role""",
                    (DEMO_TENANT_ID, email),
                )
                print(
                    f"No account with {email} yet — left an open manager invite "
                    "(redeems on first sign-in if the token carries the email claim)."
                )

        print(
            f"Seeded '{DEMO_TENANT_NAME}': {len(STUDENT_NAMES)} students, {len(STAFF)} staff, "
            f"{placements} placements (4 held), 12 practices, 10 writings (held included)."
        )
        print("Pick the demo centre in the web tenant switcher to view it. "
              "Teardown: uv run python scripts/seed_demo.py --teardown")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--teardown", action="store_true", help="remove all demo data and exit")
    parser.add_argument("--grant-email", help="real account email to make a manager of the demo centre")
    args = parser.parse_args()

    # Bring the schema up to date first — the seed touches tables (pending_invites)
    # that only exist after init() has run at least once against this database.
    await storage.init()
    if args.teardown:
        async with storage.connect() as conn:
            await teardown(conn)
        print("Demo centre removed.")
    else:
        await seed(args.grant_email)
    await storage.close()


if __name__ == "__main__":
    asyncio.run(main())
