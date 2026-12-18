/** Audio helpers. All engines in this app speak 16 kHz, mono, 16-bit PCM. */

export const SAMPLE_RATE = 16_000;

export const msToSamples = (ms) => Math.round((ms * SAMPLE_RATE) / 1000);
export const samplesToMs = (n) => Math.round((n * 1000) / SAMPLE_RATE);

/** Little-endian PCM16 bytes -> Int16Array (copies, so the source buffer can be reused). */
export function bytesToInt16(buf) {
  const out = new Int16Array(buf.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2);
  return out;
}

export function int16ToFloat32(int16) {
  const out = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) out[i] = int16[i] / 32768;
  return out;
}

export function int16ToBytes(int16) {
  return Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength);
}

/** Root-mean-square level of a frame, 0..1. */
export function rms(int16) {
  if (!int16.length) return 0;
  let sum = 0;
  for (let i = 0; i < int16.length; i++) {
    const v = int16[i] / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / int16.length);
}

/** Wrap PCM16 samples in a WAV container (for HTTP engines). */
export function encodeWav(int16, sampleRate = SAMPLE_RATE) {
  const dataBytes = int16.length * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, int16ToBytes(int16)]);
}

/**
 * Read a WAV file that is already 16 kHz mono PCM16. Returns null for any
 * other format so callers can fall back to ffmpeg.
 */
export function decodeWav(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let fmt = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data' && fmt) {
      if (fmt.format !== 1 || fmt.channels !== 1 || fmt.sampleRate !== SAMPLE_RATE || fmt.bits !== 16) return null;
      return bytesToInt16(buf.subarray(body, Math.min(body + size, buf.length)));
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/** Collects PCM16 byte chunks of any length into whole samples. */
export class PcmReader {
  #leftover = null;

  /** @param {Buffer} chunk  @returns {Int16Array} */
  push(chunk) {
    let buf = chunk;
    if (this.#leftover) {
      buf = Buffer.concat([this.#leftover, chunk]);
      this.#leftover = null;
    }
    if (buf.length % 2) {
      this.#leftover = buf.subarray(buf.length - 1);
      buf = buf.subarray(0, buf.length - 1);
    }
    return bytesToInt16(buf);
  }
}
