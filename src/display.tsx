import { createContext, useContext, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

/** Picture calibration (Settings › Display). Brightness / contrast are percentages, 100 = neutral. */
export interface DisplaySettings {
  brightness: number;
  contrast: number;
  /** fit: the whole picture (contain). fill: crop to fill the player and zoom in 15 % (reference). */
  framing: 'fit' | 'fill';
}

export const DISPLAY_RANGE = { min: 50, max: 150, step: 5, snap: 3 } as const;

const DEFAULTS: DisplaySettings = { brightness: 100, contrast: 100, framing: 'fit' };

/** Clamp to 50–150 and snap to neutral within ±3 (reference bipolar slider). */
export function calibrate(v: number): number {
  const r = Math.round(Math.max(DISPLAY_RANGE.min, Math.min(DISPLAY_RANGE.max, v)));
  return Math.abs(r - 100) <= DISPLAY_RANGE.snap ? 100 : r;
}

interface DisplayContextValue {
  settings: DisplaySettings;
  update: (patch: Partial<DisplaySettings>) => void;
  reset: () => void;
  isDefault: boolean;
}

const DisplayContext = createContext<DisplayContextValue | null>(null);

export function DisplayProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<DisplaySettings>(DEFAULTS);
  const value = useMemo<DisplayContextValue>(
    () => ({
      settings,
      update: (patch) => setSettings((s) => ({ ...s, ...patch })),
      reset: () => setSettings(DEFAULTS),
      isDefault:
        settings.brightness === DEFAULTS.brightness &&
        settings.contrast === DEFAULTS.contrast &&
        settings.framing === DEFAULTS.framing,
    }),
    [settings],
  );
  return <DisplayContext.Provider value={value}>{children}</DisplayContext.Provider>;
}

export function useDisplay(): DisplayContextValue {
  const ctx = useContext(DisplayContext);
  if (!ctx) throw new Error('useDisplay must be used inside <DisplayProvider>');
  return ctx;
}

/*
 * Calibration curve. CSS brightness() is a pure gain, which barely moves this dark footage's
 * near-black pixels, and contrast() pivots at 50 % grey, where the footage has almost nothing
 * (its midtones sit around 5–20 %), so raising it only blacked the picture out. Instead:
 * contrast turns around PIVOT, and brightness is a gain plus a small shadow lift when raised.
 * Slider position t ∈ [−1, 1] (50 → 150 %).
 */
const PIVOT = 0.1;
const CONTRAST = { up: 0.6, down: 0.55 }; // slope 1.6 at max, 0.45 at min
const GAIN = { up: 0.45, down: 0.55 }; // gain 1.45 at max, 0.45 at min
const LIFT = 0.05; // shadow lift at max brightness (darkening adds none, so blacks don't crush)

/**
 * The calibration as one affine map (out = a·x + o) — contrast first, then brightness — encoded
 * exactly as CSS `contrast(c) brightness(k)`: contrast(c) gives c·x + (1 − c) / 2, so
 * k·c = a and k·(1 − c) / 2 = o. Neutral (100 / 100) is the identity (c = k = 1).
 */
function calibrationFilter(brightness: number, contrast: number): { c: number; k: number } {
  const tb = (brightness - 100) / 50;
  const tc = (contrast - 100) / 50;
  const slope = 1 + tc * (tc > 0 ? CONTRAST.up : CONTRAST.down);
  const gain = 1 + tb * (tb > 0 ? GAIN.up : GAIN.down);
  const lift = Math.max(0, tb) * LIFT;
  const a = gain * slope;
  const o = gain * PIVOT * (1 - slope) + lift;
  return { c: a / (a + 2 * o), k: a + 2 * o };
}

/** CSS custom properties consumed by the skin's video filter / framing rules. */
export function displayStyle(s: DisplaySettings): CSSProperties {
  const { c, k } = calibrationFilter(s.brightness, s.contrast);
  return {
    '--display-brightness': +k.toFixed(4),
    '--display-contrast': +c.toFixed(4),
  } as CSSProperties;
}
