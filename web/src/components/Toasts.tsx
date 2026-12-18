import { AnimatePresence, motion } from 'motion/react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { dismiss, useToasts } from '../lib/toast';

const ICON = { success: CircleCheck, error: CircleAlert, info: Info };
const TONE = { success: 'text-emerald-500', error: 'text-rose-500', info: 'text-brand-500' };

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:left-auto sm:right-6 sm:items-end">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const Icon = ICON[t.tone];
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              role={t.tone === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto flex max-w-lg items-start gap-3 rounded-2xl border border-line bg-solid px-4 py-3 text-sm shadow-xl shadow-black/15"
            >
              <Icon className={`mt-0.5 size-4 shrink-0 ${TONE[t.tone]}`} />
              <span className="flex-1 leading-relaxed">{t.message}</span>
              {t.action && (
                <button
                  onClick={() => {
                    t.action!.run();
                    dismiss(t.id);
                  }}
                  className="shrink-0 font-semibold text-brand-600 hover:underline dark:text-brand-300"
                >
                  {t.action.label}
                </button>
              )}
              <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="shrink-0 text-muted hover:text-[var(--fg)]">
                <X className="size-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
