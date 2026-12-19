import { useEffect, useRef, type RefObject } from 'react';

const BARS = 64;
/** A calm, fixed pattern for when nothing is playing, like a paused player. */
const IDLE = Array.from({ length: BARS }, (_, i) => 0.1 + 0.14 * Math.abs(Math.sin(i * 1.7)) * Math.abs(Math.cos(i * 0.45)));

/** Bar waveform of the last few seconds, in the player bar under the transcript. */
export function Waveform({ analyserRef, active, className = '' }: { analyserRef: RefObject<AnalyserNode | null>; active: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const history = useRef<number[]>([...IDLE]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d')!;
    const data = new Uint8Array(1024);
    let raf = 0;
    let lastPush = 0;
    let colors = { on: '#16151a', off: '#cfcad4' };
    const readColors = () => {
      const styles = getComputedStyle(document.documentElement);
      colors = { on: styles.getPropertyValue('--fg').trim() || colors.on, off: styles.getPropertyValue('--bars').trim() || colors.off };
    };
    readColors();
    // Follow light/dark switches without reading styles on every frame.
    const observer = new MutationObserver(() => {
      readColors();
      if (!active) draw(performance.now());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    const draw = (t: number) => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== w * dpr || el.height !== h * dpr) {
        el.width = w * dpr;
        el.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const a = analyserRef.current;
      let settled = true;
      if (active && a && t - lastPush > 55) {
        lastPush = t;
        a.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        history.current.push(Math.max(0.06, Math.min(1, Math.sqrt(sum / data.length) * 5)));
        history.current.shift();
      } else if (!active) {
        // Ease back to the idle pattern.
        history.current = history.current.map((v, i) => {
          const next = v + (IDLE[i] - v) * 0.15;
          if (Math.abs(next - IDLE[i]) > 0.003) settled = false;
          return next;
        });
      }

      const gap = 2;
      const barW = Math.max(2, (w - gap * (BARS - 1)) / BARS);
      ctx.fillStyle = active ? colors.on : colors.off;
      history.current.forEach((v, i) => {
        const bh = Math.max(3, v * h);
        ctx.beginPath();
        ctx.roundRect(i * (barW + gap), (h - bh) / 2, barW, bh, Math.min(2, barW / 2));
        ctx.fill();
      });
      if (!active && settled) return;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [active, analyserRef]);

  return <canvas ref={canvas} className={`h-8 w-full ${className}`} aria-hidden />;
}
