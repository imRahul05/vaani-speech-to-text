import { msToSamples, rms } from './audio.js';

export const FRAME_MS = 30;
const FRAME_SAMPLES = msToSamples(FRAME_MS);

/**
 * Energy-based voice activity detector with an adaptive noise floor.
 *
 * It is deliberately simple (no model to download) and good enough to cut a
 * live microphone stream into utterances at natural pauses. A frame counts as
 * speech when its RMS level is above both the fixed `threshold` and a few
 * times the running noise floor, so it adapts to a noisy room.
 */
export class EnergyVad {
  constructor({ threshold = 0.012, noiseMultiplier = 3 } = {}) {
    this.threshold = threshold;
    this.noiseMultiplier = noiseMultiplier;
    this.noiseFloor = threshold / noiseMultiplier;
    this.pending = new Int16Array(0);
  }

  /**
   * Split incoming samples into fixed 30 ms frames and classify each one.
   * @param {Int16Array} samples
   * @returns {{ samples: Int16Array, speech: boolean, level: number }[]}
   */
  process(samples) {
    let data = samples;
    if (this.pending.length) {
      data = new Int16Array(this.pending.length + samples.length);
      data.set(this.pending);
      data.set(samples, this.pending.length);
    }
    const frames = [];
    let offset = 0;
    for (; offset + FRAME_SAMPLES <= data.length; offset += FRAME_SAMPLES) {
      const frame = data.slice(offset, offset + FRAME_SAMPLES);
      const level = rms(frame);
      const speech = level > Math.max(this.threshold, this.noiseFloor * this.noiseMultiplier);
      if (!speech) {
        // Track the background level slowly so a burst of speech does not move it.
        this.noiseFloor = this.noiseFloor * 0.95 + level * 0.05;
      }
      frames.push({ samples: frame, speech, level });
    }
    this.pending = data.slice(offset);
    return frames;
  }
}
