import './magnet.css';

/** Pointer offset range from the zone centre, as a fraction of its size. */
const LIMIT = 0.6;
/** How strongly the glass stretches toward the pointer (Visor HUD "liquid" amount). */
const LIQUID = 0.17;
/** Cross-axis squash relative to the stretch, so the surface keeps its volume. */
const SQUASH = 0.42;

const clamp = (v: number) => Math.max(-LIMIT, Math.min(LIMIT, v));

/**
 * Magnetic "liquid glass" hover from the Visor HUD reference: the zone's button leans toward
 * the mouse, stretches along the pointer direction and a glint follows the pointer; on leave
 * it springs back (CSS, see magnet.css).
 *
 * Use as a React 19 ref callback on the hover zone whose direct child is the button:
 * `<div className="astro-rail-slot" ref={magnet}>`. The zone doesn't move, so hit-testing stays
 * stable. While the pointer is over the zone's flyout (its label or inline slider) the zone
 * stays active with no lean; a top-layer popup inside the zone releases it.
 * Zones with `data-label-dismiss` hide their flip-out label after a press (reference hideLbl).
 * Mouse only (touch has no hover), off under reduced motion and inside `[data-hover="none"]`
 * (a region that simulates a touch device). Writes CSS variables from
 * one rAF per frame — no React re-render.
 */
export function magnet(zone: HTMLElement | null): (() => void) | undefined {
  if (!zone) return undefined;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0;
  let px = 0;
  let py = 0;
  let lean = false;
  zone.dataset.magnet = 'idle';

  const write = () => {
    raf = 0;
    const r = zone.querySelector(':scope > button')?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return;
    const x = lean ? clamp((px - r.left) / r.width - 0.5) : 0;
    const y = lean ? clamp((py - r.top) / r.height - 0.5) : 0;
    // Stretch along the pointer direction: R(θ) · diag(1 + s, 1 − k·s) · R(−θ).
    // As a matrix it has no angle wrap-around, so CSS interpolates it smoothly.
    const s = Math.min(Math.hypot(x, y), 0.75) * LIQUID;
    const theta = Math.atan2(y, x);
    const c = Math.cos(theta);
    const n = Math.sin(theta);
    const sx = 1 + s;
    const sy = 1 - s * SQUASH;
    const st = zone.style;
    st.setProperty('--magnet-x', x.toFixed(3));
    st.setProperty('--magnet-y', y.toFixed(3));
    st.setProperty('--magnet-a', (sx * c * c + sy * n * n).toFixed(4));
    st.setProperty('--magnet-b', ((sx - sy) * c * n).toFixed(4));
    st.setProperty('--magnet-d', (sx * n * n + sy * c * c).toFixed(4));
    st.setProperty('--magnet-hx', `${((x + 0.5) * 100).toFixed(0)}%`);
    st.setProperty('--magnet-hy', `${((y + 0.5) * 100).toFixed(0)}%`);
    zone.dataset.magnet = 'active';
  };

  const release = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    zone.dataset.magnet = 'idle';
    delete zone.dataset.labelHidden;
    // Glass glint returns to the centre, as the reference does on leave.
    zone.style.setProperty('--magnet-hx', '50%');
    zone.style.setProperty('--magnet-hy', '50%');
  };

  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || reduce.matches) return;
    if (!(e.target instanceof Element)) return;
    // A host region that stands in for a device without hover (the page's Mobile preview)
    if (zone.closest('[data-hover="none"]')) {
      if (zone.dataset.magnet === 'active') release();
      return;
    }
    // Popups are DOM children of the zone but render in the top layer: not part of the hover.
    if (e.target.closest('[popover]')) {
      if (zone.dataset.magnet === 'active') release();
      return;
    }
    const button = zone.querySelector(':scope > button');
    lean = !!button?.contains(e.target);
    px = e.clientX;
    py = e.clientY;
    if (!raf) raf = requestAnimationFrame(write);
  };

  // Zones marked data-label-dismiss fold their label away once pressed, until the pointer leaves.
  const down = (e: PointerEvent) => {
    if (zone.dataset.labelDismiss === undefined || !(e.target instanceof Element)) return;
    if (e.target.closest('.astro-rail-flyout, [popover]')) return;
    zone.dataset.labelHidden = '';
  };

  zone.addEventListener('pointermove', move);
  zone.addEventListener('pointerleave', release);
  zone.addEventListener('pointerdown', down);
  return () => {
    release();
    zone.removeEventListener('pointermove', move);
    zone.removeEventListener('pointerleave', release);
    zone.removeEventListener('pointerdown', down);
    delete zone.dataset.magnet;
  };
}
