/**
 * Building blocks shared by the Visor HUD panels (reference .sp / .spk): header, option rows,
 * the liquid highlight that glides between rows, and the native key guard for sliders.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CheckIcon, ChevronLeftIcon, CloseIcon } from '../icons';
import { HudButton } from './HudButton';
import './Panels.css';

const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * Keep arrow / Home / End keys on the panel's own controls. Video.js hotkeys listen natively
 * on the Container, which runs before React's root-level handlers, so this guard must be a
 * native listener too (React 19 ref callback with cleanup).
 */
export function guardPanelKeys(el: HTMLElement | null) {
  if (!el) return;
  const stop = (e: KeyboardEvent) => {
    if (SLIDER_KEYS.has(e.key)) e.stopPropagation();
  };
  el.addEventListener('keydown', stop);
  return () => el.removeEventListener('keydown', stop);
}

/**
 * Keeps a rail panel's rows mounted through its close transition, so the panel folds shut with its
 * content (data-ending-style, Panels.css) — the same door swing as the opening, played back —
 * instead of collapsing to an empty frame. Render the rows while `mounted`; pass
 * `onOpenChangeComplete` to the Popover.Root (it fires once the close animation has finished).
 */
export function usePanelContent(open: boolean) {
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  const onOpenChangeComplete = useCallback((nowOpen: boolean) => {
    if (!nowOpen) setKept(false);
  }, []);
  return { mounted: open || kept, onOpenChangeComplete };
}

/**
 * Focus return for a rail panel. Pass `usePanelContent().mounted`: focus stays on its row while
 * the panel folds away (moving it earlier would clear the row's highlight mid-close), and when the
 * rows unmount a close from inside the panel (Escape, picking a row, its close button) would drop
 * keyboard focus to <body> — out of the player. Then focus goes back to the trigger. A press
 * outside the panel (the user chose to leave) is left alone. Attach `trigger` to the
 * Popover.Trigger's element, `popup` to the Popup.
 */
export function usePanelFocusReturn(open: boolean) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (!open) return;
    pressedOutside.current = false;
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null;
      pressedOutside.current = !popup.current?.contains(t) && !trigger.current?.contains(t);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open]);

  useLayoutEffect(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body || !!popup.current?.contains(active);
    if (wasOpen.current && !open && !pressedOutside.current && lost) {
      trigger.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  return { trigger, popup };
}

/**
 * Viewport origin for the phone panel sheets — portrait and short landscape players (Panels.css). A
 * rail panel's popup sits in the top layer (fixed, viewport coordinates), outside the player's layout,
 * but its place is computed in CSS from the player's own box (cq units, --pic-top: the popup is still
 * the player's DOM descendant). Only the player's viewport origin is missing: it is written to every panel popup as
 * --player-x / --player-y px, on mount, when a popup opens or mounts, and on resize / scroll. Set on
 * the popups, not the Container, so a scroll frame never restyles the whole player.
 */
export function usePanelSheet(container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let frame = 0;

    const measure = () => {
      frame = 0;
      const popups = root.querySelectorAll<HTMLElement>('.astro-hud-popup');
      if (!popups.length) return;
      const box = root.getBoundingClientRect();
      for (const popup of popups) {
        popup.style.setProperty('--player-x', `${box.left + root.clientLeft}px`);
        popup.style.setProperty('--player-y', `${box.top + root.clientTop}px`);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    // A popup that opens (data-open) or mounts is placed before it paints
    const mutations = new MutationObserver(measure);
    mutations.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-open'] });
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
    };
  }, [container]);
}

/**
 * Phone layouts (portrait and short landscape players): one overlay at a time. A rail panel that
 * opens there closes the transcript (`close`); the layouts are the container queries in Panels.css
 * that set --panel-exclusive on the popup. The other way round needs nothing: Video.js closes a
 * panel on a press outside it, such as the transcript button. Only a popup that has just opened
 * counts, never one folding away (data-ending-style).
 */
export function usePanelExclusive(container: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let open = new Set<Element>();

    const check = () => {
      const now = new Set<Element>(root.querySelectorAll('.astro-hud-popup[data-open]:not([data-ending-style])'));
      for (const popup of now) {
        if (!open.has(popup) && getComputedStyle(popup).getPropertyValue('--panel-exclusive').trim() === '1') close();
      }
      open = now;
    };

    check();
    const mutations = new MutationObserver(check);
    mutations.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-open', 'data-ending-style'] });
    return () => mutations.disconnect();
  }, [container, close]);
}

/**
 * Vertical placement of the visor panels (desktop layout, Panels.css). Video.js anchors a popup to
 * its trigger, but the triggers sit on rails turned in 3D and engines resolve that anchor
 * differently — Safari dropped the panels well below where Chrome shows them. So the panel's
 * height is placed from its trigger as drawn, measured on the hover zone (it never leans with the
 * magnet): its centre --panel-dy from the trigger's, kept --panel-edge inside the player, as Video.js'
 * boundary does. Written as --panel-top px on each open popup: when it opens, when it changes size
 * (settings sub-pages) and on resize / scroll. The side distance stays Video.js' own (.rail-anchor).
 */
export function usePanelPlacement(container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let frame = 0;
    const watched = new Set<Element>();

    const measure = () => {
      frame = 0;
      let box: DOMRect | undefined;
      for (const popup of root.querySelectorAll<HTMLElement>('.astro-hud-popup')) {
        if (!watched.has(popup)) {
          watched.add(popup);
          sizes.observe(popup);
        }
        if (!popup.hasAttribute('data-open')) continue;
        box ??= root.getBoundingClientRect(); // no layout read while every panel is closed
        const slot = popup.closest<HTMLElement>('.astro-rail-slot');
        if (!slot) continue;
        // The trigger's middle as drawn on the turned rail, without its magnet lean: the hover zone
        // turns with the rail but never moves, and holds the trigger centred
        const zone = slot.getBoundingClientRect();
        // Registered <length> properties (Panels.css): computed as px in every engine
        const style = getComputedStyle(popup);
        const dy = parseFloat(style.getPropertyValue('--panel-dy')) || 0;
        const edge = parseFloat(style.getPropertyValue('--panel-edge')) || 0;
        // Layout size: the swing transform doesn't count
        const height = popup.offsetHeight;
        const min = box.top + edge;
        const max = box.bottom - edge - height;
        const centred = zone.top + zone.height / 2 + dy - height / 2;
        const top = max < min ? min : Math.min(Math.max(centred, min), max);
        popup.style.setProperty('--panel-top', `${top}px`);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const sizes = new ResizeObserver(schedule);

    measure();
    sizes.observe(root);
    // A popup that opens (data-open) or mounts is placed before it paints
    const mutations = new MutationObserver(measure);
    mutations.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-open'] });
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      mutations.disconnect();
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
    };
  }, [container]);
}

/**
 * Liquid row highlight (reference .shl): a glass plate under the hovered / focused row that
 * springs from row to row; the row it is on carries `data-glide` and lifts (Panels.css).
 * Positioned with CSS variables from a native listener — no React re-render per pointer move.
 * Attach to the page element that holds the rows.
 *
 * The highlighted row keeps its state while the panel is open and while it folds away: it moves
 * only to another row, or goes off over a non-row part of the page (the head, the theme strip).
 * Leaving the panel for the trigger or the picture leaves it lit; nothing changes once the panel
 * is closing.
 */
export function rowGlide(page: HTMLElement | null) {
  if (!page) return;
  const plate = page.querySelector<HTMLElement>(':scope > .astro-panel-glide');
  if (!plate) return;
  let current: HTMLElement | null = null;

  const show = (row: HTMLElement | null) => {
    if (row === current) return;
    current?.removeAttribute('data-glide');
    if (!row) {
      current = null;
      plate.dataset.state = 'off';
      return;
    }
    plate.dataset.state = current ? 'slide' : 'on';
    current = row;
    row.setAttribute('data-glide', '');
    plate.style.setProperty('--glide-y', `${row.offsetTop}px`);
    plate.style.setProperty('--glide-h', `${row.offsetHeight}px`);
  };
  const closing = () => !!page.closest('.astro-hud-popup:is([data-ending-style], :not([data-open]))');
  const rowOf = (t: EventTarget | null) =>
    t instanceof Element && page.contains(t) ? (t.closest('.astro-panel-row:not(:disabled)') as HTMLElement | null) : null;
  // Only moving onto something else in the page changes it: leaving the panel (pointer or focus)
  // keeps the last row lit, so it is still lit when the panel folds away
  const over = (e: Event) => {
    if (!closing()) show(rowOf(e.target));
  };

  page.addEventListener('pointerover', over);
  page.addEventListener('focusin', over);
  return () => {
    page.removeEventListener('pointerover', over);
    page.removeEventListener('focusin', over);
  };
}

export function PanelHead({
  title,
  titleId,
  onBack,
  onClose,
  closeLabel = 'Close',
  backLabel = 'Back to settings',
}: {
  title: string;
  titleId: string;
  onBack?: () => void;
  onClose?: () => void;
  closeLabel?: string;
  backLabel?: string;
}) {
  return (
    <header className="astro-panel-head" data-variant={onBack ? 'sub' : undefined}>
      {onBack && (
        <HudButton className="astro-panel-icon-button" aria-label={backLabel} onClick={onBack}>
          <ChevronLeftIcon />
        </HudButton>
      )}
      <h2 className="astro-panel-title" id={titleId}>
        {title}
      </h2>
      {onClose && (
        <HudButton className="astro-panel-icon-button" aria-label={closeLabel} onClick={onClose}>
          {/* Portrait players show the back chevron before the title, every other layout the X (Panels.css) */}
          <ChevronLeftIcon className="astro-panel-close-chevron" />
          <CloseIcon className="astro-panel-close-x" />
        </HudButton>
      )}
    </header>
  );
}

/** A page of rows with the gliding highlight underneath them. */
export function PanelPage({ children, direction }: { children: ReactNode; direction?: 'forward' | 'back' }) {
  return (
    <div className="astro-panel-page" data-direction={direction} ref={rowGlide}>
      <span className="astro-panel-glide" aria-hidden="true" data-state="off" />
      {children}
    </div>
  );
}

export function OptionRow({ label, selected, onPick }: { label: ReactNode; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" className="astro-panel-row" aria-pressed={selected} data-active={selected || undefined} onClick={onPick}>
      <span className="astro-panel-row-label">{label}</span>
      {selected && <CheckIcon className="astro-panel-row-icon" />}
    </button>
  );
}
