import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';

type Variant = 'primary' | 'ghost' | 'danger' | 'soft';

export function Button({ variant = 'soft', className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-gradient-to-r from-brand-600 to-brand-500 text-white shadow-md shadow-brand-500/25 hover:brightness-110',
    soft: 'panel hover:ring-1 hover:ring-brand-400/40',
    ghost: 'text-muted hover:bg-[var(--line)] hover:text-[var(--fg)]',
    danger: 'bg-rose-500 text-white shadow-md shadow-rose-500/25 hover:bg-rose-600',
  };
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium transition active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 ${styles[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="whitespace-nowrap rounded-md border border-line bg-solid px-1.5 py-0.5 font-mono text-[11px] text-muted shadow-sm">{children}</kbd>;
}

// Open dialogs, newest last: Escape closes only the top one (a confirm on top
// of a sheet closes the confirm, not both).
const dialogStack: symbol[] = [];

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const me = Symbol('dialog');
    dialogStack.push(me);
    // Give focus back to whatever opened the dialog when it closes.
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || dialogStack[dialogStack.length - 1] !== me) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      dialogStack.splice(dialogStack.indexOf(me), 1);
      if (opener?.isConnected) opener.focus();
    };
  }, [open, onClose]);
}

/** A panel that slides in from the right (full screen on phones). */
export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useEscape(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={label}>
          <motion.div className="absolute inset-0 bg-black/40 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 40 }}
            className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-line bg-solid shadow-2xl sm:w-[min(640px,92vw)]"
          >
            <button onClick={onClose} aria-label="Close" className="absolute right-4 top-4 z-10 grid size-8 place-items-center rounded-full text-muted transition hover:bg-[var(--line)] hover:text-[var(--fg)]">
              <X className="size-4" />
            </button>
            {children}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

export function Confirm({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  useEscape(open, onCancel);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4" role="alertdialog" aria-modal="true" aria-label={title}>
          <motion.div className="absolute inset-0 bg-black/50 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onCancel} />
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            className="relative w-full max-w-sm rounded-3xl border border-line bg-solid p-6 shadow-2xl"
          >
            <h2 className="text-lg font-semibold">{title}</h2>
            <div className="mt-2 text-sm leading-relaxed text-muted">{body}</div>
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              <Button variant="danger" onClick={onConfirm} disabled={busy} autoFocus>
                {confirmLabel}
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
