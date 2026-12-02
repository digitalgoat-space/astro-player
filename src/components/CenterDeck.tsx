import { BufferingIndicator, PlayButton } from '@videojs/react';
import { useTemporalConfig } from '../options';
import { useTemporal, useTemporalEngine } from '../engine/TemporalContext';
import { PlayPauseIcon, ReplayIcon } from '../icons';
import { magnet } from '../magnet';
import { useVisor } from '../visor';
import { HudButton } from './HudButton';
import './CenterDeck.css';

const RING_R = 46;
const RING_C = 2 * Math.PI * RING_R;

/** Buffering shows after this long (reference: 280 ms) so brief stalls don't flash it. */
const BUFFER_DELAY = 280;

/**
 * Loader ring around the orb (reference .ldr): a tick ring plus two counter-rotating arcs.
 * Shown by Video.js BufferingIndicator, while a Time Warp waits for its span to download (a paused
 * start stays paused meanwhile, which Video.js never counts as buffering), or while offline (in
 * the alert colour).
 */
function Loader() {
  const { connection } = useVisor();
  // A warp waiting for data, or a finished Reverse Warp genuinely waiting for playback to be ready
  const warpBuffering = useTemporal((s) => (s.warp?.buffering ?? false) || s.landingBuffering);
  const offline = connection.level === 'off';
  return (
    <BufferingIndicator
      delay={BUFFER_DELAY}
      render={(props, state) => (
        <svg
          {...props}
          className="astro-deck-loader"
          viewBox="0 0 136 136"
          aria-hidden="true"
          data-visible={state.visible || warpBuffering || offline || undefined}
          data-alert={offline || undefined}
        >
          <circle className="astro-deck-loader-ticks" cx="68" cy="68" r="62" />
          <circle className="astro-deck-loader-track" cx="68" cy="68" r="56" />
          <circle className="astro-deck-loader-arc" data-arc="outer" cx="68" cy="68" r="56" />
          <circle className="astro-deck-loader-arc" data-arc="inner" cx="68" cy="68" r="50" />
        </svg>
      )}
    />
  );
}

/** Play / pause orb flanked by the TIME WARP glass circles: −10 s and +10 s at 10×. */
export function CenterDeck() {
  const engine = useTemporalEngine();
  const mode = useTemporal((s) => s.mode);
  const warp = useTemporal((s) => s.warp);

  const forward = mode === 'warp-forward';
  const reverse = mode === 'warp-reverse';
  // A Reverse Warp holds a playing video paused: the orb keeps its playing glyph meanwhile.
  const held = useTemporal((s) => s.reverseHold);
  const progress = warp?.progress ?? 0;
  const { warpSpan: span, warpRate: rate } = useTemporalConfig();

  return (
    <div className="astro-deck" role="group" aria-label="Temporal controls">
      <span className="astro-deck-slot" data-side="back" ref={magnet}>
        <HudButton
          className="astro-deck-warp"
          data-direction="reverse"
          data-active={reverse || undefined}
          aria-keyshortcuts="J ArrowLeft"
          aria-label={
            reverse
              ? `Reverse time warp running — press to add another ${span} seconds`
              : `Time warp back ${span} seconds at ${rate}× speed`
          }
          onClick={() => engine.warpBack()}
        >
          <span className="astro-deck-warp-value" aria-hidden="true">
            −{span}
          </span>
        </HudButton>
      </span>

      <div className="astro-deck-core" ref={magnet} data-warp={forward ? 'forward' : reverse ? 'reverse' : undefined}>
        {/* Freeze Field: a slow colour-shifting glow behind the orb (reference .orb-glow) */}
        <span className="astro-deck-glow" data-active={mode === 'frozen' || undefined} aria-hidden="true" />
        <Loader />
        <svg className="astro-deck-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="astro-deck-ring-track" cx="50" cy="50" r={RING_R} />
          <circle
            className="astro-deck-ring-progress"
            cx="50"
            cy="50"
            r={RING_R}
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - progress)}
          />
        </svg>
        <PlayButton
          className="astro-deck-play"
          aria-keyshortcuts="Space K"
          render={(props, state) => (
            <button {...props}>
              {state.ended ? <ReplayIcon /> : <PlayPauseIcon playing={!state.paused || held} />}
              <span className="astro-deck-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </button>
          )}
        />
      </div>

      <span className="astro-deck-slot" data-side="forward" ref={magnet}>
        <HudButton
          className="astro-deck-warp"
          data-direction="forward"
          data-active={forward || undefined}
          aria-keyshortcuts="L ArrowRight"
          aria-label={
            forward
              ? `Time warp running — press to add another ${span} seconds`
              : `Time warp forward ${span} seconds at ${rate}× speed`
          }
          onClick={() => engine.warp()}
        >
          <span className="astro-deck-warp-value" aria-hidden="true">
            +{span}
          </span>
        </HudButton>
      </span>
    </div>
  );
}
