/**
 * Minimal fragmented-MP4 (ISO BMFF) reader for Reverse Warp: just enough to feed WebCodecs.
 *
 * - `parseInit` reads the init segment (moov): the video track's id, timescale, size, the trex
 *   defaults and the AVC decoder configuration (avcC) with its WebCodecs codec string.
 * - `parseFragment` reads one media segment (one or more moof + mdat pairs, as fetched by byte range)
 *   into samples: presentation time, duration, key flag and the sample bytes (AVCC, length-prefixed
 *   NAL units — what WebCodecs expects when `description` is the avcC payload).
 *
 * Only what ffmpeg's HLS fMP4 muxer writes is supported (one video track, avc1 / avc3); anything
 * else returns null so the caller can fall back. Sample data are views into the fetched buffer, not copies.
 */

export interface InitInfo {
  trackId: number;
  timescale: number;
  width: number;
  height: number;
  /** WebCodecs codec string, e.g. "avc1.64001e". */
  codec: string;
  /** avcC box payload: the VideoDecoderConfig description. */
  description: Uint8Array;
  /** trex defaults, used when a fragment leaves them out. */
  defaultDuration: number;
  defaultSize: number;
  defaultFlags: number;
}

export interface Sample {
  /** Presentation time in seconds (decode time + composition offset). */
  pts: number;
  /** Decode time in seconds. */
  dts: number;
  duration: number;
  key: boolean;
  data: Uint8Array;
}

interface Box {
  type: string;
  /** Payload start (after the header) and box end, as absolute offsets in the view. */
  start: number;
  end: number;
}

function fourcc(view: DataView, at: number): string {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

/** Child boxes of [from, to). A malformed size ends the walk instead of throwing. */
function* boxes(view: DataView, from: number, to: number): Generator<Box> {
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    const type = fourcc(view, at + 4);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) return;
    yield { type, start: at + header, end: at + size };
    at += size;
  }
}

function child(view: DataView, parent: { start: number; end: number }, type: string): Box | undefined {
  for (const b of boxes(view, parent.start, parent.end)) if (b.type === type) return b;
  return undefined;
}

function path(view: DataView, parent: { start: number; end: number }, types: string[]): Box | undefined {
  let at: { start: number; end: number } | undefined = parent;
  let found: Box | undefined;
  for (const t of types) {
    found = at && child(view, at, t);
    if (!found) return undefined;
    at = found;
  }
  return found;
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

export function parseInit(buffer: ArrayBuffer | Uint8Array): InitInfo | null {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const all = { start: 0, end: bytes.byteLength };
  const moov = child(view, all, 'moov');
  if (!moov) return null;

  for (const trak of boxes(view, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue;
    const hdlr = path(view, trak, ['mdia', 'hdlr']);
    if (!hdlr || fourcc(view, hdlr.start + 8) !== 'vide') continue;
    const tkhd = child(view, trak, 'tkhd');
    const mdhd = path(view, trak, ['mdia', 'mdhd']);
    const stsd = path(view, trak, ['mdia', 'minf', 'stbl', 'stsd']);
    if (!tkhd || !mdhd || !stsd) return null;

    const trackId = view.getUint32(tkhd.start + 4 + (view.getUint8(tkhd.start) === 1 ? 16 : 8));
    const timescale = view.getUint32(mdhd.start + 4 + (view.getUint8(mdhd.start) === 1 ? 16 : 8));

    // stsd: FullBox header (4) + entry_count (4), then the sample entries.
    let entry: Box | undefined;
    for (const b of boxes(view, stsd.start + 8, stsd.end)) {
      if (b.type === 'avc1' || b.type === 'avc3') {
        entry = b;
        break;
      }
    }
    if (!entry) return null;
    // VisualSampleEntry: 8 bytes SampleEntry + 70 bytes of visual fields before the child boxes.
    const width = view.getUint16(entry.start + 24);
    const height = view.getUint16(entry.start + 26);
    const avcC = child(view, { start: entry.start + 78, end: entry.end }, 'avcC');
    if (!avcC || avcC.end - avcC.start < 4) return null;
    const description = bytes.slice(avcC.start, avcC.end);
    const codec = `${entry.type}.${hex2(description[1])}${hex2(description[2])}${hex2(description[3])}`;

    let defaultDuration = 0;
    let defaultSize = 0;
    let defaultFlags = 0;
    const mvex = child(view, moov, 'mvex');
    if (mvex) {
      for (const trex of boxes(view, mvex.start, mvex.end)) {
        if (trex.type !== 'trex' || view.getUint32(trex.start + 4) !== trackId) continue;
        defaultDuration = view.getUint32(trex.start + 12);
        defaultSize = view.getUint32(trex.start + 16);
        defaultFlags = view.getUint32(trex.start + 20);
      }
    }
    return { trackId, timescale, width, height, codec, description, defaultDuration, defaultSize, defaultFlags };
  }
  return null;
}

/** sample_is_non_sync_sample (ISO/IEC 14496-12 §8.8.3.1). */
const NON_SYNC = 0x10000;

/**
 * Samples of one media segment, in decode order. `fileOffset` is where the buffer starts in its file,
 * for a tfhd with an explicit (absolute) base data offset; ffmpeg writes default-base-is-moof instead.
 */
export function parseFragment(buffer: ArrayBuffer | Uint8Array, init: InitInfo, fileOffset = 0): Sample[] {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Sample[] = [];
  const ts = init.timescale;

  for (const moof of boxes(view, 0, bytes.byteLength)) {
    if (moof.type !== 'moof') continue;
    const moofStart = moof.start - 8;
    for (const traf of boxes(view, moof.start, moof.end)) {
      if (traf.type !== 'traf') continue;
      const tfhd = child(view, traf, 'tfhd');
      if (!tfhd || view.getUint32(tfhd.start + 4) !== init.trackId) continue;

      const tfFlags = view.getUint32(tfhd.start) & 0xffffff;
      let at = tfhd.start + 8;
      let base = moofStart;
      if (tfFlags & 0x01) {
        base = Number(view.getBigUint64(at)) - fileOffset;
        at += 8;
      }
      if (tfFlags & 0x02) at += 4; // sample_description_index
      let defDuration = init.defaultDuration;
      let defSize = init.defaultSize;
      let defFlags = init.defaultFlags;
      if (tfFlags & 0x08) {
        defDuration = view.getUint32(at);
        at += 4;
      }
      if (tfFlags & 0x10) {
        defSize = view.getUint32(at);
        at += 4;
      }
      if (tfFlags & 0x20) defFlags = view.getUint32(at);

      const tfdt = child(view, traf, 'tfdt');
      let decodeTime = 0;
      if (tfdt) {
        decodeTime = view.getUint8(tfdt.start) === 1 ? Number(view.getBigUint64(tfdt.start + 4)) : view.getUint32(tfdt.start + 4);
      }

      for (const trun of boxes(view, traf.start, traf.end)) {
        if (trun.type !== 'trun') continue;
        const version = view.getUint8(trun.start);
        const flags = view.getUint32(trun.start) & 0xffffff;
        const count = view.getUint32(trun.start + 4);
        let p = trun.start + 8;
        let dataAt = base;
        if (flags & 0x01) {
          dataAt = base + view.getInt32(p);
          p += 4;
        }
        let firstFlags: number | undefined;
        if (flags & 0x04) {
          firstFlags = view.getUint32(p);
          p += 4;
        }
        for (let i = 0; i < count; i++) {
          const duration = flags & 0x100 ? view.getUint32((p += 4) - 4) : defDuration;
          const size = flags & 0x200 ? view.getUint32((p += 4) - 4) : defSize;
          let sFlags = flags & 0x400 ? view.getUint32((p += 4) - 4) : defFlags;
          if (i === 0 && firstFlags !== undefined) sFlags = firstFlags;
          let cto = 0;
          if (flags & 0x800) {
            cto = version === 0 ? view.getUint32(p) : view.getInt32(p);
            p += 4;
          }
          if (dataAt < 0 || dataAt + size > bytes.byteLength) return out; // truncated fetch: keep what is whole
          out.push({
            dts: decodeTime / ts,
            pts: (decodeTime + cto) / ts,
            duration: duration / ts,
            key: !(sFlags & NON_SYNC),
            data: bytes.subarray(dataAt, dataAt + size),
          });
          dataAt += size;
          decodeTime += duration;
        }
      }
    }
  }
  return out;
}
