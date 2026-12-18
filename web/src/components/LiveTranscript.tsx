import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { clock } from '../lib/format';
import type { Segment } from '../lib/types';
import type { LivePartial } from '../lib/useRecorder';

/**
 * Words appear as they are recognised. Settled words (finals, and the part of
 * a partial that two guesses in a row agreed on) are solid; the words still
 * being guessed are lighter and may change. Each new word fades in.
 */
function Words({ text, from = 0, tentativeFrom = Infinity }: { text: string; from?: number; tentativeFrom?: number }) {
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <>
      {words.map((w, i) => (
        <span
          key={`${i}-${w}`}
          className={`inline-block animate-word-in whitespace-pre transition-colors duration-500 ${i >= tentativeFrom ? 'text-muted' : ''}`}
          style={{ animationDelay: `${Math.max(0, i - from) * 35}ms` }}
        >
          {w}{' '}
        </span>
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
}: {
  finals: Segment[];
  partial: LivePartial | null;
  preview: string;
  recording: boolean;
  placeholder: React.ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const live = partial?.text || preview;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [finals.length, live]);

  const empty = finals.length === 0 && !live;

  return (
    <div ref={scroller} className="relative max-h-[46vh] min-h-48 overflow-y-auto scroll-smooth px-1">
      <AnimatePresence mode="popLayout">
        {empty ? (
          <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="grid min-h-48 place-items-center text-center">
            {placeholder}
          </motion.div>
        ) : (
          <motion.div key="text" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4 pb-2 text-xl leading-relaxed sm:text-2xl sm:leading-relaxed">
            {/* Screen readers announce finished sentences, not every live guess. */}
            {finals.length > 0 && (
            <div aria-live="polite" className="space-y-4">
            {finals.map((s, i) => (
              <motion.p key={i} layout="position" className="group flex gap-4">
                <span className="mt-2 w-12 shrink-0 select-none text-right font-mono text-xs tabular-nums text-muted opacity-70">{clock(s.startMs)}</span>
                <span className="min-w-0 flex-1 break-words">
                  <Words text={s.text} />
                </span>
              </motion.p>
            ))}
            </div>
            )}
            {live && (
              <p className="flex gap-4">
                <span className="mt-2 w-12 shrink-0 select-none text-right font-mono text-xs text-muted opacity-70">
                  <span className="inline-flex gap-0.5">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="size-1 animate-pulse rounded-full bg-brand-500" style={{ animationDelay: `${i * 150}ms` }} />
                    ))}
                  </span>
                </span>
                <span className="min-w-0 flex-1 break-words">
                  {partial?.text ? (
                    <Words text={partial.text} tentativeFrom={partial.stableWords ?? 0} from={partial.stableWords ?? 0} />
                  ) : (
                    <span className="italic text-muted">
                      <Words text={preview} tentativeFrom={0} />
                    </span>
                  )}
                  {recording && <span className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-1 animate-caret rounded bg-brand-500" />}
                </span>
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
