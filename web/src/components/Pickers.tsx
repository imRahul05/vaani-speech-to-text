import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, Cloud, Cpu, FlaskConical, Server } from 'lucide-react';
import type { Engine, Language } from '../lib/types';

const SHORT: Record<string, string> = { hi: 'Hinglish', en: 'English', auto: 'Auto' };

export function LanguagePicker({ languages, value, onChange, disabled }: { languages: Language[]; value: string; onChange: (c: string) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Language" className={`bg-panel-2 flex rounded-full p-1 ${disabled ? 'opacity-60' : ''}`}>
      {languages.map((l) => (
        <button
          key={l.code}
          role="radio"
          aria-checked={value === l.code}
          title={l.label}
          disabled={disabled}
          onClick={() => onChange(l.code)}
          className={`relative min-h-10 rounded-full px-4 text-sm font-medium transition-colors ${value === l.code ? 'text-[var(--fg)]' : 'text-muted hover:text-[var(--fg)]'}`}
        >
          {value === l.code && (
            <motion.span layoutId="lang-pill" className="absolute inset-0 rounded-full bg-solid shadow-sm ring-1 ring-[var(--line)]" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />
          )}
          <span className="relative">{SHORT[l.code] ?? l.label}</span>
        </button>
      ))}
    </div>
  );
}

const KIND_ICON = { local: Cpu, cloud: Cloud, 'self-hosted': Server, test: FlaskConical } as Record<string, typeof Cpu>;

export function StatusDot({ state, className = '' }: { state: string; className?: string }) {
  const color =
    state === 'ready' ? 'bg-emerald-500' : state === 'starting' ? 'bg-amber-400' : state === 'idle' ? 'bg-sky-400' : state === 'needs-setup' ? 'bg-zinc-400' : 'bg-rose-500';
  return (
    <span className={`relative inline-flex size-2 ${className}`}>
      {state === 'starting' && <span className={`absolute inset-0 animate-ping rounded-full ${color} opacity-75`} />}
      <span className={`relative inline-flex size-2 rounded-full ${color}`} />
    </span>
  );
}

const STATE_TEXT: Record<string, string> = { ready: 'Ready', starting: 'Loading model', idle: 'Starts on first use', 'needs-setup': 'Needs setup', error: 'Error' };

export function EnginePicker({ engines, value, onChange, disabled }: { engines: Engine[]; value?: Engine; onChange: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex min-h-11 items-center gap-2.5 rounded-full border border-line bg-solid pl-4 pr-3 text-sm font-medium transition hover:border-[var(--fg)] disabled:opacity-60"
      >
        <span className="label-mono text-muted">Model</span>
        <StatusDot state={value?.state ?? 'idle'} />
        <span>{value?.name ?? 'Engine'}</span>
        <ChevronDown className={`size-4 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 z-40 mt-2 w-[min(92vw,380px)] origin-top-right overflow-hidden rounded-2xl border border-line bg-solid p-1.5 shadow-2xl shadow-black/20"
          >
            {engines.map((e) => {
              const Icon = KIND_ICON[e.kind] ?? Cpu;
              const selected = e.id === value?.id;
              return (
                <li key={e.id}>
                  <button
                    role="option"
                    aria-selected={selected}
                    disabled={!e.available}
                    onClick={() => {
                      onChange(e.id);
                      setOpen(false);
                    }}
                    className={`flex w-full gap-3 rounded-xl p-3 text-left transition ${selected ? 'bg-panel-2' : 'hover:bg-[var(--line)]'} disabled:cursor-not-allowed`}
                  >
                    <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${selected ? 'bg-[var(--fg)] text-[var(--bg)]' : 'bg-[var(--line)] text-muted'}`}>
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-semibold">
                        {e.name}
                        {e.default && <span className="rounded-full bg-brand-500/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-300">default</span>}
                        {e.streaming && <span className="rounded-full bg-aqua-500/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-aqua-500">streaming</span>}
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">{e.blurb}</span>
                      <span className="mt-1.5 flex items-center gap-1.5 text-xs">
                        <StatusDot state={e.state} />
                        <span className={e.state === 'error' ? 'text-rose-500' : 'text-muted'}>{STATE_TEXT[e.state] ?? e.state}</span>
                      </span>
                      {(e.state === 'needs-setup' || e.state === 'error') && e.detail && (
                        <span className="mt-1 block rounded-lg bg-[var(--line)] px-2 py-1.5 font-mono text-[11px] leading-relaxed text-muted">{e.detail}</span>
                      )}
                    </span>
                    {selected && <Check className="mt-1 size-4 shrink-0 text-accent" />}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
