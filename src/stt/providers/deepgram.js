import { UpstreamSocket } from '../streaming-socket.js';
import { ProviderConfigError } from '../provider.js';

/**
 * Deepgram streaming STT (hosted). With language "hi" it uses Nova-3's
 * multilingual code-switching mode (`language=multi`) hinted to Hindi and
 * English, which suits Hinglish speech.
 */
export function buildDeepgramUrl(cfg, language) {
  const url = new URL(cfg.url);
  const params = {
    model: cfg.model,
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    interim_results: 'true',
    punctuate: 'true',
    smart_format: 'true',
    endpointing: '300',
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (language === 'hi' || language === 'auto') {
    url.searchParams.set('language', 'multi');
    if (language === 'hi') {
      url.searchParams.append('language_hint', 'hi');
      url.searchParams.append('language_hint', 'en');
    }
  } else {
    url.searchParams.set('language', language);
  }
  return url.toString();
}

export function createDeepgramProvider({ deepgram: cfg }) {
  if (!cfg.apiKey) throw new ProviderConfigError('Add DEEPGRAM_API_KEY to .env to use Deepgram');

  return {
    id: 'deepgram',
    label: 'Deepgram Nova-3 (hosted, streaming)',
    model: cfg.model,
    streaming: true,
    createSession({ language, onPartial, onFinal, onError }) {
      let finishing = false;
      const upstream = new UpstreamSocket(buildDeepgramUrl(cfg, language), {
        headers: { Authorization: `Token ${cfg.apiKey}` },
        onOpen: (s) => s.markReady(),
        onError: (err) => onError(err),
        onMessage: (msg) => {
          if (msg.type !== 'Results') return;
          const alt = msg.channel?.alternatives?.[0];
          const text = alt?.transcript?.trim();
          if (!text) return;
          if (msg.is_final) {
            const startMs = Math.round((msg.start ?? 0) * 1000);
            onFinal({ text, startMs, endMs: startMs + Math.round((msg.duration ?? 0) * 1000), language: alt.languages?.[0] ?? language });
          } else if (!finishing) {
            onPartial({ text });
          }
        },
      });

      return {
        write: (buf) => upstream.writeAudio(buf),
        async end() {
          finishing = true;
          upstream.flushAudio();
          // Ask Deepgram to flush its last finals and close the stream.
          upstream.sendJson({ type: 'CloseStream' });
          const timer = setTimeout(() => upstream.close(0), 8000);
          await upstream.closed;
          clearTimeout(timer);
        },
      };
    },
  };
}
