import { useEffect, useState } from 'react';

export interface Cue {
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(ts: string): number {
  const parts = ts.trim().split(':').map(Number);
  return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
}

/** Minimal WebVTT cue parser (timing + text; NOTE / STYLE blocks and tags are dropped). */
export function parseVtt(text: string): Cue[] {
  return text
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((block) => block.split('\n'))
    .filter((lines) => lines.some((l) => l.includes('-->')))
    .map((lines) => {
      const timingIndex = lines.findIndex((l) => l.includes('-->'));
      const [a, b] = lines[timingIndex].split('-->');
      return {
        start: parseTimestamp(a),
        end: parseTimestamp(b.trim().split(/\s+/)[0]),
        text: lines.slice(timingIndex + 1).join(' ').replace(/<[^>]+>/g, ''),
      };
    });
}

/* Parsed files by URL. Subtitles and Transcript are both mounted and read the same file, and a
   source switch remounts them: one fetch and one parse per file for the page's lifetime. A failed
   load is forgotten, so a later mount retries. The cue arrays are shared — read-only. */
const loaded = new Map<string, Promise<Cue[]>>();

function loadVtt(src: string): Promise<Cue[]> {
  let cues = loaded.get(src);
  if (!cues) {
    cues = fetch(src)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(parseVtt);
    cues.catch(() => loaded.delete(src));
    loaded.set(src, cues);
  }
  return cues;
}

/** Fetches and parses a WebVTT file. `null` while loading, `[]` when unavailable. */
export function useVttCues(src: string | undefined): Cue[] | null {
  const [state, setState] = useState<{ src?: string; cues: Cue[] | null }>({ cues: null });
  useEffect(() => {
    if (!src) return;
    let current = true;
    loadVtt(src).then(
      (cues) => current && setState({ src, cues }),
      () => current && setState({ src, cues: [] }),
    );
    return () => {
      current = false;
    };
  }, [src]);
  return state.src === src ? state.cues : null;
}
