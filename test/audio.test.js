import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { encodeWav, decodeWav, PcmReader, rms } from '../src/stt/audio.js';
import { tone } from './helpers.js';

test('WAV encode/decode round-trips 16 kHz mono PCM16', () => {
  const pcm = tone(250);
  const decoded = decodeWav(encodeWav(pcm));
  assert.deepEqual(decoded, pcm);
});

test('decodeWav returns null for unsupported formats', () => {
  const wav = encodeWav(tone(10), 44_100);
  assert.equal(decodeWav(wav), null);
  assert.equal(decodeWav(Buffer.from('not a wav file at all, definitely not')), null);
});

test('fixture clips are 16 kHz mono WAV', async () => {
  for (const name of ['en', 'hi', 'mixed']) {
    const pcm = decodeWav(await readFile(new URL(`./fixtures/${name}.wav`, import.meta.url)));
    assert.ok(pcm && pcm.length > 16_000, `${name}.wav should decode`);
  }
});

test('PcmReader keeps an odd trailing byte for the next chunk', () => {
  const reader = new PcmReader();
  const bytes = Buffer.from([0x01, 0x00, 0x02]);
  assert.deepEqual([...reader.push(bytes)], [1]);
  assert.deepEqual([...reader.push(Buffer.from([0x00]))], [2]);
});

test('rms of silence is 0 and of a tone is > 0', () => {
  assert.equal(rms(new Int16Array(100)), 0);
  assert.ok(rms(tone(30)) > 0.1);
});
