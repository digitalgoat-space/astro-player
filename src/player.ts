import { createPlayer, orientationLockFeature, type CreatePlayerResult, type VideoPlayerStore } from '@videojs/react';
import { videoFeatures } from '@videojs/react/video';

/** AstroPlayer's wrapper around `<Player>`: its place in the page, or the mini player (a popover). */
export const STAGE_CLASS = 'astro-stage';

/**
 * The fullscreen element: the screen inside the stage. The player is keyed on its source, so a new
 * video remounts the Container — and a removed fullscreen element ends fullscreen. The screen outlives
 * the remount, so a video switched in fullscreen (Up Next) stays fullscreen. It is not the stage itself:
 * a showing popover can't go fullscreen, its descendant can — the mini player goes fullscreen as it floats.
 */
export const SCREEN_CLASS = 'astro-screen';

type Staged = { container: Element | null };

/** The target with the screen standing in for the Container (the Container itself without a screen). */
function staged<T extends Staged>(target: T): T {
  const screen = target.container?.closest(`.${SCREEN_CLASS}`);
  return screen ? { ...target, container: screen } : target;
}

/**
 * A Video.js feature that presents / reads fullscreen on the screen instead of the Container. Its own
 * code is unchanged (PiP exit, popover hiding, the iPhone video fallback); only the target is swapped.
 */
function onStage<F extends { state: (ctx: never) => unknown; attach?: (ctx: never) => void }>(feature: F): F {
  // Only `target` is read here; the rest of each context passes through as it is
  const { state, attach } = feature as unknown as {
    state: (ctx: { target: () => Staged }) => unknown;
    attach?: (ctx: { target: Staged }) => void;
  };
  return {
    ...feature,
    state: (ctx: { target: () => Staged }) => state({ ...ctx, target: () => staged(ctx.target()) }),
    attach: attach && ((ctx: { target: Staged }) => attach({ ...ctx, target: staged(ctx.target) })),
  } as unknown as F;
}

const features = videoFeatures.map((f) => (f.name === 'fullscreen' ? onStage(f) : f)) as unknown as typeof videoFeatures;

/**
 * ASTRO player: the Video.js v10 video feature bundle, typed hooks included, plus orientation
 * lock — while the player is fullscreen it asks the screen for landscape and releases the lock on
 * exit (Video.js default type). Where the Screen Orientation API can't lock (desktop, iOS) the
 * request is rejected and ignored, so fullscreen itself is unaffected. Both read fullscreen on the screen.
 */
// Annotated so the package's declarations can name it (the inferred store type points into Video.js'
// private files). The skin reads only the video features' state; orientation lock has no state it reads.
const player: CreatePlayerResult<VideoPlayerStore> = createPlayer({ features: [...features, onStage(orientationLockFeature)] });
type AstroPlayerKit = CreatePlayerResult<VideoPlayerStore>;
export const Player: AstroPlayerKit['Player'] = player.Player;
export const usePlayer: AstroPlayerKit['usePlayer'] = player.usePlayer;
export const useMedia: AstroPlayerKit['useMedia'] = player.useMedia;

/**
 * The rendered `<video>` element. `<Video>` registers the element itself as the player's media;
 * `<HlsVideo>` registers its playback adapter, which exposes the element as `target`.
 * Read-only use (events, currentTime, readyState) — writes still go through the store.
 */
export function useVideoElement(): HTMLVideoElement | null {
  const media: unknown = useMedia();
  if (media instanceof HTMLVideoElement) return media;
  const target = (media as { target?: unknown } | null)?.target;
  return target instanceof HTMLVideoElement ? target : null;
}
