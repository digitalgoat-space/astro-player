import { createContext, useContext } from 'react';
import { TEMPORAL, type TemporalConfig } from './config';
import type { ThemeId } from './visor';

/**
 * Per-player options set by the host through <AstroPlayer> props. Read at mount: the engine and the
 * reverse backend are built once per source, so changing `temporal` takes effect on the next source.
 */
export interface PlayerOptions {
  temporal: TemporalConfig;
  /** Prefix of the player's localStorage keys (`<prefix>.theme`); null = nothing is persisted. */
  storageKey: string | null;
  /** The theme the player starts with when nothing is saved. */
  defaultTheme: ThemeId;
  onThemeChange?: (theme: ThemeId) => void;
}

export const DEFAULT_OPTIONS: PlayerOptions = {
  temporal: TEMPORAL,
  storageKey: 'astro',
  defaultTheme: 'electric',
};

export const PlayerOptionsContext = createContext<PlayerOptions>(DEFAULT_OPTIONS);

export function usePlayerOptions(): PlayerOptions {
  return useContext(PlayerOptionsContext);
}

export function useTemporalConfig(): TemporalConfig {
  return useContext(PlayerOptionsContext).temporal;
}

/** localStorage read / write that never throws (private mode, blocked storage, SSR). */
export function readStored(key: string | null): string | null {
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string | null, value: string | null): void {
  if (!key) return;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the choice still applies for this visit */
  }
}
