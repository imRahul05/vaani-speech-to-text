import { motion } from 'motion/react';
import { Library, Mic, Moon, Sun } from 'lucide-react';
import { navigate, usePath } from '../lib/router';
import { useTheme } from '../lib/theme';

const NAV = [
  { to: '/', label: 'Record', icon: Mic },
  { to: '/library', label: 'Library', icon: Library },
];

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
      <span className="relative grid size-8 place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-brand-500 to-aqua-500 shadow-lg shadow-brand-500/30">
        <span className="flex items-center gap-[2px]">
          {[6, 12, 18, 10, 5].map((h, i) => (
            <span
              key={i}
              className="w-[2.5px] rounded-full bg-white transition-transform duration-500 group-hover:scale-y-125"
              style={{ height: h, transitionDelay: `${i * 40}ms` }}
            />
          ))}
        </span>
      </span>
      <span className="text-[17px] font-semibold tracking-tight">Vaani</span>
    </a>
  );
}

export function Header() {
  const path = usePath();
  const { theme, toggle } = useTheme();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-[var(--bg)]/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />
        <nav className="panel flex items-center gap-1 rounded-full p-1">
          {NAV.map(({ to, label, icon: Icon }) => {
            const active = to === '/' ? path === '/' : path.startsWith(to);
            return (
              <a
                key={to}
                href={to}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(to);
                }}
                className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                  active ? 'text-white' : 'text-muted hover:text-[var(--fg)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-pill"
                    className="absolute inset-0 rounded-full bg-gradient-to-r from-brand-600 to-brand-500 shadow-md shadow-brand-500/30"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <Icon className="relative size-4" />
                <span className="relative">{label}</span>
              </a>
            );
          })}
        </nav>
        <button
          onClick={toggle}
          className="panel grid size-9 place-items-center rounded-full text-muted transition hover:text-[var(--fg)]"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          <motion.span key={theme} initial={{ rotate: -90, opacity: 0, scale: 0.6 }} animate={{ rotate: 0, opacity: 1, scale: 1 }}>
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </motion.span>
        </button>
      </div>
    </header>
  );
}
