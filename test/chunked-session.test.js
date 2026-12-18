import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChunkedSession } from '../src/stt/chunked-session.js';
import { tone, silence, concat, toBytes } from './helpers.js';

const chunking = { partialIntervalMs: 500, silenceMs: 600, maxSegmentMs: 5000, minSpeechMs: 200, prerollMs: 90, threshold: 0.02 };

function fakeEngine() {
  const calls = [];
  return {
    calls,
    async transcribe(audio, opts) {
      calls.push({ seconds: audio.length / 16000, ...opts });
      return { text: `${opts.partial ? 'partial' : 'final'} ${(audio.length / 16000).toFixed(1)}s` };
    },
  };
}

async function run(engine, pcm, sessionChunking = chunking) {
  const partials = [];
  const finals = [];
  const errors = [];
  const session = new ChunkedSession(engine, {
    language: 'hi',
    chunking: sessionChunking,
    onPartial: (p) => partials.push(p),
    onFinal: (f) => finals.push(f),
    onError: (e) => errors.push(e),
  });
  const bytes = toBytes(pcm);
  // Feed in uneven chunk sizes (including odd byte counts), like a real socket.
  // Yield between chunks so engine calls can finish, as they would in real time.
  for (let i = 0; i < bytes.length; i += 3333) {
    session.write(bytes.subarray(i, i + 3333));
    await new Promise((r) => setImmediate(r));
  }
  await session.end();
  return { partials, finals, errors };
}

test('splits speech at pauses into ordered finals with timestamps', async () => {
  const engine = fakeEngine();
  const pcm = concat(silence(300), tone(1500), silence(900), tone(1000), silence(900));
  const { finals, errors } = await run(engine, pcm);
  assert.equal(errors.length, 0);
  assert.equal(finals.length, 2);
  assert.ok(finals[0].startMs >= 150 && finals[0].startMs <= 300, `first start ${finals[0].startMs}`);
  assert.ok(finals[0].endMs < finals[1].startMs, 'finals are in order and do not overlap');
  assert.ok(Math.abs(finals[1].startMs - 2700) <= 150, `second start ${finals[1].startMs}`);
  assert.equal(finals[0].language, 'hi');
});

test('sends partial results while speech is ongoing', async () => {
  const engine = fakeEngine();
  const { partials, finals } = await run(engine, concat(tone(2200), silence(800)));
  assert.ok(partials.length >= 1, 'at least one partial');
  assert.ok(partials.every((p) => p.text.startsWith('partial')));
  assert.equal(finals.length, 1);
  assert.ok(engine.calls.every((c) => c.language === 'hi'));
});

test('ignores clicks shorter than minSpeechMs', async () => {
  const { finals } = await run(fakeEngine(), concat(silence(200), tone(60), silence(1000)));
  assert.equal(finals.length, 0);
});

test('cuts utterances longer than maxSegmentMs', async () => {
  const { finals } = await run(fakeEngine(), concat(tone(5800), silence(800)), { ...chunking, partialIntervalMs: 0 });
  assert.equal(finals.length, 2);
  assert.match(finals[0].text, /final 5\.0s/);
});

test('end() flushes an utterance that is still in progress', async () => {
  const { finals } = await run(fakeEngine(), tone(1200));
  assert.equal(finals.length, 1);
});

test('engine errors are reported, not thrown', async () => {
  const engine = { transcribe: async () => { throw new Error('boom'); } };
  const { errors, finals } = await run(engine, concat(tone(800), silence(800)));
  assert.equal(finals.length, 0);
  assert.ok(errors.some((e) => e.message === 'boom'));
});

test('a slow engine skips partials instead of falling behind', async () => {
  const engine = {
    calls: 0,
    async transcribe(audio, opts) {
      engine.calls++;
      await new Promise((r) => setTimeout(r, opts.partial ? 50 : 1));
      return { text: 'x' };
    },
  };
  const session = new ChunkedSession(engine, { language: 'en', chunking: { ...chunking, partialIntervalMs: 100, maxSegmentMs: 60_000 } });
  // 5 s of speech written at once: ~50 partial opportunities, at most one may run at a time.
  session.write(toBytes(tone(5000)));
  await session.end();
  assert.ok(engine.calls <= 3, `expected few engine calls, got ${engine.calls}`);
});

test('partials mark the words two hypotheses agree on as stable', async () => {
  const replies = ['आज मैं', 'आज मैं office', 'आज मैं office जा रहा'];
  let i = 0;
  const engine = {
    async transcribe(_audio, opts) {
      return { text: opts.partial ? replies[Math.min(i++, replies.length - 1)] : 'आज मैं office जा रहा हूं' };
    },
  };
  const { partials } = await run(engine, concat(tone(2600), silence(800)), { ...chunking, partialIntervalMs: 400 });
  assert.ok(partials.length >= 3);
  assert.deepEqual(partials.slice(0, 3).map((p) => p.stableWords), [0, 2, 3]);
});

test('every request carries the style prompt plus the end of what was said', async () => {
  const prompts = [];
  let n = 0;
  const engine = {
    async transcribe(_audio, opts) {
      if (!opts.partial) prompts.push(opts.prompt);
      return { text: opts.partial ? '' : `वाक्य ${++n}` };
    },
  };
  const session = new ChunkedSession(engine, {
    language: 'hi',
    chunking: { ...chunking, partialIntervalMs: 0 },
    prompts: { hi: 'शैली' },
    onFinal() {},
  });
  session.write(toBytes(concat(tone(600), silence(700), tone(600), silence(700))));
  await session.end();
  assert.deepEqual(prompts, ['शैली', 'शैली वाक्य 1']);
});

test('an empty final clears the live words instead of leaving them on screen', async () => {
  const engine = {
    async transcribe(_audio, opts) {
      return { text: opts.partial ? 'कुछ शब्द' : '' };
    },
  };
  const { partials, finals } = await run(engine, concat(tone(1500), silence(800)));
  assert.equal(finals.length, 0);
  assert.ok(partials.length >= 2);
  assert.deepEqual(partials.at(-1), { text: '', stableWords: 0 });
});

test('end() keeps the last few milliseconds that do not fill a whole frame', async () => {
  const engine = fakeEngine();
  // 1.01 s of speech with no pause: the last 10 ms sit in the VAD buffer at stop.
  const { finals } = await run(engine, tone(1010));
  assert.equal(finals.length, 1);
  assert.ok(finals[0].endMs >= 1010, `endMs ${finals[0].endMs}`);
});
