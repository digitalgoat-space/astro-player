import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTemporalEngine } from '../engine/TemporalContext';
import { useVideoElement } from '../player';
import { useVisor } from '../visor';

/** Minimum gap between glow updates: ≈ 12 per second (every 3rd frame at 30 fps, 2nd at 24, 5th at 60). */
const MIN_GAP_MS = 75;
/** Sample width ≈ 1/9 of the displayed picture, snapped to 8 px so a live resize rarely reallocates. */
const SAMPLE_DIV = 9;
const SAMPLE_STEP = 8;
const SAMPLE_MIN = 48;
const SAMPLE_MAX = 192;
/** Initial width, before the picture has been measured. */
const SAMPLE_W = 96;

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Ambient mode (reference .amb): a heavily blurred, screen-blended copy of the picture glowing
 * around the frame. The copy is the active player's own <video> drawn into a tiny canvas (≈ 1/9 of
 * its displayed width), so it always shows the video on screen — whichever library video is playing —
 * with no second decoder or download. During a Reverse Warp the video holds paused under the reverse
 * surface, so each reverse frame drawn there is sampled instead (same throttle). Decorative.
 * Rendered outside the clipped player (into its wrapper, behind the frame), so the glow shows only
 * around the picture, never over it. In fullscreen there is no outside, so it isn't seen.
 */
export function Ambient() {
  const { ambient } = useVisor();
  const engine = useTemporalEngine();
  const main = useVideoElement();
  const sampleRef = useRef<HTMLCanvasElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  // The player's wrapper (outside the Container, which clips its content).
  const host = main?.closest('.astro')?.parentElement;
  const seen = useGlowSeen(host);
  useGlowScale(host, glowRef, ambient);
  // Set once if the picture can't be drawn; the glow then stays off for this source (a source
  // change remounts the player, and this with it).
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const canvas = sampleRef.current;
    // alpha: false — an opaque canvas composites cheaper; its initial black is invisible under screen blend.
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx || !main || !ambient || !seen || blocked) return;
    const video = main as FrameVideo;
    let width = canvas.width;
    // Time of the last draw, whatever asked for it, so the throttle also covers the catch-up draw
    // (otherwise the first frame callback after it drew the same picture again).
    let last = -Infinity;
    // The still frame last drawn (media time at that sample width): pause, seeked and the frame
    // callback can all report the same paused frame, and one draw of it is enough.
    let stillAt = NaN;
    let stillWidth = 0;
    let vfc = 0;
    let raf = 0;
    let dead = false;

    // Display-only: the pixels are never read back (no getImageData / toDataURL), so even a tainted
    // canvas would still show the glow. The media is self-hosted (same origin): MSE playback draws from a
    // blob: URL, native HLS from the site itself. A throw here is
    // an engine that refuses to draw the video at all: switch the glow off, never touch playback.
    const draw = (at = performance.now()) => {
      // Never for a hidden page: a media event (a background pause, a seek) can land between the tab
      // hiding and this effect's cleanup. The return to view redraws (useGlowSeen re-runs the effect).
      if (dead || document.hidden || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return;
      // During a Reverse Warp the video sits on its landing frame under the reverse surface, which
      // is what the glow samples then (below).
      if (engine.reversePosition() !== null) return;
      if (video.paused && video.currentTime === stillAt && width === stillWidth) return;
      const h = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
      // Setting a canvas dimension reallocates its backing store, so only when it actually changes.
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== h) canvas.height = h;
      try {
        ctx.drawImage(video, 0, 0, width, h);
      } catch {
        dead = true;
        stop();
        setBlocked(true);
        return;
      }
      last = at;
      stillAt = video.paused ? video.currentTime : NaN;
      stillWidth = width;
    };
    // Event listeners pass the event: never as `at`.
    const redraw = () => draw();
    const throttled = (now: number) => {
      if (now - last < MIN_GAP_MS) return;
      draw(now);
    };

    // requestVideoFrameCallback fires only when a new frame is presented, so it costs nothing while
    // paused; a paused seek's frame is drawn at once (no throttle — none follows it).
    const onFrame = (now: number) => {
      if (dead) return;
      if (video.paused) draw(now);
      else throttled(now);
      if (!dead) vfc = video.requestVideoFrameCallback!(onFrame); // draw() may have just failed
    };
    // Fallback: a throttled animation-frame loop, run only while the video plays.
    const tick = (now: number) => {
      throttled(now);
      if (!dead) raf = requestAnimationFrame(tick);
    };
    const hasVfc = typeof video.requestVideoFrameCallback === 'function';
    const play = () => {
      if (hasVfc || dead) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const pause = () => {
      if (!hasVfc) cancelAnimationFrame(raf);
      redraw(); // the frame the picture stopped on (the throttle may have skipped it)
    };
    function stop() {
      if (vfc) video.cancelVideoFrameCallback?.(vfc);
      cancelAnimationFrame(raf);
      vfc = raf = 0;
    }

    // Size from the displayed picture, not per frame: no layout reads in the draw path.
    const resize = new ResizeObserver(([entry]) => {
      const raw = entry.contentRect.width / SAMPLE_DIV;
      const next = Math.min(SAMPLE_MAX, Math.max(SAMPLE_MIN, Math.round(raw / SAMPLE_STEP) * SAMPLE_STEP));
      if (next === width) return;
      width = next;
      redraw(); // a resized canvas is cleared; refill it now (it may be paused)
    });
    resize.observe(video);

    // Reverse Warp frames, drawn on the reverse surface while the video holds still.
    const offReverse = engine.onReverseFrame((surface) => {
      const now = performance.now();
      if (dead || document.hidden || now - last < MIN_GAP_MS || !surface.width) return;
      const h = Math.max(1, Math.round((width * surface.height) / surface.width));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== h) canvas.height = h;
      try {
        ctx.drawImage(surface, 0, 0, width, h);
      } catch {
        return;
      }
      last = now;
      stillAt = NaN; // the landed video frame must be drawn again, even at the same time
    });

    const events = [
      ['playing', play],
      ['pause', pause],
      ['ended', pause],
      ['seeked', redraw],
      ['loadeddata', redraw],
    ] as const;
    events.forEach(([t, fn]) => video.addEventListener(t, fn));
    redraw(); // catch up on what played while the glow was off / unseen
    if (hasVfc) vfc = video.requestVideoFrameCallback!(onFrame);
    else if (!video.paused) play();

    return () => {
      dead = true;
      stop();
      resize.disconnect();
      offReverse();
      events.forEach(([t, fn]) => video.removeEventListener(t, fn));
    };
  }, [main, engine, ambient, seen, blocked]);

  if (!host) return null;

  // The blur sits on a padded wrapper, not on the canvas: a canvas can be composited in its own layer,
  // whose bounds can clip a filter's spill into a hard rectangle (it showed once the HUD's layers
  // went away, i.e. when the pointer left). Inside the padding the whole spill stays in-bounds.
  return createPortal(
    <div ref={glowRef} className="astro-ambient" data-active={(ambient && !blocked) || undefined} aria-hidden="true">
      <canvas className="astro-ambient-sample" ref={sampleRef} width={SAMPLE_W} height={Math.round((SAMPLE_W * 9) / 16)} />
    </div>,
    host,
  );
}

/**
 * Writes --ambient-scale (the wrapper's width ÷ --ambient-ref-width) onto the glow, which scales its
 * blur radius and padding (AstroSkin.css): a fixed blur would look sharp around a large player and
 * washed out around a small one. Only while the glow is on; it measures before the fade-in shows it.
 */
function useGlowScale(host: Element | null | undefined, glowRef: RefObject<HTMLDivElement | null>, on: boolean) {
  useEffect(() => {
    const glow = glowRef.current;
    if (!host || !glow || !on) return;
    const ref = parseFloat(getComputedStyle(glow).getPropertyValue('--ambient-ref-width')) || 1000;
    let scale = NaN;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round((entry.contentRect.width / ref) * 100) / 100; // 1 % steps: no filter churn per pixel
      if (!next || next === scale) return;
      scale = next;
      glow.style.setProperty('--ambient-scale', String(next));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [host, glowRef, on]);
}

/**
 * Whether the glow around `host` can be seen: the wrapper is within half a viewport of the screen
 * (so the glow is back in sync before it scrolls into view), the page is visible, and no element is
 * fullscreen outside it — a fullscreen player has no outside. Otherwise the sampling stops instead of
 * drawing for nobody; it redraws the current picture when it returns.
 */
function useGlowSeen(host: Element | null | undefined): boolean {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    if (!host) return;
    let inView = true;
    let elsewhere = false;
    const update = () => setSeen(inView && !elsewhere && !document.hidden);
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView = entry.isIntersecting;
        update();
      },
      { rootMargin: '50% 0px' },
    );
    const onFullscreen = () => {
      const fs = document.fullscreenElement;
      // The stage (the glow's host) is what goes fullscreen: then the glow has no outside either
      elsewhere = !!fs && (fs === host || !fs.contains(host));
      update();
    };
    observer.observe(host);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('visibilitychange', update);
    onFullscreen();
    return () => {
      observer.disconnect();
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('visibilitychange', update);
    };
  }, [host]);
  return seen;
}
