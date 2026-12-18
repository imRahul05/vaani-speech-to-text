import { ChunkedSession } from '../chunked-session.js';
import { encodeWav, SAMPLE_RATE } from '../audio.js';
import { cleanWhisperText } from '../whisper-text.js';
import { ProviderConfigError } from '../provider.js';

/**
 * Any server that implements `POST /v1/audio/transcriptions`.
 * This covers self-hosted open-source servers such as Speaches
 * (faster-whisper), LocalAI or vLLM serving Whisper, and hosted APIs that
 * copy the same shape. Real-time behaviour comes from ChunkedSession.
 */
export function createOpenAiCompatibleProvider({ openaiCompatible: cfg, chunking, prompts }) {
  if (!cfg.baseUrl) throw new ProviderConfigError('Set OPENAI_COMPAT_BASE_URL to your server, for example http://localhost:8000/v1');
  const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;

  const engine = {
    async transcribe(audio, { language, prompt = '', stylePrompt = '' }) {
      const int16 = new Int16Array(audio.length);
      for (let i = 0; i < audio.length; i++) int16[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32768)));

      const form = new FormData();
      form.append('file', new Blob([encodeWav(int16)], { type: 'audio/wav' }), 'audio.wav');
      form.append('model', cfg.model);
      form.append('response_format', 'json');
      form.append('temperature', '0');
      if (prompt) form.append('prompt', prompt);
      if (language && language !== 'auto') form.append('language', language.split('-')[0]);

      const res = await fetch(endpoint, {
        method: 'POST',
        body: form,
        headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Transcription server returned ${res.status}: ${body.slice(0, 200)}`);
      }
      const json = await res.json();
      return { text: cleanWhisperText(json.text, { seconds: audio.length / SAMPLE_RATE, prompt: stylePrompt }), language: json.language };
    },
  };

  return {
    id: 'openai-compatible',
    label: 'OpenAI-compatible server (e.g. self-hosted faster-whisper)',
    model: cfg.model,
    streaming: false,
    createSession: (opts) => new ChunkedSession(engine, { ...opts, chunking, prompts }),
    engine,
  };
}
