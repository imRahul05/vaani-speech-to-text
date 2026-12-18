import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChunkedSession } from '../chunked-session.js';
import { encodeWav, SAMPLE_RATE } from '../audio.js';
import { cleanWhisperText } from '../whisper-text.js';

/**
 * Whisper large-v3-turbo through whisper.cpp, the same engine the Yogurt
 * meeting app uses. whisper.cpp is a C++ port of OpenAI's Whisper that runs
 * on Apple Silicon's GPU (Metal), on NVIDIA GPUs and on plain CPUs, and it is
 * several times faster than running Whisper in JavaScript. That speed is what
 * makes it possible to re-transcribe what you are saying every half second
 * with the large model, so words appear while you talk.
 *
 * Two ways to run it:
 *  - managed (default): the app starts `whisper-server` itself on a local
 *    port and stops it on exit. `pnpm setup:whisper` installs it and
 *    downloads the model.
 *  - external: set WHISPER_CPP_URL to a whisper-server you run yourself
 *    (another machine with a GPU, Docker, ...).
 */

const BIN_NAMES = ['whisper-server', 'whisper-cpp-server'];

/** Look for whisper-server: WHISPER_CPP_BIN, then ./vendor, then PATH, then Homebrew. */
export function findWhisperServer(explicit, { env = process.env, cwd = process.cwd() } = {}) {
  const exists = (p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (explicit) return exists(path.resolve(cwd, explicit)) ? path.resolve(cwd, explicit) : null;
  const candidates = [
    path.join(cwd, 'vendor/whisper.cpp/build/bin/whisper-server'),
    ...String(env.PATH ?? '')
      .split(path.delimiter)
      .filter(Boolean)
      .flatMap((dir) => BIN_NAMES.map((n) => path.join(dir, n))),
    ...BIN_NAMES.map((n) => `/opt/homebrew/bin/${n}`),
    ...BIN_NAMES.map((n) => `/usr/local/bin/${n}`),
  ];
  return candidates.find(exists) ?? null;
}

// verbose_json reports the language by name.
const LANGUAGE_CODES = { hindi: 'hi', english: 'en', urdu: 'ur', punjabi: 'pa', marathi: 'mr', bengali: 'bn', gujarati: 'gu', tamil: 'ta', telugu: 'te', kannada: 'kn', malayalam: 'ml', nepali: 'ne' };

const SETUP_HINT = 'Run "pnpm setup:whisper" once to install whisper.cpp and download the model.';

/**
 * Starts whisper-server and tracks its state:
 * idle -> starting -> ready, or needs-setup / error with a readable detail.
 */
export function createServerManager(cfg, { spawn = nodeSpawn, fetchImpl = fetch, findBinary = findWhisperServer, log = console } = {}) {
  const external = Boolean(cfg.url);
  const baseUrl = external ? cfg.url.replace(/\/+$/, '') : `http://${cfg.host}:${cfg.port}`;
  let state = 'idle';
  let detail = '';
  let child = null;
  let starting = null;
  let reused = false;
  const stderrTail = [];
  let badArgument = false; // whisper-server printed "unknown argument" (older build)
  // Which model a server we started uses, so a leftover server is only reused
  // when it runs the model we want.
  const recordFile = external ? null : path.join(path.dirname(path.resolve(cfg.model)), `.whisper-server-${cfg.port}.json`);
  const readRecord = () => {
    try {
      return JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    } catch {
      return null;
    }
  };
  const writeRecord = (pid, model) => {
    try {
      fs.writeFileSync(recordFile, JSON.stringify({ pid, model }));
    } catch {
      /* the models folder may be read-only; reuse checks are best effort */
    }
  };
  const clearRecord = () => {
    try {
      if (readRecord()?.pid === ownPid) fs.unlinkSync(recordFile);
    } catch {
      /* already gone */
    }
  };
  let ownPid = null;

  const set = (s, d = '') => {
    state = s;
    detail = d;
  };

  const authHeaders = cfg.secret ? { 'x-whisper-secret': cfg.secret } : undefined;

  async function healthy() {
    try {
      const res = await fetchImpl(`${baseUrl}/health`, { headers: authHeaders, signal: AbortSignal.timeout(2000) });
      return res.status === 200;
    } catch {
      return false;
    }
  }

  async function waitHealthy(deadline, isDead) {
    while (Date.now() < deadline) {
      if (isDead()) return false;
      if (await healthy()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  async function startManaged() {
    const modelPath = path.resolve(cfg.model);
    if (!fs.existsSync(modelPath)) {
      set('needs-setup', `The model file ${cfg.model} is missing. ${SETUP_HINT}`);
      throw new Error(detail);
    }
    // A server left over from an earlier run (or started by hand) is fine to
    // reuse, unless we know it was started with a different model.
    if (await healthy()) {
      const record = readRecord();
      if (record?.model && record.model !== modelPath) {
        set('error', `A whisper.cpp server with another model (${path.basename(record.model)}) is already running on port ${cfg.port}. Stop it (process ${record.pid}) or set WHISPER_CPP_PORT to another port, then try again.`);
        throw new Error(detail);
      }
      reused = true;
      if (!record) log.warn?.(`[stt] reusing a whisper.cpp server that was already running at ${baseUrl}; make sure it runs ${path.basename(modelPath)}`);
      set('ready', `Using the whisper.cpp server already running at ${baseUrl}`);
      return;
    }
    const bin = findBinary(cfg.bin);
    if (!bin) {
      set('needs-setup', cfg.bin ? `WHISPER_CPP_BIN points to ${cfg.bin}, which does not exist. ${SETUP_HINT}` : `whisper-server was not found. ${SETUP_HINT}`);
      throw new Error(detail);
    }
    const threads = cfg.threads > 0 ? cfg.threads : Math.max(2, Math.min(8, (os.availableParallelism?.() ?? os.cpus().length) - 1));
    const args = ['-m', modelPath, '--host', cfg.host, '--port', String(cfg.port), '-t', String(threads)];
    if (cfg.extraArgs) args.push(...cfg.extraArgs.split(/\s+/).filter(Boolean));
    // -nlp skips an extra language-detection pass per request (newer builds only).
    try {
      await launch(bin, [...args, '-nlp'], modelPath);
    } catch (err) {
      if (!badArgument) throw err;
      log.log('[stt] this whisper-server build does not know -nlp; starting it without');
      stderrTail.length = 0;
      badArgument = false;
      await launch(bin, args, modelPath);
    }
  }

  async function launch(bin, args, modelPath) {
    set('starting', `Loading ${path.basename(modelPath)} into whisper.cpp`);
    log.log(`[stt] starting ${bin} ${args.join(' ')}`);

    let exited = null;
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    child = proc;
    const keep = (buf) => {
      for (const line of String(buf).split('\n')) {
        if (!line.trim()) continue;
        // Checked per line: the usage text printed after it would push it out of the tail.
        if (/unknown argument|invalid argument/i.test(line)) badArgument = true;
        stderrTail.push(line);
        if (stderrTail.length > 30) stderrTail.shift();
      }
    };
    proc.stdout?.on('data', keep);
    proc.stderr?.on('data', keep);
    proc.on('error', (err) => {
      exited = err.message;
    });
    proc.on('exit', (code, signal) => {
      exited = exited ?? `exited with ${signal ?? `code ${code}`}`;
      if (child !== proc) return; // an older process we already replaced
      child = null;
      clearRecord();
      if (state === 'ready') set('error', `whisper-server stopped (${exited}). It will be restarted on the next recording.`);
    });

    const ok = await waitHealthy(Date.now() + cfg.startupTimeoutMs, () => exited !== null);
    if (!ok) {
      const last = stderrTail.slice(-4).join(' | ');
      stop();
      set('error', `whisper-server did not start${exited ? ` (${exited})` : ' in time'}.${last ? ` Last output: ${last}` : ''}`);
      throw new Error(detail);
    }
    ownPid = proc.pid;
    if (proc.pid) writeRecord(proc.pid, modelPath);
    set('ready', `whisper.cpp is running ${path.basename(modelPath)}`);
    log.log(`[stt] whisper.cpp ready at ${baseUrl}`);
  }

  async function startExternal() {
    set('starting', `Connecting to ${baseUrl}`);
    if (!(await waitHealthy(Date.now() + 5000, () => false))) {
      set('error', `No whisper.cpp server answered at ${baseUrl} (WHISPER_CPP_URL).`);
      throw new Error(detail);
    }
    set('ready', `Connected to the whisper.cpp server at ${baseUrl}`);
  }

  let lastFailure = null;
  function ensure() {
    if (state === 'ready' && (external || child || reused)) return Promise.resolve();
    // Do not hammer a server that just failed to start; every audio chunk would retry.
    if (!starting && lastFailure && Date.now() - lastFailure.at < cfg.retryAfterMs) return Promise.reject(lastFailure.error);
    if (!starting) {
      starting = (external ? startExternal() : startManaged())
        .then(
          () => {
            lastFailure = null;
          },
          (error) => {
            lastFailure = { at: Date.now(), error };
            throw error;
          },
        )
        .finally(() => {
          starting = null;
        });
    }
    return starting;
  }

  function stop() {
    if (child) {
      child.kill('SIGTERM');
      child = null;
      clearRecord();
    }
  }
  process.once('exit', stop);

  /** Called when a request could not reach the server, so the next one reconnects or restarts it. */
  function markDown(reason) {
    reused = false;
    if (state === 'ready') set('error', `Lost the connection to whisper.cpp (${reason}). Retrying on the next request.`);
  }

  return {
    baseUrl,
    ensure,
    stop,
    markDown,
    status() {
      if (state === 'idle' && !external) {
        if (!fs.existsSync(path.resolve(cfg.model))) return { state: 'needs-setup', detail: `The model file ${cfg.model} is missing. ${SETUP_HINT}` };
        if (!findBinary(cfg.bin)) return { state: 'needs-setup', detail: `whisper-server was not found. ${SETUP_HINT}` };
        return { state, detail: 'Starts on the first recording' };
      }
      return { state, detail };
    },
  };
}

export function createWhisperCppProvider(sttConfig, deps = {}) {
  const { whisperCpp: cfg, chunking, prompts } = sttConfig;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const manager = deps.manager ?? createServerManager(cfg, { ...deps, fetchImpl });

  const engine = {
    async transcribe(audio, { language, partial, prompt = '', stylePrompt = '' }) {
      await manager.ensure();
      const pcm = new Int16Array(audio.length);
      for (let i = 0; i < audio.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32767)));
      const form = new FormData();
      form.append('file', new Blob([encodeWav(pcm)], { type: 'audio/wav' }), 'audio.wav');
      // Finals use verbose_json for per-segment confidence and the detected language.
      form.append('response_format', partial ? 'json' : 'verbose_json');
      form.append('language', language === 'auto' ? 'auto' : language.split('-')[0]);
      form.append('temperature', '0');
      // Finals may retry at a higher temperature when decoding fails; partials must be quick.
      form.append('temperature_inc', partial ? '0' : '0.2');
      if (!partial && cfg.beamSize > 1) form.append('beam_size', String(cfg.beamSize));
      form.append('no_timestamps', 'true');
      form.append('suppress_non_speech', 'true');
      if (prompt) form.append('prompt', prompt);

      let res;
      try {
        res = await fetchImpl(`${manager.baseUrl}/inference`, {
          method: 'POST',
          headers: cfg.secret ? { 'x-whisper-secret': cfg.secret } : undefined,
          body: form,
          signal: AbortSignal.timeout(cfg.requestTimeoutMs),
        });
      } catch (err) {
        if (err.name !== 'TimeoutError') manager.markDown?.(err.cause?.code ?? err.message);
        throw new Error(err.name === 'TimeoutError' ? 'whisper.cpp took too long to answer' : `Could not reach whisper.cpp: ${err.cause?.code ?? err.message}`);
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`whisper.cpp returned HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}`);
      }
      const json = await res.json();
      if (json.error) throw new Error(`whisper.cpp: ${json.error}`);
      // Drop segments Whisper itself thinks are not speech.
      const segments = Array.isArray(json.segments) && json.segments.length ? json.segments : null;
      const raw = segments
        ? segments
            // Hindi naturally scores a lower log-probability than English, so only
            // drop a segment when Whisper is near-certain it is not speech.
            .filter((s) => !(Number(s.no_speech_prob) > 0.85 && Number(s.avg_logprob) < -1.2))
            .map((s) => s.text)
            .join(' ')
        : json.text;
      const text = cleanWhisperText(raw, { seconds: audio.length / SAMPLE_RATE, prompt: stylePrompt });
      const name = typeof json.language === 'string' ? json.language.toLowerCase() : '';
      const detected = LANGUAGE_CODES[name] ?? (name.length === 2 ? name : undefined);
      return { text, language: language === 'auto' ? (detected ?? 'auto') : language };
    },
  };

  return {
    id: 'whisper-cpp',
    label: 'Whisper large-v3-turbo (whisper.cpp, runs on your computer)',
    shortLabel: 'Whisper Turbo',
    model: path.basename(cfg.model),
    kind: 'local',
    streaming: false,
    status: manager.status,
    warmup: () => manager.ensure(),
    close: () => manager.stop(),
    createSession: (opts) => new ChunkedSession(engine, { ...opts, chunking, prompts }),
    engine,
  };
}
