import path from 'node:path';
import { ChunkedSession } from '../chunked-session.js';
import { SAMPLE_RATE } from '../audio.js';
import { cleanWhisperText } from '../whisper-text.js';

/**
 * Open-source Whisper running inside this Node process via transformers.js
 * (ONNX Runtime). No Python, no GPU and no API key: the model is downloaded
 * once from the Hugging Face hub into MODEL_CACHE_DIR, then works offline.
 *
 * Whisper is a batch model, so ChunkedSession provides the real-time
 * behaviour (VAD-cut utterances + periodic partial re-transcription).
 */

async function defaultCreatePipeline(whisperLocal) {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.cacheDir = path.resolve(whisperLocal.cacheDir);
  env.allowRemoteModels = whisperLocal.allowRemoteModels;
  console.log(`[stt] loading ${whisperLocal.model} (${JSON.stringify(whisperLocal.dtype)}); first run downloads it to ${env.cacheDir}`);
  return pipeline('automatic-speech-recognition', whisperLocal.model, { dtype: whisperLocal.dtype });
}

/** @param {object} [deps] createPipeline can be replaced in tests */
export function createWhisperLocalProvider({ whisperLocal, chunking, defaultLanguage }, { createPipeline = defaultCreatePipeline } = {}) {
  let pipelinePromise = null;
  let status = { state: 'idle', detail: 'The model loads on first use (about 3 GB download the first time).' };
  let inference = Promise.resolve(); // one inference at a time across all sessions

  async function loadPipeline() {
    if (!pipelinePromise) {
      pipelinePromise = (async () => {
        const started = Date.now();
        status = { state: 'starting', detail: `Loading ${whisperLocal.model}` };
        const asr = await createPipeline(whisperLocal);
        status = { state: 'ready', detail: `${whisperLocal.model} is loaded` };
        console.log(`[stt] model ready in ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return asr;
      })().catch((err) => {
        pipelinePromise = null; // allow a retry on the next session
        const hint = /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|403/i.test(String(err.message))
          ? ` Could not download it from huggingface.co; check the internet connection, or copy a cached model into ${whisperLocal.cacheDir}.`
          : '';
        const message = `Could not load Whisper model ${whisperLocal.model}: ${err.message}.${hint}`;
        status = { state: 'error', detail: message };
        throw new Error(message);
      });
    }
    return pipelinePromise;
  }

  // transformers.js has no Whisper language detection yet; "auto" uses the default.
  const whisperLanguage = (lang) => (lang === 'auto' ? (defaultLanguage === 'auto' ? 'hi' : defaultLanguage) : lang.split('-')[0]);

  const engine = {
    async transcribe(audio, { language }) {
      const asr = await loadPipeline();
      const lang = whisperLanguage(language);
      const run = inference.then(() => asr(audio, { language: lang, task: 'transcribe' }));
      inference = run.catch(() => {});
      const output = await run;
      const text = cleanWhisperText(output.text, { seconds: audio.length / SAMPLE_RATE });
      return { text, language: lang };
    },
  };

  return {
    id: 'whisper-local',
    label: 'Whisper (open source, runs locally)',
    model: whisperLocal.model,
    streaming: false,
    status: () => status,
    warmup: () => loadPipeline().then(() => {}),
    createSession: (opts) => new ChunkedSession(engine, { ...opts, chunking }),
    engine,
  };
}
