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

interface StartOptions {
  language: string;
  engine: string;
  browserPreview: boolean;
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

  const analyserRef = useRef<AnalyserNode | null>(null);
  const audio = useRef<{ ctx: AudioContext; stream: MediaStream; capture?: AudioWorkletNode; flushed?: () => void } | null>(null);
  // Bumped whenever a recording is cancelled or replaced, so a start() that is
  // still waiting (for example on the microphone prompt) knows to give up.
  const runRef = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const stopPreview = useRef<(() => void) | null>(null);
  const timer = useRef<number | null>(null);
  const statusRef = useRef<RecorderStatus>('idle');
  const callbacks = useRef({ onSaved, onError });
  callbacks.current = { onSaved, onError };

  const setStatusBoth = (s: RecorderStatus) => {
    statusRef.current = s;
    setStatus(s);
  };

  const stopAudio = useCallback(() => {
    stopPreview.current?.();
    stopPreview.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const a = audio.current;
    audio.current = null;
    analyserRef.current = null;
    if (a) {
      a.stream.getTracks().forEach((t) => t.stop());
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

  const start = useCallback(
    async ({ language, engine: engineId, browserPreview }: StartOptions) => {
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

      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/transcribe`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      const queued: ArrayBuffer[] = [];
      let ready = false;

      capture.port.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
        if (e.data === 'flushed') {
          if (audio.current?.ctx === ctx) audio.current.flushed?.();
          return;
        }
        const chunk = e.data as ArrayBuffer;
        if (ws.readyState === WebSocket.OPEN) ws.send(chunk);
        else if (queued.length < 50) queued.push(chunk);
      };

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'start', language, engine: engineId }));
        for (const chunk of queued.splice(0)) ws.send(chunk);
      };

      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data as string);
        switch (msg.type) {
          case 'ready': {
            ready = true;
            setEngine(msg.engine ? { state: msg.engine.state, detail: msg.engine.detail } : null);
            setStatusBoth('recording');
            const began = Date.now();
            timer.current = window.setInterval(() => setElapsedMs(Date.now() - began), 200);
            if (browserPreview) stopPreview.current = startBrowserPreview(language, setPreview);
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
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
    else fail('The connection to the server closed before the recording was saved.');
  }, [fail, stopAudio]);

  const reset = useCallback(() => {
    if (statusRef.current !== 'idle') return;
    setFinals([]);
    setPartial(null);
    setSaved(null);
    setError(null);
    setElapsedMs(0);
  }, []);

  useEffect(
    () => () => {
      stopAudio();
      wsRef.current?.close();
    },
    [stopAudio],
  );

  return { status, finals, partial, preview, elapsedMs, engine, error, saved, analyserRef, start, stop, reset };
}
