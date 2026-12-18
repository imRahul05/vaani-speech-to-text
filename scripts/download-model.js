#!/usr/bin/env node
/**
 * Download (and cache) the Whisper model used by the whisper-local engine,
 * so the first recording does not wait for it. Safe to run more than once.
 *
 *   npm run download-model                 # uses WHISPER_MODEL from .env
 *   WHISPER_MODEL=Xenova/whisper-base npm run download-model
 */
import { loadConfig } from '../src/config.js';
import { createWhisperLocalProvider } from '../src/stt/providers/whisper-local.js';

const { stt } = loadConfig();
const provider = createWhisperLocalProvider({ ...stt, whisperLocal: { ...stt.whisperLocal, allowRemoteModels: true } });
try {
  await provider.warmup();
  // A short silent clip checks the model actually runs on this machine.
  await provider.engine.transcribe(new Float32Array(16_000), { language: 'en' });
  console.log(`Model ${stt.whisperLocal.model} is ready in ${stt.whisperLocal.cacheDir}`);
} catch (err) {
  console.error(`Could not prepare the model: ${err.message}`);
  process.exitCode = 1;
}
