/**
 * The illuminated bracket that frames each rail (Visor HUD): a thin cyan arc plus a bright
 * 48-unit dash that glides along it to the hovered / focused control, or to the control
 * whose panel is open (positions in Rail.css). Purely decorative.
 */
export function RailArc({ side }: { side: 'left' | 'right' }) {
  const d = side === 'left' ? 'M18 2 Q2 150 18 298' : 'M2 2 Q18 150 2 298';
  return (
    <svg className="astro-rail-arc" data-side={side} viewBox="0 0 20 300" aria-hidden="true" focusable="false">
      <path className="astro-rail-arc-line" d={d} />
      <path className="astro-rail-arc-mark" d={d} pathLength={300} />
    </svg>
  );
}
