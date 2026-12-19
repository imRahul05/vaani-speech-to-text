import { useCallback, useEffect, useRef, useState } from 'react';
import type { Segment, Transcription } from './types';
import { startBrowserPreview } from './speech';

export type RecorderStatus = 'idle' | 'connecting' | 'recording' | 'finishing';

export interface LivePartial {
  text: string;
  stableWords?: number;
}

export interface EngineProgress {
  state: string;
  detail?: string;
}

export interface LiveEvent {
  id: number;
  kind: string;
  atMs: number;
  body: string;
}

interface StartOptions {
  language: string;
  engine: string;
  browserPreview: boolean;
  /** Transcribe an audio file (any format the browser can decode) instead of the microphone. */
  file?: Blob;
}

const SAMPLE_RATE = 16000;
const CHUNK = 1600; // 100 ms, the same size the microphone worklet sends

/** Decode an audio file and turn it into 16 kHz mono PCM16, what the server expects. */
async function fileToPcm(ctx: AudioContext, file: Blob) {
  const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE)), SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const mono = (await offline.startRendering()).getChannelData(0);
  const pcm = new Int16Array(mono.length);
  for (let i = 0; i < mono.length; i++) {
    const v = Math.max(-1, Math.min(1, mono[i]));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return { decoded, pcm };
}

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Microphone access is blocked. Allow it from the address bar and try again.',
  NotFoundError: 'No microphone was found. Plug one in and try again.',
  NotReadableError: 'Another app is using the microphone.',
  SecurityError: 'The browser only allows the microphone on https or localhost.',
};

/**
 * Microphone -> AudioWorklet (16 kHz PCM16) -> WebSocket -> live results.
 * Everything a recording page needs, in one hook.
 */
export function useRecorder({ onSaved, onError }: { onSaved?: (t: Transcription | null, reason?: string) => void; onError?: (msg: string) => void } = {}) {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [finals, setFinals] = useState<Segment[]>([]);
  const [partial, setPartial] = useState<LivePartial | null>(null);
  const [preview, setPreview] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [engine, setEngine] = useState<EngineProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Transcription | null>(null);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [source, setSource] = useState<'mic' | 'file' | null>(null);

  const analyserRef = useRef<AnalyserNode | null>(null);
  const audio = useRef<{ ctx: AudioContext; stream: MediaStream | null; capture?: AudioWorkletNode; flushed?: () => void } | null>(null);
  const feeder = useRef<number | null>(null);
  const began = useRef(0);
  const eventId = useRef(0);
  const stopRef = useRef<() => Promise<void>>(async () => {});
  // Bumped whenever a recording is cancelled or replaced, so a start() that is
  // still waiting (for example on the microphone prompt) knows to give up.
  const runRef = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const stopPreview = useRef<(() => void) | null>(null);
  const timer = useRef<number | null>(null);
  const statusRef = useRef<RecorderStatus>('idle');
  const callbacks = useRef({ onSaved, onError });
  callbacks.current = { onSaved, onError };

  /** The "Live events" tab: every message on the socket, newest last. */
  const logEvent = useCallback((kind: string, data: Record<string, unknown>) => {
    const body = JSON.stringify(data);
    const atMs = began.current ? Date.now() - began.current : 0;
    setEvents((list) => [...list.slice(-79), { id: ++eventId.current, kind, atMs, body: body.length > 280 ? `${body.slice(0, 280)}…` : body }]);
  }, []);

  const setStatusBoth = (s: RecorderStatus) => {
    statusRef.current = s;
    setStatus(s);
  };

  const stopAudio = useCallback(() => {
    stopPreview.current?.();
    stopPreview.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (feeder.current) clearInterval(feeder.current);
    feeder.current = null;
    const a = audio.current;
    audio.current = null;
    analyserRef.current = null;
    if (a) {
      a.stream?.getTracks().forEach((t) => t.stop());
      void a.ctx.close().catch(() => {});
    }
  }, []);

  const fail = useCallback(
    (message: string) => {
      runRef.current++;
      stopAudio();
      wsRef.current?.close();
      wsRef.current = null;
      setError(message);
      setStatusBoth('idle');
      callbacks.current.onError?.(message);
    },
    [stopAudio],
  );

  /** Open the socket, send "start", and handle everything the server sends back. */
  const openSocket = ({ language, engineId, browserPreview, onReady }: { language: string; engineId: string; browserPreview: boolean; onReady?: () => void }) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/transcribe`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;
    let ready = false;

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ type: 'start', language, engine: engineId }));
      logEvent('start', { language, engine: engineId });
    });

    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data as string);
      const { type, ...data } = msg;
      logEvent(type, type === 'saved' ? { id: msg.transcription?.id ?? null, title: msg.transcription?.title ?? null, reason: msg.reason } : data);
      switch (type) {
        case 'ready': {
          ready = true;
          setEngine(msg.engine ? { state: msg.engine.state, detail: msg.engine.detail } : null);
          setStatusBoth('recording');
          began.current = Date.now();
          timer.current = window.setInterval(() => setElapsedMs(Date.now() - began.current), 200);
          if (browserPreview) stopPreview.current = startBrowserPreview(language, setPreview);
          onReady?.();
          break;
        }
        case 'engine':
          setEngine({ state: msg.state, detail: msg.detail });
          break;
        case 'partial':
          // An empty partial means the sentence ended without words.
          setPartial(msg.text ? { text: msg.text, stableWords: msg.stableWords } : null);
          break;
        case 'final':
          setFinals((f) => [...f, { text: msg.text, startMs: msg.startMs, endMs: msg.endMs, language: msg.language }]);
          setPartial(null);
          setPreview('');
          break;
        case 'saved':
          stopAudio(); // also covers a stop the server made (time limit)
          setSaved(msg.transcription);
          setPartial(null);
          setStatusBoth('idle');
          ws.close();
          wsRef.current = null;
          callbacks.current.onSaved?.(msg.transcription, msg.reason);
          break;
        case 'error':
          if (!ready) fail(msg.message);
          else {
            setError(msg.message);
            callbacks.current.onError?.(msg.message);
          }
          break;
      }
    };

    ws.onerror = () => {
      if (statusRef.current !== 'idle') fail('Could not reach the Vaani server. Is it still running?');
    };
    ws.onclose = () => {
      if (wsRef.current === ws && statusRef.current !== 'idle') fail('The connection to the server closed unexpectedly.');
    };
    return ws;
  };

  /**
   * Stream an audio file through the same live pipeline as the microphone, in
   * real time (100 ms every 100 ms), while playing it so you can hear it.
   */
  const startFile = async (file: Blob, run: number, stale: () => boolean, { language, engineId }: { language: string; engineId: string }) => {
    const ctx = new AudioContext();
    audio.current = { ctx, stream: null };
    let decoded: AudioBuffer;
    let pcm: Int16Array;
    try {
      ({ decoded, pcm } = await fileToPcm(ctx, file));
    } catch {
      if (stale()) return;
      return fail('Could not read that audio file. Try a WAV, MP3, M4A or WebM file.');
    }
    if (stale() || audio.current?.ctx !== ctx) return;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.6;
    analyser.connect(ctx.destination);
    analyserRef.current = analyser;

    const ws = openSocket({
      language,
      engineId,
      browserPreview: false,
      onReady: () => {
        if (run !== runRef.current) return;
        const player = ctx.createBufferSource();
        player.buffer = decoded;
        player.connect(analyser);
        player.start();
        // The audio, then a second of silence so the last sentence is finished.
        const total = pcm.length + SAMPLE_RATE;
        let offset = 0;
        feeder.current = window.setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (offset >= total) {
            if (feeder.current) clearInterval(feeder.current);
            feeder.current = null;
            void stopRef.current();
            return;
          }
          const chunk = offset < pcm.length ? pcm.slice(offset, offset + CHUNK) : new Int16Array(CHUNK);
          ws.send(chunk.buffer);
          offset += CHUNK;
        }, 100);
      },
    });
  };

  const start = useCallback(
    async ({ language, engine: engineId, browserPreview, file }: StartOptions) => {
      if (statusRef.current !== 'idle') return;
      const run = ++runRef.current;
      const stale = () => run !== runRef.current;
      setStatusBoth('connecting');
      setFinals([]);
      setPartial(null);
      setPreview('');
      setError(null);
      setSaved(null);
      setEngine(null);
      setElapsedMs(0);
      setEvents([]);
      setSource(file ? 'file' : 'mic');
      began.current = 0;

      if (file) return startFile(file, run, stale, { language, engineId });

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true },
        });
      } catch (err) {
        if (stale()) return;
        const name = (err as DOMException).name;
        return fail(MIC_ERRORS[name] ?? `Could not open the microphone: ${(err as Error).message}`);
      }
      if (stale()) {
        // Cancelled while the browser was asking for the microphone.
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const ctx = new AudioContext();
      audio.current = { ctx, stream };
      try {
        await ctx.audioWorklet.addModule('/pcm-worklet.js');
      } catch {
        if (stale()) return;
        return fail('This browser cannot process audio here. Try a current Chrome, Edge, Safari or Firefox.');
      }
      if (stale() || audio.current?.ctx !== ctx) return; // stopped while loading
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.6;
      const capture = new AudioWorkletNode(ctx, 'pcm-capture');
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(analyser);
      source.connect(capture);
      capture.connect(mute).connect(ctx.destination); // keeps the worklet running everywhere
      analyserRef.current = analyser;
      audio.current.capture = capture;

      const ws = openSocket({ language, engineId, browserPreview });
      const queued: ArrayBuffer[] = [];
      ws.addEventListener('open', () => {
        for (const chunk of queued.splice(0)) ws.send(chunk);
      });
      capture.port.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
        if (e.data === 'flushed') {
          if (audio.current?.ctx === ctx) audio.current.flushed?.();
          return;
        }
        const chunk = e.data as ArrayBuffer;
        if (ws.readyState === WebSocket.OPEN) ws.send(chunk);
        else if (queued.length < 50) queued.push(chunk);
      };
    },
    [fail, stopAudio],
  );

  const stop = useCallback(async () => {
    if (statusRef.current === 'connecting') {
      fail('Recording cancelled.');
      return;
    }
    if (statusRef.current !== 'recording') return;
    setPreview('');
    setStatusBoth('finishing');
    stopPreview.current?.();
    stopPreview.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    // Send the audio still inside the worklet (up to 100 ms, often the last
    // word) before "stop", then release the microphone.
    const a = audio.current;
    if (a?.capture) {
      await new Promise<void>((resolve) => {
        const done = window.setTimeout(resolve, 400);
        a.flushed = () => {
          clearTimeout(done);
          resolve();
        };
        a.capture!.port.postMessage('flush');
      });
    }
    stopAudio();
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'stop' }));
      logEvent('stop', {});
    } else fail('The connection to the server closed before the recording was saved.');
  }, [fail, stopAudio, logEvent]);
  stopRef.current = stop;

  const reset = useCallback(() => {
    if (statusRef.current !== 'idle') return;
    setFinals([]);
    setPartial(null);
    setSaved(null);
    setError(null);
    setElapsedMs(0);
    setEvents([]);
  }, []);

  useEffect(
    () => () => {
      stopAudio();
      wsRef.current?.close();
    },
    [stopAudio],
  );

  return { status, finals, partial, preview, elapsedMs, engine, error, saved, events, source, analyserRef, start, stop, reset };
}
