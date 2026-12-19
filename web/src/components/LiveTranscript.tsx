import { Fragment, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { clock } from '../lib/format';
import type { Segment } from '../lib/types';
import type { LivePartial } from '../lib/useRecorder';

/**
 * Settled words are solid; words still being guessed are lighter. Words are
 * keyed by position, so a corrected word changes in place instead of
 * re-animating the whole line, and only newly added words fade in.
 */
function Words({ text, tentativeFrom = Infinity, animate = true }: { text: string; tentativeFrom?: number; animate?: boolean }) {
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <>
      {words.map((w, i) => (
        // The space stays outside the word's box, or inline-block would swallow it.
        <Fragment key={i}>
          <span className={`${animate ? 'inline-block animate-word-in' : ''} transition-colors duration-300 ${i >= tentativeFrom ? 'text-tent' : ''}`}>{w}</span>{' '}
        </Fragment>
      ))}
    </>
  );
}

export function LiveTranscript({
  finals,
  partial,
  preview,
  recording,
  placeholder,
  className = 'max-h-[50vh] min-h-56',
}: {
  finals: Segment[];
  partial: LivePartial | null;
  preview: string;
  recording: boolean;
  placeholder: React.ReactNode;
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const live = partial?.text || preview;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [finals.length, live]);

  const empty = finals.length === 0 && !live;

  return (
    <div ref={scroller} className={`relative overflow-y-auto scroll-smooth ${className}`}>
      <AnimatePresence mode="popLayout">
        {empty ? (
          <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="grid h-full min-h-56 place-items-center text-center">
            {placeholder}
          </motion.div>
        ) : (
          <motion.div key="text" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4 pb-2 text-lg leading-relaxed sm:text-[19px] sm:leading-relaxed">
            {/* Screen readers announce finished sentences, not every live guess. */}
            {finals.length > 0 && (
            <div aria-live="polite" className="space-y-4">
            {finals.map((s, i) => (
              <p key={i} className="flex gap-5">
                <span className="mt-1.5 w-11 shrink-0 select-none font-mono text-xs tabular-nums text-muted">{clock(s.startMs)}</span>
                <span className="min-w-0 flex-1 break-words">
                  <Words text={s.text} animate={false} />
                </span>
              </p>
            ))}
            </div>
            )}
            {live && (
              <p className="flex gap-5">
                <span className="mt-1.5 w-11 shrink-0 select-none font-mono text-xs text-muted">
                  <span className="inline-flex gap-0.5">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="size-1 animate-pulse rounded-full bg-[var(--accent)]" style={{ animationDelay: `${i * 150}ms` }} />
                    ))}
                  </span>
                </span>
                <span className="min-w-0 flex-1 break-words">
                  {partial?.text ? (
                    <Words text={partial.text} tentativeFrom={partial.stableWords ?? 0} />
                  ) : (
                    <span className="italic text-muted">
                      <Words text={preview} tentativeFrom={0} />
                    </span>
                  )}
                  {recording && <span className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-1 animate-caret rounded bg-[var(--accent)]" />}
                </span>
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
