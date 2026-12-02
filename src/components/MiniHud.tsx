import { PlayButton } from '@videojs/react';
import { useTemporalConfig } from '../options';
import { useTemporal, useTemporalEngine } from '../engine/TemporalContext';
import { CloseCircleIcon, FullscreenEnterIcon, PlayPauseIcon, ReplayIcon } from '../icons';
import { mediaTitle } from '../config';
import { useMediaConfig, useMediaLibrary } from '../media';
import { useMiniFullscreen, useMiniPlayer } from '../mini';
import { usePlayer } from '../player';
import { useVisor } from '../visor';
import { useChapterHeading } from './TopHud';
import { followingVideos } from './UpNext';
import './MiniHud.css';

const CORNERS = ['tl', 'tr', 'br', 'bl'] as const;

/**
 * The mini player's HUD (Figma "Frame 158", 400 × 225), in place of the Visor HUD while the stage
 * floats (AstroSkin). Chapter title, close, the Time Warp deck (−10 / play / +10, the same engine
 * calls as CenterDeck), the video's name and fullscreen. The frame line and its
 * corner brackets stay; the rest comes and goes with the HUD (Controls.Content's data-visible).
 * At the end the heading carries the end screen's autoplay (UpNext, mounted without its screen here):
 * "Next in 8" over the next video's name, then the switch — the window stays up and plays it.
 */
export function MiniHud() {
  const { close } = useMiniPlayer();
  const fullscreen = useMiniFullscreen();
  const store = usePlayer();
  const media = useMediaConfig();
  const { id } = media;
  const title = mediaTitle(media);
  const { videos } = useMediaLibrary();
  const { endScreen, upNextCount } = useVisor();
  const chapter = useChapterHeading();
  const next = followingVideos(videos, id)[0];
  const heading = !endScreen
    ? chapter
    : upNextCount !== null
      ? { kicker: `Next in ${upNextCount}`, title: next ? mediaTitle(next) : title }
      : { kicker: 'End of video', title: chapter.title };
  const engine = useTemporalEngine();
  const mode = useTemporal((s) => s.mode);
  // A Reverse Warp holds a playing video paused: the orb keeps its playing glyph meanwhile
  const held = useTemporal((s) => s.reverseHold);
  const { warpSpan: span, warpRate: rate } = useTemporalConfig();

  return (
    <div className="astro-mini">
      <span className="astro-mini-frame" aria-hidden="true">
        {CORNERS.map((c) => (
          <span key={c} className="astro-mini-corner" data-corner={c} />
        ))}
      </span>

      <div className="astro-mini-heading" aria-hidden="true">
        <span className="astro-mini-kicker">{heading.kicker}</span>
        <span className="astro-mini-title">{heading.title}</span>
      </div>

      {/* ✕ closes: the video goes back to the page paused (a deliberate pause: the Freeze Field), while
          the back button below keeps it playing */}
      <button
        type="button"
        className="astro-mini-close"
        aria-label="Close mini player and pause"
        onClick={() => {
          store.pause();
          close();
        }}
      >
        <CloseCircleIcon />
      </button>

      <div className="astro-mini-deck" role="group" aria-label="Temporal controls">
        <button
          type="button"
          className="astro-mini-seek"
          data-active={mode === 'warp-reverse' || undefined}
          aria-keyshortcuts="J ArrowLeft"
          aria-label={`Time warp back ${span} seconds at ${rate}× speed`}
          onClick={() => engine.warpBack()}
        >
          <span aria-hidden="true">−{span}</span>
        </button>
        <span className="astro-mini-core">
          <PlayButton
            className="astro-mini-play"
            aria-keyshortcuts="Space K"
            render={(props, state) => (
              <button {...props}>{state.ended ? <ReplayIcon /> : <PlayPauseIcon playing={!state.paused || held} />}</button>
            )}
          />
        </span>
        <button
          type="button"
          className="astro-mini-seek"
          data-active={mode === 'warp-forward' || undefined}
          aria-keyshortcuts="L ArrowRight"
          aria-label={`Time warp forward ${span} seconds at ${rate}× speed`}
          onClick={() => engine.warp()}
        >
          <span aria-hidden="true">+{span}</span>
        </button>
      </div>

      <span className="astro-mini-source">
        <span className="astro-mini-source-dot" aria-hidden="true" />
        {title}
      </span>

      <button type="button" className="astro-mini-expand" aria-label="Fullscreen" onClick={(e) => fullscreen(e.currentTarget)}>
        {/* Figma: a 1.47px stroke on the 30px icon = 1.18 on the 24-unit grid */}
        <FullscreenEnterIcon strokeWidth={1.18} />
      </button>
    </div>
  );
}
