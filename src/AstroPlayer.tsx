import { HlsVideo } from '@videojs/react/media/hls-video';
import { Video } from '@videojs/react/video';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { isProgressive, TEMPORAL, type AstroMediaConfig, type TemporalConfig } from './config';
import { DisplayProvider } from './display';
import { focusQuietly } from './input';
import { TemporalProvider, useTemporal } from './engine/TemporalContext';
import { MediaConfigContext, MediaLibraryContext, subtitlesOf, type MediaLibrary } from './media';
import { MiniPlayerContext, type MiniPlayer } from './mini';
import { useMiniDrag } from './miniDrag';
import { useMiniFlight } from './miniFlight';
import { useFullscreenFlight } from './fullscreenFlight';
import { AstroSkin } from './AstroSkin';
import { MiniDock } from './components/MiniDock';
import { DEFAULT_OPTIONS, PlayerOptionsContext, type PlayerOptions } from './options';
import { Player, SCREEN_CLASS, STAGE_CLASS, usePlayer, useVideoElement } from './player';
import { VisorProvider, type ThemeId } from './visor';
import './AstroPlayer.css';

const DEFAULT_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export interface AstroPlayerProps {
  /**
   * The video. To switch videos (your own playlist or library), pass a new one: the player remounts on
   * the new `src` and starts at 00:00 — set `autoPlay` for it to start playing.
   */
  media: AstroMediaConfig;
  /** Start playing once the source has loaded. */
  autoPlay?: boolean;
  /** Extra class on the player's place in the page (`.astro-player`); size the player here. */
  className?: string;
  /** The colour theme when the viewer hasn't picked one (default `electric`). */
  defaultTheme?: ThemeId;
  /** The viewer picked a theme in Settings. */
  onThemeChange?: (theme: ThemeId) => void;
  /** Prefix of the player's localStorage keys (default `astro`); null = nothing is saved. */
  storageKey?: string | null;
  /** Time Warp / Reverse Warp tuning; any field left out keeps its default. Read per source. */
  temporal?: Partial<TemporalConfig>;
  /** Speeds offered in the speed panel. */
  playbackRates?: number[];
  /**
   * CORS mode of the media request. Set it for a cross-origin progressive file, so Reverse Warp and the
   * ambient glow can read its frames (the server must send CORS headers).
   */
  crossOrigin?: 'anonymous' | 'use-credentials';
  /** The video started or stopped playing (a Reverse Warp counts as playing). */
  onPlayingChange?: (playing: boolean) => void;
}

/**
 * Video.js v10 player wearing the ASTRO skin. HLS sources play through Video.js HlsVideo (real
 * renditions for the quality panel); progressive files (.mp4 / .webm) through the plain <Video>.
 *
 * The player is keyed on the source: a new source remounts it, so it starts at 00:00 with fresh
 * timeline, chapter, subtitle, engine and skin state — nothing from the previous video leaks in.
 * The stage around the player is the fullscreen element (player.ts), so a switch keeps fullscreen.
 * It is also the mini player: shown as a popover in the viewport's corner (mini.ts, useMiniStage).
 */
export function AstroPlayer({
  media,
  autoPlay = false,
  className,
  defaultTheme = DEFAULT_OPTIONS.defaultTheme,
  onThemeChange,
  storageKey = DEFAULT_OPTIONS.storageKey,
  temporal,
  playbackRates = DEFAULT_RATES,
  crossOrigin,
  onPlayingChange,
}: AstroPlayerProps) {
  if (!media) throw new Error('<AstroPlayer> needs a `media` prop');

  // The skin reads a list of videos (Up Next, mini dock): the player has one, so the end screen offers Replay
  const lib = useMemo<MediaLibrary>(() => ({ videos: [media], select: () => {} }), [media]);

  // One identity per value, so the engine and the reverse backend aren't rebuilt on every render
  const temporalKey = JSON.stringify(temporal ?? {});
  const options = useMemo<PlayerOptions>(
    () => ({ temporal: { ...TEMPORAL, ...(JSON.parse(temporalKey) as Partial<TemporalConfig>) }, storageKey, defaultTheme, onThemeChange }),
    [temporalKey, storageKey, defaultTheme, onThemeChange],
  );

  /* Page load fetches only the manifests (preload "metadata"); the forward buffer starts once the
     visitor shows intent — pointer over, touch on or focus inside the player. Play / seek load anyway.
     Kept across source switches: by then the visitor has interacted. */
  const [warm, setWarm] = useState(false);
  const warmUp = warm ? undefined : () => setWarm(true);

  const [mini, setMini] = useState(false);
  const placeRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  useMiniStage(stageRef, mini);
  // After the stage is shown (it measures its resting box): mouse / touch drag
  useMiniDrag(stageRef, mini);
  // After the drag offset is applied: the flights out of and back into the page (miniFlight.ts)
  const { open: openMini, close: closeMini } = useMiniFlight(stageRef, placeRef, mini, setMini);
  // Into and out of fullscreen: the screen grows from / shrinks into the player's place (fullscreenFlight.ts)
  useFullscreenFlight(screenRef, placeRef);
  const miniPlayer = useMemo<MiniPlayer>(() => ({ mini, open: openMini, close: closeMini }), [mini, openMini, closeMini]);

  const preload = warm || autoPlay ? 'auto' : 'metadata';
  const tracks: ReactNode = (
    <>
      {media.chapters && <track kind="chapters" src={media.chapters} srcLang="en" label="Chapters" default />}
      {media.storyboard && <track kind="metadata" label="thumbnails" src={media.storyboard} default />}
      {/* The first subtitle track starts on */}
      {subtitlesOf(media).map((s, i) => (
        <track key={s.src} kind="subtitles" src={s.src} srcLang={s.srcLang} label={s.label} default={i === 0} />
      ))}
    </>
  );

  return (
    <div
      ref={placeRef}
      className={className ? `astro-player ${className}` : 'astro-player'}
      onPointerEnter={warmUp}
      onTouchStart={warmUp}
      onFocus={warmUp}
    >
      <PlayerOptionsContext value={options}>
        {/* The player's place in the page while it floats: the routed-signal screen with a button back */}
        {mini && (
          <MiniDock
            media={media}
            input={lib.videos.findIndex((v) => v.id === media.id) + 1}
            stageRef={stageRef}
            onBack={() => miniPlayer.close()}
          />
        )}
        <div ref={stageRef} className={STAGE_CLASS} data-mini={mini || undefined} popover={mini ? 'manual' : undefined}>
          {/* The fullscreen element (player.ts): inside the mini player's popover, so the mini player goes
              fullscreen without leaving the top layer first (a showing popover can't) */}
          <div ref={screenRef} className={SCREEN_CLASS}>
            <MiniPlayerContext value={miniPlayer}>
              <MediaLibraryContext value={lib}>
                <MediaConfigContext value={media}>
                  <Player key={media.src} defaultPlaybackRates={playbackRates}>
                    {autoPlay && <StartPlayback />}
                    <TemporalProvider fps={media.fps}>
                      {onPlayingChange && <PlayingReport onChange={onPlayingChange} />}
                      <DisplayProvider>
                        <VisorProvider>
                          <AstroSkin>
                            {isProgressive(media.src) ? (
                              <Video src={media.src} poster={media.poster} preload={preload} crossOrigin={crossOrigin} playsInline>
                                {tracks}
                              </Video>
                            ) : (
                              <HlsVideo src={media.src} poster={media.poster} preload={preload} crossOrigin={crossOrigin} playsInline>
                                {tracks}
                              </HlsVideo>
                            )}
                          </AstroSkin>
                        </VisorProvider>
                      </DisplayProvider>
                    </TemporalProvider>
                  </Player>
                </MediaConfigContext>
              </MediaLibraryContext>
            </MiniPlayerContext>
          </div>
        </div>
      </PlayerOptionsContext>
    </div>
  );
}

/**
 * Floats the stage while `mini`: a manual popover sits in the top layer, so it escapes the page's size
 * containers (they would hold a fixed box) without moving the DOM — no remount, the video plays on.
 * Removing the `popover` attribute (React) hides it again.
 */
function useMiniStage(ref: RefObject<HTMLDivElement | null>, mini: boolean) {
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!stage || !mini || typeof stage.showPopover !== 'function') return;
    if (!stage.matches(':popover-open')) stage.showPopover();
    return () => {
      if (stage.matches(':popover-open')) stage.hidePopover();
    };
  }, [ref, mini]);
}

/**
 * Reports play state to the host. A Reverse Warp holds the video paused while it plays frames back,
 * so it counts as playing (as the deck's play glyph does).
 */
function PlayingReport({ onChange }: { onChange: (playing: boolean) => void }) {
  const paused = usePlayer((s) => s.paused);
  const held = useTemporal((s) => s.reverseHold);
  const playing = !paused || held;
  useEffect(() => onChange(playing), [onChange, playing]);
  return null;
}

/**
 * Plays a freshly mounted source once (autoPlay). After a click (the host switching videos) the page
 * has user activation; if the browser refuses, the video waits paused with its play control.
 */
function StartPlayback() {
  const store = usePlayer();
  const video = useVideoElement();
  useEffect(() => {
    if (!video) return;
    /* A switch leaves focus on the host's own control (or on <body>): hand it to the player, so its shortcuts (← → seek, Space…) act on the video that just started. */
    const container = video.closest<HTMLElement>('.astro');
    if (container && !container.contains(document.activeElement)) focusQuietly(container);
    // After the engine has attached the source: a play() before that is dropped by the load
    const start = () => void Promise.resolve(store.play()).catch(() => {});
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      start();
      return;
    }
    video.addEventListener('loadedmetadata', start, { once: true });
    return () => video.removeEventListener('loadedmetadata', start);
  }, [store, video]);
  return null;
}
