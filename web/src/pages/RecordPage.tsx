import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Copy, LoaderCircle, Mic, Plus, TriangleAlert, Upload, Zap } from 'lucide-react';
import { EventLog } from '../components/EventLog';
import { Grain } from '../components/Grain';
import { EnginePicker, LanguagePicker } from '../components/Pickers';
import { LiveTranscript } from '../components/LiveTranscript';
import { TranscriptActions } from '../components/TranscriptActions';
import { Waveform } from '../components/Waveform';
import { Button, Kbd } from '../components/ui';
import { clock, wordCount } from '../lib/format';
import { navigate } from '../lib/router';
import { browserRecognitionAvailable } from '../lib/speech';
import { toast } from '../lib/toast';
import type { useConfig } from '../lib/useConfig';
import { useRecorder } from '../lib/useRecorder';

type Config = ReturnType<typeof useConfig>;

/** Short clips that ship with the app (test/fixtures), streamed like a live recording. */
const SAMPLES = [
  { file: 'mixed.wav', label: 'Hinglish clip', language: 'hi' },
  { file: 'hi.wav', label: 'Hindi clip', language: 'hi' },
  { file: 'en.wav', label: 'English clip', language: 'en' },
];

const FACTS = [
  { label: '01 · Live', text: 'The sentence you are saying is transcribed again every half second.' },
  { label: '02 · Hinglish', text: 'Hindi stays in Devanagari and English words stay in English.' },
  { label: '03 · Saved', text: 'Stopping saves the text and its timed sentences to Postgres.' },
];

function EngineNotice({ state, detail, name }: { state?: string; detail?: string; name?: string }) {
  if (!state || state === 'ready' || state === 'idle') return null;
  const setup = state === 'needs-setup';
  const loading = state === 'starting';
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="w-full overflow-hidden">
      <div
        className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${
          loading ? 'border-amber-400/40 bg-amber-400/10' : setup ? 'border-line bg-solid' : 'border-rose-400/40 bg-rose-500/10'
        }`}
      >
        {loading ? <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-amber-500" /> : <TriangleAlert className={`mt-0.5 size-4 shrink-0 ${setup ? 'text-accent' : 'text-rose-500'}`} />}
        <div className="min-w-0 flex-1 leading-relaxed">
          <p className="font-medium">{loading ? `${name} is loading its model` : setup ? `${name} needs a one-time setup` : `${name} has a problem`}</p>
          <p className="text-muted">{loading ? 'The first start takes a little while. You can start talking; words appear once it is ready.' : detail}</p>
          {setup && /setup:whisper/.test(detail ?? '') && (
            <button
              onClick={() => navigator.clipboard?.writeText('pnpm setup:whisper').then(() => toast('Copied. Run it in the project folder, then restart the app.', 'success'))}
              className="mt-2 inline-flex items-center gap-2 rounded-lg bg-[var(--fg)] px-3 py-1.5 font-mono text-xs text-[var(--bg)] transition hover:opacity-90"
            >
              pnpm setup:whisper <Copy className="size-3.5 opacity-70" />
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`label-mono relative min-h-12 px-1 transition-colors ${active ? 'text-[var(--fg)]' : 'text-muted hover:text-[var(--fg)]'}`}
    >
      {children}
      {active && <motion.span layoutId="record-tab" className="absolute inset-x-0 -bottom-px h-0.5 bg-[var(--fg)]" />}
    </button>
  );
}

export function RecordPage({ cfg }: { cfg: Config }) {
  const { config, engines, engine, language, selectEngine, setLanguage, refresh } = cfg;
  const [browserPreview, setBrowserPreview] = useState(() => localStorage.getItem('vaani-preview') === '1');
  const [tab, setTab] = useState<'transcript' | 'events'>('transcript');
  const [sample, setSample] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const rec = useRecorder({
    onSaved: (t, reason) => {
      refresh();
      setSample(null);
      if (t) toast('Saved to your library', 'success', { label: 'Open', run: () => navigate(`/library?open=${t.id}`) });
      else if (reason) toast(reason, 'info');
    },
    onError: (msg) => {
      setSample(null);
      toast(msg, 'error');
    },
  });
  const { status, finals, partial, preview, elapsedMs, saved, analyserRef, events, source } = rec;
  const recording = status === 'recording';
  const busy = status !== 'idle';

  const canStart = () => {
    if (!engine) {
      toast('No speech engine is available. Check the server logs.', 'error');
      return false;
    }
    if (!engine.available) {
      toast(engine.detail, 'error');
      return false;
    }
    return true;
  };

  const toggle = () => {
    if (status === 'idle') {
      if (canStart()) void rec.start({ language, engine: engine!.id, browserPreview });
    } else void rec.stop();
  };

  const runFile = (file: Blob, lang = language) => {
    if (status !== 'idle' || !canStart()) return;
    void rec.start({ language: lang, engine: engine!.id, browserPreview: false, file });
  };

  const runSample = async (s: (typeof SAMPLES)[number]) => {
    if (status !== 'idle' || !canStart()) return;
    try {
      const res = await fetch(`/api/samples/${s.file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      setLanguage(s.language);
      setSample(s.file);
      runFile(blob, s.language);
    } catch (e) {
      toast(`Could not load the sample (${(e as Error).message}).`, 'error');
    }
  };

  // Space starts and stops a recording, unless you are typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.code !== 'Space' || e.repeat || t.closest('input, textarea, select, button, [contenteditable="true"]')) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const text = useMemo(() => finals.map((f) => f.text).join(' '), [finals]);
  const words = wordCount(text) + (partial ? wordCount(partial.text) : 0);
  const engineState = busy && rec.engine ? rec.engine : engine ? { state: engine.state, detail: engine.detail } : undefined;
  const fromFile = source === 'file';
  const statusText =
    status === 'connecting'
      ? fromFile
        ? 'Loading audio'
        : 'Opening mic'
      : status === 'finishing'
        ? 'Finishing'
        : recording
          ? fromFile
            ? 'Transcribing'
            : 'Listening'
          : saved
            ? 'Saved'
            : 'Ready';

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-7 px-4 pb-20 pt-10 sm:px-6 sm:pt-14">
      <section className="flex flex-col items-center gap-5 text-center">
        <span className="label-mono inline-flex flex-wrap items-center justify-center gap-x-2 border border-line bg-solid px-3.5 py-2 text-muted">
          {engine?.model ? engine.model.replace(/^ggml-|\.bin$/g, '') : 'Speech to text'}
          {engine?.kind === 'local' && <span className="text-accent">running on this computer</span>}
        </span>
        <h1 className="max-w-5xl text-balance font-serif text-5xl leading-[1.02] tracking-[-0.01em] sm:text-6xl md:text-7xl">Speak in Hindi, English, or both.</h1>
        <p className="max-w-xl text-balance text-base leading-relaxed text-muted sm:text-[17px]">
          Words appear as you talk, even when you switch languages mid-sentence. Every recording is saved to your library.
        </p>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {config && <LanguagePicker languages={config.languages} value={language} onChange={setLanguage} disabled={busy} />}
        {engines.length > 0 && <EnginePicker engines={engines} value={engine} onChange={selectEngine} disabled={busy} />}
      </div>

      <AnimatePresence>
        <EngineNotice key={engineState?.state} state={engineState?.state} detail={engineState?.detail} name={engine?.name} />
      </AnimatePresence>

      <section aria-label="Live transcription" className="stage relative flex flex-col items-center gap-5 overflow-hidden rounded-[28px] px-3 pb-6 pt-8 sm:px-8 sm:pt-12">
        <Grain />

        <div className="relative w-full max-w-[880px] overflow-hidden rounded-[20px] bg-solid shadow-[0_24px_60px_-24px_rgb(22_21_26/0.35)]">
          <div className="flex flex-wrap items-center gap-x-6 border-b border-line px-5 sm:px-6">
            <div role="tablist" aria-label="View" className="flex gap-6">
              <Tab active={tab === 'transcript'} onClick={() => setTab('transcript')}>
                Transcript
              </Tab>
              <Tab active={tab === 'events'} onClick={() => setTab('events')}>
                Live events {events.length > 0 && <span className="text-muted">({events.length})</span>}
              </Tab>
            </div>
            <div className="ml-auto flex items-center gap-4 py-2">
              {browserRecognitionAvailable() && (
                <label
                  className="label-mono flex cursor-pointer select-none items-center gap-2 text-muted"
                  title="Shows words even sooner using your browser's speech service (Google in Chrome, Microsoft in Edge). That service receives the audio. The saved text still comes from the engine you picked."
                >
                  <Zap className="size-3.5" /> <span className="hidden sm:inline">Instant preview</span>
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={browserPreview}
                    disabled={busy}
                    onChange={(e) => {
                      setBrowserPreview(e.target.checked);
                      localStorage.setItem('vaani-preview', e.target.checked ? '1' : '0');
                    }}
                  />
                  <span className="relative h-5 w-9 rounded-full bg-[var(--line)] transition peer-checked:bg-[var(--accent)] after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-4" />
                </label>
              )}
              <span className="label-mono flex items-center gap-2 text-muted" aria-live="polite">
                <span className={`size-2 rounded-full ${recording ? 'animate-pulse bg-[var(--rec)]' : saved ? 'bg-emerald-500' : 'bg-[var(--bars)]'}`} />
                {statusText} · {words} words
              </span>
            </div>
          </div>

          {tab === 'transcript' ? (
            <LiveTranscript
              className="h-[340px] px-5 py-6 sm:px-7"
              finals={finals}
              partial={partial}
              preview={preview}
              recording={recording}
              placeholder={
                recording ? (
                  <div className="flex flex-col items-center gap-3 text-muted">
                    <div className="flex gap-1.5">
                      {[0, 1, 2].map((i) => (
                        <motion.span key={i} className="size-2 rounded-full bg-[var(--accent)]" animate={{ y: [0, -6, 0] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />
                      ))}
                    </div>
                    {fromFile ? 'Playing the audio…' : 'Listening… start talking'}
                  </div>
                ) : (
                  <div className="flex max-w-md flex-col gap-2.5">
                    <span className="font-serif text-3xl leading-tight">Your words will appear here</span>
                    <span className="text-sm leading-relaxed text-muted">
                      Press the mic and talk, or try a sample below. Try saying “कल की meeting 3 बजे है, please सबको invite भेज दो”.
                    </span>
                  </div>
                )
              }
            />
          ) : (
            <EventLog events={events} className="h-[340px] px-5 py-5 sm:px-7" />
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line px-4 py-3.5 sm:px-5">
            <button
              onClick={toggle}
              aria-label={busy ? 'Stop recording' : 'Start recording'}
              className={`relative grid size-12 shrink-0 place-items-center rounded-full transition active:scale-95 ${busy ? 'bg-[var(--rec)] text-white' : 'bg-[var(--fg)] text-[var(--bg)] hover:opacity-90'}`}
            >
              {recording && <span className="absolute inset-0 animate-ping rounded-full bg-[var(--rec)] opacity-25" />}
              {status === 'connecting' || status === 'finishing' ? (
                <LoaderCircle className="size-5 animate-spin" />
              ) : recording ? (
                <span className="relative size-3.5 rounded-[3px] bg-white" />
              ) : (
                <Mic className="size-5" />
              )}
            </button>
            <Waveform analyserRef={analyserRef} active={recording} className="min-w-40 flex-1" />
            <span className="w-12 font-mono text-sm tabular-nums text-muted">{clock(elapsedMs)}</span>
            {status === 'idle' && finals.length > 0 ? (
              <Button variant="ghost" onClick={rec.reset}>
                <Plus className="size-4" /> New
              </Button>
            ) : (
              <Button onClick={() => fileInput.current?.click()} disabled={busy} title="Transcribe an audio file through the live engine">
                <Upload className="size-4" /> Upload file
              </Button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) runFile(f);
              }}
            />
          </div>
        </div>

        <AnimatePresence>
          {status === 'idle' && finals.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="relative flex w-full max-w-[880px] flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--glass)] p-2.5 backdrop-blur-md"
            >
              <TranscriptActions title={saved?.title ?? 'transcript'} text={text} segments={finals} language={language} />
              {saved && (
                <Button variant="primary" onClick={() => navigate(`/library?open=${saved.id}`)}>
                  Open in library <ArrowRight className="size-4" />
                </Button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="relative flex flex-wrap items-center justify-center gap-2">
          <span className="label-mono mr-1 text-[var(--fg)] opacity-80">Try a sample</span>
          {SAMPLES.map((s) => {
            const playing = busy && sample === s.file;
            return (
              <button
                key={s.file}
                onClick={() => void runSample(s)}
                disabled={busy}
                className={`min-h-10 rounded-full px-4 text-sm font-medium backdrop-blur-md transition disabled:cursor-not-allowed ${
                  playing ? 'bg-[var(--fg)] text-[var(--bg)]' : 'bg-[var(--glass)] hover:bg-solid disabled:opacity-60'
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
        <p className="relative -mt-2 flex items-center gap-1.5 text-xs text-[var(--fg)] opacity-75">
          Press <Kbd>Space</Kbd> to start and stop
        </p>
      </section>

      <div className="grid overflow-hidden rounded-2xl border border-line bg-solid sm:grid-cols-3">
        {FACTS.map((f, i) => (
          <div key={f.label} className={`flex flex-col gap-1.5 px-6 py-5 ${i > 0 ? 'border-t border-line sm:border-l sm:border-t-0' : ''}`}>
            <span className="label-mono text-muted">{f.label}</span>
            <span className="text-[15px] leading-relaxed">{f.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
