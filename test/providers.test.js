import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { createSttProvider, PROVIDERS } from '../src/stt/index.js';
import { buildDeepgramUrl } from '../src/stt/providers/deepgram.js';
import { geminiLanguageCodes } from '../src/stt/providers/gemini-live.js';
import { tone, silence, concat, toBytes } from './helpers.js';

const chunking = { partialIntervalMs: 0, silenceMs: 300, maxSegmentMs: 10_000, minSpeechMs: 100, prerollMs: 60, threshold: 0.02 };

const waitFor = async (check, ms = 2000) => {
  const until = Date.now() + ms;
  while (!check() && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
};
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const collect = () => {
  const out = { partials: [], finals: [], errors: [] };
  out.callbacks = {
    onPartial: (p) => out.partials.push(p.text),
    onFinal: (f) => out.finals.push(f),
    onError: (e) => out.errors.push(e),
  };
  return out;
};

test('registry rejects an unknown provider and lists the valid ones', () => {
  assert.throws(() => createSttProvider({ provider: 'nope' }), /Unknown STT_PROVIDER "nope".*whisper-local/);
  assert.deepEqual(Object.keys(PROVIDERS).sort(), ['deepgram', 'gemini', 'mock', 'openai-compatible', 'whisper-cpp', 'whisper-local']);
});

test('hosted providers refuse to start without their API key', () => {
  assert.throws(() => createSttProvider({ provider: 'deepgram', deepgram: {} }), /DEEPGRAM_API_KEY/);
  assert.throws(() => createSttProvider({ provider: 'gemini', gemini: {} }), /GEMINI_API_KEY/);
});

test('openai-compatible posts each utterance as WAV with model, language and key', async () => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const form = await new Request('http://x', { method: 'POST', headers: req.headers, body }).formData();
    const file = form.get('file');
    requests.push({ url: req.url, auth: req.headers.authorization, model: form.get('model'), language: form.get('language'), fileType: file.type, fileSize: file.size });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ text: `utterance ${requests.length}` }));
  });
  const port = await listen(server);
  try {
    const provider = createSttProvider({
      provider: 'openai-compatible',
      chunking,
      openaiCompatible: { baseUrl: `http://127.0.0.1:${port}/v1/`, apiKey: 'secret', model: 'Systran/faster-whisper-small', timeoutMs: 5000 },
    });
    const out = collect();
    const session = provider.createSession({ language: 'hi', ...out.callbacks });
    session.write(toBytes(concat(tone(600), silence(500), tone(400), silence(500))));
    await session.end();

    assert.deepEqual(out.errors, []);
    assert.deepEqual(out.finals.map((f) => f.text), ['utterance 1', 'utterance 2']);
    assert.equal(requests[0].url, '/v1/audio/transcriptions');
    assert.equal(requests[0].auth, 'Bearer secret');
    assert.equal(requests[0].model, 'Systran/faster-whisper-small');
    assert.equal(requests[0].language, 'hi');
    assert.equal(requests[0].fileType, 'audio/wav');
    assert.ok(requests[0].fileSize > 44);
  } finally {
    server.close();
  }
});

test('openai-compatible omits language for auto-detect and reports server errors', async () => {
  let language = 'unset';
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const form = await new Request('http://x', { method: 'POST', headers: req.headers, body: Buffer.concat(chunks) }).formData();
    language = form.get('language');
    res.statusCode = 500;
    res.end('model crashed');
  });
  const port = await listen(server);
  try {
    const provider = createSttProvider({ provider: 'openai-compatible', chunking, openaiCompatible: { baseUrl: `http://127.0.0.1:${port}/v1`, model: 'm', timeoutMs: 5000 } });
    const out = collect();
    const session = provider.createSession({ language: 'auto', ...out.callbacks });
    session.write(toBytes(concat(tone(500), silence(400))));
    await session.end();
    assert.equal(language, null);
    assert.match(out.errors[0].message, /500: model crashed/);
  } finally {
    server.close();
  }
});

test('deepgram URL uses multilingual code-switching for Hinglish', () => {
  const url = new URL(buildDeepgramUrl({ url: 'wss://api.deepgram.com/v1/listen', model: 'nova-3' }, 'hi'));
  assert.equal(url.searchParams.get('language'), 'multi');
  assert.deepEqual(url.searchParams.getAll('language_hint'), ['hi', 'en']);
  assert.equal(url.searchParams.get('encoding'), 'linear16');
  assert.equal(url.searchParams.get('sample_rate'), '16000');
  assert.equal(url.searchParams.get('interim_results'), 'true');
  const en = new URL(buildDeepgramUrl({ url: 'wss://api.deepgram.com/v1/listen', model: 'nova-3' }, 'en'));
  assert.equal(en.searchParams.get('language'), 'en');
});

test('deepgram session streams audio and maps interim/final results', async () => {
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  const seen = { auth: null, audioBytes: 0, closeStream: false, url: null };
  wss.on('connection', (ws, req) => {
    seen.auth = req.headers.authorization;
    seen.url = req.url;
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        seen.audioBytes += data.length;
        if (seen.audioBytes === 3200) {
          ws.send(JSON.stringify({ type: 'Results', is_final: false, start: 0, duration: 0.1, channel: { alternatives: [{ transcript: 'कल की' }] } }));
        }
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.type === 'CloseStream') {
        seen.closeStream = true;
        ws.send(JSON.stringify({ type: 'Results', is_final: true, start: 0.5, duration: 1.25, channel: { alternatives: [{ transcript: 'कल की meeting postponed है', languages: ['hi', 'en'] }] } }));
        ws.close();
      }
    });
  });
  const port = await listen(server);
  try {
    const provider = createSttProvider({ provider: 'deepgram', deepgram: { apiKey: 'dg-key', model: 'nova-3', url: `ws://127.0.0.1:${port}/v1/listen` } });
    const out = collect();
    const session = provider.createSession({ language: 'hi', ...out.callbacks });
    session.write(toBytes(tone(500)));
    await waitFor(() => out.partials.length > 0);
    await session.end();

    assert.equal(seen.auth, 'Token dg-key');
    assert.match(seen.url, /language=multi/);
    assert.equal(seen.audioBytes, 16000);
    assert.ok(seen.closeStream);
    assert.deepEqual(out.partials, ['कल की']);
    assert.deepEqual(out.finals, [{ text: 'कल की meeting postponed है', startMs: 500, endMs: 1750, language: 'hi' }]);
  } finally {
    wss.close();
    server.close();
  }
});

test('gemini session sends setup first, base64 audio, and maps transcriptions', async () => {
  assert.deepEqual(geminiLanguageCodes('auto'), []);
  assert.deepEqual(geminiLanguageCodes('hi'), ['hi-IN', 'en-IN']);

  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  const seen = { key: null, first: null, audioBytes: 0, mime: null, streamEnd: false };
  wss.on('connection', (ws, req) => {
    seen.key = new URL(req.url, 'http://x').searchParams.get('key');
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (!seen.first) {
        seen.first = msg;
        // Gemini sends JSON as binary frames; the adapter must cope.
        ws.send(Buffer.from(JSON.stringify({ setupComplete: {} })), { binary: true });
        return;
      }
      if (msg.realtimeInput?.audio) {
        seen.audioBytes += Buffer.from(msg.realtimeInput.audio.data, 'base64').length;
        seen.mime = msg.realtimeInput.audio.mimeType;
        if (seen.audioBytes === 3200) ws.send(JSON.stringify({ serverContent: { interimInputTranscription: { text: 'hello दोस्तों' } } }));
      }
      if (msg.realtimeInput?.audioStreamEnd) {
        seen.streamEnd = true;
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'hello दोस्तों, कैसे हो?' } } }));
      }
    });
  });
  const port = await listen(server);
  try {
    const provider = createSttProvider({ provider: 'gemini', gemini: { apiKey: 'g-key', model: 'gemini-3.5-transcribe-live', url: `ws://127.0.0.1:${port}/ws` } });
    const out = collect();
    const session = provider.createSession({ language: 'auto', ...out.callbacks });
    session.write(toBytes(tone(1000)));
    await waitFor(() => out.partials.length > 0);
    await session.end();

    assert.equal(seen.key, 'g-key');
    assert.equal(seen.first.setup.model, 'models/gemini-3.5-transcribe-live');
    assert.deepEqual(seen.first.setup.inputAudioTranscription, { languageCodes: [] });
    assert.equal(seen.mime, 'audio/pcm;rate=16000');
    assert.equal(seen.audioBytes, 32000);
    assert.ok(seen.streamEnd);
    assert.deepEqual(out.partials, ['hello दोस्तों']);
    assert.deepEqual(out.finals, [{ text: 'hello दोस्तों, कैसे हो?', startMs: 0, endMs: 1000, language: 'auto' }]);
  } finally {
    wss.close();
    server.close();
  }
});
