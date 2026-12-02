/** Demuxer and playlist reader against real HLS ladders (synthetic test media, scripts/test-media.mjs). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFragment } from '../../src/engine/reverse/fmp4';
import { equivalentHeight, parseMultivariant, pickVariant, segmentAt } from '../../src/engine/reverse/hls';
import { loadRendition, MEDIA_DIR } from './fakes';

const LIBRARY = ['pattern', 'pattern-scope'];

describe('fMP4 demuxing of the ladder rungs', () => {
  for (const id of LIBRARY) {
    for (const rung of ['360p', '480p']) {
      it(`${id} ${rung}: every segment is one closed GOP aligned with the playlist`, () => {
        const { file, playlist, source } = loadRendition(id, rung);
        expect(source.init.codec).toMatch(/^avc1\.64/);
        // Named by the 16:9-equivalent size: a cropped scope rung (854 × 318) is "480p"
        expect(equivalentHeight(source.init.width, source.init.height)).toBe(Number(rung.replace('p', '')));
        for (const seg of playlist.segments) {
          const samples = parseFragment(file.subarray(seg.offset, seg.offset + seg.length), source.init, seg.offset);
          expect(samples.length).toBeGreaterThan(0);
          expect(samples[0].key).toBe(true);
          expect(samples.filter((s) => s.key)).toHaveLength(1);
          // No B-frames below the master: decode order is presentation order.
          for (let i = 1; i < samples.length; i++) expect(samples[i].pts).toBeGreaterThan(samples[i - 1].pts);
          expect(Math.abs(samples[0].pts - seg.start)).toBeLessThan(1e-3);
          expect(samples.every((s) => s.data.byteLength > 0)).toBe(true);
        }
      });
    }
  }

  it('reads the 1080p master remux too (B-frames: decode order differs from presentation order)', () => {
    const { file, playlist, source } = loadRendition('pattern', '1080p');
    const seg = playlist.segments[2];
    const samples = parseFragment(file.subarray(seg.offset, seg.offset + seg.length), source.init, seg.offset);
    expect(samples[0].key).toBe(true);
    expect(samples.some((s, i) => i > 0 && s.pts < samples[i - 1].pts)).toBe(true);
  });
});

describe('HLS playlists', () => {
  const base = 'http://test/media/pattern/hls/master.m3u8';
  const master = readFileSync(new URL('pattern/hls/master.m3u8', MEDIA_DIR), 'utf8');
  const variants = parseMultivariant(master, base);

  it('lists the four video renditions with resolved URIs', () => {
    expect(variants.map((v) => v.height)).toEqual([1080, 720, 480, 360]);
    expect(variants[2].uri).toBe('http://test/media/pattern/hls/480p.m3u8');
  });

  it('picks the smallest rung covering the player, capped at 480p', () => {
    expect(pickVariant(variants, 300, 480)?.height).toBe(360);
    expect(pickVariant(variants, 400, 480)?.height).toBe(480);
    expect(pickVariant(variants, 2160, 480)?.height).toBe(480);
    expect(pickVariant(variants, 2160, 240)).toBeNull();
  });

  it('ranks a cropped scope ladder by its 16:9-equivalent size', () => {
    const scope = [[1920, 720], [1280, 480], [854, 320], [640, 240]].map(([width, height], i) => ({
      uri: `r${i}`, bandwidth: 1000 - i, width, height, codecs: 'avc1.640028',
    }));
    expect(pickVariant(scope, 2160, 480)?.height).toBe(320);
    expect(pickVariant(scope, 300, 480)?.height).toBe(240);
  });

  it('maps media times to segments', () => {
    const { playlist } = loadRendition('pattern', '480p');
    expect(segmentAt(playlist.segments, 0)).toBe(0);
    expect(segmentAt(playlist.segments, 3.99)).toBe(0);
    expect(segmentAt(playlist.segments, 4)).toBe(1);
    expect(segmentAt(playlist.segments, 1e6)).toBe(playlist.segments.length - 1);
  });
});
