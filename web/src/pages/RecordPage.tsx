import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Copy, LoaderCircle, Plus, Sparkles, TriangleAlert, Zap } from 'lucide-react';
import { EnginePicker, LanguagePicker } from '../components/Pickers';
import { LiveTranscript } from '../components/LiveTranscript';
import { MicOrb } from '../components/MicOrb';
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

const EXAMPLES = ['कल की meeting 3 बजे है, please सबको invite भेज दो', 'Mujhe Friday tak report submit karni hai', 'Let’s finalise the budget आज शाम तक'];

function EngineNotice({ state, detail, name }: { state?: string; detail?: string; name?: string }) {
  if (!state || state === 'ready' || state === 'idle') return null;
  const setup = state === 'needs-setup';
  const loading = state === 'starting';
  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="w-full max-w-2xl overflow-hidden"
    >
      <div
        className={`mt-1 flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${
          loading ? 'border-amber-400/30 bg-amber-400/10' : setup ? 'border-brand-400/30 bg-brand-500/10' : 'border-rose-400/30 bg-rose-500/10'
        }`}
      >
        {loading ? <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-amber-500" /> : <TriangleAlert className={`mt-0.5 size-4 shrink-0 ${setup ? 'text-brand-500' : 'text-rose-500'}`} />}
        <div className="min-w-0 flex-1 leading-relaxed">
          <p className="font-medium">{loading ? `${name} is loading its model` : setup ? `${name} needs a one-time setup` : `${name} has a problem`}</p>
          <p className="text-muted">{loading ? 'The first start takes a little while. You can start talking; words appear once it is ready.' : detail}</p>
          {setup && /setup:whisper/.test(detail ?? '') && (
            <button
              onClick={() => navigator.clipboard?.writeText('pnpm setup:whisper').then(() => toast('Copied. Run it in the project folder, then restart the app.', 'success'))}
              className="mt-2 inline-flex items-center gap-2 rounded-lg bg-black/80 px-3 py-1.5 font-mono text-xs text-white transition hover:bg-black dark:bg-white/10"
            >
              pnpm setup:whisper <Copy className="size-3.5 opacity-70" />
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
}

export function RecordPage({ cfg }: { cfg: Config }) {
  const { config, engines, engine, language, selectEngine, setLanguage, refresh } = cfg;
  const [browserPreview, setBrowserPreview] = useState(() => localStorage.getItem('vaani-preview') === '1');
  const rec = useRecorder({
    onSaved: (t, reason) => {
      refresh();
      if (t) toast('Saved to your library', 'success', { label: 'Open', run: () => navigate(`/library?open=${t.id}`) });
      else if (reason) toast(reason, 'info');
    },
    onError: (msg) => toast(msg, 'error'),
  });
  const { status, finals, partial, preview, elapsedMs, saved, analyserRef } = rec;
  const recording = status === 'recording';
  const busy = status !== 'idle';

  const toggle = () => {
    if (status === 'idle') {
      if (!engine) return toast('No speech engine is available. Check the server logs.', 'error');
      if (!engine.available) return toast(engine.detail, 'error');
      void rec.start({ language, engine: engine.id, browserPreview });
    } else void rec.stop();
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
  const hasTranscript = finals.length > 0 || Boolean(partial?.text || preview);

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      <AnimatePresence initial={false}>
        {!busy && !hasTranscript && (
          <motion.div
            key="hero"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10, height: 0, marginBottom: 0 }}
            className="mb-6 text-center"
          >
            <span className="panel inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-muted">
              <Sparkles className="size-3.5 text-brand-500" /> Hindi, English and Hinglish, live
            </span>
            <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
              Speak. <span className="text-gradient">Watch it write.</span>
            </h1>
            <p className="mx-auto mt-3 max-w-md text-balance text-muted">
              Words show up while you talk, even when you switch between Hindi and English mid-sentence. Every recording is saved to your library.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-wrap items-center justify-center gap-2">
        {config && <LanguagePicker languages={config.languages} value={language} onChange={setLanguage} disabled={busy} />}
        {engines.length > 0 && <EnginePicker engines={engines} value={engine} onChange={selectEngine} disabled={busy} />}
      </div>

      <AnimatePresence>
        <EngineNotice key={engineState?.state} state={engineState?.state} detail={engineState?.detail} name={engine?.name} />
      </AnimatePresence>

      <div className="mt-4 flex flex-col items-center">
        <MicOrb status={status} analyserRef={analyserRef} onClick={toggle} />
        <div className="-mt-4 flex h-6 items-center gap-2 font-mono text-sm tabular-nums">
          <AnimatePresence mode="wait">
            {recording ? (
              <motion.span key="rec" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-2 text-rose-500">
                <span className="size-2 animate-pulse rounded-full bg-rose-500" /> {clock(elapsedMs)}
              </motion.span>
            ) : status === 'finishing' ? (
              <motion.span key="fin" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-muted">
                Finishing the last words…
              </motion.span>
            ) : status === 'connecting' ? (
              <motion.span key="con" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-muted">
                Opening the microphone…
              </motion.span>
            ) : (
              <motion.span key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5 font-sans text-xs text-muted">
                Press <Kbd>Space</Kbd> or the mic to start
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className="mt-3 flex w-full justify-center">
          <Waveform analyserRef={analyserRef} active={recording} />
        </div>
      </div>

      <motion.section layout className="panel mt-6 w-full rounded-3xl p-5 shadow-xl shadow-black/[0.03] sm:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className={`size-2 rounded-full ${recording ? 'animate-pulse bg-rose-500' : saved ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
            {recording ? 'Live transcript' : saved ? 'Saved transcript' : 'Transcript'}
            <span className="text-muted">· {words} words</span>
          </div>
          {browserRecognitionAvailable() && (
            <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-muted" title="Shows words even sooner using your browser's speech service (Google in Chrome, Microsoft in Edge). That service receives the audio. The saved text still comes from the engine you picked.">
              <Zap className="size-3.5" /> Instant preview (browser speech service)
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
              <span className="relative h-5 w-9 rounded-full bg-[var(--line)] transition peer-checked:bg-brand-500 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-4" />
            </label>
          )}
        </div>

        <LiveTranscript
          finals={finals}
          partial={partial}
          preview={preview}
          recording={recording}
          placeholder={
            recording ? (
              <div className="flex flex-col items-center gap-3 text-muted">
                <div className="flex gap-1.5">
                  {[0, 1, 2].map((i) => (
                    <motion.span key={i} className="size-2 rounded-full bg-brand-500" animate={{ y: [0, -6, 0] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />
                  ))}
                </div>
                Listening… start talking
              </div>
            ) : (
              <div className="max-w-md">
                <p className="text-muted">Your words will appear here. Try saying something like:</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {EXAMPLES.map((e) => (
                    <span key={e} className="rounded-full border border-line px-3 py-1.5 text-sm">
                      “{e}”
                    </span>
                  ))}
                </div>
              </div>
            )
          }
        />

        <AnimatePresence>
          {status === 'idle' && finals.length > 0 && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <TranscriptActions title={saved?.title ?? 'transcript'} text={text} segments={finals} language={language} />
              <div className="flex gap-2">
                <Button variant="ghost" onClick={rec.reset}>
                  <Plus className="size-4" /> New
                </Button>
                {saved && (
                  <Button variant="primary" onClick={() => navigate(`/library?open=${saved.id}`)}>
                    Open in library <ArrowRight className="size-4" />
                  </Button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </div>
  );
}
