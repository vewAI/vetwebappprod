/**
 * AudioWorklet processor for microphone capture.
 * Receives Float32 audio at the device's native sample rate,
 * downsamples to 16 kHz, and converts to Int16 PCM.
 *
 * Placed in public/ so Next.js serves it as a static file.
 * Loaded via: audioWorklet.addModule("/mic-processor.js")
 *
 * IMPORTANT: This file is served to the browser as-is and parsed as
 * plain JavaScript. Do NOT use TypeScript syntax (e.g. `private` class
 * fields or type annotations) — it will throw a SyntaxError in the
 * AudioWorklet module and the mic will silently fail.
 *
 * PERFORMANCE: Chunks are accumulated to ~100ms (1,600 samples at 16 kHz)
 * before posting. This reduces WebSocket messages from ~375/sec to ~10/sec,
 * cutting Base64 overhead and network chatter dramatically.
 */
class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // sampleRate is the AudioContext sample rate (device native)
    this.targetRate = 16000;
    this.resampleRatio = sampleRate / this.targetRate;
    // Buffer enough samples for one output frame at target rate
    this.buffer = new Float32Array(Math.ceil(128 * this.resampleRatio) + 1);
    this.bufferPos = 0;

    // Accumulator: collect downsampled Int16 samples until we have ~100ms
    // worth (1,600 samples at 16 kHz = 3,200 bytes per chunk).
    this.TARGET_SAMPLES = 1600;
    this.accumulator = new Int16Array(this.TARGET_SAMPLES + 256); // small headroom
    this.accumulatorPos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0]; // mono
    const inputLen = channel.length;

    // Collect input samples into buffer
    for (let i = 0; i < inputLen; i++) {
      if (this.bufferPos >= this.buffer.length) {
        // Flush and downsample into the accumulator
        this.flushAndDownsample();
        this.bufferPos = 0;
      }
      this.buffer[this.bufferPos++] = channel[i];
    }

    return true;
  }

  flushAndDownsample() {
    const outputLen = Math.floor((this.bufferPos - 1) / this.resampleRatio) + 1;

    for (let i = 0; i < outputLen; i++) {
      const srcIdx = Math.floor(i * this.resampleRatio);
      const srcIdxNext = Math.min(srcIdx + 1, this.bufferPos - 1);
      const frac = i * this.resampleRatio - srcIdx;

      // Linear interpolation
      const sample = this.buffer[srcIdx] * (1 - frac) + this.buffer[srcIdxNext] * frac;

      // Clamp and convert to int16
      const s = Math.max(-1, Math.min(1, sample));
      this.accumulator[this.accumulatorPos++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    // Post the chunk only when accumulator reaches the target (~100ms)
    if (this.accumulatorPos >= this.TARGET_SAMPLES) {
      const chunk = new Int16Array(this.accumulatorPos);
      chunk.set(this.accumulator.subarray(0, this.accumulatorPos));
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
      // Reset accumulator (re-allocate since the buffer was transferred)
      this.accumulator = new Int16Array(this.TARGET_SAMPLES + 256);
      this.accumulatorPos = 0;
    }
  }
}

registerProcessor("mic-processor", MicProcessor);
