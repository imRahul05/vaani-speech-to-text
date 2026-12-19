import { useId } from 'react';

/** Film-grain texture laid over the coloured stage, like ElevenLabs and Deepgram use. */
export function Grain({ opacity = 0.3 }: { opacity?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full mix-blend-overlay" style={{ opacity }}>
      <filter id={`grain-${id}`}>
        <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} stitchTiles="stitch" />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" filter={`url(#grain-${id})`} />
    </svg>
  );
}
