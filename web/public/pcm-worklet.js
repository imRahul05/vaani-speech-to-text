/**
 * AudioWorklet that turns the microphone (usually 44.1/48 kHz float) into
 * 16 kHz mono 16-bit PCM and posts ~100 ms chunks to the main thread.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000; // `sampleRate` is the AudioContext rate
    this.position = 0; // fractional read position into the input stream
    this.chunk = new Int16Array(1600); // 100 ms at 16 kHz
    this.filled = 0;
    this.sum = 0;
    this.count = 0;
    // On "flush", post the partly filled chunk and then "flushed", so the main
    // thread can send the very last words before it stops the recording.
    this.port.onmessage = (e) => {
      if (e.data !== 'flush') return;
      if (this.filled > 0) {
        const rest = this.chunk.slice(0, this.filled);
        this.port.postMessage(rest.buffer, [rest.buffer]);
        this.filled = 0;
      }
      this.port.postMessage('flushed');
    };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    // Average the input samples that fall into each output sample (a cheap
    // low-pass + decimate), so speech stays clean at 16 kHz.
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i];
      this.count++;
      this.position += 1;
      if (this.position >= this.ratio) {
        this.position -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = 0;
        this.count = 0;
        this.chunk[this.filled++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        if (this.filled === this.chunk.length) {
          this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
          this.chunk = new Int16Array(1600);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
