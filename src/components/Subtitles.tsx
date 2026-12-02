import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { findSubtitleSource, useMediaConfig } from '../media';
import { usePlayer } from '../player';
import { useVisor } from '../visor';
import { useVttCues } from '../vtt';
import './Subtitles.css';

/** Artboard (1280 × 720) geometry, as in the reference. */
const HOME = { x: 640, y: 572 };
const BOUNDS = { minX: 180, maxX: 1100, minY: 60, maxY: 690 };
const KEY_STEP = 12;
const TYPE_MS = 32;
/** HUD regions the plate snaps clear of on release: rails, centre deck, title, timeline. */
const OBSTACLES: [number, number, number, number][] = [
  [60, 200, 270, 520],
  [1010, 200, 1220, 520],
  [430, 305, 850, 415],
  [420, 76, 860, 154],
  [240, 600, 1040, 705],
];

/** Nearest spot to (x, y) where a w × h plate clears every obstacle (reference placeSub). */
function place(x: number, y: number, w: number, h: number): { x: number; y: number } {
  const m = 14;
  const clamp = (p: [number, number]): [number, number] => [
    Math.max(w / 2 + 20, Math.min(1260 - w / 2, p[0])),
    Math.max(h / 2 + 20, Math.min(700 - h / 2, p[1])),
  ];
  const hits = (p: [number, number]) =>
    OBSTACLES.filter(([l, t, r, b]) => p[0] - w / 2 - m < r && p[0] + w / 2 + m > l && p[1] - h / 2 - m < b && p[1] + h / 2 + m > t);
  const start = clamp([x, y]);
  if (!hits(start).length) return { x: start[0], y: start[1] };
  let candidates = [start];
  const seen = new Set<string>();
  for (let round = 0; round < 3; round++) {
    const next: [number, number][] = [];
    for (const p of candidates) {
      for (const [l, t, r, b] of hits(p)) {
        const options: [number, number][] = [
          [p[0], t - h / 2 - m - 1],
          [p[0], b + h / 2 + m + 1],
          [l - w / 2 - m - 1, p[1]],
          [r + w / 2 + m + 1, p[1]],
        ];
        for (const o of options) {
          const q = clamp(o);
          const k = `${q[0].toFixed(0)},${q[1].toFixed(0)}`;
          if (!seen.has(k)) {
            seen.add(k);
            next.push(q);
          }
        }
      }
    }
    const free = next.filter((q) => !hits(q).length);
    if (free.length) {
      free.sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y));
      return { x: free[0][0], y: free[0][1] };
    }
    candidates = next;
  }
  return HOME;
}

const clampPos = (x: number, y: number) => ({
  x: Math.max(BOUNDS.minX, Math.min(BOUNDS.maxX, x)),
  y: Math.max(BOUNDS.minY, Math.min(BOUNDS.maxY, y)),
});

/**
 * Visor HUD subtitles (reference .subt): the active cue of the showing track, typed in with a
 * caret, on a plate the viewer can drag (or move with the arrow keys) anywhere on the picture;
 * on release it snaps clear of the HUD. The browser's own cue rendering is hidden (skin CSS).
 */
export function Subtitles() {
  const { transcriptOpen } = useVisor();
  const media = useMediaConfig();
  const tracks = usePlayer((s) => s.textTrackList);
  const showing = tracks.find((t) => (t.kind === 'subtitles' || t.kind === 'captions') && t.mode === 'showing');
  const source = findSubtitleSource(media, showing) ?? null;
  const cues = useVttCues(source?.src);
  const cueIndex = usePlayer((s) => (cues ? cues.findIndex((c) => s.currentTime >= c.start && s.currentTime < c.end) : -1));
  const cue = cueIndex >= 0 && cues ? cues[cueIndex] : null;
  const text = cue?.text ?? '';

  const [pos, setPos] = useState(HOME);
  const [mode, setMode] = useState<'drag' | 'snap'>();
  // Until the viewer moves the plate, compact layouts may place it themselves (Subtitles.css).
  const [moved, setMoved] = useState(false);
  const [typed, setTyped] = useState(0);
  const drag = useRef<{ px: number; py: number; x: number; y: number; scale: number } | null>(null);

  // Typewriter: a new cue types in at 32 ms per character (instant under reduced motion).
  useEffect(() => {
    if (!text) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTyped(text.length);
      return;
    }
    setTyped(0);
    const id = setInterval(() => {
      setTyped((n) => {
        if (n + 1 >= text.length) clearInterval(id);
        return Math.min(text.length, n + 1);
      });
    }, TYPE_MS);
    return () => clearInterval(id);
  }, [text, cueIndex]);

  // Arrow keys move the plate. Video.js hotkeys listen natively on the Container, so the
  // keys are stopped by a native listener (React 19 ref callback with cleanup).
  const plateRef = (el: HTMLDivElement | null) => {
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const d = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] }[e.key];
      if (!d || e.ctrlKey || e.metaKey || e.altKey) return;
      // Portrait players fix the plate (Subtitles.css): the arrows stay the player's.
      if (getComputedStyle(el).getPropertyValue('--sub-fixed').trim() === '1') return;
      e.preventDefault();
      e.stopPropagation();
      setMode(undefined);
      setMoved(true);
      setPos((p) => clampPos(p.x + d[0], p.y + d[1]));
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  };

  if (!cue || transcriptOpen) return null;

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const root = e.currentTarget.closest('.astro')?.getBoundingClientRect();
    drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y, scale: root?.width ? 1280 / root.width : 1 };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.stopPropagation(); // not a tap on the picture (play / pause)
    setMode('drag');
    setMoved(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setPos(clampPos(d.x + (e.clientX - d.px) * d.scale, d.y + (e.clientY - d.py) * d.scale));
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    setMode('snap');
    setPos((p) => place(p.x, p.y, Math.min(820, text.length * 12.5 + 40), 50));
  };

  const shown = Math.min(typed, text.length);
  return (
    <div
      className="astro-subtitles"
      ref={plateRef}
      lang={source?.srcLang}
      tabIndex={0}
      role="group"
      aria-roledescription="subtitles"
      aria-label="Subtitles — drag or use the arrow keys to move"
      title="Drag to move subtitles"
      data-mode={mode}
      data-moved={moved || undefined}
      style={{ '--sub-x': pos.x, '--sub-y': pos.y } as CSSProperties}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onClick={(e) => e.stopPropagation()}
    >
      {/* The full cue sizes the plate; the typed text is laid over it, centred, so it grows from the middle */}
      <span className="astro-subtitles-full" aria-hidden="true">
        {text}
      </span>
      <span className="astro-subtitles-typed">
        {text.slice(0, shown)}
        {shown < text.length && <span className="astro-subtitles-caret" aria-hidden="true" />}
      </span>
    </div>
  );
}
