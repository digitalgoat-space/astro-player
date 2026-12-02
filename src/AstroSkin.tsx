import { Container, Controls, ErrorDialog, Gesture, Hotkey, StatusAnnouncer } from '@videojs/react';
import { useCallback, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { displayStyle, useDisplay } from './display';
import { useTemporal, useTemporalEngine } from './engine/TemporalContext';
import { hudShown } from './hud';
import { subtitlesOf, useMediaConfig } from './media';
import { useMiniPlayer, useMiniToggle } from './mini';
import { useSkinInput } from './input';
import { Ambient } from './components/Ambient';
import { CenterDeck } from './components/CenterDeck';
import { usePanelExclusive, usePanelPlacement, usePanelSheet } from './components/HudPanel';
import { LeftRail } from './components/LeftRail';
import { MiniHud } from './components/MiniHud';
import { NetworkIndicator, NetworkToast } from './components/Network';
import { ReverseSurface } from './components/ReverseSurface';
import { RightRail } from './components/RightRail';
import { Subtitles } from './components/Subtitles';
import { FreezeField, TemporalAnnouncer, WarpField } from './components/TemporalFields';
import { Timeline } from './components/Timeline';
import { TopHud } from './components/TopHud';
import { Transcript } from './components/Transcript';
import { UpNext } from './components/UpNext';
import { SeekOsd, VolumeOsd } from './components/VolumeOsd';
import { useVisor } from './visor';
import './AstroSkin.css';

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el.closest('input, textarea, select, [role="slider"], [role="menu"], [role="menuitemradio"], .astro-subtitles')) return true;
  return false;
}

const WARP_KEYS: Record<string, 1 | -1> = { j: -1, J: -1, ArrowLeft: -1, l: 1, L: 1, ArrowRight: 1 };

/**
 * ASTRO, wearing the Visor HUD design. A custom Video.js v10 skin: the
 * Container is the skin root (fullscreen + activity target); all controls are Video.js UI
 * components or custom controls driving the Video.js store.
 */
export function AstroSkin({ children }: { children: ReactNode }) {
  const engine = useTemporalEngine();
  const mode = useTemporal((s) => s.mode);
  const hudHold = useTemporal((s) => s.hudHold);
  const { settings } = useDisplay();
  const media = useMediaConfig();
  const { aspect } = media;
  const subtitles = subtitlesOf(media);
  const { transcriptOpen, setTranscriptOpen, theme } = useVisor();
  // Mini player (mini.ts): the stage floats in the viewport's corner and the skin wears MiniHud
  const { mini, close: closeMini } = useMiniPlayer();
  const toggleMini = useMiniToggle();
  const containerRef = useRef<HTMLDivElement>(null);
  // Focus / HUD-visibility separation and shortcut routing (see input.ts).
  useSkinInput(containerRef);
  // Portrait phones: rail panels open as sheets in the transcript's column (Panels.css)
  usePanelSheet(containerRef);
  // Desktop visor: panels centred on their rail the same way in every engine (Panels.css)
  usePanelPlacement(containerRef);
  // Phones: a rail panel opening closes the transcript, one overlay at a time
  const closeTranscript = useCallback(() => setTranscriptOpen(false), [setTranscriptOpen]);
  usePanelExclusive(containerRef, closeTranscript);

  // Keys for ASTRO-only actions. Video.js <Hotkey> covers its built-in actions below.
  // → / L run a Time Warp (+10 s at 10×); ← / J a Reverse Warp (−10 s at 10×, a plain 10 s skip back
  // where it can't run). With the HUD hidden, the same keys are taken earlier by SeekOsd so the HUD stays down.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && (transcriptOpen || mini)) {
      if (mini) closeMini();
      else setTranscriptOpen(false);
      e.preventDefault();
      return;
    }
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
    // I: in / out of the mini player (input.ts routes it here from non-Latin layouts too)
    if (e.key === 'i' || e.key === 'I') {
      toggleMini();
      e.preventDefault();
      return;
    }
    const direction = WARP_KEYS[e.key];
    if (!direction) return;
    if (direction === 1) engine.warp();
    else engine.warpBack();
    e.preventDefault();
  };

  return (
    <Container
      ref={containerRef}
      className="astro"
      data-temporal={mode}
      // The picture carries a filter only while it's graded (AstroSkin.css)
      data-calibrated={settings.brightness !== 100 || settings.contrast !== 100 || undefined}
      data-framing={settings.framing}
      data-theme={theme}
      data-mini={mini || undefined}
      aria-label={mini ? 'ASTRO mini player' : 'ASTRO video player'}
      // --ratio-media: the picture's own shape where it isn't 16:9 (portrait band, AstroSkin.css)
      style={aspect ? { ...displayStyle(settings), ['--ratio-media' as string]: aspect } : displayStyle(settings)}
      onKeyDown={onKeyDown}
    >
      {children}
      {/* Reverse Warp's picture, over the paused video */}
      <ReverseSurface />

      <Controls.Root>
        {/* While the HUD is up the picture dims and the visor lens blurs its edges */}
        {/* data-visible follows hud.ts: a Reverse Warp's paused hold doesn't bring up a hidden HUD */}
        <Controls.Backdrop
          className="astro-backdrop"
          render={(props, state) => <div {...props} data-visible={hudShown(state.visible, state.userActive, hudHold) || undefined} />}
        />
        {/* The visor's optics and overlays; the mini player is a plain glowing frame (MiniHud) */}
        {!mini && (
          <>
            <Ambient />
            <div className="astro-lens" aria-hidden="true">
              <div className="astro-lens-ring" data-ring="1" />
              <div className="astro-lens-ring" data-ring="2" />
              <div className="astro-lens-ring" data-ring="3" />
              <div className="astro-lens-ring" data-ring="4" />
              <div className="astro-lens-ring" data-ring="5" />
              <div className="astro-lens-tint" />
            </div>
            {/* Always-on optics: corner vignette and a diagonal glass reflection */}
            <div className="astro-vignette" aria-hidden="true" />
          </>
        )}

        <WarpField />
        <FreezeField />
        {/* No speech, no transcript (its rail button hides too, RightRail.tsx) */}
        {!mini && subtitles.length > 0 && <Transcript />}
        {/* Mounted in the mini player too, screen off: its autoplay goes on there (MiniHud shows the countdown) */}
        <UpNext />

        <Controls.Content
          className="astro-controls"
          render={(props, state) => <div {...props} data-visible={hudShown(state.visible, state.userActive, hudHold) || undefined} />}
        >
          {mini ? (
            <MiniHud />
          ) : (
            <>
              <TopHud />
              <NetworkIndicator />
              <LeftRail />
              <RightRail />
              <CenterDeck />
              {/* In the HUD layer: above the rails so it can always be grabbed, under the seek preview */}
              <Subtitles />
              <Timeline />
            </>
          )}
        </Controls.Content>
      </Controls.Root>

      {/* Readouts drawn on the visor's rails; in the mini player the keys act without them */}
      {!mini && <VolumeOsd />}
      {!mini && <SeekOsd />}
      <NetworkToast />

      {/* Built-in Video.js shortcuts (scoped to the player container).
          Space / K pause deliberately, so they enter the Freeze Field exactly like the Pause control. */}
      <Hotkey keys="Space" action="togglePaused" />
      <Hotkey keys="k" action="togglePaused" />
      <Hotkey keys="m" action="toggleMuted" />
      {/* The floating stage can't go fullscreen (a showing popover); its button returns to the player first */}
      {!mini && <Hotkey keys="f" action="toggleFullscreen" />}
      <Hotkey keys="c" action="toggleSubtitles" />
      {/* I (mini player) is ASTRO's own: onKeyDown above */}
      {/* While the HUD is hidden, VolumeOsd takes ↑ / ↓ first (same 5-point step) so the HUD stays down. */}
      <Hotkey keys="ArrowUp" action="volumeStep" />
      <Hotkey keys="ArrowDown" action="volumeStep" />
      <Hotkey keys="0-9" action="seekToPercent" />
      <Hotkey keys="Home" action="seekToPercent" value={0} />
      <Hotkey keys="End" action="seekToPercent" value={100} />
      <Hotkey keys=">" action="speedUp" />
      <Hotkey keys="<" action="speedDown" />

      {/* Mouse click toggles playback; touch tap toggles the HUD. Touch double-tap on the left / right
          half warps back / forward 10 s with the seek readout — registered by SeekOsd (VolumeOsd.tsx). */}
      <Gesture type="tap" action="togglePaused" pointer="mouse" region="center" />
      <Gesture type="tap" action="toggleControls" pointer="touch" />

      <StatusAnnouncer className="astro-visually-hidden" />
      <TemporalAnnouncer />

      <ErrorDialog.Root>
        <ErrorDialog.Popup className="astro-error">
          <p className="astro-error-code" aria-hidden="true">
            Signal lost
          </p>
          <ErrorDialog.Title className="astro-error-title" />
          <ErrorDialog.Description className="astro-error-description" />
          <ErrorDialog.Close className="astro-error-close" />
        </ErrorDialog.Popup>
      </ErrorDialog.Root>
    </Container>
  );
}
