import { useEffect, useState } from 'react';
import { mediaTitle } from '../config';
import { useMediaConfig } from '../media';
import { usePlayer } from '../player';
import { useVisor } from '../visor';
import './TopHud.css';

/** Reference title typewriter: 58 ms per character; the caret lingers 1.1 s after the last one. */
const TYPE_MS = 58;
const CARET_LINGER_MS = 1100;

interface Typed {
  text: string;
  shown: number;
  caret: boolean;
}

/**
 * Types `target` in whenever it changes (a new chapter, the end screen). Instant under reduced
 * motion. Until the new run starts, the previous text is treated as untyped.
 */
function useTypedTitle(target: string): Typed {
  const [typed, setTyped] = useState<Typed>({ text: target, shown: 0, caret: true });

  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTyped({ text: target, shown: target.length, caret: false });
      return;
    }
    let shown = 0;
    let linger: ReturnType<typeof setTimeout> | undefined;
    setTyped({ text: target, shown: 0, caret: true });
    const id = setInterval(() => {
      shown += 1;
      setTyped({ text: target, shown: Math.min(shown, target.length), caret: true });
      if (shown >= target.length) {
        clearInterval(id);
        linger = setTimeout(() => setTyped({ text: target, shown: target.length, caret: false }), CARET_LINGER_MS);
      }
    }, TYPE_MS);
    return () => {
      clearInterval(id);
      clearTimeout(linger);
    };
  }, [target]);

  return typed.text === target ? typed : { text: target, shown: 0, caret: true };
}

/** "CHAPTER 01" over the playing chapter's name (the visor header, the mini player's title). */
export function useChapterHeading(): { kicker: string; title: string } {
  const media = useMediaConfig();
  const chapters = usePlayer((s) => s.chaptersCues);
  const active = usePlayer((s) => {
    let a = -1;
    chapters.forEach((c, i) => {
      if (c.startTime <= s.currentTime + 0.05) a = i;
    });
    return a;
  });
  const chapter = chapters[active];
  return chapter
    ? { kicker: `Chapter ${String(active + 1).padStart(2, '0')}`, title: chapter.text }
    : { kicker: 'Now playing', title: mediaTitle(media) };
}

/**
 * Visor HUD header (reference .cht-n / .cht-t): "CHAPTER 01" over the chapter name, typed in
 * behind a caret. At the end of the video it becomes the end screen's heading:
 * "END OF VIDEO / Up next". Decorative — the transcript, Video.js and the end screen's own
 * label carry this for assistive technology.
 */
export function TopHud() {
  const { endScreen } = useVisor();
  const heading = useChapterHeading();
  const kicker = endScreen ? 'End of video' : heading.kicker;
  const title = endScreen ? 'Up next' : heading.title;
  const typed = useTypedTitle(title);

  return (
    <div className="astro-top-hud" aria-hidden="true">
      <span className="astro-top-hud-kicker">{kicker}</span>
      <span className="astro-top-hud-title">
        <span>{title.slice(0, typed.shown)}</span>
        {typed.caret && <span className="astro-top-hud-caret" />}
        {/* The untyped rest keeps the centred title at its final width */}
        <span className="astro-top-hud-rest">{title.slice(typed.shown)}</span>
      </span>
    </div>
  );
}
