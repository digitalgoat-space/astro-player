import { Popover } from '@videojs/react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type PointerEvent,
  type SVGProps,
} from 'react';
import { calibrate, DISPLAY_RANGE, useDisplay } from '../display';
import {
  AmbientIcon,
  CheckIcon,
  ChevronRightIcon,
  DisplayIcon,
  FillIcon,
  FitIcon,
  LoopIcon,
  ResetIcon,
  SettingsIcon,
  SleepIcon,
  StableVolumeIcon,
  VoiceBoostIcon,
} from '../icons';
import { SLEEP_CHOICES, THEMES, useControlsLock, useSleepLabel, useVisor } from '../visor';
import { HudButton } from './HudButton';
import { guardPanelKeys, OptionRow, PanelHead, PanelPage, usePanelContent, usePanelFocusReturn } from './HudPanel';

type Page = 'root' | 'display' | 'sleep';
type Icon = ComponentType<SVGProps<SVGSVGElement>>;

/** The row's place in the list: its glyph's opening animation starts one step after the row above (icons.css). */
const rowOrder = (order: number) => ({ '--row-i': order }) as CSSProperties;

function ToggleRow({ icon: Glyph, label, on, onToggle, order }: { icon: Icon; label: string; on: boolean; onToggle: () => void; order: number }) {
  return (
    <button type="button" className="astro-panel-row" role="switch" aria-checked={on} onClick={onToggle} style={rowOrder(order)}>
      <Glyph className="astro-panel-row-glyph" />
      <span className="astro-panel-row-label">{label}</span>
      <span className="astro-panel-switch" data-active={on || undefined} aria-hidden="true">
        <span className="astro-panel-switch-knob" />
      </span>
    </button>
  );
}

function NavRow({ icon: Glyph, label, value, page, onOpen, order }: { icon: Icon; label: string; value: string; page: Page; onOpen: () => void; order: number }) {
  return (
    <button type="button" className="astro-panel-row" data-page={page} onClick={onOpen} style={rowOrder(order)}>
      <Glyph className="astro-panel-row-glyph" />
      <span className="astro-panel-row-label">{label}</span>
      <span className="astro-panel-row-value">{value}</span>
      <ChevronRightIcon className="astro-panel-row-icon" />
    </button>
  );
}

/**
 * Bipolar calibration slider (reference .bip): 50–150 % around a neutral centre mark. Drag,
 * arrows (±5), Home (neutral), End (max) or double-click (neutral); values within 3 of 100
 * snap to it.
 */
function BipolarSlider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const span = DISPLAY_RANGE.max - DISPLAY_RANGE.min;
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return r.width ? DISPLAY_RANGE.min + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * span : value;
  };
  const p = (value - DISPLAY_RANGE.min) / span;
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });

  // Keys are handled natively: the panel's key guard (also native) stops arrow keys before they
  // could reach React's root listener, so a React onKeyDown here would never fire.
  const keysRef = (el: HTMLDivElement | null) => {
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const { value: v, onChange: set } = latest.current;
      const d = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number>)[e.key];
      if (e.key === 'Home') set(100);
      else if (e.key === 'End') set(DISPLAY_RANGE.max);
      else if (d) set(Math.max(DISPLAY_RANGE.min, Math.min(DISPLAY_RANGE.max, v + d * DISPLAY_RANGE.step)));
      else return;
      e.preventDefault();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  };

  return (
    <div className="astro-panel-field">
      <div className="astro-panel-field-head" aria-hidden="true">
        <span>{label}</span>
        <span className="astro-panel-field-value">{value}%</span>
      </div>
      <div
        className="astro-bipolar"
        ref={keysRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={DISPLAY_RANGE.min}
        aria-valuemax={DISPLAY_RANGE.max}
        aria-valuenow={value}
        aria-valuetext={`${value}%`}
        data-dragging={dragging || undefined}
        style={
          {
            '--bip-from': `${Math.min(p, 0.5) * 100}%`,
            '--bip-size': `${Math.abs(p - 0.5) * 100}%`,
            '--bip-at': `${p * 100}%`,
          } as CSSProperties
        }
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          onChange(calibrate(at(e)));
        }}
        onPointerMove={(e) => {
          if (dragging) onChange(calibrate(at(e)));
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onLostPointerCapture={() => setDragging(false)}
        onDoubleClick={() => onChange(100)}
      >
        <span className="astro-bipolar-track">
          <span className="astro-bipolar-mid" />
          <span className="astro-bipolar-fill" />
          <span className="astro-bipolar-knob" />
        </span>
      </div>
    </div>
  );
}

/**
 * Color theme: one swatch per palette, as a radio group (roving tabindex). Each swatch carries
 * its own data-theme, so it previews its palette from the same tokens the player uses. Picking
 * applies at once. Arrow / Home / End are handled natively, like the bipolar slider: the panel's
 * native key guard stops them before React's root listener would see them.
 */
function ThemeSection() {
  const { theme, setTheme } = useVisor();
  const active = THEMES.find((t) => t.id === theme) ?? THEMES[0];

  const keysRef = (el: HTMLDivElement | null) => {
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const swatches = [...el.querySelectorAll<HTMLButtonElement>('.astro-panel-theme-swatch')];
      const at = swatches.indexOf(document.activeElement as HTMLButtonElement);
      const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? swatches.length - 1 : step ? (at + step + swatches.length) % swatches.length : -1;
      if (at < 0 || next < 0) return;
      e.preventDefault();
      swatches[next].focus();
      setTheme(THEMES[next].id);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  };

  return (
    <section className="astro-panel-theme" aria-labelledby="astro-theme-title">
      <div className="astro-panel-theme-head">
        <h3 className="astro-panel-theme-title" id="astro-theme-title">
          Color theme
        </h3>
        <span className="astro-panel-field-value" aria-hidden="true">
          {active.label}
        </span>
      </div>
      <div className="astro-panel-theme-swatches" ref={keysRef} role="radiogroup" aria-labelledby="astro-theme-title">
        {THEMES.map((t) => {
          const on = t.id === theme;
          return (
            <button
              key={t.id}
              type="button"
              className="astro-panel-theme-swatch"
              role="radio"
              aria-checked={on}
              aria-label={t.label}
              tabIndex={on ? 0 : -1}
              data-theme={t.id}
              data-active={on || undefined}
              onClick={() => setTheme(t.id)}
            >
              {on && <CheckIcon className="astro-panel-theme-check" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function DisplayPage({ onBack, direction }: { onBack: () => void; direction: 'forward' | 'back' }) {
  const { settings, update, reset, isDefault } = useDisplay();
  return (
    <PanelPage direction={direction}>
      <PanelHead title="Display" titleId="astro-settings-title" onBack={onBack} />
      <div className="astro-panel-display">
        <BipolarSlider label="Brightness" value={settings.brightness} onChange={(brightness) => update({ brightness })} />
        <BipolarSlider label="Contrast" value={settings.contrast} onChange={(contrast) => update({ contrast })} />
        <div className="astro-panel-field">
          <div className="astro-panel-field-head" id="astro-framing">
            <span>Framing</span>
          </div>
          <div className="astro-segmented" role="radiogroup" aria-labelledby="astro-framing" data-value={settings.framing}>
            <span className="astro-segmented-thumb" aria-hidden="true" />
            {(['fit', 'fill'] as const).map((framing) => (
              <button
                key={framing}
                type="button"
                className="astro-segmented-option"
                role="radio"
                aria-checked={settings.framing === framing}
                data-active={settings.framing === framing || undefined}
                onClick={() => update({ framing })}
              >
                {framing === 'fit' ? <FitIcon /> : <FillIcon />}
                {framing === 'fit' ? 'Fit' : 'Fill'}
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="astro-panel-reset" disabled={isDefault} onClick={reset}>
          <ResetIcon />
          Reset display
        </button>
      </div>
    </PanelPage>
  );
}

function SettingsContents({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState<Page>('root');
  const [direction, setDirection] = useState<'forward' | 'back'>();
  const bodyRef = useRef<HTMLDivElement>(null);
  const from = useRef<Page>('root');
  const mounted = useRef(false);
  const visor = useVisor();
  const sleepLabel = useSleepLabel();
  const { isDefault } = useDisplay();

  // Arrow keys stay with the panel's own controls (see guardPanelKeys).
  useEffect(() => guardPanelKeys(bodyRef.current), []);

  // Switching pages unmounts the focused control; keep focus inside the panel (otherwise the
  // popover closes on blur): the new page's first control, or the row we came back from.
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const body = bodyRef.current;
    const target =
      (page === 'root' && body?.querySelector<HTMLElement>(`[data-page="${from.current}"]`)) ||
      body?.querySelector<HTMLElement>('.astro-panel-head ~ * button:not(:disabled), .astro-panel-head ~ * [tabindex="0"], .astro-panel-row') ||
      body?.querySelector<HTMLElement>('button:not(:disabled)');
    target?.focus({ preventScroll: true });
  }, [page]);

  const go = (next: Page) => {
    from.current = page;
    setDirection(next === 'root' ? 'back' : 'forward');
    setPage(next);
  };
  const back = () => go('root');

  return (
    <div className="astro-panel-body" ref={bodyRef}>
      {page === 'display' ? (
        <DisplayPage key="display" onBack={back} direction={direction ?? 'forward'} />
      ) : page === 'sleep' ? (
        <PanelPage key="sleep" direction={direction}>
          <PanelHead title="Sleep timer" titleId="astro-settings-title" onBack={back} />
          {SLEEP_CHOICES.map((choice) => (
            <OptionRow
              key={choice}
              label={choice}
              selected={visor.sleep.choice === choice}
              onPick={() => {
                visor.setSleep(choice);
                back();
              }}
            />
          ))}
        </PanelPage>
      ) : (
        <PanelPage key="root" direction={direction}>
          <PanelHead title="Settings" titleId="astro-settings-title" onClose={onClose} closeLabel="Close settings" />
          <ToggleRow order={0} icon={StableVolumeIcon} label="Stable volume" on={visor.stableVolume} onToggle={() => visor.setStableVolume(!visor.stableVolume)} />
          <ToggleRow order={1} icon={VoiceBoostIcon} label="Voice boost" on={visor.voiceBoost} onToggle={() => visor.setVoiceBoost(!visor.voiceBoost)} />
          <ToggleRow order={2} icon={AmbientIcon} label="Ambient mode" on={visor.ambient} onToggle={() => visor.setAmbient(!visor.ambient)} />
          <ToggleRow order={3} icon={LoopIcon} label="Loop" on={visor.loop} onToggle={() => visor.setLoop(!visor.loop)} />
          <NavRow order={4} icon={DisplayIcon} label="Display" page="display" value={isDefault ? 'Default' : 'Custom'} onOpen={() => go('display')} />
          <NavRow order={5} icon={SleepIcon} label="Sleep timer" page="sleep" value={sleepLabel} onOpen={() => go('sleep')} />
          <ThemeSection />
        </PanelPage>
      )}
    </div>
  );
}

/** Settings (Visor HUD panel): audio toggles, ambient glow, loop, display calibration, sleep timer, color theme. */
export function SettingsPanel() {
  const [open, setOpen] = useState(false);
  useControlsLock(open); // an open panel keeps the HUD up (reference: never idle while a panel is open)
  const content = usePanelContent(open);
  // Focus goes back once the panel has folded away: moving it at the start would clear the rows' state mid-close
  const focus = usePanelFocusReturn(content.mounted);
  return (
    <Popover.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={content.onOpenChangeComplete} side="left" align="center" boundary="container">
      <Popover.Trigger
        render={
          <HudButton ref={focus.trigger} className="astro-rail-button" aria-label="Settings" data-panel-trigger data-panel-open={content.mounted || undefined} data-active={content.mounted || undefined}>
            <SettingsIcon />
          </HudButton>
        }
      />
      <span className="astro-rail-anchor" data-anchor="settings" aria-hidden="true" />
      <span className="astro-rail-label" aria-hidden="true">
        <span className="astro-rail-label-text">Settings</span>
      </span>
      <Popover.Popup ref={focus.popup} className="astro-hud-popup astro-settings-panel" aria-labelledby="astro-settings-title">
        {content.mounted && <SettingsContents onClose={() => setOpen(false)} />}
      </Popover.Popup>
    </Popover.Root>
  );
}
