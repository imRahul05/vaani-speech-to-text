import { createWhisperCppProvider } from './providers/whisper-cpp.js';
import { createWhisperLocalProvider } from './providers/whisper-local.js';
import { createOpenAiCompatibleProvider } from './providers/openai-compatible.js';
import { createDeepgramProvider } from './providers/deepgram.js';
import { createGeminiLiveProvider } from './providers/gemini-live.js';
import { createMockProvider } from './providers/mock.js';
import { ProviderConfigError } from './provider.js';

/**
 * Every engine the app knows, in the order the UI lists them. Add one by
 * writing a factory that returns the SttProvider shape (see provider.js).
 */
export const PROVIDERS = {
  'whisper-cpp': createWhisperCppProvider,
  'whisper-local': createWhisperLocalProvider,
  deepgram: createDeepgramProvider,
  gemini: createGeminiLiveProvider,
  'openai-compatible': createOpenAiCompatibleProvider,
  mock: createMockProvider,
};

/** How each engine is presented in the UI. */
export const ENGINE_INFO = {
  'whisper-cpp': { name: 'Whisper Turbo', kind: 'local', blurb: 'Whisper large-v3-turbo on whisper.cpp. Best open-source accuracy for Hindi and Hinglish, runs on your computer.' },
  'whisper-local': { name: 'Whisper in Node', kind: 'local', blurb: 'Whisper inside Node with no extra install. Slower; good when whisper.cpp is not set up.' },
  deepgram: { name: 'Deepgram Nova-3', kind: 'cloud', blurb: 'Hosted, streams word by word, handles Hindi and English switching. Needs an API key.' },
  gemini: { name: 'Gemini Live', kind: 'cloud', blurb: 'Google Gemini live transcription. Streams, multilingual. Needs an API key.' },
  'openai-compatible': { name: 'Your Whisper server', kind: 'self-hosted', blurb: 'Any server with an OpenAI style /audio/transcriptions endpoint, such as faster-whisper.' },
  mock: { name: 'Mock', kind: 'test', blurb: 'No model. For tests and trying the interface.' },
};

/** Build the provider selected by STT_PROVIDER. */
export function createSttProvider(sttConfig, deps) {
  const factory = PROVIDERS[sttConfig.provider];
  if (!factory) {
    throw new ProviderConfigError(
      `Unknown STT_PROVIDER "${sttConfig.provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}`,
    );
  }
  return factory(sttConfig, deps);
}

/**
 * Build every engine that can be offered, so the UI can switch between them
 * per recording. An engine whose settings are missing (no API key, ...) is
 * still listed, with the reason, so people know what it takes to enable it.
 * The mock engine is only offered when it is the default (tests, demos).
 */
export function createEngines(sttConfig, { factories = PROVIDERS } = {}) {
  if (!factories[sttConfig.provider]) {
    throw new ProviderConfigError(
      `Unknown STT_PROVIDER "${sttConfig.provider}". Use one of: ${Object.keys(factories).join(', ')}`,
    );
  }
  const engines = new Map();
  for (const [id, factory] of Object.entries(factories)) {
    if (id === 'mock' && sttConfig.provider !== 'mock') continue;
    if (id === 'whisper-local' && process.env.RENDER === 'true' && sttConfig.provider !== 'whisper-local') continue;
    try {
      engines.set(id, { id, provider: factory(sttConfig), setupError: null });
    } catch (err) {
      if (!(err instanceof ProviderConfigError)) throw err;
      if (id === sttConfig.provider) throw err; // the default engine must work
      engines.set(id, { id, provider: null, setupError: err.message });
    }
  }
  const defaultId = sttConfig.provider;

  const describe = ({ id, provider, setupError }) => {
    const info = ENGINE_INFO[id] ?? { name: id, kind: 'other', blurb: '' };
    const status = provider ? (provider.status?.() ?? { state: 'ready', detail: '' }) : { state: 'needs-setup', detail: setupError };
    return {
      id,
      name: info.name,
      kind: info.kind,
      blurb: info.blurb,
      model: provider?.model ?? null,
      streaming: provider?.streaming ?? false,
      default: id === defaultId,
      available: Boolean(provider),
      ...status,
    };
  };

  return {
    defaultId,
    get default() {
      return engines.get(defaultId).provider;
    },
    /** The provider for an id, or null if unknown / not configured. */
    get(id) {
      return engines.get(id ?? defaultId)?.provider ?? null;
    },
    list: () => [...engines.values()].map(describe),
    describe: (id) => (engines.has(id) ? describe(engines.get(id)) : null),
    close: () => {
      for (const { provider } of engines.values()) provider?.close?.();
    },
  };
}

export { LANGUAGES, normalizeLanguage } from './provider.js';
