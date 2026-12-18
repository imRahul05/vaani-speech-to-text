/** A single, very soft glow at the top of the page. Pure CSS, static. */
export function Aurora({ active = false }: { active?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[50vh] overflow-hidden">
      <div
        className={`absolute left-1/2 top-[-30vh] h-[60vh] w-[70vw] -translate-x-1/2 rounded-full bg-brand-500/10 blur-[120px] transition-opacity duration-700 ${
          active ? 'opacity-100' : 'opacity-50'
        }`}
      />
    </div>
  );
}
