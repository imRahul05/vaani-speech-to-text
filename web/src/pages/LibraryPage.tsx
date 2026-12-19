import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AudioLines, Clock, FileText, Mic, Plus, Search } from 'lucide-react';
import { TranscriptSheet } from './TranscriptSheet';
import { Button, Kbd } from '../components/ui';
import { api } from '../lib/api';
import { duration, languageName, relativeTime, wordCount } from '../lib/format';
import { navigate } from '../lib/router';
import { toast } from '../lib/toast';
import type { Engine, Stats, Transcription } from '../lib/types';

const PAGE = 24;
const FILTERS = [
  { code: '', label: 'All' },
  { code: 'hi', label: 'Hinglish' },
  { code: 'en', label: 'English' },
  { code: 'auto', label: 'Auto' },
];

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-brand-500/20 px-0.5 text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/** Show the part of the text around the search match. */
function snippet(text: string, q: string) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 60) return text.slice(0, 220);
  return `…${text.slice(i - 50, i + 170)}`;
}

function Card({ t, q, index, engineName, onOpen }: { t: Transcription; q: string; index: number; engineName: string; onOpen: () => void }) {
  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 10) * 0.035 } }}
      exit={{ opacity: 0, scale: 0.96 }}
      whileHover={{ y: -3 }}
      onClick={onOpen}
      className="group flex flex-col gap-3 rounded-2xl border border-line bg-solid p-5 text-left transition-colors hover:border-[var(--fg)]"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="label-mono text-muted" title={new Date(t.createdAt).toLocaleString()}>
          {relativeTime(t.createdAt)}
        </span>
        <span className="label-mono shrink-0 rounded-md border border-line px-2 py-0.5 text-muted">{languageName(t.language)}</span>
      </div>
      <h3 className="line-clamp-2 text-[17px] font-semibold leading-snug tracking-tight">
        <Highlight text={t.title} q={q} />
      </h3>
      <p className="line-clamp-3 text-sm leading-relaxed text-muted">
        {t.text ? <Highlight text={snippet(t.text, q)} q={q} /> : <span className="italic">Empty</span>}
      </p>
      <div className="label-mono mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-muted">
        {t.durationMs ? (
          <span className="flex items-center gap-1">
            <Clock className="size-3" /> {duration(t.durationMs)}
          </span>
        ) : null}
        <span>{wordCount(t.text)} words</span>
        <span className="ml-auto flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
          {t.provider === 'manual' ? <FileText className="size-3" /> : <AudioLines className="size-3" />} {engineName}
        </span>
      </div>
    </motion.button>
  );
}

export function LibraryPage({ engines }: { engines: Engine[] }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [language, setLanguage] = useState('');
  const [items, setItems] = useState<Transcription[] | null>(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(() => new URLSearchParams(location.search).get('open'));
  const [creating, setCreating] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const [list, s] = await Promise.all([api.list({ q: debounced, language, limit: PAGE }), api.stats()]);
      if (id !== requestId.current) return; // a newer search won
      setItems(list.items);
      setTotal(list.total);
      setStats(s);
    } catch (e) {
      setItems((prev) => prev ?? []);
      toast((e as Error).message, 'error');
    }
  }, [debounced, language]);

  useEffect(() => {
    void load();
  }, [load]);

  const more = async () => {
    if (!items) return;
    setLoadingMore(true);
    try {
      const list = await api.list({ q: debounced, language, limit: PAGE, offset: items.length });
      setItems([...items, ...list.items]);
      setTotal(list.total);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  // Cmd/Ctrl+K focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const open = (id: string | null) => {
    setOpenId(id);
    history.replaceState(null, '', id ? `/library?open=${id}` : '/library');
  };

  const engineName = (id: string) => (id === 'manual' ? 'Typed' : (engines.find((e) => e.id === id)?.name ?? id));
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-5xl leading-none sm:text-6xl">Library</h1>
          <p className="label-mono mt-3 text-muted">
            {stats ? (
              <>
                {stats.total} {stats.total === 1 ? 'transcript' : 'transcripts'} · {duration(stats.totalDurationMs)} of audio
              </>
            ) : (
              <span className="skeleton inline-block h-4 w-48 align-middle" />
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New note
          </Button>
          <Button variant="primary" onClick={() => navigate('/')}>
            <Mic className="size-4" /> Record
          </Button>
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="flex min-h-11 flex-1 items-center gap-2 rounded-full border border-line bg-solid px-4 transition focus-within:border-[var(--fg)]">
          <Search className="size-4 text-muted" />
          <input
            ref={search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search titles and text, in Hindi or English"
            className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--muted)]"
            aria-label="Search transcripts"
          />
          <Kbd>{mac ? '⌘' : 'Ctrl'} K</Kbd>
        </label>
        <div className="bg-panel-2 flex rounded-full p-1" role="radiogroup" aria-label="Filter by language">
          {FILTERS.map((f) => (
            <button
              key={f.code}
              role="radio"
              aria-checked={language === f.code}
              onClick={() => setLanguage(f.code)}
              className={`relative min-h-10 rounded-full px-4 text-sm font-medium transition-colors ${language === f.code ? 'text-[var(--fg)]' : 'text-muted hover:text-[var(--fg)]'}`}
            >
              {language === f.code && <motion.span layoutId="filter-pill" className="absolute inset-0 rounded-full bg-solid shadow-sm ring-1 ring-[var(--line)]" />}
              <span className="relative">{f.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6">
        {items === null ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="rounded-2xl border border-line bg-solid p-5">
                <div className="skeleton h-5 w-2/3" />
                <div className="skeleton mt-3 h-3.5 w-full" />
                <div className="skeleton mt-2 h-3.5 w-5/6" />
                <div className="skeleton mt-6 h-3 w-1/3" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mx-auto mt-10 max-w-md rounded-3xl border border-dashed border-line p-10 text-center">
            <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[var(--fg)] text-[var(--bg)]">
              {debounced || language ? <Search className="size-6" /> : <AudioLines className="size-6" />}
            </div>
            <h2 className="mt-5 font-serif text-3xl">{debounced || language ? 'Nothing matches' : 'No transcripts yet'}</h2>
            <p className="mt-1.5 text-sm text-muted">{debounced || language ? 'Try other words or another language filter.' : 'Record something and it will show up here.'}</p>
            {!(debounced || language) && (
              <Button variant="primary" className="mt-5" onClick={() => navigate('/')}>
                <Mic className="size-4" /> Start recording
              </Button>
            )}
          </motion.div>
        ) : (
          <>
            <motion.div layout className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence mode="popLayout">
                {items.map((t, i) => (
                  <Card key={t.id} t={t} q={debounced} index={i} engineName={engineName(t.provider)} onOpen={() => open(t.id)} />
                ))}
              </AnimatePresence>
            </motion.div>
            {items.length < total && (
              <div className="mt-8 flex justify-center">
                <Button onClick={more} disabled={loadingMore}>
                  {loadingMore ? 'Loading…' : `Show more (${total - items.length})`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <TranscriptSheet
        id={openId}
        creating={creating}
        engineName={engineName}
        onClose={() => {
          open(null);
          setCreating(false);
        }}
        onChanged={(t) => {
          setItems((list) => (list ? (list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? { ...x, ...t } : x)) : [t, ...list]) : list));
          if (creating) {
            setCreating(false);
            open(t.id);
          }
          void api.stats().then(setStats).catch(() => {});
        }}
        onDeleted={(id) => {
          setItems((list) => list?.filter((x) => x.id !== id) ?? null);
          setTotal((n) => Math.max(0, n - 1));
          open(null);
          void api.stats().then(setStats).catch(() => {});
        }}
      />
    </div>
  );
}
