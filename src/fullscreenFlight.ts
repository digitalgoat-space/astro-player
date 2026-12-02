import { useEffect, type RefObject } from 'react';
import { STAGE_CLASS } from './player';

/* Touch-first devices keep the instant switch: fullscreen there rotates the screen (orientation lock),
   and Android Chrome's first fullscreen frame is already fragile (CLAUDE.md, Ambient) */
const instant = () => matchMedia('(prefers-reduced-motion: reduce), (hover: none)').matches;

/**
 * The most flight time one frame may advance. Around the switch nothing reaches the screen for a while
 * (measured in Chromium on Windows: the OS holds the GPU's Present ~360 ms going fullscreen, and the
 * page's re-raster takes ~290 ms coming back); on its own clock the flight would come out of that gap
 * mostly over — a jump. Clamped, it carries on from where it was. Two 60 Hz frames: the easing's quick
 * lift-off covers a lot of ground per frame, and the skin's re-layout right after the switch takes
 * ~80 ms tasks.
 */
const MAX_STEP_MS = 33;

const timing = (el: HTMLElement, way: 'in' | 'out'): KeyframeAnimationOptions => {
  const css = getComputedStyle(el);
  return {
    duration: parseFloat(css.getPropertyValue(way === 'in' ? '--dur-fs-in' : '--dur-fs-out')) || 500,
    easing: css.getPropertyValue('--ease-fs-flight').trim() || 'ease-out',
  };
};

/**
 * Plays `a` on frames, not on the clock: paused, its time advanced each frame by the frame's interval,
 * at most MAX_STEP_MS. `onFrame` gets the eased progress (0 → 1). Ends with `a.finish()`; returns a stop.
 */
function drive(a: Animation, onFrame: (progress: number) => void): () => void {
  a.pause();
  a.currentTime = 0;
  const end = Number(a.effect?.getComputedTiming().endTime) || 0;
  let t = 0;
  let last = performance.now();
  let frame = 0;
  const tick = (now: number) => {
    t = Math.min(end, t + Math.min(Math.max(0, now - last), MAX_STEP_MS));
    last = now;
    a.currentTime = t;
    onFrame(Number(a.effect?.getComputedTiming().progress ?? 1));
    if (t >= end) a.finish();
    else frame = requestAnimationFrame(tick);
  };
  onFrame(0);
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

/**
 * The transform that lays the box `rest` over `target`, centres matched (transform-origin is the centre):
 * 'contain' fits rest inside target, 'cover' fills target with it.
 */
function pose(rest: DOMRect, target: DOMRect, fit: 'contain' | 'cover'): string {
  const sx = target.width / rest.width;
  const sy = target.height / rest.height;
  const s = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy);
  const dx = target.left + target.width / 2 - (rest.left + rest.width / 2);
  const dy = target.top + target.height / 2 - (rest.top + rest.height / 2);
  return `translate(${dx}px, ${dy}px) scale(${s})`;
}

const usable = (r: DOMRect | null): r is DOMRect => !!r && r.width > 0 && r.height > 0;

/** Per screen: the fullscreen state the flights have handled, and the landing of the last one. */
type Flown = { full: boolean; landing: Promise<void>; waiters: { entering: boolean; resolve: () => void }[] };
const flown = new WeakMap<Element, Flown>();

/**
 * Resolves once `screen`'s switch into (`entering`) or out of fullscreen has been handled and its flight
 * (if any) has landed. Immediately when that is already the case. Settles on fullscreenchange, which can
 * come after requestFullscreen() / exitFullscreen() have resolved.
 */
export function whenFlown(screen: Element, entering: boolean): Promise<void> {
  const state = flown.get(screen);
  if (!state) return Promise.resolve();
  if (state.full === entering) return state.landing;
  return new Promise<void>((resolve) => state.waiters.push({ entering, resolve })).then(() => state.landing);
}

/**
 * Where the flight starts: the screen's box when fullscreen was requested, and the viewport it was
 * measured in. The mini player is docked to the viewport's bottom-right corner, so its box keeps its
 * distance to that corner when the viewport grows to the screen; the page's player keeps its place.
 */
type Start = { rect: DOMRect; vw: number; vh: number; docked: boolean };

function startBox(start: Start, vw: number, vh: number): DOMRect {
  if (!start.docked) return start.rect;
  const { x, y, width, height } = start.rect;
  return new DOMRect(x + vw - start.vw, y + vh - start.vh, width, height);
}

/**
 * Fullscreen flights: FLIP on `transform`, driven frame by frame (`drive`, above), with the screen's
 * `::backdrop` as the veil (`--fs-veil`, AstroPlayer.css).
 *
 * - In: the player (the Container, `.astro`: the UA stylesheet forces `transform: none !important` on the
 *   fullscreen element itself) starts laid over the box it had (the page's player, or the floating mini
 *   player) and grows to the screen while the veil darkens the page (the screen is see-through
 *   meanwhile). The browser paints the fullscreen element before fullscreenchange fires, so the start
 *   pose is put on it ahead of the request (`data-fs-flight="pending"` + `--fs-from-transform`, applied
 *   only under `:fullscreen`, the screen's size predicted): the first fullscreen frame already shows the
 *   player where it was.
 * - Out: the screen is already back in its place, so it is lifted into the top layer (a manual popover,
 *   pinned to the place's box, `data-fs-flight="out"`) — page stacking contexts can't paint over it — and
 *   shrinks from the whole viewport into the place while the veil clears.
 *
 * The starting box is measured when fullscreen is requested: `requestFullscreen` is wrapped on the screen
 * instance only (Video.js calls it there, player.ts). Skipped under reduced motion and on touch-first devices.
 */
export function useFullscreenFlight(screenRef: RefObject<HTMLDivElement | null>, placeRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const screenEl = screenRef.current;
    const place = placeRef.current;
    if (!screenEl || !place || typeof screenEl.requestFullscreen !== 'function') return;
    const stage = screenEl.closest<HTMLElement>(`.${STAGE_CLASS}`);

    let from: Start | null = null;
    const state: Flown = { full: document.fullscreenElement === screenEl, landing: Promise.resolve(), waiters: [] };
    flown.set(screenEl, state);
    let flight: Animation | null = null;
    let stop = () => {};
    const vars = ['--fs-left', '--fs-top', '--fs-width', '--fs-height', '--fs-from-transform', '--fs-veil'];

    /** Ends any flight now. */
    const land = () => {
      stop();
      stop = () => {};
      flight?.cancel();
      flight = null;
      if (screenEl.dataset.fsFlight === 'out') {
        if (screenEl.matches(':popover-open')) screenEl.hidePopover();
        screenEl.removeAttribute('popover');
      }
      delete screenEl.dataset.fsFlight;
      for (const p of vars) screenEl.style.removeProperty(p);
    };

    const fly = (target: HTMLElement, from: string, way: 'in' | 'out', onFrame: (progress: number) => void) => {
      const a = target.animate([{ transform: from }, { transform: 'none' }], timing(screenEl, way));
      flight = a;
      stop = drive(a, onFrame);
      a.finished.then(() => flight === a && land()).catch(() => {}); // cancelled
    };

    const veil = (opacity: number) => screenEl.style.setProperty('--fs-veil', `${opacity}`);

    const request = (options?: FullscreenOptions) => {
      // Mid-flight too: the box the viewer sees (the transform included)
      const rect = screenEl.getBoundingClientRect();
      from = instant() || !usable(rect) ? null : { rect, vw: innerWidth, vh: innerHeight, docked: !!stage?.dataset.mini };
      // A showing popover can't go fullscreen: an out flight ends first
      land();
      if (from) {
        // The fullscreen element will be the screen's size: posed before its first frame
        const rest = new DOMRect(0, 0, screen.width, screen.height);
        screenEl.style.setProperty('--fs-from-transform', pose(rest, startBox(from, rest.width, rest.height), 'cover'));
        veil(0);
        screenEl.dataset.fsFlight = 'pending';
      }
      const entering = Element.prototype.requestFullscreen.call(screenEl, options);
      entering.catch(() => {
        if (screenEl.dataset.fsFlight === 'pending') land();
      });
      return entering;
    };
    screenEl.requestFullscreen = request;

    const pinToPlace = () => {
      const r = place.getBoundingClientRect();
      screenEl.style.setProperty('--fs-left', `${r.left}px`);
      screenEl.style.setProperty('--fs-top', `${r.top}px`);
      screenEl.style.setProperty('--fs-width', `${r.width}px`);
      screenEl.style.setProperty('--fs-height', `${r.height}px`);
      return r;
    };

    const flyIn = (start: Start) => {
      // The Container flies, not the fullscreen element: the UA's `:fullscreen` rule pins its transform to none
      const player = screenEl.querySelector<HTMLElement>(':scope > .astro');
      // Measured with the pending pose gone (land(), same task: never painted in between)
      const rest = player?.getBoundingClientRect() ?? null;
      const box = startBox(start, innerWidth, innerHeight);
      if (!player || !usable(rest) || !usable(box)) return;
      screenEl.dataset.fsFlight = 'in';
      fly(player, pose(rest, box, 'cover'), 'in', veil);
    };

    const flyOut = () => {
      if (instant() || stage?.dataset.mini || typeof screenEl.showPopover !== 'function') return;
      // Lands in the page's player: off screen (fullscreen was entered from the mini player), the page is
      // scrolled there first, under the screen's full-viewport start pose and its opaque veil
      const seen = place.getBoundingClientRect();
      if (seen.bottom <= 0 || seen.top >= innerHeight) place.scrollIntoView({ block: 'center' });
      screenEl.setAttribute('popover', 'manual');
      screenEl.dataset.fsFlight = 'out';
      const rest = pinToPlace();
      if (!usable(rest)) return land();
      screenEl.showPopover();
      fly(screenEl, pose(rest, new DOMRect(0, 0, innerWidth, innerHeight), 'contain'), 'out', (p) => {
        veil(1 - p);
        // Follows the place if the page scrolls under it (scroll restoration, the wheel)
        pinToPlace();
      });
    };

    const onChange = () => {
      const now = document.fullscreenElement === screenEl;
      if (now === state.full) return;
      land();
      if (now) {
        const start = from;
        from = null;
        if (start) flyIn(start);
      } else {
        flyOut();
      }
      state.full = now;
      state.landing = flight ? flight.finished.then(() => {}, () => {}) : Promise.resolve();
      const ready = state.waiters.filter((w) => w.entering === now);
      state.waiters = state.waiters.filter((w) => w.entering !== now);
      ready.forEach((w) => w.resolve());
    };
    document.addEventListener('fullscreenchange', onChange);

    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      land();
      state.waiters.forEach((w) => w.resolve());
      flown.delete(screenEl);
      // The prototype's method again
      delete (screenEl as { requestFullscreen?: unknown }).requestFullscreen;
    };
  }, [screenRef, placeRef]);
}
