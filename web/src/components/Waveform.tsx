import { useEffect, useRef, type RefObject } from 'react';

const BARS = 72;

/** A scrolling bar waveform of the last few seconds, like a voice memo app. */
export function Waveform({ analyserRef, active }: { analyserRef: RefObject<AnalyserNode | null>; active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const history = useRef<number[]>(Array(BARS).fill(0));

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d')!;
    const data = new Uint8Array(1024);
    let raf = 0;
    let lastPush = 0;
    // Read the theme colours once per effect, not on every frame.
    const styles = getComputedStyle(document.documentElement);
    const from = styles.getPropertyValue('--color-brand-500') || '#8b5cf6';
    const to = styles.getPropertyValue('--color-aqua-500') || '#06b6d4';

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
      if (active && a && t - lastPush > 55) {
        lastPush = t;
        a.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        history.current.push(Math.min(1, Math.sqrt(sum / data.length) * 5));
        history.current.shift();
      } else if (!active && t - lastPush > 30) {
        lastPush = t;
        history.current = history.current.map((v) => v * 0.9);
      }

      const gap = 3;
      const barW = Math.max(2, (w - gap * (BARS - 1)) / BARS);
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, from);
      grad.addColorStop(1, to);
      ctx.fillStyle = grad;
      history.current.forEach((v, i) => {
        const bh = Math.max(3, v * h * 0.95);
        const x = i * (barW + gap);
        ctx.globalAlpha = 0.25 + 0.75 * (i / BARS);
        ctx.beginPath();
        ctx.roundRect(x, (h - bh) / 2, barW, bh, barW / 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      // When idle, stop once the bars have faded; nothing changes after that.
      if (!active && history.current.every((v) => v < 0.005)) return;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active, analyserRef]);

  return <canvas ref={canvas} className="h-14 w-full max-w-md" aria-hidden />;
}
