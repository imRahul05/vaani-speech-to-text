import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWhisperLocalProvider } from '../src/stt/providers/whisper-local.js';
import { tone, silence, concat, toBytes } from './helpers.js';

const config = {
  whisperLocal: { model: 'Xenova/whisper-small', dtype: 'q8', cacheDir: './.models', allowRemoteModels: false },
  chunking: { partialIntervalMs: 0, silenceMs: 300, maxSegmentMs: 10_000, minSpeechMs: 100, prerollMs: 60, threshold: 0.02 },
  defaultLanguage: 'hi',
};

/** A stand-in for the transformers.js pipeline that records how it is called. */
function fakePipeline(reply = () => 'नमस्ते, how are you?') {
  const calls = [];
  let running = 0;
  let maxRunning = 0;
  const asr = async (audio, opts) => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    calls.push({ samples: audio.length, ...opts });
    await new Promise((r) => setTimeout(r, 10));
    running--;
    return { text: ` ${reply(audio, opts)} ` };
  };
  return { asr, calls, maxRunning: () => maxRunning };
}

test('loads the model once and passes Whisper language and task', async () => {
  const fake = fakePipeline();
  let loads = 0;
  const provider = createWhisperLocalProvider(config, { createPipeline: async () => (loads++, fake.asr) });
  await provider.warmup();
  const r1 = await provider.engine.transcribe(new Float32Array(48_000), { language: 'hi' });
  const r2 = await provider.engine.transcribe(new Float32Array(48_000), { language: 'auto' });
  const r3 = await provider.engine.transcribe(new Float32Array(48_000), { language: 'en-IN' });
  assert.equal(loads, 1);
  assert.equal(r1.text, 'नमस्ते, how are you?');
  assert.deepEqual(fake.calls.map((c) => [c.language, c.task]), [['hi', 'transcribe'], ['hi', 'transcribe'], ['en', 'transcribe']]);
  assert.equal(r2.language, 'hi', 'auto falls back to the default language');
});

test('drops typical Whisper hallucinations on short clips only', async () => {
  const fake = fakePipeline(() => 'Thank you.');
  const provider = createWhisperLocalProvider(config, { createPipeline: async () => fake.asr });
  assert.equal((await provider.engine.transcribe(new Float32Array(16_000), { language: 'en' })).text, '');
  assert.equal((await provider.engine.transcribe(new Float32Array(16_000 * 3), { language: 'en' })).text, 'Thank you.');
});

test('runs one inference at a time across concurrent sessions', async () => {
  const fake = fakePipeline();
  const provider = createWhisperLocalProvider(config, { createPipeline: async () => fake.asr });
  const sessions = [0, 1, 2].map(() => {
    const finals = [];
    const s = provider.createSession({ language: 'hi', onPartial() {}, onFinal: (f) => finals.push(f), onError: (e) => assert.fail(e) });
    return { s, finals };
  });
  for (const { s } of sessions) s.write(toBytes(concat(tone(600), silence(500))));
  await Promise.all(sessions.map(({ s }) => s.end()));
  assert.equal(fake.maxRunning(), 1);
  assert.ok(sessions.every(({ finals }) => finals.length === 1 && finals[0].text === 'नमस्ते, how are you?'));
});

test('a failed model load is reported with a clear message and retried next time', async () => {
  let attempts = 0;
  const provider = createWhisperLocalProvider(config, {
    createPipeline: async () => {
      attempts++;
      if (attempts === 1) throw new Error('fetch failed');
      return fakePipeline().asr;
    },
  });
  await assert.rejects(provider.warmup(), /Could not load Whisper model Xenova\/whisper-small: fetch failed\. Could not download it from huggingface\.co/);
  await provider.warmup();
  assert.equal(attempts, 2);
});
