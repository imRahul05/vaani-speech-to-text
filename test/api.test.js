import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server.js';
import { testConfig, databaseAvailable } from './helpers.js';

const skip = await databaseAvailable().then((ok) => (ok === true ? false : ok));
let app;
let base;

const call = async (method, path, body) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  if (skip) return;
  app = await startServer(testConfig(), { warmup: false });
  base = `http://127.0.0.1:${app.port}/api`;
  await app.pool.query('TRUNCATE transcriptions CASCADE');
});
after(async () => app?.close());

test('health and config', { skip }, async () => {
  assert.deepEqual((await call('GET', '/health')).body, { status: 'ok', database: 'ok', provider: 'mock' });
  const config = (await call('GET', '/config')).body;
  assert.equal(config.defaultEngine, 'mock');
  assert.ok(config.languages.some((l) => l.code === 'hi'));
  const ids = config.engines.map((e) => e.id);
  assert.deepEqual(ids, ['whisper-cpp', 'whisper-local', 'deepgram', 'gemini', 'openai-compatible', 'mock']);
  const deepgram = config.engines.find((e) => e.id === 'deepgram');
  assert.equal(deepgram.available, false);
  assert.match(deepgram.detail, /DEEPGRAM_API_KEY/);
  assert.equal(config.engines.find((e) => e.id === 'mock').default, true);
});

test('engines endpoint and warmup', { skip }, async () => {
  const list = (await call('GET', '/engines')).body;
  assert.equal(list.defaultEngine, 'mock');
  assert.equal((await call('POST', '/engines/mock/warmup')).status, 202);
  assert.equal((await call('POST', '/engines/nope/warmup')).status, 404);
});

test('unknown API paths are JSON 404s, other paths serve the web app', { skip }, async () => {
  const api = await fetch(`${base}/nope`);
  assert.equal(api.status, 404);
  assert.match(api.headers.get('content-type'), /json/);
  const page = await fetch(`${base.replace('/api', '')}/library`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<div id="root">/);
});

test('sample clips for the "Try a sample" buttons are served', { skip }, async () => {
  const res = await fetch(`${base}/samples/mixed.wav`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /audio\/(wav|x-wav|wave)/);
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
  assert.ok((await fetch(`${base}/samples/..%2f..%2fpackage.json`)).status >= 400, "no path tricks out of the samples folder");
  assert.equal((await fetch(`${base}/samples/nope.wav`)).status, 404);
});

test('full CRUD lifecycle', { skip }, async () => {
  const created = await call('POST', '/transcriptions', { text: 'आज की meeting बहुत productive थी, thanks everyone.', language: 'hi' });
  assert.equal(created.status, 201);
  assert.equal(created.body.provider, 'manual');
  assert.equal(created.body.title, 'आज की meeting बहुत productive थी, thanks everyone.');
  const id = created.body.id;

  const fetched = await call('GET', `/transcriptions/${id}`);
  assert.equal(fetched.status, 200);
  assert.deepEqual(fetched.body.segments, []);

  const updated = await call('PATCH', `/transcriptions/${id}`, { title: 'Team sync', text: 'Edited text' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.title, 'Team sync');
  assert.equal(updated.body.text, 'Edited text');
  assert.ok(new Date(updated.body.updatedAt) >= new Date(created.body.updatedAt));

  assert.equal((await call('DELETE', `/transcriptions/${id}`)).status, 204);
  assert.equal((await call('GET', `/transcriptions/${id}`)).status, 404);
  assert.equal((await call('DELETE', `/transcriptions/${id}`)).status, 404);
});

test('list supports search (Devanagari and Latin), filters and pagination', { skip }, async () => {
  await app.pool.query('TRUNCATE transcriptions CASCADE');
  for (let i = 0; i < 5; i++) await call('POST', '/transcriptions', { title: `Note ${i}`, text: `general note number ${i}`, language: 'en' });
  await call('POST', '/transcriptions', { title: 'Hinglish', text: 'कल office जाना है, deadline Friday की है', language: 'hi' });
  await call('POST', '/transcriptions', { title: 'Percent', text: 'growth was 50% this quarter', language: 'en' });

  const page1 = (await call('GET', '/transcriptions?limit=3&offset=0')).body;
  assert.equal(page1.total, 7);
  assert.equal(page1.items.length, 3);
  const page3 = (await call('GET', '/transcriptions?limit=3&offset=6')).body;
  assert.equal(page3.items.length, 1);

  assert.equal((await call('GET', `/transcriptions?q=${encodeURIComponent('office')}`)).body.total, 1);
  assert.equal((await call('GET', `/transcriptions?q=${encodeURIComponent('जाना')}`)).body.total, 1);
  assert.equal((await call('GET', '/transcriptions?q=NOTE')).body.total, 5, 'search is case-insensitive');
  assert.equal((await call('GET', `/transcriptions?q=${encodeURIComponent('50%')}`)).body.total, 1, '% is matched literally');
  assert.equal((await call('GET', `/transcriptions?q=${encodeURIComponent('%')}`)).body.total, 1);
  assert.equal((await call('GET', '/transcriptions?language=hi')).body.total, 1);

  const stats = (await call('GET', '/transcriptions/stats')).body;
  assert.equal(stats.total, 7);
});

test('validation errors are 400 with details', { skip }, async () => {
  const badId = await call('GET', '/transcriptions/not-a-uuid');
  assert.equal(badId.status, 400);
  const emptyPatch = await call('PATCH', '/transcriptions/00000000-0000-4000-8000-000000000000', {});
  assert.equal(emptyPatch.status, 400);
  const unknownField = await call('PATCH', '/transcriptions/00000000-0000-4000-8000-000000000000', { provider: 'x' });
  assert.equal(unknownField.status, 400);
  const longTitle = await call('POST', '/transcriptions', { title: 'x'.repeat(201), text: 'a' });
  assert.equal(longTitle.status, 400);
  const badJson = await call('POST', '/transcriptions', '{oops');
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error, 'Request body is not valid JSON');
  const badLimit = await call('GET', '/transcriptions?limit=1000');
  assert.equal(badLimit.status, 400);
  const missing = await call('PATCH', '/transcriptions/00000000-0000-4000-8000-000000000000', { title: 'x' });
  assert.equal(missing.status, 404);
  assert.equal((await call('GET', '/nope')).status, 404);
});

test('manual entry without text or title gets a default title', { skip }, async () => {
  const res = await call('POST', '/transcriptions', {});
  assert.equal(res.status, 201);
  assert.equal(res.body.title, 'Untitled transcription');
});
