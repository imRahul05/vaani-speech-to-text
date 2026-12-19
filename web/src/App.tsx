import { AnimatePresence, motion } from 'motion/react';
import { TriangleAlert } from 'lucide-react';
import { Header } from './components/Header';
import { MeshBackground } from './components/MeshBackground';
import { Toasts } from './components/Toasts';
import { LibraryPage } from './pages/LibraryPage';
import { RecordPage } from './pages/RecordPage';
import { usePath } from './lib/router';
import { useConfig } from './lib/useConfig';

export function App() {
  const path = usePath();
  const cfg = useConfig();
  const page = path.startsWith('/library') ? 'library' : 'record';

  return (
    <>
      <MeshBackground />
      <Header engine={cfg.engine} />
      {cfg.failed && (
        <div className="mx-auto mt-6 flex max-w-xl items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-rose-500" />
          <span>Could not reach the Vaani server ({cfg.failed}). Check that "pnpm start" is running, then reload.</span>
        </div>
      )}
      <AnimatePresence mode="wait">
        <motion.main
          key={page}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
        >
          {page === 'library' ? <LibraryPage engines={cfg.engines} /> : <RecordPage cfg={cfg} />}
        </motion.main>
      </AnimatePresence>
      <footer className="label-mono pb-10 text-center text-muted">Vaani · open-source speech to text · audio stays on your computer with the local engines</footer>
      <Toasts />
    </>
  );
}
