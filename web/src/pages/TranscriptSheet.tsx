import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Save, Trash2 } from 'lucide-react';
import { TranscriptActions } from '../components/TranscriptActions';
import { Button, Confirm, Kbd, Sheet } from '../components/ui';
import { api } from '../lib/api';
import { clock, duration, fullDate, wordCount } from '../lib/format';
import { toast } from '../lib/toast';
import type { Transcription } from '../lib/types';

const LANGS = [
  { code: 'hi', label: 'Hinglish (Hindi + English)' },
  { code: 'en', label: 'English' },
  { code: 'auto', label: 'Auto-detected' },
];

interface Props {
  id: string | null;
  creating: boolean;
  engineName: (id: string) => string;
  onClose: () => void;
  onChanged: (t: Transcription) => void;
  onDeleted: (id: string) => void;
}

/** Where each sentence falls in the recording, at a glance. */
function TimelineBar({ segments }: { segments: { startMs: number; endMs: number }[] }) {
  const end = Math.max(1, ...segments.map((s) => s.endMs));
  return (
    <div className="mt-5" aria-hidden>
      <div className="relative h-2.5 rounded-full bg-panel-2">
        {segments.map((s, i) => (
          <span
            key={i}
            className="absolute inset-y-0 rounded-full bg-[var(--accent)] opacity-85"
            style={{ left: `${(s.startMs / end) * 100}%`, width: `${Math.max(1.5, ((s.endMs - s.startMs) / end) * 100)}%` }}
          />
        ))}
      </div>
      <div className="label-mono mt-1.5 flex justify-between text-muted">
        <span>0:00</span>
        <span>{clock(end)}</span>
      </div>
    </div>
  );
}

/** View, edit and delete one transcript, or write a new note. */
export function TranscriptSheet({ id, creating, engineName, onClose, onChanged, onDeleted }: Props) {
  const open = Boolean(id) || creating;
  const [item, setItem] = useState<Transcription | null>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [language, setLanguage] = useState('hi');
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [missing, setMissing] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setMissing(false);
    setConfirming(false);
    if (creating) {
      setItem(null);
      setTitle('');
      setText('');
      setLanguage('hi');
      setTimeout(() => textarea.current?.focus(), 250);
      return;
    }
    if (!id) return;
    setItem(null);
    let alive = true;
    api
      .get(id)
      .then((t) => {
        if (!alive) return;
        setItem(t);
        setTitle(t.title);
        setText(t.text);
        setLanguage(t.language);
      })
      .catch((e) => alive && (e.status === 404 ? setMissing(true) : toast(e.message, 'error')));
    return () => {
      alive = false;
    };
  }, [id, creating]);

  // Grow the text box with its content.
  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, item]);

  const dirty = creating ? text.trim().length > 0 || title.trim().length > 0 : Boolean(item) && (title !== item!.title || text !== item!.text || language !== item!.language);

  const save = async () => {
    if (!dirty || saving) return;
    if (!title.trim() && !creating) return toast('The title cannot be empty.', 'error');
    setSaving(true);
    try {
      if (creating) {
        const t = await api.create({ title: title.trim() || undefined, text, language });
        onChanged(t);
        toast('Note saved', 'success');
      } else {
        const changes: Record<string, string> = {};
        if (title !== item!.title) changes.title = title.trim();
        if (text !== item!.text) changes.text = text;
        if (language !== item!.language) changes.language = language;
        const t = await api.update(item!.id, changes);
        setItem({ ...item!, ...t, segments: item!.segments });
        setTitle(t.title);
        onChanged(t);
        toast('Changes saved', 'success');
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    setSaving(true);
    try {
      await api.remove(item.id);
      setConfirming(false);
      onDeleted(item.id);
      toast('Transcript deleted', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (dirty && !window.confirm('Discard your unsaved changes?')) return;
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save();
    }
  };

  const loading = !creating && !item && !missing;
  const segments = item?.segments ?? [];

  return (
    <>
      <Sheet open={open} onClose={close} label={creating ? 'New note' : 'Transcript'}>
        <div className="flex h-full flex-col" onKeyDown={onKeyDown}>
          <div className="flex-1 overflow-y-auto px-6 pb-6 pt-14 sm:px-8">
            {missing ? (
              <p className="mt-10 text-center text-muted">This transcript no longer exists.</p>
            ) : loading ? (
              <div>
                <div className="skeleton h-8 w-3/4" />
                <div className="skeleton mt-3 h-4 w-1/2" />
                <div className="skeleton mt-8 h-4 w-full" />
                <div className="skeleton mt-2 h-4 w-full" />
                <div className="skeleton mt-2 h-4 w-2/3" />
              </div>
            ) : (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={creating ? 'Untitled note' : 'Title'}
                  maxLength={200}
                  aria-label="Title"
                  className="w-full bg-transparent font-serif text-4xl leading-tight outline-none placeholder:text-[var(--muted)]"
                />
                <div className="label-mono mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
                  {item && <span>{fullDate(item.createdAt)}</span>}
                  {item?.durationMs ? <span>{duration(item.durationMs)}</span> : null}
                  <span>{wordCount(text)} words</span>
                  {item && <span>{engineName(item.provider)}{item.model && item.provider !== 'manual' ? ` · ${item.model}` : ''}</span>}
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    aria-label="Language"
                    className="rounded-md border border-line bg-transparent px-2 py-0.5 font-sans text-xs normal-case tracking-normal outline-none"
                  >
                    {LANGS.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>

                {segments.length > 0 && <TimelineBar segments={segments} />}

                <textarea
                  ref={textarea}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Type or paste text…"
                  aria-label="Transcript text"
                  className="mt-6 min-h-40 w-full resize-none bg-transparent text-lg leading-relaxed outline-none placeholder:text-[var(--muted)]"
                />

                {segments.length > 0 && (
                  <details className="group mt-6 rounded-2xl border border-line">
                    <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium">
                      Timeline · {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
                      <span className="text-muted transition group-open:rotate-90">›</span>
                    </summary>
                    <ol className="space-y-2 border-t border-line px-4 py-3">
                      {segments.map((s, i) => (
                        <li key={i} className="flex gap-3 text-sm">
                          <span className="w-24 shrink-0 font-mono text-xs tabular-nums text-muted">
                            {clock(s.startMs)} – {clock(s.endMs)}
                          </span>
                          <span className="leading-relaxed">{s.text}</span>
                        </li>
                      ))}
                    </ol>
                    {item && text !== item.text && <p className="px-4 pb-3 text-xs text-muted">The timeline shows the original recording; your edits change the text above.</p>}
                  </details>
                )}
              </motion.div>
            )}
          </div>

          {!missing && !loading && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4 sm:px-8">
              <TranscriptActions title={title || 'note'} text={text} segments={segments} language={language} compact />
              <div className="flex items-center gap-2">
                {item && (
                  <Button variant="ghost" onClick={() => setConfirming(true)} className="hover:!text-rose-500" title="Delete">
                    <Trash2 className="size-4" />
                    <span className="sr-only">Delete</span>
                  </Button>
                )}
                <Button variant="primary" onClick={save} disabled={!dirty || saving} title="Save (Ctrl or Cmd + S)">
                  <Save className="size-4" /> {saving ? 'Saving…' : creating ? 'Save note' : 'Save'}
                  {dirty && <Kbd>{/Mac/.test(navigator.platform) ? '⌘S' : 'Ctrl S'}</Kbd>}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Sheet>
      <Confirm
        open={confirming}
        title="Delete this transcript?"
        body={<>“{item?.title}” and its timeline will be removed for good.</>}
        confirmLabel="Delete"
        busy={saving}
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
