import { createContext, use, useCallback } from 'react';
import { whenFlown } from './fullscreenFlight';
import { SCREEN_CLASS, STAGE_CLASS, usePlayer } from './player';

/**
 * The mini player: the stage (AstroPlayer) floating in the viewport's corner with its own HUD
 * (MiniHud). Owned by AstroPlayer, outside the keyed <Player>, so a source switch keeps it.
 */
export interface MiniPlayer {
  mini: boolean;
  open(): void;
  /**
   * Back in the page; `reveal` also scrolls the page to the player ('instant': no smooth scroll), `instant`
   * skips the flight home. Playback is untouched.
   */
  close(options?: { reveal?: boolean | 'instant'; instant?: boolean }): void;
}

export const MiniPlayerContext = createContext<MiniPlayer>({ mini: false, open() {}, close() {} });

export function useMiniPlayer(): MiniPlayer {
  return use(MiniPlayerContext);
}

/** Longest wait for the fullscreen exit's flight before the mini player opens anyway. */
const FULLSCREEN_EXIT_MAX_MS = 2000;

/**
 * Resolves once `screen` (the fullscreen element, player.ts) has left fullscreen and its flight back into
 * the page (fullscreenFlight.ts) has landed, plus a short beat with the player settled in the page.
 */
function backInPage(screen: Element): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FULLSCREEN_EXIT_MAX_MS);
    void whenFlown(screen, false).then(() => {
      clearTimeout(timer);
      setTimeout(resolve, parseFloat(getComputedStyle(screen).getPropertyValue('--delay-mini-after-fs')) || 0);
    });
  });
}

/** The rail button / I key: in or out of the mini player. Fullscreen is left first (the player can't be both). */
export function useMiniToggle(): () => void {
  const { mini, open, close } = useMiniPlayer();
  const store = usePlayer();
  const fullscreen = usePlayer((s) => s.isFullscreen);
  return useCallback(() => {
    if (mini) return close();
    if (!fullscreen) return open();
    // The fullscreen exit plays out whole first (fullscreenFlight.ts), then the window leaves the page's player
    const stage = document.fullscreenElement;
    void Promise.resolve(store.exitFullscreen())
      .catch(() => {})
      .then(() => (stage ? backInPage(stage) : undefined))
      .then(open);
  }, [mini, open, close, fullscreen, store]);
}

/**
 * The mini player's expand button: straight into fullscreen, within the click's user activation. The
 * screen inside the floating window goes fullscreen as it is (a popover's descendant may; player.ts) and
 * grows out of the window (fullscreenFlight.ts) with the mini HUD down (`data-flight`, MiniHud.css). The
 * mini player closes once the flight has landed: swapping its HUD for the visor's is a long render, which
 * would hold the flight's first frames. Leaving fullscreen then lands in the page's player (the exit
 * scrolls the page there). Playback is untouched.
 */
export function useMiniFullscreen(): (from: Element) => void {
  const { close } = useMiniPlayer();
  const store = usePlayer();
  return useCallback(
    (from: Element) => {
      const screen = from.closest(`.${SCREEN_CLASS}`);
      const stage = from.closest<HTMLElement>(`.${STAGE_CLASS}`);
      if (!screen || !stage) return;
      stage.dataset.flight = 'out';
      void Promise.resolve(store.requestFullscreen())
        .then(() => whenFlown(screen, true))
        .catch(() => {})
        .then(() => {
          if (document.fullscreenElement === screen) close({ instant: true });
          // Refused, or left again mid-flight: still the mini player, its HUD back up
          else delete stage.dataset.flight;
        });
    },
    [close, store],
  );
}
