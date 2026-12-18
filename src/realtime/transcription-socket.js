import { WebSocketServer } from 'ws';
import { normalizeLanguage } from '../stt/index.js';
import { titleFromText } from '../routes/transcriptions.js';

/**
 * WebSocket protocol (path: /ws/transcribe)
 *
 * client -> server
 *   {"type":"start","language":"hi","engine":"whisper-cpp","title":"optional"}
 *                                                         begin a recording (engine optional)
 *   <binary frames>                                       16 kHz mono PCM16 LE
 *   {"type":"stop"}                                       finish and save
 *
 * server -> client
 *   {"type":"ready","provider":"whisper-cpp","model":"...","language":"hi","engine":{...status}}
 *   {"type":"engine","state":"starting|ready","detail":"..."}  model loading progress
 *   {"type":"partial","text":"...","stableWords":3}        live, may change; the first
 *                                                         stableWords words are unlikely to
 *                                                         change (batch engines only)
 *   {"type":"final","text":"...","startMs":0,"endMs":1800,"index":0}
 *   {"type":"saved","transcription":{...}}                after stop
 *   {"type":"error","message":"..."}
 *
 * One socket can record several times (start/stop/start/stop...). If the
 * socket drops mid-recording, whatever was recognised is still saved.
 */
export function attachTranscriptionSocket(server, { engines, repo, config, log = console }) {
  const wss = new WebSocketServer({ server, path: '/ws/transcribe', maxPayload: 1024 * 1024 });

  wss.on('connection', (ws) => {
    let recording = null;

    const send = (msg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };

    const start = (msg) => {
      if (recording) return send({ type: 'error', message: 'Already recording; send "stop" first' });
      const language = normalizeLanguage(msg.language, config.defaultLanguage);
      const engineId = typeof msg.engine === 'string' && msg.engine ? msg.engine : engines.defaultId;
      const provider = engines.get(engineId);
      if (!provider) {
        const info = engines.describe(engineId);
        return send({ type: 'error', message: info ? `${info.name} is not set up: ${info.detail}` : `Unknown engine "${engineId}"` });
      }
      const state = {
        provider,
        errors: new Set(),
        language,
        title: typeof msg.title === 'string' ? msg.title.trim().slice(0, 200) : '',
        finals: [],
        bytes: 0,
        maxBytes: config.maxSessionSeconds * 16_000 * 2,
        session: null,
        failed: false,
      };
      try {
        state.session = provider.createSession({
          language,
          onPartial: ({ text, stableWords }) => send({ type: 'partial', text, stableWords }),
          onFinal: (seg) => {
            state.finals.push(seg);
            send({ type: 'final', ...seg, index: state.finals.length - 1 });
          },
          onError: (err) => {
            // The same failure tends to repeat for every chunk; report it once.
            if (state.errors.has(err.message)) return;
            state.errors.add(err.message);
            log.error('[stt]', err.message);
            send({ type: 'error', message: `Speech engine error: ${err.message}` });
          },
        });
      } catch (err) {
        return send({ type: 'error', message: err.message });
      }
      recording = state;
      const status = engines.describe(engineId);
      send({ type: 'ready', provider: provider.id, model: provider.model, language, engine: status });
      if (provider.warmup && status.state !== 'ready') {
        send({ type: 'engine', state: 'starting', detail: status.detail });
        provider.warmup().then(
          () => send({ type: 'engine', ...engines.describe(engineId), state: 'ready' }),
          // Tell the UI it failed now, instead of leaving it on "loading".
          () => send({ type: 'engine', ...engines.describe(engineId) }),
        );
      }
    };

    const stop = async () => {
      const state = recording;
      if (!state) return;
      recording = null;
      try {
        await state.session.end();
      } catch (err) {
        send({ type: 'error', message: `Speech engine error: ${err.message}` });
      }
      const text = state.finals.map((s) => s.text).join(' ').trim();
      if (!text) {
        send({ type: 'saved', transcription: null, reason: 'No speech was recognised' });
        return;
      }
      try {
        const saved = await repo.create({
          title: state.title || titleFromText(text),
          text,
          language: state.language,
          provider: state.provider.id,
          model: state.provider.model,
          durationMs: Math.round((state.bytes / 2 / 16_000) * 1000),
          segments: state.finals,
        });
        send({ type: 'saved', transcription: saved });
      } catch (err) {
        log.error('[db] could not save transcription:', err.message);
        send({ type: 'error', message: 'Could not save the transcription' });
        // Always finish with "saved" so the client leaves its finishing state.
        send({ type: 'saved', transcription: null, reason: 'Could not save the transcription to the database' });
      }
    };

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (!recording) return;
        recording.bytes += data.length;
        if (recording.bytes > recording.maxBytes) {
          send({ type: 'error', message: `Recording limit of ${config.maxSessionSeconds}s reached; saving` });
          return void stop();
        }
        recording.session.write(data);
        return;
      }
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return send({ type: 'error', message: 'Expected JSON control message' });
      }
      if (msg.type === 'start') start(msg);
      else if (msg.type === 'stop') void stop();
      else if (msg.type === 'ping') send({ type: 'pong' });
      else send({ type: 'error', message: `Unknown message type "${msg.type}"` });
    });

    ws.on('close', () => void stop());
  });

  return wss;
}
