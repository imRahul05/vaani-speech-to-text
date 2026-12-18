/**
 * The speech-to-text contract every engine implements. The rest of the app
 * (WebSocket handler, persistence, UI) only ever sees these shapes, which is
 * what makes engines swappable with one env var.
 *
 * @typedef {'auto' | 'hi' | 'en' | string} LanguageCode
 *   'hi' means "Hindi, mixed with English" (Hinglish) for every engine.
 *
 * @typedef {Object} FinalResult
 * @property {string} text
 * @property {number} startMs   offset from the start of the stream
 * @property {number} endMs
 * @property {string} [language]
 *
 * @typedef {Object} SessionOptions
 * @property {LanguageCode} language
 * @property {(r: { text: string }) => void} onPartial  live, may be revised
 * @property {(r: FinalResult) => void} onFinal         stable, saved to the DB
 * @property {(err: Error) => void} onError
 *
 * @typedef {Object} SttSession
 * @property {(pcm16: Buffer) => void} write  16 kHz mono PCM16 little-endian
 * @property {() => Promise<void>} end        flush and wait for the last finals
 *
 * @typedef {Object} SttProvider
 * @property {string} id
 * @property {string} label
 * @property {string} model
 * @property {boolean} streaming   true if the engine streams natively
 * @property {() => Promise<void>} [warmup]  load models / check connectivity
 * @property {(opts: SessionOptions) => SttSession} createSession
 */

export const LANGUAGES = [
  { code: 'hi', label: 'Hindi + English (Hinglish)' },
  { code: 'en', label: 'English' },
  { code: 'auto', label: 'Auto-detect' },
];

export function normalizeLanguage(value, fallback = 'hi') {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v) return fallback;
  if (!/^(auto|[a-z]{2,3}(-[a-z]{2,4})?)$/.test(v)) return fallback;
  return v;
}

export class ProviderConfigError extends Error {}
