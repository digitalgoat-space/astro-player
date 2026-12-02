import { useCallback, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How long a reveal waits for the page's smooth scroll to settle before the window flies home. */
const SCROLL_SETTLE_MAX_MS = 1500;
/** Frames without movement that count as a settled scroll. */
const SCROLL_STILL_FRAMES = 4;

/**
 * The transform that lays the stage's resting box over `target` — centres matched, scaled to fit inside
 * it (the picture is 16:9 in both; a portrait card's taller box keeps it on the picture band) — with the
 * border radius that reads as `radius` at that scale.
 */
function pose(rest: DOMRect, target: DOMRect, radius: number): Keyframe {
  const s = Math.min(target.width / rest.width, target.height / rest.height);
  const dx = target.left + target.width / 2 - (rest.left + rest.width / 2);
  const dy = target.top + target.height / 2 - (rest.top + rest.height / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(${s})`, borderRadius: `${radius / s}px` };
}

const radiusOf = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;

/** Resolves once `el` has stopped moving (a smooth scroll ended, or never started). */
function settled(el: Element): Promise<void> {
  return new Promise((resolve) => {
    let last = NaN;
    let still = 0;
    const timer = setTimeout(resolve, SCROLL_SETTLE_MAX_MS);
    const tick = () => {
      const top = el.getBoundingClientRect().top;
      still = Math.abs(top - last) < 0.5 ? still + 1 : 0;
      last = top;
      if (still < SCROLL_STILL_FRAMES) return void requestAnimationFrame(tick);
      clearTimeout(timer);
      resolve();
    };
    requestAnimationFrame(tick);
  });
}

/**
 * The mini player's flights (FLIP on the stage's `transform`; the drag offset is its `translate`, so the
 * two compose). Opening, the window comes out of the player's place in the page and shrinks into its
 * corner; closing, it grows from wherever it floats back into that place — after the page has scrolled
 * there, when the close reveals the player. Only the bare picture flies: the mini HUD is down
 * (`data-flight`, MiniHud.css) and the window takes no presses mid-air.
 *
 * Runs after useMiniDrag (AstroPlayer), so the resting box it measures already carries the drag offset.
 * Returns the mini player's `open()` and `close()`.
 */
export function useMiniFlight(
  stageRef: RefObject<HTMLDivElement | null>,
  placeRef: RefObject<HTMLDivElement | null>,
  mini: boolean,
  setMini: Dispatch<SetStateAction<boolean>>,
) {
  const flight = useRef<Animation | null>(null);
  // Bumped on every open, close and landing: a return trip that was overtaken stops where it is
  const trip = useRef(0);
  const leaving = useRef(false);

  const fly = useCallback((stage: HTMLElement, keyframes: Keyframe[], way: 'in' | 'out') => {
    const css = getComputedStyle(stage);
    stage.dataset.flight = way;
    const a = stage.animate(keyframes, {
      duration: parseFloat(css.getPropertyValue(way === 'in' ? '--dur-mini-in' : '--dur-mini-out')) || 500,
      easing: css.getPropertyValue('--ease-mini-flight').trim() || 'ease-out',
      // Home: held on the page's box until React takes the stage out of the top layer (cleanup below)
      fill: way === 'out' ? 'forwards' : 'none',
    });
    flight.current = a;
    if (way === 'in') {
      a.finished
        .then(() => {
          if (flight.current !== a || leaving.current) return;
          flight.current = null;
          delete stage.dataset.flight;
        })
        .catch(() => {}); // cancelled
    }
    return a;
  }, []);

  // Out of the page: from the player's place into the corner
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const place = placeRef.current;
    if (!mini || !stage || !place) return;
    trip.current++;
    leaving.current = false;
    if (stage.matches(':popover-open') && !reducedMotion()) {
      const page = place.getBoundingClientRect();
      if (page.width > 0 && page.height > 0) {
        const rest = stage.getBoundingClientRect();
        fly(stage, [pose(rest, page, radiusOf(place)), pose(rest, rest, radiusOf(stage))], 'in');
      }
    }
    return () => {
      // Back in the page, in this commit: the held landing pose goes with the popover, before paint
      trip.current++;
      leaving.current = false;
      flight.current?.cancel();
      flight.current = null;
      delete stage.dataset.flight;
    };
  }, [stageRef, placeRef, mini, fly]);

  const open = useCallback(() => setMini(true), [setMini]);

  const close = useCallback(
    ({ reveal = false, instant: now = false }: { reveal?: boolean | 'instant'; instant?: boolean } = {}) => {
      const stage = stageRef.current;
      const place = placeRef.current;
      const instant = now || reveal === 'instant';
      // Already on its way home (the expand button's instant close still overtakes it)
      if (leaving.current && !instant) return;

      if (instant || !stage || !place || !stage.matches(':popover-open') || reducedMotion()) {
        setMini(false);
        if (!reveal) return;
        const smooth = !instant && !reducedMotion();
        place?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
        return;
      }

      leaving.current = true;
      const id = ++trip.current;
      stage.dataset.flight = 'out'; // the mini HUD fades while the page scrolls to the player
      if (reveal) place.scrollIntoView({ block: 'center', behavior: 'smooth' });
      void (reveal ? settled(place) : Promise.resolve())
        .then(() => {
          if (id !== trip.current) return;
          // Where it shows now (mid-entrance too), then its resting box without the entrance
          const seen = stage.getBoundingClientRect();
          flight.current?.cancel();
          const rest = stage.getBoundingClientRect();
          const home = place.getBoundingClientRect();
          const a = fly(stage, [pose(rest, seen, radiusOf(stage)), pose(rest, home, radiusOf(place))], 'out');
          return a.finished.then(() => {
            if (id === trip.current) setMini(false);
          });
        })
        .catch(() => {}); // cancelled: a newer trip owns the stage
    },
    [stageRef, placeRef, setMini, fly],
  );

  return { open, close };
}
