import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/stt_test';

/** Config for an in-process server on a random port, using the mock engine. */
export function testConfig(overrides = {}) {
  const base = loadConfig();
  return {
    ...base,
    port: 0,
    host: '127.0.0.1',
    database: { ...base.database, url: TEST_DATABASE_URL, ssl: 'false', migrateOnStart: true },
    // Keys from a developer's own .env must not change what the tests see.
    stt: {
      ...base.stt,
      provider: 'mock',
      deepgram: { ...base.stt.deepgram, apiKey: undefined },
      gemini: { ...base.stt.gemini, apiKey: undefined },
      openaiCompatible: { ...base.stt.openaiCompatible, baseUrl: undefined },
      whisperCpp: { ...base.stt.whisperCpp, url: undefined, model: './test/fixtures/no-such-model.bin' },
      ...overrides.stt,
    },
  };
}

/** Returns false (and the reason) when no test database is reachable, so DB tests can skip. */
export async function databaseAvailable() {
  const pool = createPool({ url: TEST_DATABASE_URL, ssl: 'false', poolMax: 1 });
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    return `no test database at TEST_DATABASE_URL (${err.message})`;
  } finally {
    await pool.end();
  }
}

/** PCM16 test signal: a 220 Hz tone for speech, zeros for silence. */
export function tone(ms, amplitude = 0.3) {
  const n = Math.round((ms / 1000) * 16000);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / 16000) * amplitude * 32767);
  return out;
}
export const silence = (ms) => new Int16Array(Math.round((ms / 1000) * 16000));
export function concat(...parts) {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
export const toBytes = (int16) => Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength);
