import { useEffect, useRef, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LoaderCircle, Mic, Square } from 'lucide-react';
import type { RecorderStatus } from '../lib/useRecorder';

/**
 * The big record button. While recording, its glow and rings follow the
 * microphone level (read from an AnalyserNode every animation frame and
 * written straight to a CSS variable, so React does not re-render 60 times a second).
 */
export function MicOrb({ status, analyserRef, onClick }: { status: RecorderStatus; analyserRef: RefObject<AnalyserNode | null>; onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const recording = status === 'recording';
  const busy = status === 'connecting' || status === 'finishing';

  useEffect(() => {
    if (!recording) {
      ref.current?.style.setProperty('--level', '0');
      return;
    }
    const data = new Uint8Array(1024);
    let smooth = 0;
    let raf = 0;
    const loop = () => {
      const a = analyserRef.current;
      if (a) {
        a.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const level = Math.min(1, Math.sqrt(sum / data.length) * 4.5);
        smooth = smooth * 0.75 + level * 0.25;
        ref.current?.style.setProperty('--level', smooth.toFixed(3));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [recording, analyserRef]);

  const label = recording ? 'Stop recording' : busy ? (status === 'connecting' ? 'Starting' : 'Finishing') : 'Start recording';

  return (
    <div ref={ref} className="relative grid size-56 place-items-center sm:size-64" style={{ ['--level' as string]: 0 }}>
      {/* level-reactive glow */}
      <div
        className={`absolute inset-6 rounded-full blur-2xl transition-colors duration-500 ${recording ? 'bg-rose-500/50' : 'bg-brand-500/40'}`}
        style={{ transform: 'scale(calc(0.85 + var(--level) * 0.6))', transition: 'transform 80ms linear, background-color 500ms' }}
      />
      {/* expanding rings */}
      <AnimatePresence>
        {recording &&
          [0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="absolute inset-10 rounded-full border border-rose-400/40"
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: [0.95, 1.55], opacity: [0.6, 0] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.8, ease: 'easeOut' }}
            />
          ))}
      </AnimatePresence>
      {/* rotating conic ring */}
      <div
        className={`absolute inset-8 rounded-full p-[2px] transition-opacity duration-500 ${busy || recording ? 'opacity-100' : 'opacity-60'}`}
        style={{
          background: recording
            ? 'conic-gradient(from var(--angle, 0deg), #fb7185, #f472b6, #a78bfa, #fb7185)'
            : 'conic-gradient(from var(--angle, 0deg), var(--color-brand-500), var(--color-aqua-500), var(--color-brand-300), var(--color-brand-500))',
          animation: `spin ${busy ? 1.2 : recording ? 4 : 10}s linear infinite`,
          WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))',
          mask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))',
        }}
      />
      <motion.button
        onClick={onClick}
        disabled={busy && status === 'finishing'}
        aria-label={label}
        title={`${label} (Space)`}
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.94 }}
        className={`relative grid size-32 place-items-center rounded-full text-white shadow-2xl outline-none transition-[background,box-shadow] duration-500 sm:size-36 ${
          recording
            ? 'bg-gradient-to-br from-rose-500 to-pink-600 shadow-rose-500/40'
            : 'bg-gradient-to-br from-brand-500 to-brand-700 shadow-brand-600/40'
        }`}
        style={{ transform: recording ? 'scale(calc(1 + var(--level) * 0.12))' : undefined }}
      >
        <span className="absolute inset-0 rounded-full bg-gradient-to-t from-black/10 to-white/25" />
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={busy ? 'busy' : recording ? 'stop' : 'mic'}
            initial={{ scale: 0.4, opacity: 0, rotate: -30 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            exit={{ scale: 0.4, opacity: 0, rotate: 30 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            className="relative"
          >
            {busy ? <LoaderCircle className="size-10 animate-spin" /> : recording ? <Square className="size-9 fill-current" /> : <Mic className="size-11" />}
          </motion.span>
        </AnimatePresence>
      </motion.button>
    </div>
  );
}
