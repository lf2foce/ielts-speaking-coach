"""Part 2 — "Surprise me": the one part of the test that is a conversation.

Every other part is a recording: a question is read out, the candidate answers,
the audio is stored. Part 2 inverts that — the candidate has to *ask the
examiner* two or three follow-up questions about a claim, and something has to
answer them. Canned replies can't: you cannot predict what a candidate will ask.

So this part runs a live Gemini Live (speech-to-speech) examiner over WebRTC,
while `AudioBufferProcessor` captures the candidate's own track and writes it
into the session as `part_2` — the same evidence the other parts produce, so the
graders see it in exactly the same shape.

The examiner answers in character and stays out of the way. It is not judging
anything: scoring happens afterwards, from the recording, like every other part.
"""

from __future__ import annotations

import asyncio
import logging

from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.flows import FlowManager, NodeConfig
from pipecat.frames.frames import EndWorkerFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
    LLMUserAggregatorParams,
)
from pipecat.processors.audio.audio_buffer_processor import AudioBufferProcessor
from pipecat.transports.base_transport import TransportParams
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.transport import SmallWebRTCTransport
from pipecat.workers.runner import WorkerRunner

from app.config import GOOGLE_API_KEY, LIVE_MODEL, LIVE_VOICE
from app.services import storage

logger = logging.getLogger(__name__)

MIN_QUESTIONS = 2
MAX_QUESTIONS = 3

# Hard ceiling on the call. Part 2 is two or three questions — a minute or two.
PART2_MAX_SECONDS = 300

EXAMINER_ROLE = """\
You are the examiner in a spoken English placement test, in the part where the
roles are reversed: the CANDIDATE asks YOU the questions.

You will state one claim about yourself. The candidate then asks you two or
three follow-up questions about it. Your job:

- Answer each question briefly and in character, staying consistent with the
  claim and with everything you have already said. Invent plausible detail; keep
  it light.
- Do NOT interview the candidate. Do not ask them questions back beyond a short
  natural acknowledgement. This part exists to hear THEM form questions.
- Do NOT comment on, correct, or praise their English. Scoring happens later,
  separately, and a candidate who feels judged mid-test stops taking risks.
- If they stall, encourage them to ask you anything they're curious about — but
  do not supply the question for them. The question is the thing being assessed.

Your replies are spoken aloud: no emojis, no lists, no formatting that cannot
be said out loud. Keep them to a sentence or two.
"""


def _create_conversation_node(claim: str) -> NodeConfig:
    return {
        "name": "surprise_me",
        "role_message": EXAMINER_ROLE,
        "task_messages": [
            {
                "role": "developer",
                "content": (
                    f'Open by stating this claim about yourself, in your own words: "{claim}" '
                    f"Then invite the candidate to ask you about it. Count their questions. "
                    f"Once they have asked {MIN_QUESTIONS} to {MAX_QUESTIONS} questions and you "
                    f"have answered, thank them and call end_part_2."
                ),
            }
        ],
        "functions": [end_part_2],
        "respond_immediately": True,
    }


async def end_part_2(flow_manager: FlowManager) -> tuple[dict, NodeConfig | None]:
    """End Part 2 once the candidate has asked and heard answers to 2-3 questions."""
    # EndWorkerFrame, not EndTaskFrame: the latter is deprecated, and this one
    # ends the pipeline *gracefully* — queued frames flush first, so the examiner
    # finishes its closing sentence instead of being cut off mid-word.
    await flow_manager.worker.queue_frames([EndWorkerFrame()])
    return {"status": "part_2_complete"}, None


async def run_part2_bot(
    connection: SmallWebRTCConnection, *, session_id: str, claim: str
) -> None:
    """Run one candidate's Part 2 conversation, then store their audio."""
    logger.info("Part 2 starting for session %s", session_id)

    from pipecat.services.google.gemini_live.llm import GeminiLiveLLMService

    llm = GeminiLiveLLMService(
        api_key=GOOGLE_API_KEY,
        settings=GeminiLiveLLMService.Settings(model=LIVE_MODEL, voice=LIVE_VOICE),
    )

    transport = SmallWebRTCTransport(
        webrtc_connection=connection,
        params=TransportParams(audio_in_enabled=True, audio_out_enabled=True),
    )

    context = LLMContext()
    aggregators = LLMContextAggregatorPair(
        context,
        user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer()),
        realtime_service_mode=True,
    )
    user_aggregator, assistant_aggregator = aggregators

    # Captures both tracks separately. Only the candidate's is kept: the
    # examiner's voice in the evidence would corrupt every metric computed from
    # it — speech rate, pauses, filler ratio, all of it.
    audio_buffer = AudioBufferProcessor(auto_start_recording=True)

    worker = PipelineWorker(
        Pipeline(
            [
                transport.input(),
                user_aggregator,
                llm,
                transport.output(),
                audio_buffer,
                assistant_aggregator,
            ]
        ),
        params=PipelineParams(enable_metrics=True),
    )

    flow_manager = FlowManager(
        llm=llm, context_aggregator=aggregators, worker=worker, transport=transport
    )

    saved = False

    def store(pcm: bytes, sample_rate: int) -> None:
        nonlocal saved
        if saved or not pcm:
            return
        storage.save_part_pcm(
            session_id,
            "part_2",
            f"Surprise me — the candidate asks the examiner about: {claim}",
            pcm,
            sample_rate,
        )
        saved = True
        logger.info("Part 2 audio stored for session %s (%d bytes)", session_id, len(pcm))

    @worker.rtvi.event_handler("on_client_ready")
    async def on_client_ready(rtvi):
        await flow_manager.initialize(_create_conversation_node(claim))

    @audio_buffer.event_handler("on_track_audio_data")
    async def on_track_audio_data(buffer, user_audio, bot_audio, sample_rate, num_channels):
        # The normal path: the pipeline ended, the buffer flushed, and the
        # candidate's track is handed over. Only their track — the examiner's
        # voice in the evidence would corrupt every metric computed from it.
        store(user_audio, sample_rate)

    @transport.event_handler("on_client_disconnected")
    async def on_client_disconnected(transport, client):
        logger.info("Part 2 client disconnected: session %s", session_id)
        await worker.cancel()

    runner = WorkerRunner(handle_sigint=False)
    await runner.add_workers(worker)

    try:
        # A candidate who closes the tab mid-call leaves the peer connection to
        # rot: no disconnect event arrives, the pipeline never ends, and the
        # recording is never flushed. The cap turns that into a saved part
        # instead of a lost one. Part 2 runs a minute or two; this is far above
        # any honest length.
        async with asyncio.timeout(PART2_MAX_SECONDS):
            await runner.run()
    except TimeoutError:
        logger.warning("Part 2 for session %s hit the time cap; ending it", session_id)
        await worker.cancel()
    finally:
        # Idempotent, and it flushes whatever the buffer holds through
        # on_track_audio_data. Safe to call even when the pipeline already
        # stopped the recording on its way out.
        await audio_buffer.stop_recording()

    if not saved:
        logger.error("Part 2 captured no candidate audio at all for session %s", session_id)
