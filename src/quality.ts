/**
 * Quality labels and the pick → picture handoff for the Quality panel.
 *
 * Labels: Video.js names a rendition by its height unless its width maps onto a standard 16:9 size,
 * so a scope cut such as 2048 × 858 comes out as "858p". Here every rendition is ranked by its
 * 16:9-equivalent size — the short side of the smallest 16:9 frame that holds it — so a 2048-wide
 * scope picture is "2K", 1920 × 804 is "1080p" and 480 × 200 is "270p".
 */

interface RenditionSize {
  width?: number;
  height?: number;
  bitrate?: number;
}

const STANDARD_SIZES = [1080, 720, 540, 480, 360, 270, 240, 144];

/** Short side of the smallest 16:9 frame holding the picture (either orientation). */
function equivalentSize({ width, height }: RenditionSize): number | undefined {
  if (width && height) {
    const long = Math.max(width, height);
    const short = Math.min(width, height);
    return Math.max(short, (long * 9) / 16);
  }
  return height || (width ? (width * 9) / 16 : undefined);
}

/** Badge for the rail icon: 8K / 4K / 2K / FHD / HD / SD / LQ. Thresholds sit between the standard sizes. */
export function qualityTier(r: RenditionSize | null | undefined): string | undefined {
  const size = r && equivalentSize(r);
  if (!size) return undefined;
  if (size >= 3240) return '8K';
  if (size >= 1800) return '4K';
  if (size >= 1110) return '2K'; // 1440p and DCI 2K (2048 wide); 1920-wide 1080p stays FHD
  if (size >= 900) return 'FHD';
  if (size >= 600) return 'HD';
  if (size >= 420) return 'SD';
  return 'LQ';
}

/** Menu label: 2K and above by class, below it the nearest standard "…p" size. */
export function qualityLabel(r: RenditionSize): string {
  const size = equivalentSize(r);
  if (!size) return r.bitrate ? formatBitrate(r.bitrate) : 'Quality';
  const tier = qualityTier(r);
  if (tier === '2K' || tier === '4K' || tier === '8K') return tier;
  const nearest = STANDARD_SIZES.reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a));
  return `${nearest}p`;
}

function formatBitrate(bitrate: number): string {
  return bitrate >= 1e6 ? `${Math.round(bitrate / 1e5) / 10} Mbps` : `${Math.round(bitrate / 1e3)} kbps`;
}

/** Labels keyed by rendition id; two renditions with the same label get their bitrate added. */
export function qualityLabels(list: readonly (RenditionSize & { id: string })[]): Map<string, string> {
  const base = list.map((r) => qualityLabel(r));
  return new Map(
    list.map((r, i) => {
      const shared = base.some((l, j) => j !== i && l === base[i]);
      return [r.id, shared && r.bitrate ? `${base[i]} · ${formatBitrate(r.bitrate)}` : base[i]];
    }),
  );
}

/* ── Pick → picture ─────────────────────────────────────────────────────────────────────────────
 * HlsVideo's engine applies a new rendition only to segments it has not buffered yet, and keeps
 * the 30 s it already holds (a downgrade even keeps the better segments). A pick would show up
 * half a minute later. After a pick we drop the forward buffer past the next segment and ask the
 * segment loader to refill it from the newly selected rendition, so the change lands within a
 * segment or two while the kept segments cover the refetch.
 *
 * This reaches into the engine (@videojs/spf behind @videojs/react 10.3): the engine's state and
 * context signals, its video SourceBuffer actor and segment loader. Every step is guarded; if the
 * shape differs, the pick still works as before, only later. */

interface Sig<T> {
  get(): T;
}
interface SpfTrack {
  id: string;
  type?: string;
  bandwidth?: number;
  segments?: unknown[];
}
interface SpfPresentation {
  selectionSets?: { type: string; switchingSets: { tracks: SpfTrack[] }[] }[];
}
interface BufferSnapshot {
  value: string;
  context: { segments: { startTime: number; duration: number }[] };
}
interface SpfEngine {
  state: { presentation: Sig<SpfPresentation | undefined>; selectedVideoTrackId: Sig<string | undefined> };
  context: {
    videoBufferActor: Sig<{ snapshot: Sig<BufferSnapshot>; send(message: object): void } | undefined>;
    videoSegmentLoaderActor: Sig<{ send(message: object): void } | undefined>;
  };
}

function engineOf(media: unknown): SpfEngine | undefined {
  const engine = (media as { engine?: Partial<SpfEngine> } | null)?.engine;
  return engine?.state?.selectedVideoTrackId && engine.context?.videoBufferActor ? (engine as SpfEngine) : undefined;
}

function videoTrack(engine: SpfEngine, id: string | undefined): SpfTrack | undefined {
  if (!id) return undefined;
  const set = engine.state.presentation.get()?.selectionSets?.find((s) => s.type === 'video');
  return set?.switchingSets[0]?.tracks.find((t) => t.id === id);
}

/** The engine's selected video track id, to compare before / after a pick. */
export function selectedTrackId(media: unknown): string | undefined {
  try {
    return engineOf(media)?.state.selectedVideoTrackId.get();
  } catch {
    return undefined;
  }
}

/**
 * Brings a quality pick on screen. Call right after the pick with the engine's track id from
 * before it. `pinned`: a manual rendition (any direction); otherwise Auto, which refreshes only
 * on an upgrade — dropping good buffer for a lower rendition would just waste it.
 * Returns a cancel function (unmount, next pick).
 */
export function applyQualityPick(media: unknown, video: HTMLVideoElement | null, before: string | undefined, pinned: boolean): () => void {
  const engine = engineOf(media);
  if (!engine || !video) return () => {};
  let frame = 0;
  let step: 'resolve' | 'remove' | 'refill' = 'resolve';
  const deadline = performance.now() + 4000;
  let target: SpfTrack | undefined;

  const idle = (actor: { snapshot: Sig<BufferSnapshot> }) => actor.snapshot.get().value === 'idle';

  const tick = () => {
    frame = 0;
    if (performance.now() > deadline) return;
    try {
      const buffer = engine.context.videoBufferActor.get();
      const loader = engine.context.videoSegmentLoaderActor.get();
      if (!buffer || !loader) return;

      if (step === 'resolve') {
        // Wait for the engine to settle on the new track and fetch its playlist (segments listed)
        const id = engine.state.selectedVideoTrackId.get();
        const track = videoTrack(engine, id);
        if (id && id !== before && track?.segments) {
          const previous = videoTrack(engine, before);
          if (!pinned && (track.bandwidth ?? 0) <= (previous?.bandwidth ?? 0)) return;
          target = track;
          step = 'remove';
        }
      }

      if (step === 'remove' && idle(buffer)) {
        // Keep the segment playing and the next one: they cover the refetch of the rest
        const starts = buffer.snapshot.get().context.segments.map((s) => s.startTime).sort((a, b) => a - b);
        const t = video.currentTime;
        const current = starts.findLastIndex((s) => s <= t);
        const from = starts[Math.max(current, 0) + 2];
        if (from === undefined) return; // nothing buffered past the cushion
        buffer.send({ type: 'remove', start: from, end: Infinity });
        step = 'refill';
      } else if (step === 'refill' && idle(buffer) && target) {
        // The loader only replans on a segment boundary or a track change: ask it now
        const t = video.currentTime;
        loader.send({ type: 'load', track: target, range: { start: t, end: t + 30 } });
        return;
      }
    } catch {
      return;
    }
    frame = requestAnimationFrame(tick);
  };

  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
