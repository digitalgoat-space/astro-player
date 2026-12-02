import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { formatClock } from '../engine/TemporalEngine';
import { ChevronLeftIcon } from '../icons';
import { mediaTitle } from '../config';
import { findSubtitleSource, subtitlesOf, useMediaConfig } from '../media';
import { usePlayer } from '../player';
import { useControlsLock, useVisor } from '../visor';
import { useVttCues } from '../vtt';
import './Transcript.css';

/** How long a manual scroll pauses the follow-along (reference: 3.5 s). */
const USER_SCROLL_MS = 3500;
/** Pointer travel (px) before a press on the list becomes a drag instead of a click on a line. */
const DRAG_THRESHOLD = 6;

interface ListDrag {
  id: number;
  py: number;
  /** The list's scrollTop at the press. */
  top: number;
  active: boolean;
}

/** The subtitle file in the language currently shown, else the first (reference behaviour). */
function useTranscriptSource() {
  const media = useMediaConfig();
  const tracks = usePlayer((s) => s.textTrackList);
  const showing = tracks.find((t) => (t.kind === 'subtitles' || t.kind === 'captions') && t.mode === 'showing');
  return findSubtitleSource(media, showing) ?? subtitlesOf(media)[0];
}

/**
 * Full-screen transcript (reference .trx): the picture blurs behind large lines grouped by
 * chapter; the spoken line stays centred while it plays, a click jumps to it. A text
 * alternative for the video (WCAG 1.2). Escape or the transcript button closes it.
 */
export function Transcript() {
  const { transcriptOpen: open, setTranscriptOpen } = useVisor();
  const store = usePlayer();
  const media = useMediaConfig();
  const source = useTranscriptSource();
  const loaded = useVttCues(source?.src);
  // A video without speech has no subtitle files: an empty transcript, not one that stays loading
  const cues = source ? loaded : [];
  const chapters = usePlayer((s) => s.chaptersCues);
  const duration = usePlayer((s) => s.duration);
  const active = usePlayer((s) => {
    if (!cues) return -1;
    let a = -1;
    cues.forEach((c, i) => {
      if (s.currentTime >= c.start) a = i;
    });
    return a;
  });
  const listRef = useRef<HTMLDivElement>(null);
  const userScrolled = useRef(0);
  const wasOpen = useRef(false);
  // Mouse / pen drag scrolls the list vertically, like a touch swipe (touch scrolls natively); the list
  // itself stays in place. A drag pauses the follow-along like any manual scroll.
  const [dragging, setDragging] = useState(false);
  const drag = useRef<ListDrag | null>(null);
  const dragged = useRef(false);

  useControlsLock(open);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if (e.pointerType === 'touch' || e.button !== 0) return;
    drag.current = { id: e.pointerId, py: e.clientY, top: e.currentTarget.scrollTop, active: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dy = e.clientY - d.py;
    if (!d.active) {
      if (Math.abs(dy) < DRAG_THRESHOLD) return;
      d.active = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      window.getSelection()?.removeAllRanges();
      setDragging(true);
    }
    userScrolled.current = Date.now();
    e.currentTarget.scrollTop = d.top - dy;
  };
  const onPointerUp = () => {
    if (drag.current?.active) {
      dragged.current = true; // the click that ends a drag doesn't seek
      setDragging(false);
    }
    drag.current = null;
  };

  // Opening moves focus into the list; closing returns it to the transcript button.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (open && !wasOpen.current) list?.focus({ preventScroll: true });
    // Anywhere in the transcript: its list, or the portrait header's back button
    if (!open && wasOpen.current && list?.closest('.astro-transcript')?.contains(document.activeElement)) {
      list.closest('.astro')?.querySelector<HTMLElement>('[aria-controls="astro-transcript"]')?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // Follow the spoken line (instantly on open, smoothly after) unless the user just scrolled.
  const opened = useRef(false);
  useEffect(() => {
    const list = listRef.current;
    if (!open) {
      opened.current = false;
      return;
    }
    const line = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    const first = !opened.current;
    opened.current = true;
    if (!list || !line || (!first && Date.now() - userScrolled.current < USER_SCROLL_MS)) return;
    list.scrollTo({
      top: line.offsetTop - list.clientHeight / 2 + line.offsetHeight / 2,
      behavior: first || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [open, active, cues]);

  // Group cues by chapter, as the reference does.
  const groups = (chapters.length ? chapters : [{ startTime: 0, endTime: duration, text: mediaTitle(media) }]).map((ch, k, all) => {
    const last = k === all.length - 1;
    return {
      index: k,
      name: ch.text,
      range: `${formatClock(ch.startTime)} – ${formatClock(last ? duration || ch.endTime : ch.endTime)}`,
      lines: (cues ?? [])
        .map((c, i) => ({ ...c, i }))
        .filter((c) => c.start >= ch.startTime && (last || c.start < ch.endTime)),
    };
  });

  return (
    <div
      className="astro-transcript"
      id="astro-transcript"
      data-open={open || undefined}
      inert={!open}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        setTranscriptOpen(false);
      }}
    >
      <div className="astro-transcript-backdrop" aria-hidden="true" />
      {/* Portrait players only (Transcript.css): the sheet header the rail panels share — ‹ TRANSCRIPT */}
      <header className="astro-transcript-head">
        <button type="button" className="astro-transcript-head-back" aria-label="Close transcript" onClick={() => setTranscriptOpen(false)}>
          <ChevronLeftIcon />
        </button>
        <h2 className="astro-transcript-head-title">Transcript</h2>
      </header>
      <div
        className="astro-transcript-list"
        role="region"
        aria-label={`Transcript${source ? ` (${source.label})` : ''}`}
        tabIndex={-1}
        ref={listRef}
        data-dragging={dragging || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClickCapture={(e) => {
          if (!dragged.current) return;
          dragged.current = false;
          e.stopPropagation();
          e.preventDefault();
        }}
        onWheel={() => (userScrolled.current = Date.now())}
        onTouchMove={() => (userScrolled.current = Date.now())}
      >
        <div className="astro-transcript-pad" />
        {cues && cues.length === 0 && (
          <p className="astro-transcript-empty">{source ? 'Transcript unavailable.' : 'No dialogue in this video.'}</p>
        )}
        {groups.map((g) => (
          <section className="astro-transcript-group" key={g.index} aria-label={`Chapter ${g.index + 1}: ${g.name}`}>
            <header className="astro-transcript-group-head">
              <span className="astro-transcript-group-index">{String(g.index + 1).padStart(2, '0')}</span>
              <span className="astro-transcript-group-name">{g.name}</span>
              <span className="astro-transcript-group-range">{g.range}</span>
            </header>
            {g.lines.map((c) => (
              <button
                key={c.i}
                type="button"
                className="astro-transcript-line"
                data-index={c.i}
                data-state={c.i === active ? 'active' : c.i < active ? 'past' : undefined}
                aria-current={c.i === active ? 'true' : undefined}
                lang={source?.srcLang}
                onClick={() => void store.seek(c.start + 0.05)}
              >
                <span className="astro-transcript-time">{formatClock(c.start)}</span>
                <span className="astro-transcript-text">{c.text}</span>
              </button>
            ))}
          </section>
        ))}
        <div className="astro-transcript-pad" />
      </div>
    </div>
  );
}
