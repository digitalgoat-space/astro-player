import { useEffect, useRef } from 'react';
import type { TemporalConfig } from '../config';
import { useTemporalConfig } from '../options';
import { useTemporalEngine } from '../engine/TemporalContext';
import { createReverseBackend, type ReverseTuning } from '../engine/reverse/browser';
import { useMediaConfig } from '../media';
import { useVideoElement } from '../player';
import './ReverseSurface.css';

/** Reverse tuning from the player's temporal config, plus the fixed guards. */
const tuningFor = (t: TemporalConfig): ReverseTuning => ({
  rate: t.warpRate,
  fps: t.reverseFps,
  historySeconds: t.reverseHistory,
  maxHeight: t.reverseMaxHeight,
  span: t.warpSpan,
  // Holes this far below the reverse clock are asked for before they are due.
  lookahead: 2,
  // Same guards as the forward warp's (TemporalEngine.ts): a 280 ms loader delay, 2.5 s to a stall.
  stallMs: 2500,
  bufferingDelayMs: 280,
});

/**
 * Reverse Warp's picture: a canvas laid exactly over the <video> (same fit, framing and grade) that
 * shows the frame history backwards while the video holds paused underneath. `data-active` is set by
 * the backend on the first frame drawn and cleared once the video shows its frame again, outside
 * React, so the swap happens on the frame itself. Owns the frame history (browser.ts) for the
 * player's lifetime; a source change remounts the player, and this with it.
 */
export function ReverseSurface() {
  const engine = useTemporalEngine();
  const { src } = useMediaConfig();
  const video = useVideoElement();
  const temporal = useTemporalConfig();
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !video) return;
    const backend = createReverseBackend({
      canvas,
      video,
      src,
      tuning: tuningFor(temporal),
      onFrame: () => engine.emitReverseFrame(canvas),
    });
    engine.setReverseBackend(backend);
    return () => {
      engine.setReverseBackend(null);
      backend.dispose();
    };
  }, [engine, src, video, temporal]);

  return <canvas className="astro-reverse-surface" ref={ref} width={16} height={9} aria-hidden="true" />;
}
