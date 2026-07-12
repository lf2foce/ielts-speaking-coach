#
# Copyright (c) 2024–2025, Daily
#
# SPDX-License-Identifier: BSD 2-Clause License
#

"""ielts-speaking-bot - Pipecat Voice Agent.

TOTAL Speaking Placement test proctor: a 5-part flow (warm-up + icebreakers +
role-reversal "Surprise me" + pick-a-card + fixed discussion + lucky draw)
built on Pipecat Flows, matching wireframe group "2a" and the Pathways rubric
in docs/TOTAL_Speaking_Marking_Guidelines_Spec_v1.md — NOT the classic 3-part
IELTS format. Runs on a realtime (speech-to-speech) Gemini Live pipeline, and
records the candidate's and proctor's audio as separate WAV files per
session, for the (separate, not-yet-built) dual-grader scoring pipeline.

Question content in ``question_bank.py`` is placeholder — swap it for the
real Senior question bank when it's ready.

Required AI services:
- Gemini_Live (Realtime Speech-to-Speech)

Run the bot using::
    uv run bot.py
"""

import datetime
import io
import os
import random
import wave

import aiofiles
import question_bank as qb
from dotenv import load_dotenv
from loguru import logger
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.flows import FlowManager, NodeConfig
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
    LLMUserAggregatorParams,
)
from pipecat.processors.audio.audio_buffer_processor import AudioBufferProcessor
from pipecat.runner.types import RunnerArguments
from pipecat.runner.utils import create_transport
from pipecat.services.google.gemini_live.llm import GeminiLiveLLMService
from pipecat.transports.base_transport import BaseTransport, TransportParams
from pipecat.workers.runner import WorkerRunner

load_dotenv(override=True)

PROCTOR_ROLE = (
    "You are the voice proctor for a TOTAL Speaking Placement test — a short, "
    "friendly spoken conversation used to place a student into the right "
    "class level. Stay warm but neutral: a friendly, encouraging tone, but "
    "do not praise, correct, or give feedback on the candidate's English "
    "during the test — scoring happens afterwards, separately. Ask one "
    "question at a time and wait for the candidate's full answer before "
    "continuing. Your responses will be spoken aloud, so avoid emojis, "
    "bullet points, or other formatting that can't be spoken."
)


def create_warmup_node() -> NodeConfig:
    """Fixed warm-up questions — doubles as the mic check. Not scored."""
    q1, q2 = qb.WARMUP_QUESTIONS
    return {
        "name": "warmup",
        "role_message": PROCTOR_ROLE,
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f"Start the test. Briefly welcome the candidate, then ask "
                    f'these two fixed warm-up questions one at a time: "{q1}" '
                    f'then "{q2}". This is just a mic check and isn\'t scored '
                    "— once you've heard both answers clearly, tell them "
                    "you can hear them clearly and call move_to_part1."
                ),
            }
        ],
        "functions": [move_to_part1],
        "respond_immediately": True,
    }


def create_part1_node(icebreaker_set: list[str]) -> NodeConfig:
    """Part 1 — icebreakers. One set of 4 questions, scored 0-3."""
    questions = "; ".join(f'"{q}"' for q in icebreaker_set)
    return {
        "name": "part1",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    "This is Part 1 — icebreakers. Ask these 4 questions one "
                    f"at a time, in order: {questions}. Once all 4 have been "
                    "asked and answered, call move_to_part2."
                ),
            }
        ],
        "functions": [move_to_part2],
        "respond_immediately": True,
    }


def create_part2_node(prompt_text: str) -> NodeConfig:
    """Part 2 — "Surprise me" role reversal. Candidate asks the questions. Scored 0-3."""
    return {
        "name": "part2",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f'This is Part 2 — "Surprise me". State this to the '
                    f'candidate as your own claim: "{prompt_text}" Then tell '
                    "them it's their turn: they should ask you 2-3 follow-up "
                    "questions about it, and you answer each briefly and "
                    "in character, staying consistent with the claim. Count "
                    "their questions. Once they've asked 2-3, call "
                    "move_to_part3."
                ),
            }
        ],
        "functions": [move_to_part3],
        "respond_immediately": True,
    }


def create_part3_pick_node() -> NodeConfig:
    """Part 3 — pick a card. Candidate picks one of 4 topic pairs."""
    labels = ", ".join(f'"{label}"' for label in qb.CARD_TOPICS)
    return {
        "name": "part3_pick",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f"This is Part 3 — pick a card. Offer the candidate these "
                    f"4 topic pairs: {labels}. Ask them to pick one. Once "
                    "they pick, call pick_topic with the exact label they "
                    "chose."
                ),
            }
        ],
        "functions": [pick_topic],
        "respond_immediately": True,
    }


def create_part3_speak_node(topic_prompt: str) -> NodeConfig:
    """Part 3 — the candidate speaks about their picked topic. Scored 0-3."""
    return {
        "name": "part3_speak",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f'Tell the candidate their prep time is up and ask: '
                    f'"{topic_prompt}" Let them speak for up to about a '
                    "minute without interrupting. Once they've finished, "
                    "call move_to_part4."
                ),
            }
        ],
        "functions": [move_to_part4],
        "respond_immediately": True,
    }


def create_part4_node() -> NodeConfig:
    """Part 4 — fixed discussion topic. Ask 2 of 3 questions. Scored 0-3."""
    topic = qb.DISCUSSION_TOPIC
    questions = random.sample(topic["questions"], 2)
    q1, q2 = questions
    return {
        "name": "part4",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f'This is Part 4 — a discussion about "{topic["label"]}". '
                    f'Ask these 2 questions one at a time: "{q1}" then '
                    f'"{q2}". Once both are asked and answered, call '
                    "move_to_part5."
                ),
            }
        ],
        "functions": [move_to_part5],
        "respond_immediately": True,
    }


def create_part5_node(card: dict) -> NodeConfig:
    """Part 5 — lucky draw. Random card from an 8-card deck. Scored 0-3."""
    bullets = "; ".join(card["bullets"])
    return {
        "name": "part5",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f'This is Part 5 — the last part, a lucky draw. Tell the '
                    f'candidate you\'ve drawn this card: "{card["label"]}". '
                    f"They should speak for up to 2 minutes covering: "
                    f"{bullets}. Once they've finished, call end_test."
                ),
            }
        ],
        "functions": [end_test],
        "respond_immediately": True,
    }


def create_closing_node() -> NodeConfig:
    """Final node: thank the candidate and end the call."""
    return {
        "name": "closing",
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    "Thank the candidate, tell them the speaking placement "
                    "test is now complete, mention that a report will be "
                    "sent to them, and wish them well. Keep it brief."
                ),
            }
        ],
        "functions": [],
        "post_actions": [{"type": "end_conversation"}],
        "respond_immediately": True,
    }


async def move_to_part1(flow_manager: FlowManager) -> tuple[dict, NodeConfig]:
    """Move from the warm-up to Part 1 once both warm-up questions have been answered clearly."""
    index = random.randrange(len(qb.ICEBREAKER_SETS))
    icebreaker_set = qb.ICEBREAKER_SETS[index]
    flow_manager.state["icebreaker_set_index"] = index
    return {"status": "warmup_complete"}, create_part1_node(icebreaker_set)


async def move_to_part2(flow_manager: FlowManager) -> tuple[dict, NodeConfig]:
    """Move from Part 1 to Part 2 once all 4 icebreaker questions have been asked and answered."""
    prompt_text = random.choice(qb.SURPRISE_ME_PROMPTS)
    flow_manager.state["surprise_me_prompt"] = prompt_text
    return {"status": "part1_complete"}, create_part2_node(prompt_text)


async def move_to_part3(flow_manager: FlowManager) -> tuple[dict, NodeConfig]:
    """Move from Part 2 to Part 3 once the candidate has asked 2-3 follow-up questions."""
    return {"status": "part2_complete"}, create_part3_pick_node()


async def pick_topic(flow_manager: FlowManager, topic_label: str) -> tuple[dict, NodeConfig]:
    """Log which topic pair the candidate picked, then move on to their prepared talk.

    Args:
        topic_label: The exact label of the topic pair the candidate picked —
            one of "Summer vs. Winter", "Home vs. Going Out",
            "Games vs. Social Media", "E-Sports vs. Real Sports".
    """
    topic_prompt = qb.CARD_TOPICS.get(topic_label)
    if topic_prompt is None:
        # Candidate's pick didn't match a known label closely enough — fall
        # back to the first card rather than erroring out mid-test.
        topic_label, topic_prompt = next(iter(qb.CARD_TOPICS.items()))
    flow_manager.state["picked_topic"] = topic_label
    return {"status": "topic_picked", "topic": topic_label}, create_part3_speak_node(topic_prompt)


async def move_to_part4(flow_manager: FlowManager) -> tuple[dict, NodeConfig]:
    """Move from Part 3 to Part 4 once the candidate has finished their 1-minute talk."""
    return {"status": "part3_complete"}, create_part4_node()


async def move_to_part5(flow_manager: FlowManager) -> tuple[dict, NodeConfig]:
    """Move from Part 4 to Part 5 once both discussion questions have been asked and answered."""
    card = random.choice(qb.LUCKY_DRAW_CARDS)
    flow_manager.state["lucky_draw_card"] = card["label"]
    return {"status": "part4_complete"}, create_part5_node(card)


async def end_test(flow_manager: FlowManager) -> tuple[dict, NodeConfig]:
    """End the test once the candidate has finished their Part 5 lucky-draw talk."""
    return {"status": "part5_complete"}, create_closing_node()


async def save_audio_file(audio: bytes, filename: str, sample_rate: int, num_channels: int):
    """Save audio data to a WAV file."""
    if len(audio) == 0:
        return
    with io.BytesIO() as buffer:
        with wave.open(buffer, "wb") as wf:
            wf.setsampwidth(2)
            wf.setnchannels(num_channels)
            wf.setframerate(sample_rate)
            wf.writeframes(audio)
        async with aiofiles.open(filename, "wb") as file:
            await file.write(buffer.getvalue())
    logger.info(f"Audio saved to {filename}")


async def run_bot(transport: BaseTransport, runner_args: RunnerArguments) -> None:
    """Run the voice bot for this session.

    Args:
        transport: The transport for this session, built by ``create_transport``
            (or by hand for the dial-out/SIP production flows).
        runner_args: Runner session arguments. Carries the request ``body``
            (e.g. dial-out settings, SIP call details) and ``session_id``; the
            standard web/telephony pipelines don't need it.
    """
    logger.info("Starting bot")

    session_id = runner_args.session_id or datetime.datetime.now().strftime("%Y%m%d_%H%M%S")

    # Realtime LLM service (handles STT, LLM, and TTS internally)
    llm = GeminiLiveLLMService(
        api_key=os.getenv("GOOGLE_API_KEY"),
        settings=GeminiLiveLLMService.Settings(
            model=os.getenv("GOOGLE_MODEL"),
            voice=os.getenv("GOOGLE_VOICE_ID"),
        ),
    )

    context = LLMContext()
    context_aggregator_pair = LLMContextAggregatorPair(
        context,
        user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer()),
        realtime_service_mode=True,
    )
    user_aggregator, assistant_aggregator = context_aggregator_pair

    # Audio recording, started automatically when the pipeline starts. Separate
    # candidate/proctor tracks (on_track_audio_data) are what scoring needs;
    # the merged track (on_audio_data) is kept too, for quick human playback.
    audio_buffer = AudioBufferProcessor(auto_start_recording=True)

    # Pipeline - assembled from reusable components
    pipeline = Pipeline(
        [
            transport.input(),
            user_aggregator,
            llm,
            transport.output(),
            audio_buffer,
            assistant_aggregator,
        ]
    )

    worker = PipelineWorker(
        pipeline,
        params=PipelineParams(
            enable_metrics=True,
            enable_usage_metrics=True,
        ),
        observers=[],
    )

    flow_manager = FlowManager(
        llm=llm,
        context_aggregator=context_aggregator_pair,
        worker=worker,
        transport=transport,
    )

    @worker.rtvi.event_handler("on_client_ready")
    async def on_client_ready(rtvi):
        await flow_manager.initialize(create_warmup_node())

    @transport.event_handler("on_client_connected")
    async def on_client_connected(transport, client):
        logger.info(f"Client connected: session {session_id}")

    @transport.event_handler("on_client_disconnected")
    async def on_client_disconnected(transport, client):
        logger.info(f"Client disconnected: session {session_id}")
        await worker.cancel()

    @audio_buffer.event_handler("on_audio_data")
    async def on_audio_data(buffer, audio, sample_rate, num_channels):
        os.makedirs(f"recordings/{session_id}", exist_ok=True)
        await save_audio_file(
            audio, f"recordings/{session_id}/merged.wav", sample_rate, num_channels
        )

    @audio_buffer.event_handler("on_track_audio_data")
    async def on_track_audio_data(buffer, user_audio, bot_audio, sample_rate, num_channels):
        os.makedirs(f"recordings/{session_id}", exist_ok=True)
        await save_audio_file(user_audio, f"recordings/{session_id}/candidate.wav", sample_rate, 1)
        await save_audio_file(bot_audio, f"recordings/{session_id}/proctor.wav", sample_rate, 1)

    runner = WorkerRunner(handle_sigint=False)

    await runner.add_workers(worker)
    await runner.run()


async def bot(runner_args: RunnerArguments):
    """Main bot entry point."""
    transport_params = {
        "webrtc": lambda: TransportParams(
            audio_in_enabled=True,
            audio_out_enabled=True,
        ),
    }

    transport = await create_transport(runner_args, transport_params)

    await run_bot(transport, runner_args)


if __name__ == "__main__":
    from pipecat.runner.run import main

    main()
