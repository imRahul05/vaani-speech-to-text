import { motion } from 'motion/react';
import { Moon, Sun } from 'lucide-react';
import { navigate, usePath } from '../lib/router';
import { useTheme } from '../lib/theme';
import type { Engine } from '../lib/types';
import { StatusDot } from './Pickers';

const NAV = [
  { to: '/', label: 'Record' },
  { to: '/library', label: 'Library' },
];

const STATE_TEXT: Record<string, string> = { ready: 'ready', starting: 'loading', idle: 'standing by', 'needs-setup': 'needs setup', error: 'error' };

export function Logo() {
  return (
    <a
      href="/"
      onClick={(e) => {
        e.preventDefault();
        navigate('/');
      }}
      className="group flex items-center gap-2.5"
    >
      <span className="relative grid size-8 place-items-center overflow-hidden rounded-[9px] bg-[var(--fg)]">
        <span className="flex items-center gap-[2px]">
          {[6, 12, 18, 10, 5].map((h, i) => (
            <span
              key={i}
              className="w-[2.5px] rounded-full bg-[var(--bg)] transition-transform duration-500 group-hover:scale-y-125"
              style={{ height: h, transitionDelay: `${i * 40}ms` }}
            />
          ))}
        </span>
      </span>
      <span className="text-[17px] font-semibold tracking-tight">Vaani</span>
    </a>
  );
}

export function Header({ engine }: { engine?: Engine }) {
  const path = usePath();
  const { theme, toggle } = useTheme();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-[var(--bg)]/60 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />
        <nav className="panel flex items-center gap-1 rounded-full p-1" aria-label="Main">
          {NAV.map(({ to, label }) => {
            const active = to === '/' ? path === '/' : path.startsWith(to);
            return (
              <a
                key={to}
                href={to}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(to);
                }}
                className={`relative rounded-full px-4 py-2 text-sm font-medium transition-colors ${active ? 'text-[var(--bg)]' : 'text-muted hover:text-[var(--fg)]'}`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-pill"
                    className="absolute inset-0 rounded-full bg-[var(--fg)]"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <span className="relative">{label}</span>
              </a>
            );
          })}
        </nav>
        <div className="flex items-center gap-4">
          {engine && (
            <span className="label-mono hidden items-center gap-2 text-muted md:inline-flex" title={engine.detail}>
              <StatusDot state={engine.state} /> {engine.name} {STATE_TEXT[engine.state] ?? engine.state}
            </span>
          )}
          <button
            onClick={toggle}
            className="grid size-10 place-items-center rounded-full border border-line text-muted transition hover:border-[var(--fg)] hover:text-[var(--fg)]"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            <motion.span key={theme} initial={{ rotate: -90, opacity: 0, scale: 0.6 }} animate={{ rotate: 0, opacity: 1, scale: 1 }}>
              {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </motion.span>
          </button>
        </div>
      </div>
    </header>
  );
}
