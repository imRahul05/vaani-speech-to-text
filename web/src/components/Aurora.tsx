/** Soft animated colour blobs behind the page. Pure CSS, no JavaScript per frame. */
export function Aurora({ active = false }: { active?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div
        className={`absolute -left-1/4 -top-1/3 h-[70vh] w-[70vw] rounded-full bg-brand-500/25 blur-[120px] transition-opacity duration-1000 animate-aurora dark:bg-brand-600/25 ${
          active ? 'opacity-100' : 'opacity-60'
        }`}
      />
      <div
        className={`absolute -right-1/4 top-1/4 h-[60vh] w-[55vw] rounded-full bg-aqua-500/20 blur-[120px] transition-opacity duration-1000 animate-aurora [animation-delay:-6s] dark:bg-aqua-500/15 ${
          active ? 'opacity-100' : 'opacity-50'
        }`}
      />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,var(--line)_1px,transparent_0)] [background-size:28px_28px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
    </div>
  );
}
