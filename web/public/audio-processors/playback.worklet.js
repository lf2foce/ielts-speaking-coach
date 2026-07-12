/**
 * Audio Playback Worklet Processor for playing PCM audio
 */

class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.audioQueue = [];
    this.currentChunk = null;
    this.currentOffset = 0;
    this.queuedSamples = 0;
    this.minQueuedSamples = Math.round(sampleRate * 0.1);
    this.isPrimed = false;
    this.interruptFadeSamples = Math.max(1, Math.round(sampleRate * 0.015));
    this.fadeSamplesRemaining = 0;

    this.port.onmessage = (event) => {
      if (event.data === "interrupt") {
        this.audioQueue = [];
        this.queuedSamples = this.currentChunk
          ? Math.max(0, this.currentChunk.length - this.currentOffset)
          : 0;
        this.fadeSamplesRemaining = this.currentChunk ? this.interruptFadeSamples : 0;
      } else if (event.data?.type === "audio" && event.data.data instanceof ArrayBuffer) {
        const chunk = new Int16Array(event.data.data);
        if (chunk.length > 0) {
          this.audioQueue.push(chunk);
          this.queuedSamples += chunk.length;
        }
      } else if (event.data instanceof Float32Array) {
        const chunk = new Int16Array(event.data.length);
        for (let i = 0; i < event.data.length; i++) {
          const sample = Math.max(-1, Math.min(1, event.data[i]));
          chunk[i] = sample * 0x7fff;
        }
        this.audioQueue.push(chunk);
        this.queuedSamples += chunk.length;
      }
    };
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    if (output.length === 0) return true;

    const channel = output[0];
    channel.fill(0);

    if (!this.isPrimed) {
      if (this.queuedSamples < this.minQueuedSamples && !this.currentChunk) {
        return true;
      }
      this.isPrimed = true;
    }

    let outputIndex = 0;

    while (outputIndex < channel.length) {
      if (!this.currentChunk) {
        if (this.audioQueue.length === 0) {
          this.isPrimed = false;
          break;
        }
        this.currentChunk = this.audioQueue.shift();
        this.currentOffset = 0;
      }

      while (outputIndex < channel.length && this.currentChunk && this.currentOffset < this.currentChunk.length) {
        let sample = this.currentChunk[this.currentOffset++] / 32768;
        this.queuedSamples = Math.max(0, this.queuedSamples - 1);

        if (this.fadeSamplesRemaining > 0) {
          sample *= this.fadeSamplesRemaining / this.interruptFadeSamples;
          this.fadeSamplesRemaining -= 1;
          if (this.fadeSamplesRemaining === 0) {
            this.currentChunk = null;
            this.currentOffset = 0;
            this.isPrimed = false;
            break;
          }
        }

        channel[outputIndex++] = sample;
      }

      if (this.currentChunk && this.currentOffset >= this.currentChunk.length) {
        this.currentChunk = null;
        this.currentOffset = 0;
      }
    }

    return true;
  }
}

registerProcessor("pcm-processor", PCMProcessor);
