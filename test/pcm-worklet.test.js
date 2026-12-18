import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

/** Load the browser AudioWorklet in a sandbox that mimics the worklet globals. */
async function loadWorklet(sampleRate) {
  const source = await readFile(new URL('../web/public/pcm-worklet.js', import.meta.url), 'utf8');
  let Processor;
  const sandbox = {
    sampleRate,
    AudioWorkletProcessor: class {
      constructor() {
        this.port = { posted: [], postMessage(data) { this.posted.push(new Int16Array(data)); } };
      }
    },
    registerProcessor: (_name, cls) => (Processor = cls),
    Int16Array,
    Math,
  };
  vm.runInNewContext(source, sandbox);
  return new Processor();
}

for (const rate of [48_000, 44_100, 16_000]) {
  test(`worklet downsamples ${rate} Hz to 16 kHz PCM16 in 100 ms chunks`, async () => {
    const processor = await loadWorklet(rate);
    // 1 second of a 440 Hz sine at half volume, in 128-frame render quanta.
    const total = rate;
    for (let offset = 0; offset < total; offset += 128) {
      const frame = new Float32Array(Math.min(128, total - offset));
      for (let i = 0; i < frame.length; i++) frame[i] = 0.5 * Math.sin((2 * Math.PI * 440 * (offset + i)) / rate);
      assert.equal(processor.process([[frame]]), true);
    }
    const chunks = processor.port.posted;
    assert.ok(chunks.length >= 9 && chunks.length <= 10, `got ${chunks.length} chunks`);
    assert.ok(chunks.every((c) => c.length === 1600));
    const all = new Int16Array(chunks.length * 1600);
    chunks.forEach((c, i) => all.set(c, i * 1600));
    const peak = Math.max(...all.map(Math.abs));
    assert.ok(peak > 14_000 && peak < 17_000, `peak ${peak} ~ half scale`);
    // 440 Hz -> ~880 zero crossings per second.
    let crossings = 0;
    for (let i = 1; i < all.length; i++) if ((all[i - 1] < 0) !== (all[i] < 0)) crossings++;
    const perSecond = crossings / (all.length / 16_000);
    assert.ok(Math.abs(perSecond - 880) < 30, `zero crossings/s ${perSecond}`);
  });
}

test('worklet ignores empty input', async () => {
  const processor = await loadWorklet(48_000);
  assert.equal(processor.process([[]]), true);
  assert.equal(processor.process([]), true);
  assert.equal(processor.port.posted.length, 0);
});
