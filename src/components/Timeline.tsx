import { Thumbnail, Time, TimeSlider } from '@videojs/react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTemporal, useTemporalEngine } from '../engine/TemporalContext';
import { formatClock } from '../engine/TemporalEngine';
import { useHudVisible } from '../hud';
import { usePlayer, useVideoElement } from '../player';
import './Timeline.css';

/* Liquid track geometry, in the reference's artboard units (the SVG viewBox is TW × 20). */
const TW = 760;
const BASE_Y = 10;
const GAP = 3.5; // half gap between chapter segments
const SAMPLES = 32; // points per segment
const BUMP = 4; // rise under the pointer
const SPREAD = 55; // gaussian width of the rise
const SNAP = 9; // pointer distance that snaps to a chapter marker

interface SliderVisualState {
  fillPercent: number;
  pointerPercent: number;
  bufferPercent: number;
  pointing: boolean;
  dragging: boolean;
}

function Timecode({ type }: { type: 'current' | 'duration' }) {
  // Whole seconds: the readout only changes once a second, so the ~30 Hz time updates don't re-render it.
  const value = usePlayer((s) => Math.floor(type === 'current' ? s.currentTime : s.duration));
  // A Reverse Warp holds the video paused: the current time follows the reverse picture meanwhile.
  const reverse = useTemporal((s) =>
    type === 'current' && s.warp?.direction === 'reverse'
      ? Math.floor(s.warp.from - s.warp.progress * (s.warp.from - s.warp.to))
      : null,
  );
  const shown = reverse ?? value;
  return (
    <span className="astro-timeline-code" data-type={type}>
      {/* Screen readers get the Video.js time value; the styled code is decorative. */}
      <Time.Value type={type} className="astro-visually-hidden" />
      <span aria-hidden="true">{formatClock(shown || 0)}</span>
    </span>
  );
}

/** Path of chapter segment `k`, clipped to `limit` (artboard x) and raised around the pointer. */
function segmentPath(bounds: number[], k: number, limit: number, yAt: (x: number) => number): string {
  const a = bounds[k] + (k ? GAP : 0);
  const b = bounds[k + 1] - (k < bounds.length - 2 ? GAP : 0);
  const e = Math.max(a, Math.min(b, limit));
  if (e <= a) return `M${a.toFixed(2)} ${BASE_Y}`;
  let d = '';
  for (let i = 0; i <= SAMPLES; i++) {
    const x = a + ((e - a) * i) / SAMPLES;
    d += `${i ? 'L' : 'M'}${x.toFixed(2)} ${yAt(x).toFixed(2)}`;
  }
  return d;
}

interface Chapter {
  start: number;
  text: string;
}

/** Same visual state, compared field by field (Video.js hands over a new object on every update). */
function sameVisual(a: SliderVisualState, b: SliderVisualState): boolean {
  return (
    a.fillPercent === b.fillPercent &&
    a.pointerPercent === b.pointerPercent &&
    a.bufferPercent === b.bufferPercent &&
    a.pointing === b.pointing &&
    a.dragging === b.dragging
  );
}

const SliderVisual = memo(function SliderVisual({
  state,
  chapters,
  duration,
  overlay,
  focusVisible,
  clipRef,
  draw,
}: {
  state: SliderVisualState;
  chapters: Chapter[];
  duration: number;
  overlay: HTMLElement | null;
  focusVisible: boolean;
  /** Played-portion clip: its width is written per frame by the Timeline (never by React). */
  clipRef: RefObject<SVGRectElement | null>;
  draw: () => void;
}) {
  const clipId = useId();
  const flowId = useId();
  // Seeks and drags while paused (no playback loop running) still move the playhead at once.
  useLayoutEffect(() => draw(), [draw, state.fillPercent, state.dragging]);
  const hovering = state.pointing || state.dragging;
  const bumpX = hovering ? (state.pointerPercent / 100) * TW : null;
  const yAt = (x: number) => (bumpX === null ? BASE_Y : BASE_Y - BUMP * Math.exp(-(((x - bumpX) / SPREAD) ** 2)));
  const rise = (x: number) => (yAt(x) - BASE_Y).toFixed(2);

  const markers = duration > 0 ? chapters.filter((c) => c.start > 0.5).map((c) => ({ ...c, x: (c.start / duration) * TW })) : [];
  const bounds = [0, ...markers.map((m) => m.x), TW];
  const fillX = (state.fillPercent / 100) * TW;
  const hoveredSegment = bumpX === null ? -1 : bounds.findIndex((b, k) => k < bounds.length - 1 && bumpX >= b && bumpX < bounds[k + 1]);

  // Preview / chapter pill, in screen space (portal) so the timeline's tilt doesn't skew them.
  const show = hovering || focusVisible;
  // While hidden, the preview and chapter pill keep their last place and content, so leaving the
  // bar fades them out where they were instead of jumping to the playhead as they fade.
  const lastShown = useRef<{ pct: number; tip?: (typeof markers)[number] }>({ pct: 0 });
  const pct = hovering ? state.pointerPercent : focusVisible ? state.fillPercent : lastShown.current.pct;
  const snapped = state.pointing ? markers.find((m) => Math.abs((pct / 100) * TW - m.x) < SNAP) : undefined;
  if (show) lastShown.current.pct = pct;
  if (snapped) lastShown.current.tip = snapped;
  const tip = snapped ?? lastShown.current.tip;
  const time = (pct / 100) * duration;
  let chapterIndex = -1;
  chapters.forEach((c, i) => {
    if (c.start <= time + 0.05) chapterIndex = i;
  });
  const chapterLabel = chapterIndex >= 0 ? `${String(chapterIndex + 1).padStart(2, '0')} · ${chapters[chapterIndex].text}` : '';
  const tipIndex = tip ? chapters.findIndex((c) => c.start === tip.start) : -1;

  return (
    <>
      <span className="astro-timeline-ruler" aria-hidden="true" />
      {/* One path per chapter segment and layer; the hovered chapter's segment thickens */}
      <svg
        className="astro-timeline-track"
        viewBox={`0 0 ${TW} 20`}
        preserveAspectRatio="none"
        aria-hidden="true"
        style={{ '--timeline-flow': `url("#${flowId}")` } as CSSProperties}
      >
        <defs>
          <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
            <rect ref={clipRef} x="-20" y="-20" height="60" />
          </clipPath>
          {/* Aurora theme's played fill (Timeline.css): its stop colours cycle so the gradient flows */}
          <linearGradient id={flowId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={TW} y2="0">
            {[1, 2, 3, 4].map((n) => (
              <stop key={n} className="astro-timeline-flow-stop" data-stop={n} offset={(n - 1) / 3} />
            ))}
          </linearGradient>
        </defs>
        {bounds.slice(0, -1).map((_, k) => {
          const full = segmentPath(bounds, k, TW, yAt);
          return (
            <g key={k} className="astro-timeline-segment" data-hovered={k === hoveredSegment || undefined}>
              {/* Dark under-stroke: keeps track and played fill readable over bright frames (no filter cost) */}
              <path className="astro-timeline-track-halo" d={full} />
              <path className="astro-timeline-track-base" d={full} />
              <path className="astro-timeline-track-buffer" d={segmentPath(bounds, k, (state.bufferPercent / 100) * TW, yAt)} />
              {/* Full length, revealed up to the playhead by the clip: playback never rewrites the path */}
              <path className="astro-timeline-track-fill" d={full} clipPath={`url(#${clipId})`} />
            </g>
          );
        })}
      </svg>
      <span
        className="astro-timeline-hover"
        data-visible={hovering || undefined}
        aria-hidden="true"
        style={{ left: `${state.pointerPercent}%`, '--rise': rise(bumpX ?? 0) } as CSSProperties}
      />
      {markers.map((m) => (
        <span
          key={m.start}
          className="astro-timeline-marker"
          aria-hidden="true"
          style={{ left: `${(m.x / TW) * 100}%`, '--rise': rise(m.x) } as CSSProperties}
        />
      ))}
      <TimeSlider.Thumb className="astro-timeline-thumb" style={{ '--rise': rise(fillX) } as CSSProperties} />

      {overlay &&
        createPortal(
          <>
            <div
              className="astro-timeline-preview"
              data-visible={(show && !snapped && duration > 0) || undefined}
              style={{ '--preview-at': `${pct}%` } as CSSProperties}
            >
              <Thumbnail.Root time={time} className="astro-timeline-preview-thumb">
                <Thumbnail.Image className="astro-timeline-preview-image" />
              </Thumbnail.Root>
              <span className="astro-timeline-preview-meta">
                <span className="astro-timeline-preview-chapter">{chapterLabel}</span>
                <span className="astro-timeline-preview-time">{formatClock(time)}</span>
              </span>
            </div>
            <div
              className="astro-timeline-tip"
              data-visible={snapped ? true : undefined}
              style={{ '--preview-at': `${tip ? (tip.x / TW) * 100 : pct}%` } as CSSProperties}
            >
              <span className="astro-timeline-tip-index">{tipIndex >= 0 ? String(tipIndex + 1).padStart(2, '0') : ''}</span>
              <span>{tip?.text}</span>
            </div>
          </>,
          overlay,
        )}
    </>
  );
});

/**
 * Visor HUD timeline: timecodes over a ticked, liquid seek bar on a tilted plane. Video.js
 * TimeSlider owns interaction, keyboard and ARIA; its render state drives the visuals.
 */
export function Timeline() {
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  const [focusVisible, setFocusVisible] = useState(false);
  const cues = usePlayer((s) => s.chaptersCues);
  const duration = usePlayer((s) => s.duration);
  const hudVisible = useHudVisible();
  const engine = useTemporalEngine();
  const reversing = useTemporal((s) => s.mode === 'warp-reverse');
  const chapters = useMemo(() => cues.map((c) => ({ start: c.startTime, text: c.text })), [cues]);
  // Visual state last drawn. While the HUD is hidden the timeline is invisible, so the track,
  // thumb and previews keep that state instead of redrawing ~30× a second; Video.js still updates
  // the slider's ARIA values. Any reveal (HUD, hover, drag, keyboard focus) draws the live state.
  const drawn = useRef<SliderVisualState | null>(null);
  // Latest live slider state, for the frame loop below.
  const live = useRef<SliderVisualState | null>(null);
  /*
   * Hover position. Video.js re-renders the slider only when pointing / dragging starts or stops;
   * the pointer position itself goes straight to a CSS variable on the slider. Read here, it would
   * only refresh when something else re-renders — ~30× a second while playing, not at all while
   * paused. So the hover reads that variable once per animation frame on pointer moves, the same
   * way whether the video plays or not.
   */
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  useEffect(() => {
    const slider = rootRef.current?.querySelector<HTMLElement>('.astro-timeline-slider');
    if (!slider) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const v = parseFloat(slider.style.getPropertyValue('--media-slider-pointer'));
      if (Number.isFinite(v)) setHoverPct(v);
    };
    const move = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    slider.addEventListener('pointermove', move);
    return () => {
      cancelAnimationFrame(raf);
      slider.removeEventListener('pointermove', move);
    };
  }, []);

  const visual = (state: SliderVisualState): SliderVisualState => {
    live.current = state;
    const interacting = focusVisible || state.pointing || state.dragging;
    const shown = hudVisible || interacting;
    if (shown || !drawn.current) {
      // While playing, the frame loop below draws the playhead and fill from the video's clock, and
      // with no pointer or focus on the bar the slider's own fill (Video.js updates it every frame)
      // changes nothing React draws: keep the drawn one, so SliderVisual doesn't rebuild its paths
      // ~50× a second. A pause, seek or interaction takes the live value again.
      const loopDraws = !interacting && !!drawn.current && !!video && !video.paused;
      const next = {
        fillPercent: loopDraws ? drawn.current!.fillPercent : state.fillPercent,
        pointerPercent: (state.pointing || state.dragging) && hoverPct !== null ? hoverPct : state.pointerPercent,
        bufferPercent: state.bufferPercent,
        pointing: state.pointing,
        dragging: state.dragging,
      };
      if (!drawn.current || !sameVisual(drawn.current, next)) drawn.current = next;
    }
    return drawn.current;
  };

  /*
   * Smooth playhead. Video.js reports the time ~30× a second, which reads as jitter on a moving
   * playhead. While playing with the HUD up, each animation frame positions the playhead and the
   * played fill straight from the video's clock — one CSS variable and one clip width, no React
   * render. While dragging (or paused / before metadata) the slider's own value is used.
   */
  const video = useVideoElement();
  const rootRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<SVGRectElement>(null);
  const drawFrame = useRef(() => {});
  // Chrome advances currentTime once per decoded frame (~30 Hz for this video), so read raw at
  // 60 Hz it repeats, then jumps: the jitter. Between updates the clock is extrapolated at the
  // playback rate from the moment the raw value last changed, and never steps backwards.
  const clock = useRef({ raw: -1, at: 0, shown: 0 });
  // The slider's width in px, kept by the ResizeObserver below: reading clientWidth in the per-frame
  // draw forced a layout every frame, which cost milliseconds per frame mid-transition.
  const track = useRef<{ slider: HTMLElement | null; thumb: HTMLElement | null; width: number }>({ slider: null, thumb: null, width: 0 });
  drawFrame.current = () => {
    const st = live.current;
    const d = video?.duration ?? 0;
    let pct: number;
    const reverseAt = engine.reversePosition();
    if (!video || st?.dragging || !(d > 0)) {
      pct = st?.fillPercent ?? 0;
    } else if (reverseAt !== null) {
      // Reverse Warp: the video holds paused while the reverse clock runs.
      pct = Math.min(100, (reverseAt / d) * 100);
      clock.current.shown = reverseAt;
    } else {
      const c = clock.current;
      const now = performance.now();
      const raw = video.currentTime;
      if (raw !== c.raw) {
        c.raw = raw;
        c.at = now;
      }
      const running = !video.paused && !video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
      let t = running ? raw + Math.min(0.1, ((now - c.at) / 1000) * video.playbackRate) : raw;
      if (running && t < c.shown && c.shown - t < 0.15) t = c.shown; // a fresh raw value just behind the estimate
      c.shown = t;
      pct = Math.min(100, (t / d) * 100);
    }
    const tr = track.current;
    if (!tr.slider?.isConnected || !tr.thumb?.isConnected) {
      tr.slider = rootRef.current?.querySelector<HTMLElement>('.astro-timeline-slider') ?? null;
      tr.thumb = tr.slider?.querySelector<HTMLElement>('.astro-timeline-thumb') ?? null;
      tr.width = tr.slider?.clientWidth ?? 0; // once, when the nodes are (re)found
    }
    // Playhead: a compositor transform in px (sub-pixel smooth), written on the playhead itself so
    // only it restyles; played fill: the clip width. Same value, same frame.
    if (tr.thumb) tr.thumb.style.setProperty('--play-x', `${((pct / 100) * tr.width).toFixed(2)}px`);
    clipRef.current?.setAttribute('width', String((pct / 100) * TW + 20));
  };
  const draw = useRef(() => drawFrame.current()).current;
  useEffect(() => {
    if (!video) return;
    let raf = 0;
    const loop = () => {
      drawFrame.current();
      raf = requestAnimationFrame(loop);
    };
    const update = () => {
      cancelAnimationFrame(raf);
      if ((!video.paused || reversing) && hudVisible) loop();
      else drawFrame.current();
    };
    const events = ['play', 'pause', 'seeking', 'seeked', 'durationchange', 'loadedmetadata', 'ended'] as const;
    events.forEach((t) => video.addEventListener(t, update));
    // The playhead offset is in px: a resize while paused (fullscreen, rotation) redraws it.
    const slider = rootRef.current?.querySelector<HTMLElement>('.astro-timeline-slider');
    const resize = new ResizeObserver(([entry]) => {
      // clientWidth here is read once per resize, after layout (what the draw used per frame)
      track.current.width = (entry.target as HTMLElement).clientWidth;
      drawFrame.current();
    });
    if (slider) resize.observe(slider);
    update();
    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      events.forEach((t) => video.removeEventListener(t, update));
    };
  }, [video, hudVisible, reversing]);

  // Decode the storyboard sheets at idle, so the first hover preview doesn't stall on an image decode.
  const sheets = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    if (!video) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    let idle = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const warm = () => {
      const track = [...video.textTracks].find((t) => t.kind === 'metadata' && t.label === 'thumbnails');
      const urls = new Set([...(track?.cues ?? [])].map((c) => (c as VTTCue).text.split('#')[0].trim()).filter(Boolean));
      if (!urls.size) return void (timer = setTimeout(schedule, 2000)); // cues not parsed yet
      sheets.current = [...urls].map((src) => {
        const img = new Image();
        img.src = new URL(src, location.href).href;
        void img.decode().catch(() => {});
        return img;
      });
    };
    const schedule = () => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(warm, { timeout: 4000 });
      else timer = setTimeout(warm, 1500);
    };
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) schedule();
    else video.addEventListener('loadeddata', schedule, { once: true });
    return () => {
      video.removeEventListener('loadeddata', schedule);
      if (idle) w.cancelIdleCallback?.(idle);
      clearTimeout(timer);
    };
  }, [video]);

  const onFocus = (e: FocusEvent<HTMLDivElement>) => setFocusVisible(e.target.matches(':focus-visible'));
  const onBlur = () => setFocusVisible(false);

  return (
    <>
      <div className="astro-timeline" ref={rootRef}>
        <div className="astro-timeline-times">
          <Timecode type="current" />
          <Timecode type="duration" />
        </div>
        <TimeSlider.Root
          className="astro-timeline-slider"
          step={5}
          largeStep={10}
          onFocus={onFocus}
          onBlur={onBlur}
          render={(props, state) => (
            <div {...props}>
              <SliderVisual
                state={visual(state)}
                chapters={chapters}
                duration={duration || 0}
                overlay={overlay}
                focusVisible={focusVisible}
                clipRef={clipRef}
                draw={draw}
              />
            </div>
          )}
        />
      </div>
      <div className="astro-timeline-overlay" ref={setOverlay} aria-hidden="true" />
    </>
  );
}
