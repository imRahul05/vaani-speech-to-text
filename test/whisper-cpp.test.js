import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createWhisperCppProvider, createServerManager, findWhisperServer } from '../src/stt/providers/whisper-cpp.js';
import { cleanWhisperText, collapseRepeats } from '../src/stt/whisper-text.js';
import { tone, silence, concat, toBytes } from './helpers.js';

const chunking = { partialIntervalMs: 0, silenceMs: 300, maxSegmentMs: 10_000, minSpeechMs: 100, prerollMs: 60, threshold: 0.02 };
const prompts = { hi: 'नमस्ते, आज की meeting', en: '', auto: '' };

/** Read the plain (non-file) fields of a multipart body. */
function fields(body) {
  const out = {};
  for (const m of body.toString('utf8').matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)\r\n/g)) out[m[1]] = m[2];
  return out;
}

/** A stand-in for whisper.cpp's whisper-server: GET /health and POST /inference. */
async function fakeWhisperServer(reply) {
  const requests = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/health') return res.end(JSON.stringify({ status: 'ok' }));
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const f = fields(body);
      requests.push({ url: req.url, fields: f, hasWav: body.includes(Buffer.from('RIFF')) });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(reply(f)));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((r) => server.close(r)) };
}

const cppConfig = (over = {}) => ({
  url: undefined,
  bin: undefined,
  model: './models/ggml-large-v3-turbo-q8_0.bin',
  host: '127.0.0.1',
  port: 8178,
  threads: 4,
  extraArgs: '',
  beamSize: 5,
  startupTimeoutMs: 3000,
  requestTimeoutMs: 5000,
  retryAfterMs: 10_000,
  ...over,
});

test('cleans Whisper habits: tags, loops, short hallucinations, prompt echoes', () => {
  assert.equal(cleanWhisperText('[BLANK_AUDIO]', { seconds: 1 }), '');
  assert.equal(cleanWhisperText(' (music) ', { seconds: 4 }), '');
  assert.equal(cleanWhisperText('Thank you.', { seconds: 1 }), '');
  assert.equal(cleanWhisperText('Thank you.', { seconds: 5 }), 'Thank you.');
  assert.equal(collapseRepeats('ok ok ok ok ok ok fine'), 'ok fine');
  assert.equal(collapseRepeats('हाँ जी हाँ जी हाँ जी हाँ जी हाँ जी'), 'हाँ जी');
  assert.equal(cleanWhisperText('आज की meeting', { seconds: 2, prompt: prompts.hi }), '');
  assert.equal(cleanWhisperText('कल office जाना है', { seconds: 2, prompt: prompts.hi }), 'कल office जाना है');
  // A few words that also appear in the prompt are real speech, not an echo.
  const style = 'नमस्ते, आज की meeting में हम project timeline और next steps discuss करेंगे। ठीक है, let\'s start.';
  assert.equal(cleanWhisperText("Let's start.", { seconds: 1, prompt: style }), "Let's start.");
  assert.equal(cleanWhisperText('ठीक है, let\'s start.', { seconds: 2, prompt: style }), 'ठीक है, let\'s start.');
  assert.equal(cleanWhisperText(style, { seconds: 10, prompt: style }), '');
});

test('sends WAV, language, prompt and decoding options to /inference', async () => {
  const fake = await fakeWhisperServer((f) =>
    f.response_format === 'json'
      ? { text: ' कल office ' }
      : { language: 'hindi', text: ' कल office जाना है ', segments: [{ text: ' कल office जाना है ', no_speech_prob: 0.01, avg_logprob: -0.2 }] },
  );
  try {
    const provider = createWhisperCppProvider({ whisperCpp: cppConfig({ url: `${fake.url}/` }), chunking, prompts });
    await provider.warmup();
    assert.equal(provider.status().state, 'ready');

    const final = await provider.engine.transcribe(new Float32Array(32_000), { language: 'hi', partial: false, prompt: 'पिछली बात' });
    assert.deepEqual(final, { text: 'कल office जाना है', language: 'hi' });
    const partial = await provider.engine.transcribe(new Float32Array(16_000), { language: 'hi-IN', partial: true });
    assert.equal(partial.text, 'कल office');

    const [f1, f2] = fake.requests.map((r) => r.fields);
    assert.ok(fake.requests.every((r) => r.url === '/inference' && r.hasWav));
    assert.equal(f1.language, 'hi');
    assert.equal(f1.prompt, 'पिछली बात');
    assert.equal(f1.response_format, 'verbose_json');
    assert.equal(f1.beam_size, '5');
    assert.equal(f1.temperature_inc, '0.2');
    assert.equal(f2.language, 'hi');
    assert.equal(f2.response_format, 'json');
    assert.equal(f2.beam_size, undefined, 'partials use fast greedy decoding');
    assert.equal(f2.temperature_inc, '0');
    assert.equal(f2.prompt, undefined);
  } finally {
    await fake.close();
  }
});

test('auto language reports what Whisper detected and drops no-speech segments', async () => {
  const fake = await fakeWhisperServer(() => ({
    language: 'english',
    text: 'hello there. Thank you.',
    segments: [
      { text: ' hello there.', no_speech_prob: 0.05, avg_logprob: -0.3 },
      { text: ' Thank you.', no_speech_prob: 0.9, avg_logprob: -1.4 },
    ],
  }));
  try {
    const provider = createWhisperCppProvider({ whisperCpp: cppConfig({ url: fake.url }), chunking, prompts });
    const r = await provider.engine.transcribe(new Float32Array(48_000), { language: 'auto', partial: false });
    assert.deepEqual(r, { text: 'hello there.', language: 'en' });
    assert.equal(fake.requests[0].fields.language, 'auto');
  } finally {
    await fake.close();
  }
});

test('a live session streams finals through whisper.cpp with context from earlier finals', async () => {
  let n = 0;
  const fake = await fakeWhisperServer(() => ({ text: ++n === 1 ? 'पहली बात' : 'दूसरी बात', segments: [] }));
  try {
    const provider = createWhisperCppProvider({ whisperCpp: cppConfig({ url: fake.url }), chunking, prompts });
    const finals = [];
    const s = provider.createSession({ language: 'hi', onPartial() {}, onFinal: (f) => finals.push(f), onError: (e) => assert.fail(e) });
    s.write(toBytes(concat(tone(600), silence(500), tone(600), silence(500))));
    await s.end();
    assert.deepEqual(finals.map((f) => f.text), ['पहली बात', 'दूसरी बात']);
    assert.equal(fake.requests[0].fields.prompt, prompts.hi);
    assert.equal(fake.requests[1].fields.prompt, `${prompts.hi} पहली बात`);
  } finally {
    await fake.close();
  }
});

test('an unreachable external server gives a clear error', async () => {
  const provider = createWhisperCppProvider({ whisperCpp: cppConfig({ url: 'http://127.0.0.1:9' }), chunking, prompts });
  await assert.rejects(provider.warmup(), /No whisper\.cpp server answered at http:\/\/127\.0\.0\.1:9/);
  assert.equal(provider.status().state, 'error');
});

/** Fake child process + health endpoint that turns healthy once the child "loads the model". */
function fakeProcess({ failArgs = [] } = {}) {
  const spawned = [];
  let up = false;
  const spawn = (bin, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {
      up = false;
      setImmediate(() => child.emit('exit', null, 'SIGTERM'));
    };
    spawned.push({ bin, args, child });
    setTimeout(() => {
      const bad = args.find((a) => failArgs.includes(a));
      if (bad) {
        // Like the real binary: the error, then a long usage text, then exit 0.
        const usage = Array.from({ length: 60 }, (_, i) => `  --option-${i}  description ${i}`).join('\n');
        child.stderr.emit('data', Buffer.from(`error: unknown argument: ${bad}\n${usage}\n`));
        child.emit('exit', 0, null);
      } else {
        up = true;
      }
    }, 20);
    return child;
  };
  const fetchImpl = async () => ({ status: up ? 200 : 503 });
  return { spawn, fetchImpl, spawned };
}

function tempModel() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wcpp-'));
  const model = path.join(dir, 'ggml-test.bin');
  fs.writeFileSync(model, 'x');
  return { dir, model };
}

test('managed mode starts whisper-server with the model and stops it', async () => {
  const { model } = tempModel();
  const fake = fakeProcess();
  const manager = createServerManager(cppConfig({ model, port: 8199 }), { ...fake, findBinary: () => '/bin/whisper-server', log: { log() {} } });
  assert.equal(manager.status().state, 'idle');
  await Promise.all([manager.ensure(), manager.ensure()]);
  assert.equal(fake.spawned.length, 1, 'two callers share one start');
  const { bin, args } = fake.spawned[0];
  assert.equal(bin, '/bin/whisper-server');
  assert.deepEqual(args, ['-m', model, '--host', '127.0.0.1', '--port', '8199', '-t', '4', '-nlp']);
  assert.equal(manager.status().state, 'ready');
  manager.stop();
});

test('managed mode retries without -nlp on an older whisper-server', async () => {
  const { model } = tempModel();
  const fake = fakeProcess({ failArgs: ['-nlp'] });
  const manager = createServerManager(cppConfig({ model }), { ...fake, findBinary: () => '/bin/whisper-server', log: { log() {} } });
  await manager.ensure();
  assert.equal(fake.spawned.length, 2);
  assert.ok(!fake.spawned[1].args.includes('-nlp'));
  manager.stop();
});

test('a running server is reused, but not when we know it has another model', async () => {
  const { dir, model } = tempModel();
  const up = { spawn: () => assert.fail('should not spawn'), fetchImpl: async () => ({ status: 200 }) };
  const same = createServerManager(cppConfig({ model }), { ...up, findBinary: () => '/bin/whisper-server', log: { log() {}, warn() {} } });
  await same.ensure();
  assert.match(same.status().detail, /already running/);

  fs.writeFileSync(path.join(dir, '.whisper-server-8178.json'), JSON.stringify({ pid: 123, model: '/other/ggml-small.bin' }));
  const other = createServerManager(cppConfig({ model }), { ...up, findBinary: () => '/bin/whisper-server', log: { log() {}, warn() {} } });
  await assert.rejects(other.ensure(), /another model \(ggml-small\.bin\).*WHISPER_CPP_PORT/);
});

test('missing model or binary means needs-setup, and failures are not retried on every chunk', async () => {
  const fake = fakeProcess();
  const noModel = createServerManager(cppConfig({ model: '/nope/model.bin' }), { ...fake, findBinary: () => '/bin/whisper-server' });
  assert.equal(noModel.status().state, 'needs-setup');
  await assert.rejects(noModel.ensure(), /model file \/nope\/model\.bin is missing\. Run "pnpm setup:whisper"/);

  const { model } = tempModel();
  let lookups = 0;
  const noBin = createServerManager(cppConfig({ model }), { ...fake, findBinary: () => (lookups++, null) });
  assert.match(noBin.status().detail, /whisper-server was not found/);
  lookups = 0;
  await assert.rejects(noBin.ensure(), /whisper-server was not found/);
  await assert.rejects(noBin.ensure(), /whisper-server was not found/);
  assert.equal(lookups, 1, 'the second call reuses the recent failure');
  assert.equal(fake.spawned.length, 0);
});

test('finds whisper-server on PATH or from WHISPER_CPP_BIN', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbin-'));
  const bin = path.join(dir, 'whisper-server');
  fs.writeFileSync(bin, '');
  assert.equal(findWhisperServer(undefined, { env: { PATH: `/nowhere${path.delimiter}${dir}` }, cwd: '/' }), bin);
  assert.equal(findWhisperServer(bin, { env: { PATH: '' } }), bin);
  assert.equal(findWhisperServer('/nope/whisper-server', { env: { PATH: dir } }), null);
});
