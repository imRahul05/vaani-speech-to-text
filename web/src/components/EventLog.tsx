import { useEffect, useRef } from 'react';
import { clock } from '../lib/format';
import type { LiveEvent } from '../lib/useRecorder';

const KIND_COLOR: Record<string, string> = {
  start: 'text-muted',
  stop: 'text-muted',
  ready: 'text-muted',
  engine: 'text-amber-600 dark:text-amber-400',
  partial: 'text-tent',
  final: 'text-accent',
  saved: 'text-emerald-600 dark:text-emerald-400',
  error: 'text-rose-600 dark:text-rose-400',
};

/** The WebSocket conversation behind the transcript, as it happens. */
export function EventLog({ events, className = '' }: { events: LiveEvent[]; className?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  return (
    <div ref={scroller} className={`overflow-y-auto font-mono text-[12.5px] leading-relaxed ${className}`}>
      <p className="label-mono mb-3 text-muted">WebSocket /ws/transcribe · newest last</p>
      {events.length === 0 ? (
        <p className="text-muted">Nothing yet. Start a recording or a sample to see the start, partial, final and saved messages.</p>
      ) : (
        <ol className="space-y-1.5">
          {events.map((e) => (
            <li key={e.id} className="flex min-w-0 gap-3">
              <span className="w-10 shrink-0 tabular-nums text-muted">{clock(e.atMs)}</span>
              <span className={`w-16 shrink-0 ${KIND_COLOR[e.kind] ?? 'text-muted'}`}>{e.kind}</span>
              <span className="min-w-0 break-words">{e.body}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
