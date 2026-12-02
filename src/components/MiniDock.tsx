import { useEffect, useRef, useState, type RefObject } from 'react';
import { mediaTitle, type AstroMediaConfig } from '../config';
import { formatClock } from '../engine/TemporalEngine';
import { DockReturnIcon, MiniScreenIcon } from '../icons';
import { useDockLines } from './dockLines';
import './MiniDock.css';

const CORNERS = ['tl', 'tr', 'br', 'bl'] as const;

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The floating player's clock, read from its <video> (the dock sits outside <Player>, so it has no
 * store). Whole seconds only: one render per second at most. A source switch remounts the video, so
 * `src` re-runs the lookup.
 */
function useStageClock(stageRef: RefObject<HTMLElement | null>, src: string, fallbackDuration: number | undefined) {
  const [clock, setClock] = useState({ time: 0, duration: fallbackDuration });
  useEffect(() => {
    const video = stageRef.current?.querySelector<HTMLVideoElement>('.astro > video');
    if (!video) return;
    const read = () => {
      const duration = Number.isFinite(video.duration) ? Math.floor(video.duration) : fallbackDuration;
      const time = Math.floor(video.currentTime);
      setClock((c) => (c.time === time && c.duration === duration ? c : { time, duration }));
    };
    read();
    const events = ['timeupdate', 'seeked', 'durationchange', 'loadedmetadata'] as const;
    events.forEach((e) => video.addEventListener(e, read));
    return () => events.forEach((e) => video.removeEventListener(e, read));
  }, [stageRef, src, fallbackDuration]);
  return clock;
}

/**
 * The player's place in the page while it floats in the mini player (Figma "HUD / Hover", 1000 × 562.5):
 * corner brackets, the routed-signal notice with a button back, the source and its live time at the
 * bottom left, and a ghost of the floating window at the bottom right.
 */
export function MiniDock({
  media,
  input,
  stageRef,
  onBack,
}: {
  media: AstroMediaConfig;
  /** The video's 1-based place in the library ("INPUT 01") */
  input: number;
  stageRef: RefObject<HTMLElement | null>;
  onBack: () => void;
}) {
  const { time, duration } = useStageClock(stageRef, media.src, media.duration);
  const linesRef = useRef<HTMLCanvasElement>(null);
  useDockLines(linesRef);

  return (
    <section className="astro-mini-dock" aria-label="Playing in mini player">
      {/* The background's scanlines, shimmering like a set with no signal (dockLines.ts) */}
      <canvas ref={linesRef} className="astro-mini-dock-lines" aria-hidden="true" />
      {CORNERS.map((c) => (
        <span key={c} className="astro-mini-dock-corner" data-corner={c} aria-hidden="true" />
      ))}

      <div className="astro-mini-dock-notice">
        <span className="astro-mini-dock-orb" aria-hidden="true">
          <MiniScreenIcon />
        </span>
        <p className="astro-mini-dock-kicker">
          <span className="astro-mini-dock-dot" aria-hidden="true" />
          Signal routed
        </p>
        <h2 className="astro-mini-dock-title">Playing in mini player</h2>
        <p className="astro-mini-dock-body">The feed follows you while you scroll. Bring it back any time.</p>
        <button type="button" className="astro-mini-dock-button" aria-label="Back to player" onClick={onBack}>
          <DockReturnIcon />
          Back to player
        </button>
      </div>

      <footer className="astro-mini-dock-footer">
        Input {pad(input)} · {mediaTitle(media)} ·{' '}
        <time>
          {formatClock(time)} / {duration === undefined ? "--:--" : formatClock(duration)}
        </time>
      </footer>

      <span className="astro-mini-dock-ghost" aria-hidden="true">
        Mini player
      </span>
    </section>
  );
}
