import { EnergyVad, FRAME_MS } from './vad.js';
import { PcmReader, msToSamples, samplesToMs, int16ToFloat32 } from './audio.js';

const FRAME_SAMPLES_PAD = msToSamples(FRAME_MS);

const PROMPT_CONTEXT_CHARS = 160;

/** Number of leading words two hypotheses agree on (case and punctuation ignored). */
export function commonWordPrefix(a, b) {
  const norm = (w) => w.toLowerCase().replace(/[.,!?।;:"'()]/g, '');
  let i = 0;
  while (i < a.length && i < b.length && norm(a[i]) === norm(b[i])) i++;
  return i;
}

/**
 * The final pass (beam search) is usually better than the live guesses, but on
 * code-mixed speech it sometimes drops a whole clause (often the Hindi part).
 * If the final has clearly fewer words than the last live guess, keep the guess.
 */
export function pickFinalText(finalText, lastPartial) {
  if (!lastPartial) return finalText;
  const f = finalText ? finalText.split(/\s+/).length : 0;
  const p = lastPartial.split(/\s+/).length;
  return p >= 3 && f < p * 0.6 ? lastPartial : finalText;
}

/**
 * Turns a batch speech engine (one that transcribes a finished clip, such as
 * Whisper) into a live session:
 *
 *  - an energy VAD cuts the stream into utterances at natural pauses;
 *  - while someone is speaking, the utterance so far is re-transcribed every
 *    `partialIntervalMs` of audio and sent as a *partial*. Words that two
 *    consecutive partials agree on are marked stable (the "local agreement"
 *    idea from whisper_streaming), so the UI can show them as settled while
 *    the last few words are still being guessed;
 *  - at the pause (or at `maxSegmentMs`, cut at the quietest moment) the whole
 *    utterance is transcribed with full context and sent as a *final*;
 *  - every request carries a prompt: a style hint for the language plus the
 *    end of what was already said, which keeps names and the Hinglish writing
 *    style consistent from one utterance to the next.
 *
 * Engine calls run one at a time and finals stay in order. A partial is
 * skipped while the engine is busy, so a slow machine shows fewer partials
 * rather than falling behind.
 */
export class ChunkedSession {
  /**
   * @param {{ transcribe(audio: Float32Array, opts: { language: string, partial: boolean, prompt?: string }): Promise<{ text: string, language?: string }> }} engine
   * @param {object} opts
   */
  constructor(engine, opts) {
    this.engine = engine;
    this.language = opts.language;
    this.onPartial = opts.onPartial ?? (() => {});
    this.onFinal = opts.onFinal ?? (() => {});
    this.onError = opts.onError ?? ((err) => console.error(err));
    this.stylePrompt = opts.prompts?.[this.language] ?? '';
    const c = opts.chunking ?? {};
    this.partialIntervalMs = c.partialIntervalMs ?? 500;
    this.silenceFrames = Math.ceil((c.silenceMs ?? 800) / FRAME_MS);
    this.maxSegmentSamples = msToSamples(c.maxSegmentMs ?? 20000);
    this.minSpeechFrames = Math.ceil((c.minSpeechMs ?? 250) / FRAME_MS);
    this.prerollFrames = Math.ceil((c.prerollMs ?? 300) / FRAME_MS);

    this.reader = new PcmReader();
    this.vad = new EnergyVad({ threshold: c.threshold ?? 0.01 });
    this.processedSamples = 0; // stream position, for timestamps
    this.preroll = [];
    this.segment = null;
    this.nextSegmentId = 0;
    this.history = ''; // text of the finals so far, for the prompt
    this.queue = Promise.resolve();
    this.busy = false;
    this.closed = false;
    this.livePartial = null; // { segId, text, stableWords } currently on screen
  }

  /** @param {Buffer} chunk PCM16 LE mono 16 kHz */
  write(chunk) {
    if (this.closed) return;
    for (const frame of this.vad.process(this.reader.push(chunk))) this.#onFrame(frame);
  }

  /** Flush the utterance in progress and wait for every pending result. */
  async end() {
    if (!this.closed) {
      // The VAD holds back up to 30 ms that do not fill a frame; pad and keep it.
      const pending = this.vad.pending.length;
      if (pending) for (const frame of this.vad.process(new Int16Array(FRAME_SAMPLES_PAD - pending))) this.#onFrame(frame);
      this.closed = true;
      if (this.segment) this.#finalize(this.segment.frames.length);
    }
    await this.queue;
  }

  #prompt() {
    const recent = this.history.slice(-PROMPT_CONTEXT_CHARS);
    return [this.stylePrompt, recent].filter(Boolean).join(' ').trim();
  }

  #startSegment(startSample, frames) {
    this.segment = {
      id: this.nextSegmentId++,
      frames: [],
      samples: 0,
      speechFrames: 0,
      silenceRun: 0,
      startSample,
      lastPartialSample: 0,
      lastWords: [],
      lastText: '',
      hadPartial: false,
    };
    for (const f of frames) this.#append(f);
  }

  #onFrame(frame) {
    const frameStart = this.processedSamples;
    this.processedSamples += frame.samples.length;

    if (!this.segment) {
      if (!frame.speech) {
        this.preroll.push(frame);
        if (this.preroll.length > this.prerollFrames) this.preroll.shift();
        return;
      }
      const lead = this.preroll;
      this.preroll = [];
      this.#startSegment(frameStart - lead.reduce((n, f) => n + f.samples.length, 0), lead);
    }

    const seg = this.segment;
    this.#append(frame);
    if (frame.speech) {
      seg.speechFrames++;
      seg.silenceRun = 0;
    } else {
      seg.silenceRun++;
    }

    if (seg.silenceRun >= this.silenceFrames) {
      // Keep ~400 ms of the pause: soft Hindi word endings (है, था, गया) sit
      // below the speech threshold and would otherwise be clipped.
      this.#finalize(seg.frames.length - Math.max(0, seg.silenceRun - 13));
    } else if (seg.samples >= this.maxSegmentSamples) {
      this.#cutLongSegment();
    } else if (
      frame.speech &&
      seg.speechFrames >= this.minSpeechFrames &&
      samplesToMs(seg.samples - seg.lastPartialSample) >= this.partialIntervalMs
    ) {
      seg.lastPartialSample = seg.samples;
      this.#partial(seg);
    }
  }

  #append(frame) {
    this.segment.frames.push(frame);
    this.segment.samples += frame.samples.length;
  }

  /**
   * A very long utterance has to be cut before the speaker pauses. Cut at the
   * quietest frame of the last 1.5 s so we do not split a word, and carry the
   * rest over into the next segment.
   */
  #cutLongSegment() {
    const seg = this.segment;
    const look = Math.min(seg.frames.length - 1, Math.ceil(1500 / FRAME_MS));
    let cut = seg.frames.length;
    let quietest = Infinity;
    for (let i = seg.frames.length - look; i < seg.frames.length; i++) {
      if (seg.frames[i].level <= quietest) {
        quietest = seg.frames[i].level;
        cut = i + 1;
      }
    }
    const carry = seg.frames.slice(cut);
    const carryStart = seg.startSample + seg.frames.slice(0, cut).reduce((n, f) => n + f.samples.length, 0);
    this.#finalize(cut);
    if (carry.length) {
      this.#startSegment(carryStart, carry);
      this.segment.speechFrames = carry.filter((f) => f.speech).length;
    }
  }

  #pcm(frames) {
    const out = new Int16Array(frames.reduce((n, f) => n + f.samples.length, 0));
    let o = 0;
    for (const f of frames) {
      out.set(f.samples, o);
      o += f.samples.length;
    }
    return out;
  }

  #partial(seg) {
    if (this.busy || !this.partialIntervalMs) return;
    const audio = int16ToFloat32(this.#pcm(seg.frames));
    const prompt = this.#prompt();
    this.busy = true;
    this.queue = this.queue
      .then(async () => {
        const { text } = await this.engine.transcribe(audio, { language: this.language, partial: true, prompt, stylePrompt: this.stylePrompt });
        const clean = text.trim();
        // Drop the partial if its utterance was finalized meanwhile.
        if (this.segment?.id !== seg.id || !clean) return;
        const words = clean.split(/\s+/);
        const stableWords = commonWordPrefix(seg.lastWords, words);
        seg.lastWords = words;
        seg.lastText = clean;
        seg.hadPartial = true;
        this.livePartial = { segId: seg.id, text: clean, stableWords };
        this.onPartial({ text: clean, stableWords });
      })
      .catch((err) => this.onError(err))
      .finally(() => {
        this.busy = false;
      });
  }

  /** Send frames [0, keepFrames) of the current segment for a final transcription. */
  #finalize(keepFrames) {
    const seg = this.segment;
    this.segment = null;
    if (seg.speechFrames < this.minSpeechFrames) return; // a click or a cough
    const pcm = this.#pcm(seg.frames.slice(0, keepFrames));
    const audio = int16ToFloat32(pcm);
    const startMs = samplesToMs(Math.max(0, seg.startSample));
    const endMs = startMs + samplesToMs(pcm.length);
    this.queue = this.queue
      .then(async () => {
        // Built here, not earlier, so it includes the final just before this one.
        const prompt = this.#prompt();
        const result = await this.engine.transcribe(audio, { language: this.language, partial: false, prompt, stylePrompt: this.stylePrompt });
        const text = pickFinalText(result.text.trim(), seg.lastText);
        if (!text) {
          // Nothing usable: clear the live words so they do not linger on screen.
          if (seg.hadPartial) this.#clearPartial(seg);
          return;
        }
        this.history = `${this.history} ${text}`.trim();
        this.onFinal({ text, startMs, endMs, language: result.language ?? this.language });
        this.#restoreNewerPartial(seg);
      })
      .catch((err) => {
        if (seg.hadPartial) this.#clearPartial(seg);
        this.onError(err);
      });
  }

  /** Clear the live line only if it still shows this segment's words. */
  #clearPartial(seg) {
    if (this.livePartial && this.livePartial.segId !== seg.id) return;
    this.livePartial = null;
    this.onPartial({ text: '', stableWords: 0 });
  }

  /**
   * A final clears the live line on the client. If the speaker already moved
   * on to the next sentence, send its live words again so they do not vanish.
   */
  #restoreNewerPartial(seg) {
    const live = this.livePartial;
    if (live && live.segId !== seg.id && this.segment?.id === live.segId) {
      this.onPartial({ text: live.text, stableWords: live.stableWords });
    } else if (live?.segId === seg.id) {
      this.livePartial = null;
    }
  }
}
