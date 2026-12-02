import { FullscreenButton, Popover, useQualityOptions } from '@videojs/react';
import { useEffect, useRef, useState } from 'react';
import { FullscreenEnterIcon, FullscreenExitIcon, PipIcon, QualityIcon } from '../icons';
import { magnet } from '../magnet';
import { useMiniToggle } from '../mini';
import { useMedia, usePlayer, useVideoElement } from '../player';
import { useTemporal, useTemporalEngine } from '../engine/TemporalContext';
import { applyQualityPick, qualityLabel, qualityLabels, qualityTier, selectedTrackId } from '../quality';
import { useControlsLock } from '../visor';
import { HudButton } from './HudButton';
import { guardPanelKeys, OptionRow, PanelHead, PanelPage, usePanelContent, usePanelFocusReturn } from './HudPanel';
import { RailArc } from './RailArc';
import { SettingsPanel } from './SettingsPanel';
import './Rail.css';

/**
 * Quality (reference standalone panel). Real renditions from the HLS ladder through the Video.js
 * quality feature: Auto (adaptive, labelled with the rendition playing now) or a pinned one.
 * Labels and the icon's class badge come from quality.ts; a pick refreshes the forward buffer there
 * so it shows within a segment or two instead of after the 30 s already buffered.
 */
function QualityControl() {
  const [open, setOpen] = useState(false);
  useControlsLock(open);
  const content = usePanelContent(open);
  // Focus goes back once the panel has folded away: moving it at the start would clear the rows' state mid-close
  const focus = usePanelFocusReturn(content.mounted);
  const quality = useQualityOptions();
  const pinned = useTemporal((s) => s.qualityPinned);
  const engine = useTemporalEngine();
  const renditions = usePlayer((s) => s.videoRenditionList);
  const active = usePlayer((s) => s.activeVideoRendition);
  const media = useMedia();
  const video = useVideoElement();
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => guardPanelKeys(bodyRef.current), [open]);
  // Cancels a pick's buffer refresh on the next pick / unmount
  const cancelPick = useRef<() => void>(() => {});
  useEffect(() => () => cancelPick.current(), []);
  if (!quality || quality.state.availability !== 'available') return null;

  const labels = qualityLabels(renditions);
  // Highest first, whatever order the manifest lists them in
  const ranked = [...renditions].sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0) || (b.bitrate ?? 0) - (a.bitrate ?? 0));
  // A Forward Warp holds Auto on the playing rendition for a moment (TemporalEngine): it still reads Auto.
  const auto = quality.value === quality.options[0]?.value || pinned;
  const now = active ? (labels.get(active.id) ?? qualityLabel(active)) : '';
  const current = auto ? (now ? `Auto · ${now}` : 'Auto') : (labels.get(quality.value) ?? quality.selectedLabel);

  const pick = (value: string) => {
    if (value === quality.value && !pinned) return;
    // The viewer's choice replaces a warp's temporary pin: it must not be undone when the pin ends.
    if (pinned) engine.forgetQualityPin();
    const before = selectedTrackId(media);
    quality.setValue(value);
    cancelPick.current();
    cancelPick.current = applyQualityPick(media, video, before, value !== quality.options[0]?.value);
  };

  return (
    <div className="astro-rail-slot" ref={magnet} data-label-dismiss="">
      <Popover.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={content.onOpenChangeComplete} side="left" align="center" boundary="container">
        <span className="astro-rail-label" aria-hidden="true">
          <span className="astro-rail-label-text">{current}</span>
        </span>
        <Popover.Trigger
          render={
            <HudButton ref={focus.trigger} className="astro-rail-button" aria-label={`Quality: ${current}`} data-panel-trigger data-panel-open={content.mounted || undefined} data-active={content.mounted || undefined}>
              {/* The playing rendition's class (Auto) or the pinned one's */}
              <QualityIcon tier={qualityTier(active ?? renditions.find((r) => r.id === quality.value)) ?? 'HD'} />
            </HudButton>
          }
        />
        <span className="astro-rail-anchor" data-anchor="quality" aria-hidden="true" />
        <Popover.Popup ref={focus.popup} className="astro-hud-popup astro-quality-panel" aria-labelledby="astro-quality-title">
          {content.mounted && (
            <div className="astro-panel-body" ref={bodyRef}>
              <PanelPage>
                <PanelHead title="Quality" titleId="astro-quality-title" onClose={() => setOpen(false)} />
                {/* The playing resolution belongs to Auto only while Auto is chosen; a pinned quality shows plain "Auto".
                    The menu stays open on a pick (the check mark moves); close / Escape / outside closes it */}
                <OptionRow label={auto && now ? `Auto · ${now}` : 'Auto'} selected={auto} onPick={() => pick(quality.options[0].value)} />
                {ranked.map((r) => (
                  <OptionRow key={r.id} label={labels.get(r.id)} selected={!pinned && r.id === quality.value} onPick={() => pick(r.id)} />
                ))}
              </PanelPage>
            </div>
          )}
        </Popover.Popup>
      </Popover.Root>
    </div>
  );
}

/**
 * Floats the player in the viewport's corner as the mini player (mini.ts, MiniHud) — ASTRO's own, not
 * the browser's picture-in-picture window, which draws its own controls. The rail is gone while it
 * floats; the mini player's ✕ and back button (or I / Esc) bring it back.
 */
function MiniToggle() {
  const toggleMini = useMiniToggle();
  return (
    <div className="astro-rail-slot" ref={magnet} data-label-dismiss="">
      <span className="astro-rail-label" aria-hidden="true">
        <span className="astro-rail-label-text">Mini player</span>
        <kbd className="astro-rail-label-key">I</kbd>
      </span>
      <HudButton className="astro-rail-button" aria-label="Mini player" aria-keyshortcuts="I" onClick={toggleMini}>
        <PipIcon />
      </HudButton>
    </div>
  );
}

function FullscreenControl() {
  const fullscreen = usePlayer((s) => s.isFullscreen);
  return (
    <div className="astro-rail-slot" ref={magnet} data-label-dismiss="">
      <span className="astro-rail-label" aria-hidden="true">
        <span className="astro-rail-label-text">{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</span>
        <kbd className="astro-rail-label-key">F</kbd>
      </span>
      <FullscreenButton
        className="astro-rail-button"
        aria-keyshortcuts="F"
        render={(props, state) => (
          <button {...props}>{state.fullscreen ? <FullscreenExitIcon /> : <FullscreenEnterIcon />}</button>
        )}
      />
    </div>
  );
}

/* Freeze Field has no control of its own: it is the visual state of a deliberate pause. */
export function RightRail() {
  return (
    <div className="astro-rail" data-side="right" role="group" aria-label="Quality, mini player, settings and fullscreen">
      <div className="astro-rail-items">
        <QualityControl />
        <MiniToggle />
        <div className="astro-rail-slot" ref={magnet} data-label-dismiss="">
          <SettingsPanel />
        </div>
        <FullscreenControl />
      </div>
      <RailArc side="right" />
    </div>
  );
}
