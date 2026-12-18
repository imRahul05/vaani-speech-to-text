#!/usr/bin/env node
/**
 * Stream an audio file to the running server exactly like the browser does
 * (100 ms PCM16 chunks over the WebSocket) and print what comes back.
 *
 *   pnpm stream-file path/to/audio.wav [--language hi] [--engine whisper-cpp] [--speed 1] [--url ws://localhost:3000/ws/transcribe]
 *
 * 16 kHz mono PCM16 WAV is read directly; anything else (mp3, m4a, ...) is
 * converted with ffmpeg if it is installed.
 */
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';
import { decodeWav, int16ToBytes, bytesToInt16 } from '../src/stt/audio.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    language: { type: 'string', default: 'hi' },
    engine: { type: 'string' }, // default: the server's STT_PROVIDER
    speed: { type: 'string', default: '1' }, // 1 = real time, 0 = as fast as possible
    url: { type: 'string', default: `ws://localhost:${process.env.PORT ?? 3000}/ws/transcribe` },
    title: { type: 'string' },
    silence: { type: 'string', default: '1000' }, // ms of silence appended so the last utterance closes
  },
});

const file = positionals[0];
if (!file) {
  console.error('Usage: pnpm stream-file <audio file> [--language hi|en|auto] [--engine id] [--speed 1] [--url ws://...]');
  process.exit(1);
}

async function loadPcm(path) {
  const direct = decodeWav(await readFile(path));
  if (direct) return direct;
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ['-loglevel', 'error', '-i', path, '-ar', '16000', '-ac', '1', '-f', 's16le', '-']);
    const chunks = [];
    ff.stdout.on('data', (c) => chunks.push(c));
    ff.on('error', () => reject(new Error('File is not 16 kHz mono WAV and ffmpeg is not installed to convert it')));
    ff.on('close', (code) => (code === 0 ? resolve(bytesToInt16(Buffer.concat(chunks))) : reject(new Error(`ffmpeg exited with ${code}`))));
  });
}

const pcm = await loadPcm(file);
const withTail = new Int16Array(pcm.length + Math.round((Number(values.silence) / 1000) * 16000));
withTail.set(pcm);
const bytes = int16ToBytes(withTail);
const speed = Number(values.speed);
console.log(`Streaming ${file} (${(pcm.length / 16000).toFixed(1)}s, language=${values.language}) to ${values.url}`);

const ws = new WebSocket(values.url);
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(2)}s`.padStart(7);

ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  if (msg.type === 'partial') {
    const words = msg.text.split(/\s+/);
    const stable = msg.stableWords ?? 0;
    console.log(`${elapsed()}  partial  ${words.slice(0, stable).join(' ')}${stable ? ' ' : ''}\x1b[2m${words.slice(stable).join(' ')}\x1b[0m`);
  }
  else if (msg.type === 'engine') console.log(`${elapsed()}  engine   ${msg.state}${msg.detail ? `: ${msg.detail}` : ''}`);
  else if (msg.type === 'final') console.log(`${elapsed()}  FINAL    [${msg.startMs}-${msg.endMs}ms] ${msg.text}`);
  else if (msg.type === 'ready') console.log(`${elapsed()}  ready    engine=${msg.provider} model=${msg.model}`);
  else if (msg.type === 'error') console.log(`${elapsed()}  ERROR    ${msg.message}`);
  else if (msg.type === 'saved') {
    console.log(`${elapsed()}  saved    ${msg.transcription ? `id=${msg.transcription.id}\n\n${msg.transcription.text}` : msg.reason}`);
    ws.close();
  }
});
ws.on('error', (err) => {
  console.error(`Could not connect: ${err.message}`);
  process.exit(1);
});

ws.on('open', async () => {
  ws.send(JSON.stringify({ type: 'start', language: values.language, engine: values.engine, title: values.title }));
  const CHUNK = 3200; // 100 ms
  for (let i = 0; i < bytes.length; i += CHUNK) {
    ws.send(bytes.subarray(i, i + CHUNK));
    if (speed > 0) await new Promise((r) => setTimeout(r, 100 / speed));
  }
  ws.send(JSON.stringify({ type: 'stop' }));
});
