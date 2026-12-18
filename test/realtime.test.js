import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import WebSocket from 'ws';
import { startServer } from '../src/server.js';
import { decodeWav } from '../src/stt/audio.js';
import { testConfig, databaseAvailable, tone, silence, concat, toBytes } from './helpers.js';

const skip = await databaseAvailable().then((ok) => (ok === true ? false : ok));
let app;

before(async () => {
  if (skip) return;
  app = await startServer(testConfig(), { warmup: false });
  await app.pool.query('TRUNCATE transcriptions CASCADE');
});
after(async () => app?.close());

/** Connect, record `pcm` in 100 ms chunks, stop, and collect every server message. */
function record(pcm, { language = 'hi', title, dropInsteadOfStop = false } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws/transcribe`);
    const messages = [];
    ws.on('error', reject);
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      messages.push(msg);
      if (msg.type === 'saved') {
        ws.close();
        resolve(messages);
      }
    });
    ws.on('open', async () => {
      ws.send(JSON.stringify({ type: 'start', language, title }));
      const bytes = toBytes(pcm);
      for (let i = 0; i < bytes.length; i += 3200) {
        ws.send(bytes.subarray(i, i + 3200));
        await new Promise((r) => setTimeout(r, 2));
      }
      if (dropInsteadOfStop) {
        ws.terminate();
        setTimeout(() => resolve(messages), 300);
      } else {
        ws.send(JSON.stringify({ type: 'stop' }));
      }
    });
  });
}

test('streams a mixed Hindi + English clip: ready, partials, finals, saved to Postgres', { skip }, async () => {
  const clip = decodeWav(await readFile(new URL('./fixtures/mixed.wav', import.meta.url)));
  const messages = await record(concat(clip, silence(1000)), { title: 'Mixed clip' });

  assert.equal(messages[0].type, 'ready');
  assert.equal(messages[0].language, 'hi');
  const finals = messages.filter((m) => m.type === 'final');
  assert.ok(finals.length >= 1);
  assert.ok(messages.some((m) => m.type === 'partial'), 'partials are sent while speaking');
  const saved = messages.at(-1);
  assert.equal(saved.type, 'saved');
  assert.equal(saved.transcription.title, 'Mixed clip');
  assert.equal(saved.transcription.provider, 'mock');
  assert.ok(saved.transcription.durationMs >= 4000);

  const { rows } = await app.pool.query('SELECT count(*)::int AS n FROM transcription_segments WHERE transcription_id = $1', [saved.transcription.id]);
  assert.equal(rows[0].n, finals.length);
  const res = await fetch(`http://127.0.0.1:${app.port}/api/transcriptions/${saved.transcription.id}`);
  const body = await res.json();
  assert.equal(body.segments.length, finals.length);
  assert.equal(body.text, finals.map((f) => f.text).join(' '));
});

test('two utterances become two segments with increasing timestamps', { skip }, async () => {
  const messages = await record(concat(tone(1200), silence(1200), tone(900), silence(1200)), { language: 'en' });
  const finals = messages.filter((m) => m.type === 'final');
  assert.equal(finals.length, 2);
  assert.ok(finals[1].startMs > finals[0].endMs);
  assert.equal(messages.at(-1).transcription.language, 'en');
});

test('silence only: nothing is saved', { skip }, async () => {
  const messages = await record(silence(2000));
  assert.equal(messages.at(-1).type, 'saved');
  assert.equal(messages.at(-1).transcription, null);
});

test('a dropped connection still saves what was recognised', { skip }, async () => {
  const before = (await app.pool.query('SELECT count(*)::int AS n FROM transcriptions')).rows[0].n;
  await record(concat(tone(1000), silence(1000)), { title: 'Dropped', dropInsteadOfStop: true });
  const { rows } = await app.pool.query("SELECT count(*)::int AS n FROM transcriptions WHERE title = 'Dropped'");
  assert.equal(rows[0].n, 1);
  assert.equal((await app.pool.query('SELECT count(*)::int AS n FROM transcriptions')).rows[0].n, before + 1);
});

test('rejects bad control messages without dropping the socket', { skip }, async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws/transcribe`);
  const replies = [];
  await new Promise((resolve) => ws.on('open', resolve));
  ws.on('message', (d) => replies.push(JSON.parse(d.toString())));
  ws.send('not json');
  ws.send(JSON.stringify({ type: 'dance' }));
  ws.send(JSON.stringify({ type: 'ping' }));
  await new Promise((r) => setTimeout(r, 100));
  ws.close();
  assert.deepEqual(replies.map((r) => r.type), ['error', 'error', 'pong']);
});

/** Send one control message and return the first reply. */
function firstReply(msg) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws/transcribe`);
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify(msg)));
    ws.on('message', (data) => {
      ws.close();
      resolve(JSON.parse(data.toString()));
    });
  });
}

test('a recording can pick an engine; one that is not set up says what it needs', { skip }, async () => {
  const mock = await firstReply({ type: 'start', language: 'en', engine: 'mock' });
  assert.equal(mock.type, 'ready');
  assert.equal(mock.provider, 'mock');
  assert.equal(mock.engine.id, 'mock');

  const deepgram = await firstReply({ type: 'start', engine: 'deepgram' });
  assert.equal(deepgram.type, 'error');
  assert.match(deepgram.message, /Deepgram Nova-3 is not set up: Add DEEPGRAM_API_KEY/);

  const unknown = await firstReply({ type: 'start', engine: 'nope' });
  assert.match(unknown.message, /Unknown engine "nope"/);
});

test('partials carry how many leading words are stable', { skip }, async () => {
  const messages = await record(concat(tone(2500), silence(1000)));
  const partials = messages.filter((m) => m.type === 'partial');
  assert.ok(partials.length >= 1);
  assert.ok(partials.every((p) => Number.isInteger(p.stableWords)));
});

test('when saving fails, the client still gets "saved" so it can leave the finishing state', { skip }, async () => {
  // The repository is not exposed, so make the insert fail at the database instead.
  await app.pool.query(`ALTER TABLE transcriptions ADD CONSTRAINT vaani_test_block CHECK (title <> 'BLOCK ME')`);
  try {
    const messages = await record(concat(tone(1200), silence(1000)), { title: 'BLOCK ME' });
    const saved = messages.at(-1);
    assert.equal(saved.type, 'saved');
    assert.equal(saved.transcription, null);
    assert.match(saved.reason, /Could not save/);
    assert.ok(messages.some((m) => m.type === 'error' && /Could not save/.test(m.message)));
  } finally {
    await app.pool.query('ALTER TABLE transcriptions DROP CONSTRAINT vaani_test_block');
  }
});
