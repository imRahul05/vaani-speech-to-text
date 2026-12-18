import { UpstreamSocket } from '../streaming-socket.js';
import { ProviderConfigError } from '../provider.js';
import { samplesToMs } from '../audio.js';

/**
 * Google Gemini Live API transcription (hosted, streaming), using the
 * dedicated transcription model (default `gemini-3.5-transcribe-live`).
 * Auto-detect (`languageCodes: []`) handles code-switching; "hi" biases the
 * model towards Hindi and Indian English.
 */
export function geminiLanguageCodes(language) {
  if (language === 'auto') return [];
  if (language === 'hi') return ['hi-IN', 'en-IN'];
  if (language === 'en') return ['en-US', 'en-IN'];
  return [language];
}

export function createGeminiLiveProvider({ gemini: cfg }) {
  if (!cfg.apiKey) throw new ProviderConfigError('Add GEMINI_API_KEY to .env to use Gemini');

  return {
    id: 'gemini',
    label: 'Gemini Live transcription (hosted, streaming)',
    model: cfg.model,
    streaming: true,
    createSession({ language, onPartial, onFinal, onError }) {
      let sentSamples = 0;
      let lastFinalMs = 0;
      let finishing = false;
      let gotFinalAfterEnd = null;

      const url = new URL(cfg.url);
      url.searchParams.set('key', cfg.apiKey);
      const upstream = new UpstreamSocket(url.toString(), {
        encodeAudio: (chunk) =>
          JSON.stringify({ realtimeInput: { audio: { data: chunk.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }),
        onOpen: (s) => {
          // The setup message must go first, before any queued audio.
          s.ws.send(
            JSON.stringify({
              setup: {
                model: `models/${cfg.model}`,
                generationConfig: { responseModalities: ['TEXT'] },
                inputAudioTranscription: { languageCodes: geminiLanguageCodes(language) },
              },
            }),
          );
        },
        onError: (err) => onError(err),
        onMessage: (msg) => {
          if (msg.setupComplete) return upstream.markReady();
          if (msg.error) return onError(new Error(msg.error.message ?? 'Gemini error'));
          const content = msg.serverContent;
          if (!content) return;
          const interim = content.interimInputTranscription?.text?.trim();
          if (interim && !finishing) onPartial({ text: interim });
          const final = content.inputTranscription?.text?.trim();
          if (final) {
            // Live transcription returns no word timestamps; use stream position.
            const endMs = samplesToMs(sentSamples);
            onFinal({ text: final, startMs: lastFinalMs, endMs, language });
            lastFinalMs = endMs;
            gotFinalAfterEnd?.();
          }
        },
      });

      return {
        write(buf) {
          sentSamples += buf.length >> 1;
          upstream.writeAudio(buf);
        },
        async end() {
          finishing = true;
          upstream.flushAudio();
          upstream.sendJson({ realtimeInput: { audioStreamEnd: true } });
          // Wait briefly for the last finalized transcript, then close.
          await new Promise((resolve) => {
            gotFinalAfterEnd = resolve;
            setTimeout(resolve, 4000);
          });
          await upstream.close();
        },
      };
    },
  };
}
