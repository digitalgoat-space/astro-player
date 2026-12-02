import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Movement before a press becomes a drag; a shorter one stays a click / tap (play-pause, HUD toggle). */
const DRAG_START_PX = 4;

/**
 * Lets the floating mini player be moved with a mouse or a finger. The offset from its resting corner
 * is the stage's `translate` (the entrance animates `transform`, so the two compose), kept for the
 * session — reopening the mini player puts it back where it was — and clamped so the whole window
 * stays on screen (--mini-drag-margin from the edges), also when the viewport resizes.
 *
 * Once a press moves past DRAG_START_PX the stage takes pointer capture: the release then lands on the
 * stage, never on the Container, so Video.js' tap gesture (pointerup on the Container) can't fire.
 * Presses on buttons are left alone.
 */
export function useMiniDrag(ref: RefObject<HTMLDivElement | null>, mini: boolean) {
  const offset = useRef({ x: 0, y: 0 });

  useLayoutEffect(() => {
    const stage = ref.current;
    if (!stage || !mini) return;
    const ac = new AbortController();
    const { signal } = ac;

    const margin = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      return (parseFloat(getComputedStyle(stage).getPropertyValue('--mini-drag-margin')) || 0) * rem;
    };
    // offsetLeft / offsetTop: the resting box (a fixed element in the top layer: viewport coordinates),
    // without the translate or the entrance transform
    const clamp = (x: number, y: number) => {
      const m = margin();
      const root = document.documentElement;
      const { offsetLeft: left, offsetTop: top, offsetWidth: w, offsetHeight: h } = stage;
      return {
        x: Math.min(Math.max(x, m - left), root.clientWidth - m - left - w),
        y: Math.min(Math.max(y, m - top), root.clientHeight - m - top - h),
      };
    };
    const place = (x: number, y: number) => {
      offset.current = clamp(x, y);
      stage.style.translate = `${offset.current.x}px ${offset.current.y}px`;
    };
    place(offset.current.x, offset.current.y);
    window.addEventListener('resize', () => place(offset.current.x, offset.current.y), { signal });

    stage.addEventListener(
      'pointerdown',
      (down) => {
        if (down.button !== 0 || !down.isPrimary) return;
        if (down.target instanceof Element && down.target.closest('button, a, input, [role="slider"]')) return;
        const start = { x: down.clientX, y: down.clientY, ox: offset.current.x, oy: offset.current.y };
        let dragging = false;
        const press = new AbortController();
        const end = () => {
          press.abort();
          delete stage.dataset.dragging;
        };
        signal.addEventListener('abort', end, { signal: press.signal });
        window.addEventListener(
          'pointermove',
          (e) => {
            if (e.pointerId !== down.pointerId) return;
            const dx = e.clientX - start.x;
            const dy = e.clientY - start.y;
            if (!dragging) {
              if (Math.hypot(dx, dy) < DRAG_START_PX) return;
              dragging = true;
              stage.setPointerCapture(down.pointerId);
              stage.dataset.dragging = '';
            }
            place(start.ox + dx, start.oy + dy);
          },
          { signal: press.signal },
        );
        const up = (e: PointerEvent) => e.pointerId === down.pointerId && end();
        window.addEventListener('pointerup', up, { signal: press.signal });
        window.addEventListener('pointercancel', up, { signal: press.signal });
      },
      { signal },
    );

    return () => {
      ac.abort();
      // Back in the page: no offset there (the next open re-applies the kept one)
      stage.style.translate = '';
    };
  }, [ref, mini]);
}
