import { useTemporal } from './engine/TemporalContext';
import { usePlayer } from './player';

/**
 * Whether the HUD is shown. Video.js `controlsVisible` (activity, paused, locks) — except during a
 * Reverse Warp that holds a playing video paused: Video.js shows the HUD for any pause, so while the
 * engine's `hudHold` is set the HUD stays as it was (hidden) unless the viewer is active.
 */
export function hudShown(visible: boolean, userActive: boolean, hudHold: boolean): boolean {
  return visible && !(hudHold && !userActive);
}

export function useHudVisible(): boolean {
  const visible = usePlayer((s) => s.controlsVisible);
  const active = usePlayer((s) => s.userActive);
  const hold = useTemporal((s) => s.hudHold);
  return hudShown(visible, active, hold);
}
