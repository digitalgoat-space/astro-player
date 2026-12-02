import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../engine/TemporalEngine';
import { PlayPauseIcon, ReplayArrowIcon } from '../icons';
import { mediaTitle, type AstroMediaConfig } from '../config';
import { useMediaConfig, useMediaLibrary } from '../media';
import { useMiniPlayer } from '../mini';
import { usePlayer, useVideoElement } from '../player';
import { useTemporalEngine } from '../engine/TemporalContext';
import { useControlsLock, useVisor } from '../visor';
import './UpNext.css';

/** Seconds before the first card plays on its own (reference: 8). */
const COUNTDOWN = 8;

const pad = (n: number) => String(n).padStart(2, '0');

/** The videos that follow `id` in library order, wrapping round (up to three; none with a one-video library). */
export function followingVideos<T extends Pick<AstroMediaConfig, 'id'>>(videos: readonly T[], id: string): T[] {
  if (videos.length < 2) return [];
  const at = videos.findIndex((v) => v.id === id);
  return Array.from({ length: Math.min(3, videos.length - 1) }, (_, k) => videos[(at + 1 + k) % videos.length]);
}

const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * Small magnet: a hovered card drifts a few artboard units toward the mouse (--vz-card-magnet,
 * UpNext.css). Writes --card-mx / --card-my (−1…1 across the card) once per frame — no re-render.
 * Mouse only; off under reduced motion and in the page's touch preview ([data-hover="none"]).
 */
function useCardMagnet() {
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const follow = (e: React.PointerEvent<HTMLElement>) => {
    const card = e.currentTarget;
    if (e.pointerType !== 'mouse' || card.closest('[data-hover="none"]')) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const { clientX, clientY } = e;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      // The box already includes the drift; the gain is small enough that it simply settles.
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return;
      card.style.setProperty('--card-mx', clampUnit(((clientX - r.left) / r.width - 0.5) * 2).toFixed(3));
      card.style.setProperty('--card-my', clampUnit(((clientY - r.top) / r.height - 0.5) * 2).toFixed(3));
    });
  };

  const release = (e: React.PointerEvent<HTMLElement>) => {
    cancelAnimationFrame(frame.current);
    e.currentTarget.style.removeProperty('--card-mx');
    e.currentTarget.style.removeProperty('--card-my');
  };

  return { follow, release };
}

/**
 * End-of-video screen (reference .ue): a frosted picture with cards on a shallow curve, centred on
 * the player; the top HUD reads "End of video / Up next" meanwhile. The cards are the library videos
 * that follow this one (wrapping round) — each shows its poster and plays its low-bitrate rendition
 * only while hovered or focused; picking one switches the player to it (media.tsx, MediaLibrary).
 * Autoplay counts down to the first card when the video ends with Loop off; a sleep timer set to
 * "End of video" shows the screen without autoplay. Escape or any playback closes it.
 * In the mini player only the screen is off: the countdown still runs and switches (MiniHud reads it).
 */
export function UpNext() {
  const store = usePlayer();
  const video = useVideoElement();
  const engine = useTemporalEngine();
  const media = useMediaConfig();
  const { videos, select } = useMediaLibrary();
  const ended = usePlayer((s) => s.ended);
  const paused = usePlayer((s) => s.paused);
  const { sleep, clearSleep, endScreen: open, setEndScreen: setOpen, setUpNextCount } = useVisor();
  const { mini } = useMiniPlayer();
  const [count, setCount] = useState<number | null>(null);
  const [live, setLive] = useState<number | null>(null);
  // The screen is mounted (hidden) from the start, and its posters would load with the page. They
  // load once the visitor plays (long before any end) or the screen opens; once set, they stay.
  const [postersWanted, setPostersWanted] = useState(false);
  if (!postersWanted && (open || !paused)) setPostersWanted(true);
  const sleepEnd = useRef(false);
  sleepEnd.current = sleep.choice === 'End of video';
  const rootRef = useRef<HTMLDivElement>(null);
  const cardMagnet = useCardMagnet();

  useControlsLock(open);

  // The mini HUD shows the countdown in its heading
  useEffect(() => setUpNextCount(count), [count, setUpNextCount]);
  useEffect(() => () => setUpNextCount(null), [setUpNextCount]);

  // Escape closes the screen from anywhere in the player, not only from inside it. In the mini player
  // Escape docks the window (AstroSkin) and the screen comes back with it, countdown and all.
  useEffect(() => {
    const container = rootRef.current?.closest('.astro');
    if (!open || mini || !container) return;
    const onKey = (e: Event) => {
      if ((e as KeyboardEvent).key !== 'Escape') return;
      setOpen(false);
      setCount(null);
    };
    container.addEventListener('keydown', onKey);
    return () => container.removeEventListener('keydown', onKey);
  }, [open, mini]);

  // The video reached its end (Loop off, or the sleep timer suspended it).
  useEffect(() => {
    if (!ended) return;
    const auto = !sleepEnd.current;
    if (sleepEnd.current) clearSleep();
    setOpen(true);
    setCount(auto ? COUNTDOWN : null);
  }, [ended, clearSleep]);

  // Playing again from anywhere closes the screen.
  useEffect(() => {
    if (open && !paused && !ended) {
      setOpen(false);
      setCount(null);
    }
  }, [open, paused, ended]);

  // A seek away from the end (timeline click, chapter, −10 s) plays on from there: the timeline sits
  // above this screen, and a paused seek alone would leave the screen and its countdown up. A seek
  // the engine makes itself (Reverse Warp's start) is skipped — its landing plays, which closes it.
  useEffect(() => {
    if (!open || !video) return;
    const onSeeked = () => {
      if (video.ended || engine.getSnapshot().mode !== 'idle') return;
      setOpen(false);
      setCount(null);
      void store.play();
    };
    video.addEventListener('seeked', onSeeked);
    return () => video.removeEventListener('seeked', onSeeked);
  }, [open, video, engine, store, setOpen]);

  const playFrom = (t: number) => {
    setOpen(false);
    setCount(null);
    void store.seek(t);
    void store.play();
  };

  const cards = followingVideos(videos, media.id);

  // Switching remounts the player (and this screen): the new video starts on its own (AstroPlayer autoPlay)
  const playVideo = (id: string) => {
    setOpen(false);
    setCount(null);
    select(id);
  };

  useEffect(() => {
    if (count === null) return;
    if (count <= 0) {
      if (cards[0]) playVideo(cards[0].id);
      else playFrom(0);
      return;
    }
    const id = setTimeout(() => setCount((n) => (n === null ? null : n - 1)), 1000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  // Mini player: no screen (and no posters); the state above keeps going
  if (mini) return null;

  return (
    <div className="astro-up-next" ref={rootRef} data-open={open || undefined} data-countdown={count !== null || undefined} inert={!open}>
      <div className="astro-up-next-backdrop" aria-hidden="true" />
      {/* The visible heading is the top HUD ("End of video / Up next"), which is decorative */}
      <section className="astro-up-next-inner" aria-label="End of video — up next">
        <div className="astro-up-next-row">
          {cards.map((v, k) => (
            <button
              key={v.id}
              type="button"
              className="astro-up-next-card"
              aria-label={`Play ${mediaTitle(v)}${k === 0 && count !== null ? `, starts in ${count} seconds` : ''}`}
              onClick={() => playVideo(v.id)}
              onPointerEnter={() => setLive(k)}
              onPointerMove={cardMagnet.follow}
              onPointerLeave={(e) => {
                setLive(null);
                cardMagnet.release(e);
              }}
              onFocus={(e) => e.currentTarget.matches(':focus-visible') && setLive(k)}
              onBlur={() => setLive(null)}
            >
              <span className="astro-up-next-thumb">
                {postersWanted && v.poster && (
                  <picture className="astro-up-next-still" aria-hidden="true">
                    {v.posterFallback && /\.webp(?:[?#]|$)/i.test(v.poster) && <source srcSet={v.poster} type="image/webp" />}
                    <img src={v.posterFallback ?? v.poster} alt="" decoding="async" />
                  </picture>
                )}
                {open && live === k && v.lite && (
                  <video
                    src={`${v.lite}#t=${v.posterTime ?? 0}`} /* from the poster frame: every opening is a rating card */
                    muted
                    playsInline
                    autoPlay
                    preload="auto"
                    aria-hidden="true"
                  />
                )}
                <span className="astro-up-next-play" aria-hidden="true">
                  <PlayPauseIcon playing={false} />
                </span>
                {k === 0 && (
                  <span className="astro-up-next-countdown" aria-hidden="true">
                    Next in {count ?? COUNTDOWN}
                  </span>
                )}
                {v.duration !== undefined && (
                  <span className="astro-up-next-length" aria-hidden="true">
                    {formatClock(v.duration)}
                  </span>
                )}
                {k === 0 && <span className="astro-up-next-progress" aria-hidden="true" />}
              </span>
              <span className="astro-up-next-card-title">{mediaTitle(v)}</span>
              <span className="astro-up-next-card-meta">
                Video {pad(videos.indexOf(v) + 1)} / {pad(videos.length)}
              </span>
            </button>
          ))}
        </div>
        <div className="astro-up-next-actions">
          <button type="button" className="astro-up-next-button" onClick={() => playFrom(0)}>
            <ReplayArrowIcon />
            Replay
          </button>
          {/* Autoplay toggle: cancels the countdown, or starts it again from the top */}
          <button
            type="button"
            className="astro-up-next-button"
            data-variant="ghost"
            onClick={() => setCount(count === null ? COUNTDOWN : null)}
          >
            {count === null ? 'Start autoplay' : 'Cancel autoplay'}
          </button>
        </div>
      </section>
    </div>
  );
}
