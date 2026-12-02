/**
 * Just enough HLS playlist reading for Reverse Warp: the multivariant playlist's video renditions,
 * and one media playlist's fMP4 init map and byte-range segments (scripts/build-media.mjs writes
 * single-file renditions addressed by EXT-X-BYTERANGE).
 */

export interface Variant {
  uri: string;
  bandwidth: number;
  width: number;
  height: number;
  codecs: string;
}

export interface ByteRange {
  uri: string;
  offset: number;
  length: number;
}

export interface Segment extends ByteRange {
  /** Start time on the media timeline (sum of the EXTINF durations before it). */
  start: number;
  duration: number;
}

export interface MediaPlaylist {
  init: ByteRange;
  segments: Segment[];
}

function resolve(uri: string, base: string): string {
  return new URL(uri, base).href;
}

/** Attribute list of an EXT-X tag: KEY=value or KEY="quoted, value". */
function attributes(list: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of list.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) out[m[1]] = m[2].replace(/^"|"$/g, '');
  return out;
}

/** "length@offset"; the offset defaults to the end of the previous range of the same resource. */
function byteRange(value: string, previousEnd: number): { offset: number; length: number } {
  const [length, offset] = value.split('@');
  return { length: Number(length), offset: offset === undefined ? previousEnd : Number(offset) };
}

export function parseMultivariant(text: string, baseUrl: string): Variant[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const out: Variant[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
    const a = attributes(lines[i].slice('#EXT-X-STREAM-INF:'.length));
    const uri = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
    if (!uri) continue;
    const [w, h] = (a.RESOLUTION ?? '0x0').split('x').map(Number);
    out.push({ uri: resolve(uri, baseUrl), bandwidth: Number(a.BANDWIDTH) || 0, width: w || 0, height: h || 0, codecs: a.CODECS ?? '' });
  }
  return out;
}

export function parseMediaPlaylist(text: string, baseUrl: string): MediaPlaylist | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let init: ByteRange | null = null;
  const segments: Segment[] = [];
  let duration = 0;
  let range: { offset: number; length: number } | null = null;
  let start = 0;
  let previousEnd = 0;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const a = attributes(line.slice('#EXT-X-MAP:'.length));
      if (!a.URI || !a.BYTERANGE) return null; // a separate init file would work too, but nothing here writes one
      init = { uri: resolve(a.URI, baseUrl), ...byteRange(a.BYTERANGE, 0) };
    } else if (line.startsWith('#EXTINF:')) {
      duration = parseFloat(line.slice('#EXTINF:'.length));
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      range = byteRange(line.slice('#EXT-X-BYTERANGE:'.length), previousEnd);
    } else if (line && !line.startsWith('#')) {
      // Whole-file segments aren't produced by the media pipeline: fetching them unranged could be huge.
      if (!range) return null;
      segments.push({ uri: resolve(line, baseUrl), start, duration, ...range });
      previousEnd = range.offset + range.length;
      start += duration;
      range = null;
    }
  }
  return init && segments.length ? { init, segments } : null;
}

/**
 * A picture's height as its 16:9-equivalent size (the short side of the smallest 16:9 frame holding
 * it): a cropped scope rung, 854 × 320, counts as 480. Heights below are all meant this way, so a
 * wide picture keeps the same pixel budget as a 16:9 one.
 */
export function equivalentHeight(width: number, height: number): number {
  return Math.round(Math.max(height, (width * 9) / 16));
}

/**
 * Rendition to decode in reverse: the smallest avc1 rung at least `targetHeight` tall, capped at
 * `maxHeight` (the cap wins; both 16:9-equivalent). Fewer pixels than the picture on screen, by design:
 * Reverse Warp keeps the frames it shows in memory, and a lower rung has no B-frames and fetches /
 * decodes far faster.
 */
export function pickVariant(variants: Variant[], targetHeight: number, maxHeight: number): Variant | null {
  const size = (v: Variant) => equivalentHeight(v.width, v.height);
  const usable = variants
    .filter((v) => v.codecs.split(',').some((c) => /^avc[13]\./.test(c.trim())))
    .filter((v) => v.height > 0 && size(v) <= maxHeight)
    .sort((a, b) => size(a) - size(b) || a.bandwidth - b.bandwidth);
  if (!usable.length) return null;
  const want = Math.min(targetHeight, maxHeight);
  return usable.find((v) => size(v) >= want) ?? usable[usable.length - 1];
}

/** Index of the segment containing `time` (the first / last one outside the timeline). */
export function segmentAt(segments: readonly Segment[], time: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].start <= time + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
