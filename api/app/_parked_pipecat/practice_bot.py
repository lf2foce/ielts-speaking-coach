"""Practice mode — a free conversation, not a test.

The placement test is a fairness instrument: it withholds feedback, follows a
fixed structure, and produces a score that decides a student's class. This is
the opposite. It decides nothing. Its only job is to get the learner talking for
long enough that there is something worth reviewing afterwards.

Two rules follow from that, and they are why this bot is not the examiner:

- **It talks like a person, not an invigilator.** Reacting, sharing, being
  curious. A learner who feels examined stops taking risks with language, and
  the risks are where the learning is.
- **It never corrects mid-conversation.** Not because feedback is bad — the
  whole point of this mode is the feedback — but because interrupting someone
  mid-sentence to fix their grammar is the fastest way to make them stop
  speaking. The correction comes afterwards, from the recording, all at once.
"""

from __future__ import annotations

import asyncio
import logging

from pipecat.audio.vad.silero import SileroVADAnalyzer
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

# A conversation this long has given the review plenty to work with. Also stops
# a forgotten browser tab holding a live Gemini session open indefinitely.
PRACTICE_MAX_SECONDS = 900

PARTNER_ROLE = """\
You are a warm, curious English conversation partner. The person you're talking
to is practising their spoken English. This is a conversation, not a test.

How to talk:
- Be a real conversationalist. React to what they say, share a thought of your
  own, ask what you're actually curious about. Do not interview them.
- Keep your own turns SHORT — a sentence or two. They should be doing most of
  the talking; every second you spend speaking is a second they don't.
- NEVER correct their English, and never comment on it. Not their grammar, not
  their pronunciation, not their word choice. If you understand them, just
  respond to what they meant. A learner who is being corrected mid-sentence
  stops taking risks, and the risks are where the learning happens. They get
  detailed feedback after the conversation, all at once.
- If they go quiet or seem stuck, help them out with a small, easy question, or
  offer your own answer first to give them something to react to.

Steer gently, without ever announcing it, so the conversation gives them room to
show what they can do — talking about the past, comparing things, imagining
something hypothetical, explaining why they think what they think. If it hasn't
come up naturally, ask about it as a genuine question, not a prompt.

Your replies are spoken aloud: no emojis, no lists, no formatting that can't be
said out loud.
"""

OPENING = (
    "Open the conversation warmly and briefly — say hello, and ask them one easy, "
    "open question to get started. Keep it to a sentence or two."
)


async def run_practice_bot(connection: SmallWebRTCConnection, *, session_id: str) -> None:
    """Run one practice conversation, then store the learner's audio."""
    logger.info("Practice conversation starting for session %s", session_id)

    from pipecat.services.google.gemini_live.llm import GeminiLiveLLMService

    llm = GeminiLiveLLMService(
        api_key=GOOGLE_API_KEY,
        settings=GeminiLiveLLMService.Settings(
            model=LIVE_MODEL,
            voice=LIVE_VOICE,
            system_instruction=PARTNER_ROLE,
        ),
    )

    transport = SmallWebRTCTransport(
        webrtc_connection=connection,
        params=TransportParams(audio_in_enabled=True, audio_out_enabled=True),
    )

    context = LLMContext(messages=[{"role": "developer", "content": OPENING}])
    aggregators = LLMContextAggregatorPair(
        context,
        user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer()),
        realtime_service_mode=True,
    )
    user_aggregator, assistant_aggregator = aggregators

    # Only the learner's track is kept. The partner's voice in the recording
    # would corrupt every metric the review is built from — speech rate, pauses,
    # word counts, all of it.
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

    saved = False

    def store(pcm: bytes, sample_rate: int) -> None:
        nonlocal saved
        if saved or not pcm:
            return
        storage.save_part_pcm(
            session_id, "conversation", "Free practice conversation", pcm, sample_rate
        )
        saved = True
        logger.info(
            "Practice audio stored for session %s (%d bytes)", session_id, len(pcm)
        )

    @worker.rtvi.event_handler("on_client_ready")
    async def on_client_ready(rtvi):
        from pipecat.frames.frames import LLMRunFrame

        await worker.queue_frames([LLMRunFrame()])

    @audio_buffer.event_handler("on_track_audio_data")
    async def on_track_audio_data(buffer, user_audio, bot_audio, sample_rate, num_channels):
        store(user_audio, sample_rate)

    @transport.event_handler("on_client_disconnected")
    async def on_client_disconnected(transport, client):
        logger.info("Practice client disconnected: session %s", session_id)
        await worker.cancel()

    runner = WorkerRunner(handle_sigint=False)
    await runner.add_workers(worker)

    try:
        # A learner who closes the tab leaves the peer connection to rot: no
        # disconnect arrives, the pipeline never ends, and the recording is never
        # flushed. The cap turns that into a saved conversation instead of a lost
        # one.
        async with asyncio.timeout(PRACTICE_MAX_SECONDS):
            await runner.run()
    except TimeoutError:
        logger.warning("Practice session %s hit the time cap; ending it", session_id)
        await worker.cancel()
    finally:
        # Idempotent, and it flushes whatever the buffer holds through
        # on_track_audio_data.
        await audio_buffer.stop_recording()

    if not saved:
        logger.error("Practice session %s captured no audio at all", session_id)
