/**
 * Keyboard / focus plumbing for the skin. Four separate concerns, kept separate on purpose:
 *
 *  1. Keyboard focus — the browser's. Never removed from a control the keyboard put it on.
 *  2. Selected / active state — `data-active` / `aria-pressed` on each control (not handled here).
 *  3. HUD visibility — Video.js `controlsVisible` only (activity, paused, locks). Focus no longer
 *     holds the HUD by itself; keyboard navigation holds it for a bounded time (KEYBOARD_HOLD_MS).
 *  4. Pointer visibility — CSS: the cursor hides whenever the HUD is idle (AstroSkin.css).
 *
 * And it makes the shortcuts independent of where focus happens to be:
 *  - a control activated with the pointer hands focus back to the player Container, so Space,
 *    arrows and letters act on the player instead of re-pressing that control / stepping that
 *    slider (keyboard users keep focus where they put it: Space on a focused button presses it);
 *  - shortcut keys pressed while focus fell to <body> (an unmounted panel row, the end screen…)
 *    reach the player if the player was the last thing the user interacted with;
 *  - letter shortcuts also work on non-Latin keyboard layouts (matched by physical key).
 */
import { useEffect, type RefObject } from 'react';
import { usePlayer } from './player';

/** How long keyboard focus on a HUD control keeps the HUD up after the last key (then the 2 s idle runs). */
const KEYBOARD_HOLD_MS = 4000;

/** Every player shortcut (lower case). Keys outside this set are never rerouted. */
const SHORTCUT_KEYS = new Set([
  ' ', 'k', 'j', 'l', 'm', 'f', 'c', 'i', '<', '>', 'home', 'end',
  'arrowleft', 'arrowright', 'arrowup', 'arrowdown',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
]);

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** Text entry (typing goes here): no shortcut may fire. */
export function isTextEntry(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  return el instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(el.type);
}

/**
 * The Latin letter of a key on a non-Latin layout (Georgian, Cyrillic, Greek…), from its physical
 * position; `e.key` otherwise. Shift keeps the case, as Video.js letter hotkeys expect.
 */
function latinKey(e: KeyboardEvent): string {
  if (e.key.length !== 1 || /[\x20-\x7e]/.test(e.key)) return e.key;
  const m = /^Key([A-Z])$/.exec(e.code);
  if (!m) return e.key;
  return e.shiftKey ? m[1] : m[1].toLowerCase();
}

/** A control inside the HUD layer (not the Container itself, not an overlay like the transcript). */
function hudControl(container: HTMLElement, el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && el !== container && container.contains(el) && !!el.closest('.astro-controls');
}

/**
 * Focus the player Container for a pointer or touch action (a tapped control, a picked video). Script
 * focus can match :focus-visible (phones showed the player's ring after a tap), so the ring stays off
 * (`data-focus-quiet`, AstroSkin.css) until the next key press — then it is keyboard use again.
 */
export function focusQuietly(container: HTMLElement) {
  container.dataset.focusQuiet = '';
  container.focus({ preventScroll: true });
}

export function useSkinInput(ref: RefObject<HTMLElement | null>) {
  const store = usePlayer();

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const ac = new AbortController();
    const opts = { signal: ac.signal };
    const capture = { capture: true, signal: ac.signal };

    // ---- Where the user last was: the player, or something else on the page.
    let lastInPlayer = false;
    const track = (e: Event) => {
      lastInPlayer = e.target instanceof Node && container.contains(e.target);
    };
    document.addEventListener('pointerdown', track, capture);
    document.addEventListener('focusin', track, capture);

    // ---- Route shortcuts: <body> focus → Container; non-Latin letters → their Latin key.
    // Runs in the window capture phase, before the skin's document-capture keys (VolumeOsd) and
    // Video.js's Container listener, and re-dispatches the corrected key so all of them see one
    // consistent event (handled once — the original is stopped).
    const routed = new WeakSet<Event>();
    // Any key is keyboard use: a quietly focused Container shows its ring again
    window.addEventListener('keydown', () => delete container.dataset.focusQuiet, capture);
    const onKeyDown = (e: KeyboardEvent) => {
      if (routed.has(e) || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const t = e.target;
      const onBody = t === document.body || t === document.documentElement;
      const inside = t instanceof Node && container.contains(t);
      if (!inside && !(onBody && (lastInPlayer || document.fullscreenElement?.contains(container)))) return;
      if (isTextEntry(t)) return;
      const key = latinKey(e);
      if (!SHORTCUT_KEYS.has(key.toLowerCase())) return;
      if (inside && key === e.key) return; // already a well-formed player key: let it through untouched
      e.preventDefault(); // e.g. Space on <body> would scroll the page
      e.stopImmediatePropagation();
      if (!inside) container.focus({ preventScroll: true });
      const clone = new KeyboardEvent('keydown', {
        key,
        code: e.code,
        location: e.location,
        repeat: e.repeat,
        shiftKey: e.shiftKey,
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      routed.add(clone);
      (inside ? t : container).dispatchEvent(clone);
    };
    window.addEventListener('keydown', onKeyDown, capture);

    // ---- Pointer-activated controls hand focus back to the Container (after the click settles,
    // so popovers have updated aria-expanded and panel focus-return has run). Kept: focus inside
    // an open panel, on the trigger of an open panel, in overlays (transcript, end screen), and
    // anywhere a keyboard put it (keyboard clicks have detail 0).
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      const a = document.activeElement;
      if (!hudControl(container, a) || a.closest('.astro-hud-popup') || a.getAttribute('aria-expanded') === 'true' || isTextEntry(a)) return;
      focusQuietly(container);
    };
    const scheduleRelease = () => {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(release, 0);
    };
    container.addEventListener('click', (e) => e.detail > 0 && scheduleRelease(), opts);
    // Drags (timeline, volume slider, subtitle plate) end in lostpointercapture, with or without a click.
    container.addEventListener('lostpointercapture', scheduleRelease, opts);

    // ---- Keyboard navigation holds the HUD up, for a bounded time after the last key.
    let unlock: (() => void) | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    const drop = () => {
      clearTimeout(holdTimer);
      unlock?.();
      unlock = null;
    };
    const keyboardFocused = () => {
      const a = document.activeElement;
      return hudControl(container, a) && a.matches(':focus-visible');
    };
    const hold = () => {
      if (ac.signal.aborted || !keyboardFocused()) return drop();
      unlock ??= store.requestControlsLock();
      clearTimeout(holdTimer);
      holdTimer = setTimeout(drop, KEYBOARD_HOLD_MS);
    };
    container.addEventListener('keyup', hold, opts);
    container.addEventListener('focusin', () => setTimeout(() => (keyboardFocused() ? hold() : drop()), 0), opts);
    container.addEventListener('focusout', () => setTimeout(() => keyboardFocused() || drop(), 0), opts);
    container.addEventListener('pointerdown', drop, opts);

    return () => {
      ac.abort();
      clearTimeout(releaseTimer);
      drop();
    };
  }, [ref, store]);
}
