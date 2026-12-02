import { createContext, useContext } from 'react';
import type { AstroMediaConfig, AstroSubtitle } from './config';

/** The media the player is showing — switchable at runtime, so skin components read it here. */
export const MediaConfigContext = createContext<AstroMediaConfig>({ id: '', src: '' });

export function useMediaConfig(): AstroMediaConfig {
  return useContext(MediaConfigContext);
}

/** The videos the player can switch to (Up Next) and how to switch. <AstroPlayer> gives a list of one. */
export interface MediaLibrary {
  videos: readonly AstroMediaConfig[];
  select: (id: string) => void;
}

export const MediaLibraryContext = createContext<MediaLibrary>({ videos: [], select: () => {} });

export function useMediaLibrary(): MediaLibrary {
  return useContext(MediaLibraryContext);
}

/** The video's subtitle tracks (none when the config has no `subtitles`). */
export function subtitlesOf(media: AstroMediaConfig): AstroSubtitle[] {
  return media.subtitles ?? [];
}

/** The subtitle source behind a text track: same language, and the same label when several share it. */
export function findSubtitleSource(
  media: AstroMediaConfig,
  track: { language?: string; label?: string } | undefined,
): AstroSubtitle | undefined {
  if (!track) return undefined;
  const sameLang = subtitlesOf(media).filter((s) => s.srcLang === track.language);
  return sameLang.find((s) => s.label === track.label) ?? sameLang[0];
}
