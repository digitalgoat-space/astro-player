import { useDoubleTapGesture } from '@videojs/react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTemporalConfig } from '../options';
import { useTemporalEngine } from '../engine/TemporalContext';
import { useHudVisible } from '../hud';
import { usePlayer } from '../player';
import './VolumeOsd.css';

/** Volume step per key press — Video.js's own `volumeStep` default (five points). */
const STEP = 0.05;
/** How long each readout stays after the last press (ms) — reference values. */
const VOLUME_HOLD_MS = 1400;
const SEEK_HOLD_MS = 1100;

function isEditable(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    !!el.closest('input, textarea, select, [role="slider"], [role="menu"], [role="menuitemradio"], .astro-subtitles, .astro-transcript, .astro-up-next')
  );
}

/**
 * Takes `keys` while the HUD is hidden, *without* waking it: the keys are handled in the
 * document capture phase, before Video.js's Container sees them (its activity tracker would
 * reveal the controls, and its own hotkeys would act a second time). With the HUD visible
 * the keys go to Video.js / the skin as usual. The matching keyup is swallowed too.
 * "Hidden" is Video.js's own controls state (data-visible), the same state that draws the HUD.
 * `repeatable` keys act on auto-repeat (held), like Video.js's volumeStep; others act once per press.
 */
function useHiddenHudKeys(
  anchor: React.RefObject<HTMLElement | null>,
  keys: string[],
  onKey: (key: string) => void,
  repeatable: string[] = [],
) {
  const latest = useRef(onKey);
  useEffect(() => {
    latest.current = onKey;
  }, [onKey]);

  useEffect(() => {
    const container = anchor.current?.closest('.astro');
    if (!container) return;
    const taken = new Set<string>();
    const hudHidden = () => {
      const controls = container.querySelector('.astro-controls');
      return !!controls && !controls.hasAttribute('data-visible');
    };
    const down = (e: KeyboardEvent) => {
      // Letters match like Video.js hotkeys: either case (Caps Lock), but not with Shift held.
      const letter = e.key.length === 1 && /[a-z]/i.test(e.key);
      const key = letter ? e.key.toLowerCase() : e.key;
      if (!keys.includes(key) || (letter && e.shiftKey)) return;
      if (!(e.target instanceof Node) || !container.contains(e.target)) return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target) || !hudHidden()) return;
      e.preventDefault();
      e.stopPropagation();
      taken.add(e.code);
      if (!e.repeat || repeatable.includes(key)) latest.current(key);
    };
    const up = (e: KeyboardEvent) => {
      if (!taken.has(e.code)) return;
      taken.delete(e.code);
      e.stopPropagation();
    };
    document.addEventListener('keydown', down, true);
    document.addEventListener('keyup', up, true);
    return () => {
      document.removeEventListener('keydown', down, true);
      document.removeEventListener('keyup', up, true);
    };
    // keys / repeatable are constant lists per caller
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);
}

/** Show for `ms` after each call; repeated calls restart the timer. Cleared on unmount. */
function useHold(ms: number): [boolean, () => void] {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [
    shown,
    () => {
      setShown(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setShown(false), ms);
    },
  ];
}

/** Rolling digits (reference .odo): one column per place, each a 0–9 strip. */
function Odometer({ value }: { value: number }) {
  return (
    <span className="astro-volume-osd-value">
      {[100, 10, 1].map((place) => {
        const digit = Math.floor(value / place) % 10;
        const show = place === 1 || value >= place;
        return (
          <span key={place} className="astro-odometer-column" data-hidden={!show || undefined}>
            <span className="astro-odometer-strip" style={{ '--digit': digit } as CSSProperties}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/**
 * Visor HUD volume readout. With the HUD hidden (typically fullscreen playback), ↑ / ↓ change
 * the volume and M toggles mute, showing this readout (rolling to 0 / "Muted" and back) without
 * waking the HUD. With the HUD up, Video.js hotkeys handle the same keys and the rail's volume
 * control shows the level. Video.js StatusAnnouncer reports the new volume / mute state to
 * screen readers (it watches the store), so the readout itself is decorative.
 * The readout always draws the store's state (the one source of truth), and any change while the
 * HUD is hidden — keys, or the player API — shows it.
 */
export function VolumeOsd() {
  const store = usePlayer();
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const controlsVisible = useHudVisible();
  const rootRef = useRef<HTMLDivElement>(null);
  const [shown, show] = useHold(VOLUME_HOLD_MS);
  // Latest values for the key handler (it may run several times before React re-renders).
  const latest = useRef({ volume, muted });
  const seen = useRef<{ volume: number; muted: boolean } | null>(null);
  useEffect(() => {
    latest.current = { volume, muted };
    const prev = seen.current;
    seen.current = { volume, muted };
    if (prev && (prev.volume !== volume || prev.muted !== muted) && !controlsVisible) show();
    // controlsVisible is read at the moment of the change; show is stable in effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volume, muted]);

  useHiddenHudKeys(rootRef, ['ArrowUp', 'ArrowDown', 'm'], (key) => {
    const s = latest.current;
    if (key === 'm') {
      // Same rule as Video.js toggleMuted: unmuting at volume 0 restores its default level (25 %).
      const mute = !(s.muted || s.volume === 0);
      store.setMuted(mute);
      latest.current = { volume: !mute && s.volume === 0 ? 0.25 : s.volume, muted: mute };
      show();
      return;
    }
    const current = s.muted ? 0 : s.volume;
    const next = Math.min(1, Math.max(0, Math.round((current + (key === 'ArrowUp' ? STEP : -STEP)) * 100) / 100));
    if (s.muted && next > 0) store.setMuted(false);
    store.setVolume(next);
    latest.current = { volume: next, muted: s.muted && next === 0 };
    show();
  }, ['ArrowUp', 'ArrowDown']);

  const level = muted ? 0 : Math.round(volume * 100);
  const visible = shown && !controlsVisible;

  return (
    <div className="astro-volume-osd" ref={rootRef} aria-hidden="true">
      <div className="astro-volume-osd-panel" data-visible={visible || undefined}>
        <span className="astro-volume-osd-scrim" />
        <svg className="astro-volume-osd-arc" viewBox="0 0 40 300">
          <path className="astro-volume-osd-arc-track" d="M38 2 Q2 150 38 298" />
          <path
            className="astro-volume-osd-arc-fill"
            d="M38 298 Q2 150 38 2"
            pathLength={100}
            style={{ strokeDasharray: `${Math.max(0.01, level)} 100` }}
          />
        </svg>
        <span className="astro-volume-osd-readout">
          <Odometer value={level} />
          <span className="astro-volume-osd-label">{level === 0 ? 'Muted' : 'Volume'}</span>
        </span>
      </div>
    </div>
  );
}

/**
 * Visor HUD seek readout (reference .sosd). With the HUD hidden, → / L run a Time Warp of +10 s
 * at 10× and ← / J a Reverse Warp of −10 s at 10×; both show chevrons with the
 * stacked amount on that side, without waking the HUD. Touch: a double-tap on the right / left
 * half does the same — it folds the HUD away and the readout plays on the picture (shown even if
 * the HUD stays up, e.g. while paused). TemporalAnnouncer reports the warp.
 */
export function SeekOsd() {
  const engine = useTemporalEngine();
  const store = usePlayer();
  const controlsVisible = useHudVisible();
  const rootRef = useRef<HTMLDivElement>(null);
  const [shown, show] = useHold(SEEK_HOLD_MS);
  const { warpSpan } = useTemporalConfig();
  const [seek, setSeek] = useState<{ direction: 1 | -1; amount: number; touch: boolean }>({
    direction: 1,
    amount: warpSpan,
    touch: false,
  });
  const shownRef = useRef(false);
  shownRef.current = shown;

  const run = (direction: 1 | -1, touch: boolean) => {
    // Pressed with the HUD hidden (keys) or folding it away (double-tap): it stays hidden through the warp.
    if (direction === 1) engine.warp();
    else engine.warpBack({ hudHidden: true });
    setSeek((prev) => ({
      direction,
      amount: shownRef.current && prev.direction === direction ? prev.amount + warpSpan : warpSpan,
      touch,
    }));
    show();
  };

  useHiddenHudKeys(rootRef, ['ArrowLeft', 'ArrowRight', 'j', 'l'], (key) => run(key === 'ArrowRight' || key === 'l' ? 1 : -1, false));

  // Same coordinator as Video.js <Gesture>: a single tap (HUD toggle) still waits for a second one
  const onDoubleTap = (direction: 1 | -1) => {
    store.toggleControls(false);
    run(direction, true);
  };
  useDoubleTapGesture(() => onDoubleTap(-1), { pointer: 'touch', region: 'left' });
  useDoubleTapGesture(() => onDoubleTap(1), { pointer: 'touch', region: 'right' });

  const visible = shown && (!controlsVisible || seek.touch);
  return (
    <div className="astro-seek-osd" ref={rootRef} aria-hidden="true">
      {([-1, 1] as const).map((side) => (
        <div
          key={side}
          className="astro-seek-osd-panel"
          data-side={side < 0 ? 'back' : 'forward'}
          data-visible={(visible && seek.direction === side) || undefined}
        >
          <span className="astro-seek-osd-scrim" />
          <span className="astro-seek-osd-body">
            <svg className="astro-seek-osd-chevrons" viewBox="0 0 48 24">
              {side < 0 ? (
                <>
                  <path data-step="3" d="M14 6l-6 6 6 6" />
                  <path data-step="2" d="M26 6l-6 6 6 6" />
                  <path data-step="1" d="M38 6l-6 6 6 6" />
                </>
              ) : (
                <>
                  <path data-step="1" d="M10 6l6 6-6 6" />
                  <path data-step="2" d="M22 6l6 6-6 6" />
                  <path data-step="3" d="M34 6l6 6-6 6" />
                </>
              )}
            </svg>
            <span className="astro-seek-osd-readout">
              <span className="astro-seek-osd-value">
                {side < 0 ? '−' : '+'}
                {seek.amount}
              </span>
              <span className="astro-seek-osd-label">Seconds</span>
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
