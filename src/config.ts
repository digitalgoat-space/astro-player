/**
 * Media and tuning types for ASTRO. The host passes its own video (<AstroPlayer media>); only `id`
 * and `src` are required — every other field adds a feature, and the
 * skin hides what a video doesn't provide.
 */
export interface AstroSubtitle {
  /** WebVTT file of the spoken words. */
  src: string;
  /** BCP 47 language tag, e.g. "en". */
  srcLang: string;
  /** Label shown in the subtitles menu, e.g. "English". */
  label: string;
}

export interface AstroMediaConfig {
  /** Unique key of the video. */
  id: string;
  /** HLS multivariant playlist (.m3u8; fMP4 gives every feature) or a progressive file (.mp4 / .webm). */
  src: string;
  /** Shown in the top HUD (when there are no chapters) and the mini player. */
  title?: string;
  /** Poster image; also the Up Next card picture. */
  poster?: string;
  /** Fallback poster for engines without the poster's format (`<picture>` in the Up Next cards). */
  posterFallback?: string;
  /** Where the Up Next card's preview (`lite`) starts, in seconds. */
  posterTime?: number;
  /** Running time in seconds, shown before metadata loads. */
  duration?: number;
  /** Low-bitrate progressive file for the Up Next card preview. */
  lite?: string;
  /** Frame rate (e.g. 24000 / 1001). Leave undefined to detect at runtime. */
  fps?: number;
  /** Picture aspect when it isn't 16:9 (e.g. 2.39 for scope); the portrait layout centres the picture by it. */
  aspect?: number;
  /** Thumbnail storyboard VTT for the timeline preview. */
  storyboard?: string;
  /** Chapters VTT: chapter titles in the top HUD and segments on the timeline. */
  chapters?: string;
  /** Subtitle tracks; the first one starts on. None: the subtitles control and the transcript hide. */
  subtitles?: AstroSubtitle[];
}

/** Time Warp / Reverse Warp tuning (the <AstroPlayer temporal> prop overrides any of these). */
export interface TemporalConfig {
  /** Seconds traversed by one Time Warp activation. */
  warpSpan: number;
  /** Time Warp speed, both directions — 10 s traversed in about 1 s. */
  warpRate: number;
  /** Reverse Warp: distinct frames shown per second (each `warpRate / reverseFps` s of media apart). */
  reverseFps: number;
  /** Reverse Warp frame copies are at most this tall (each ≈ 1.6 MB at 854 × 480). */
  reverseMaxHeight: number;
  /**
   * Seconds of frame history kept around the playhead for Reverse Warp — two stacked presses. At
   * 3 frames per media second that is 61 copies, ≈ 100 MB at 480p.
   */
  reverseHistory: number;
  /** Frame rate for the Freeze Field T-LOCK when neither metadata nor detection provides one. */
  fallbackFps: number;
}

export const TEMPORAL: Readonly<TemporalConfig> = {
  warpSpan: 10,
  warpRate: 10,
  reverseFps: 30,
  reverseMaxHeight: 480,
  reverseHistory: 20,
  fallbackFps: 30,
};

/** A video's display name: its title, or the file name of its source. */
export function mediaTitle(media: Pick<AstroMediaConfig, 'title' | 'src'>): string {
  if (media.title) return media.title;
  const file = media.src.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? '';
  const name = file.replace(/\.[^.]+$/, '');
  try {
    return decodeURIComponent(name) || 'Video';
  } catch {
    return name || 'Video';
  }
}

/** True for a progressive file (no HLS / adaptive engine). */
export function isProgressive(src: string): boolean {
  return /\.(mp4|m4v|webm|mov|ogv)(?:[?#]|$)/i.test(src);
}
