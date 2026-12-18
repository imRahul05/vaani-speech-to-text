import 'dotenv/config';

const int = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return value;
};

const float = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) throw new Error(`${name} must be a number, got "${raw}"`);
  return value;
};

const str = (name, fallback = undefined) => {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? fallback : raw;
};

/** A dtype is either one string ("q8") or a per-file JSON map ({"encoder_model":"fp32",...}). */
const dtype = (name, fallback) => {
  const raw = str(name);
  if (raw === undefined) return fallback;
  if (raw.trim().startsWith('{')) {
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error(`${name} must be a dtype like "q8" or a JSON object, got "${raw}"`);
    }
  }
  return raw;
};

const bool = (name, fallback) => {
  const raw = str(name);
  if (raw === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
};

/**
 * All runtime configuration, read once from the environment.
 * See .env.example for documentation of every variable.
 */
export function loadConfig() {
  return {
    port: int('PORT', 3000),
    host: str('HOST', '127.0.0.1'), // only this computer; set 0.0.0.0 to open it to your network

    database: {
      url: str('DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/stt'),
      // auto: use TLS when the URL asks for it (sslmode=require, as Neon URLs do)
      ssl: str('DATABASE_SSL', 'auto'),
      poolMax: int('DATABASE_POOL_MAX', 10),
      migrateOnStart: bool('MIGRATE_ON_START', true),
    },

    stt: {
      provider: str('STT_PROVIDER', 'whisper-cpp'),
      defaultLanguage: str('STT_DEFAULT_LANGUAGE', 'hi'),
      maxSessionSeconds: int('STT_MAX_SESSION_SECONDS', 900),

      // Voice activity detection + live partial results, used by the batch
      // engines (whisper-cpp, whisper-local, openai-compatible, mock).
      chunking: {
        partialIntervalMs: int('STT_PARTIAL_INTERVAL_MS', 500),
        silenceMs: int('VAD_SILENCE_MS', 1000),
        maxSegmentMs: int('VAD_MAX_SEGMENT_MS', 20000),
        minSpeechMs: int('VAD_MIN_SPEECH_MS', 250),
        prerollMs: int('VAD_PREROLL_MS', 300),
        threshold: float('VAD_THRESHOLD', 0.008),
      },

      // Initial prompts steer Whisper's writing style. The Hindi one is written
      // the way Hinglish is usually typed (Devanagari Hindi, Latin English), so
      // English words stay in English instead of being transliterated.
      prompts: {
        hi: str('WHISPER_PROMPT_HI', 'नमस्ते, आज की meeting में हम project timeline और next steps discuss करेंगे। ठीक है, let\'s start.'),
        en: str('WHISPER_PROMPT_EN', ''),
        auto: str('WHISPER_PROMPT_AUTO', ''),
      },

      whisperCpp: {
        // Use an already-running whisper.cpp server, or leave empty to let the app start one.
        url: str('WHISPER_CPP_URL'),
        secret: str('WHISPER_CPP_SECRET'),
        bin: str('WHISPER_CPP_BIN'),
        model: str('WHISPER_CPP_MODEL', './models/ggml-large-v3-turbo-q8_0.bin'),
        host: str('WHISPER_CPP_HOST', '127.0.0.1'),
        port: int('WHISPER_CPP_PORT', 8178),
        threads: int('WHISPER_CPP_THREADS', 0), // 0 = pick from CPU count
        // Extra command-line flags for whisper-server, e.g. "-ng" to turn off the GPU.
        extraArgs: str('WHISPER_CPP_ARGS', ''),
        beamSize: int('WHISPER_CPP_BEAM_SIZE', 5), // finals only; live partials use greedy decoding
        startupTimeoutMs: int('WHISPER_CPP_STARTUP_TIMEOUT_MS', 180000),
        requestTimeoutMs: int('WHISPER_CPP_TIMEOUT_MS', 60000),
        retryAfterMs: 10000,
      },

      whisperLocal: {
        model: str('WHISPER_MODEL', 'onnx-community/whisper-large-v3-turbo'),
        // A full-precision encoder keeps accuracy; the 4-bit decoder keeps it fast.
        dtype: dtype('WHISPER_DTYPE', { encoder_model: 'fp32', decoder_model_merged: 'q4' }),
        cacheDir: str('MODEL_CACHE_DIR', './.models'),
        allowRemoteModels: bool('WHISPER_ALLOW_DOWNLOAD', true),
      },

      openaiCompatible: {
        baseUrl: str('OPENAI_COMPAT_BASE_URL'), // e.g. http://localhost:8000/v1
        apiKey: str('OPENAI_COMPAT_API_KEY'),
        model: str('OPENAI_COMPAT_MODEL', 'Systran/faster-whisper-large-v3'),
        timeoutMs: int('OPENAI_COMPAT_TIMEOUT_MS', 30000),
      },

      deepgram: {
        apiKey: str('DEEPGRAM_API_KEY'),
        model: str('DEEPGRAM_MODEL', 'nova-3'),
        url: str('DEEPGRAM_URL', 'wss://api.deepgram.com/v1/listen'),
      },

      gemini: {
        apiKey: str('GEMINI_API_KEY'),
        model: str('GEMINI_MODEL', 'gemini-3.5-transcribe-live'),
        url: str(
          'GEMINI_URL',
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        ),
      },
    },
  };
}
