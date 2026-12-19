/**
 * Page background: four large blurred colour fields (peach, violet, teal,
 * pink) with a light film grain on top, the same palette as the stage. It is
 * one fixed SVG behind everything, so it stays put while the page scrolls and
 * never catches clicks. The strength comes from --mesh-opacity, set per theme
 * in index.css.
 */
export function MeshBackground() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
      viewBox="0 0 1440 1400"
      preserveAspectRatio="xMidYMin slice"
    >
      <defs>
        <filter id="mesh-blur" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="110" />
        </filter>
        <filter id="mesh-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>
      <g filter="url(#mesh-blur)" style={{ opacity: 'var(--mesh-opacity)' }}>
        <circle cx="160" cy="140" r="320" fill="#f6b78c" />
        <circle cx="1300" cy="220" r="360" fill="#9c8bff" />
        <circle cx="760" cy="1180" r="380" fill="#6cc9c3" />
        <circle cx="1240" cy="900" r="240" fill="#f4a6c8" />
      </g>
      <rect width="1440" height="1400" filter="url(#mesh-grain)" style={{ opacity: 0.18, mixBlendMode: 'overlay' }} />
    </svg>
  );
}
