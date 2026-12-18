import { ChunkedSession } from '../chunked-session.js';

/**
 * Deterministic engine for tests and for trying the UI without any model.
 * It "transcribes" each utterance as a description of its length.
 */
export function createMockProvider({ chunking }) {
  const engine = {
    calls: 0,
    async transcribe(audio, { language, partial }) {
      engine.calls++;
      await new Promise((r) => setTimeout(r, 5));
      const seconds = (audio.length / 16_000).toFixed(1);
      return { text: `${partial ? '…' : ''}speech ${seconds}s (${language})`, language };
    },
  };
  return {
    id: 'mock',
    label: 'Mock engine (no model, for tests and demos)',
    model: 'mock',
    streaming: false,
    createSession: (opts) => new ChunkedSession(engine, { ...opts, chunking }),
    engine,
  };
}
