import { MuteButton, Popover, useCaptionsOptions, VolumeSlider } from '@videojs/react';
import { useEffect, useRef, useState } from 'react';
import { CaptionsIcon, SpeedIcon, TranscriptIcon, VolumeHighIcon, VolumeMutedIcon } from '../icons';
import { useHudVisible } from '../hud';
import { magnet } from '../magnet';
import { subtitlesOf, useMediaConfig } from '../media';
import { usePlayer } from '../player';
import { useControlsLock, useVisor } from '../visor';
import { HudButton } from './HudButton';
import { guardPanelKeys, OptionRow, PanelHead, PanelPage, usePanelContent, usePanelFocusReturn } from './HudPanel';
import { RailArc } from './RailArc';
import './Rail.css';

export function formatRate(rate: number): string {
  return `${Number(rate.toFixed(2))}×`;
}

const rateName = (r: number) => (r === 1 ? 'Normal' : formatRate(r));

/** How long a volume change keeps the flyout open (matches the hidden-HUD volume readout). */
const VOLUME_FLASH_MS = 1400;
/** A mute change this soon after a touch press on the control counts as that tap's. */
const TOUCH_TAP_MS = 1000;

/**
 * Mute button with the reference's inline flyout: horizontal volume slider + level.
 * With the HUD up, any volume / mute change (↑ ↓ M through Video.js, the player API) opens the
 * flyout briefly (data-flash), so the level is always shown where the change happened; with the
 * HUD hidden the VolumeOsd readout does that instead.
 * A touch tap on the button only mutes / unmutes: the flyout stays closed.
 */
function VolumeControl() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const controlsVisible = useHudVisible();
  const level = muted ? 0 : Math.round(volume * 100);
  const [flash, setFlash] = useState(false);
  const seen = useRef<{ volume: number; muted: boolean } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touchAt = useRef(-Infinity);
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  useEffect(() => {
    const prev = seen.current;
    seen.current = { volume, muted };
    if (!prev || (prev.volume === volume && prev.muted === muted) || !controlsVisible) return;
    // Tapped with a finger / pen: the mute toggle needs no level readout
    if (prev.muted !== muted && performance.now() - touchAt.current < TOUCH_TAP_MS) {
      touchAt.current = -Infinity;
      return;
    }
    setFlash(true);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), VOLUME_FLASH_MS);
    // controlsVisible is read at the moment of the change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volume, muted]);

  return (
    <div
      className="astro-rail-slot"
      ref={magnet}
      data-flash={flash || undefined}
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse') touchAt.current = performance.now();
      }}
    >
      <MuteButton
        className="astro-rail-button"
        aria-keyshortcuts="M"
        render={(props, state) => (
          <button {...props}>
            {/* Reference: both waves whenever there is sound */}
            {state.volumeLevel === 'off' ? <VolumeMutedIcon /> : <VolumeHighIcon />}
          </button>
        )}
      />
      <span className="astro-rail-flyout">
        <VolumeSlider.Root className="astro-volume-slider" step={5}>
          <VolumeSlider.Track className="astro-volume-slider-track">
            <VolumeSlider.Fill className="astro-volume-slider-fill" />
          </VolumeSlider.Track>
          <VolumeSlider.Thumb className="astro-volume-slider-thumb" />
        </VolumeSlider.Root>
        <span className="astro-rail-label-text" data-variant="value" aria-hidden="true">
          {level === 0 ? 'Muted' : level}
        </span>
      </span>
    </div>
  );
}

/** Rows of a left-side panel; arrow keys stay inside (Video.js hotkeys listen natively). */
function LeftPanelBody({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => guardPanelKeys(ref.current), []);
  return (
    <div className="astro-panel-body" ref={ref}>
      <PanelPage>{children}</PanelPage>
    </div>
  );
}

/** Speed (reference left panel): the button opens the list of the player's playback rates. */
function SpeedControl() {
  const [open, setOpen] = useState(false);
  useControlsLock(open);
  const content = usePanelContent(open);
  // Focus goes back once the panel has folded away: moving it at the start would clear the rows' state mid-close
  const focus = usePanelFocusReturn(content.mounted);
  const store = usePlayer();
  const rate = usePlayer((s) => s.playbackRate);
  const rates = usePlayer((s) => s.playbackRates);
  const available = usePlayer((s) => s.playbackRateAvailability === 'available');
  const label = formatRate(rate);

  return (
    <div className="astro-rail-slot" ref={magnet}>
      <Popover.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={content.onOpenChangeComplete} side="right" align="center" boundary="container">
        <Popover.Trigger
          render={
            <HudButton
              ref={focus.trigger}
              className="astro-rail-button"
              aria-label={`Playback speed ${label}`}
              aria-keyshortcuts="> <"
              data-panel-trigger
              data-panel-open={content.mounted || undefined}
              data-active={rate !== 1 || undefined}
              disabled={!available}
            >
              <SpeedIcon />
            </HudButton>
          }
        />
        <span className="astro-rail-anchor" data-anchor="speed" aria-hidden="true" />
        <span className="astro-rail-label" aria-hidden="true">
          <span className="astro-rail-label-text">Speed {label}</span>
          <kbd className="astro-rail-label-key">&lt; &gt;</kbd>
        </span>
        <Popover.Popup ref={focus.popup} className="astro-hud-popup astro-side-panel astro-speed-panel" aria-labelledby="astro-speed-title">
          {content.mounted && (
            <LeftPanelBody>
              <PanelHead title="Speed" titleId="astro-speed-title" onClose={() => setOpen(false)} closeLabel="Close menu" />
              {rates.map((r) => (
                <OptionRow
                  key={r}
                  label={rateName(r)}
                  selected={Math.abs(r - rate) < 1e-3}
                  onPick={() => {
                    store.setPlaybackRate(r);
                    setOpen(false);
                  }}
                />
              ))}
            </LeftPanelBody>
          )}
        </Popover.Popup>
      </Popover.Root>
    </div>
  );
}

/** Opens the full-screen transcript (reference .trx); the icon folds into a pink X while open.
 *  A video without speech (no subtitle files) has no transcript, like it has no CC control. */
function TranscriptToggle() {
  const { transcriptOpen, setTranscriptOpen } = useVisor();
  const subtitles = subtitlesOf(useMediaConfig());
  if (!subtitles.length) return null;
  return (
    <div className="astro-rail-slot" ref={magnet} data-label-dismiss="">
      <HudButton
        className="astro-rail-button"
        data-variant="transcript"
        aria-label={transcriptOpen ? 'Close transcript' : 'Open transcript'}
        aria-expanded={transcriptOpen}
        aria-controls="astro-transcript"
        onClick={() => setTranscriptOpen(!transcriptOpen)}
      >
        <TranscriptIcon />
      </HudButton>
      <span className="astro-rail-label" aria-hidden="true">
        <span className="astro-rail-label-text">Transcript</span>
      </span>
    </div>
  );
}

/** Subtitles (reference left panel): Off plus one row per subtitle track, from the Video.js store. */
function SubtitlesControl() {
  const [open, setOpen] = useState(false);
  useControlsLock(open);
  const content = usePanelContent(open);
  // Focus goes back once the panel has folded away: moving it at the start would clear the rows' state mid-close
  const focus = usePanelFocusReturn(content.mounted);
  const captions = useCaptionsOptions();
  if (!captions || captions.state.availability !== 'available') return null;
  const showing = captions.state.subtitlesShowing;
  const current = showing ? captions.selectedLabel : 'Off';

  return (
    <div className="astro-rail-slot" ref={magnet}>
      <Popover.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={content.onOpenChangeComplete} side="right" align="center" boundary="container">
        <Popover.Trigger
          render={
            <HudButton
              ref={focus.trigger}
              className="astro-rail-button"
              aria-label={`Subtitles: ${current}`}
              aria-keyshortcuts="C"
              data-panel-trigger
              data-panel-open={content.mounted || undefined}
              data-active={showing || undefined}
            >
              <CaptionsIcon />
            </HudButton>
          }
        />
        <span className="astro-rail-anchor" data-anchor="subtitles" aria-hidden="true" />
        <span className="astro-rail-label" aria-hidden="true">
          <span className="astro-rail-label-text">Subtitles · {current}</span>
          <kbd className="astro-rail-label-key">C</kbd>
        </span>
        <Popover.Popup ref={focus.popup} className="astro-hud-popup astro-side-panel astro-subtitles-panel" aria-labelledby="astro-subtitles-title">
          {content.mounted && (
            <LeftPanelBody>
              <PanelHead title="Subtitles" titleId="astro-subtitles-title" onClose={() => setOpen(false)} closeLabel="Close menu" />
              {captions.options.map((o) => (
                <OptionRow
                  key={o.value}
                  label={o.label}
                  selected={o.value === captions.value}
                  onPick={() => {
                    captions.setValue(o.value);
                    setOpen(false);
                  }}
                />
              ))}
            </LeftPanelBody>
          )}
        </Popover.Popup>
      </Popover.Root>
    </div>
  );
}

export function LeftRail() {
  const subtitles = subtitlesOf(useMediaConfig());
  return (
    <div className="astro-rail" data-side="left" role="group" aria-label={subtitles.length ? 'Volume, speed, transcript and subtitles' : 'Volume and speed'}>
      <RailArc side="left" />
      <div className="astro-rail-items">
        <VolumeControl />
        <SpeedControl />
        <TranscriptToggle />
        <SubtitlesControl />
      </div>
    </div>
  );
}
