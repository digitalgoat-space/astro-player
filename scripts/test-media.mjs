#!/usr/bin/env node
/**
 * Test media for the Reverse Warp tests (tests/reverse): synthetic, license-free videos built by
 * ffmpeg (testsrc2 + a sine tone) and turned into ASTRO's HLS ladder by bin/astro-media.mjs.
 * Generated on demand (npm test runs this first), never committed: tests/fixtures/media/.
 *
 *   pattern        1920 × 1080, 30 fps, 70 s, H.264 High with B-frames, a keyframe every 4 s
 *   pattern-scope  the same picture letterboxed to 1920 × 716 inside 16:9 (a scope film), 20 s,
 *                  cropped back by --crop: rungs named by their 16:9-equivalent size
 *
 * Requires ffmpeg + ffprobe on PATH. `--force` rebuilds.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'tests', 'fixtures', 'media');
const MASTERS = join(ROOT, 'tests', 'fixtures', 'masters');
const force = process.argv.includes('--force');

const FIXTURES = [
  { id: 'pattern', seconds: 70, picture: '1920x1080', crop: null },
  { id: 'pattern-scope', seconds: 20, picture: '1920x716', crop: '1920:716:0:182' },
];

const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT });

for (const f of FIXTURES) {
  const out = join(OUT, f.id);
  if (!force && existsSync(join(out, 'hls', 'master.m3u8'))) continue;
  mkdirSync(MASTERS, { recursive: true });
  const master = join(MASTERS, `${f.id}.mp4`);
  console.log(`Test media: ${f.id}…`);
  run('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=${f.picture}:rate=30:duration=${f.seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${f.seconds}`,
    // A scope picture is letterboxed into 16:9, as a scope master arrives
    ...(f.crop ? ['-vf', 'pad=1920:1080:0:(oh-ih)/2:black'] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '30',
    '-g', '120', '-keyint_min', '120', '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '64k', '-ac', '2',
    '-movflags', '+faststart', master,
  ]);
  rmSync(out, { recursive: true, force: true });
  run(process.execPath, [
    join(ROOT, 'bin', 'astro-media.mjs'), master,
    '--out', out, '--base', `/media/${f.id}`, '--poster', '2',
    ...(f.crop ? ['--crop', f.crop] : []),
  ]);
  rmSync(master, { force: true });
}
rmSync(MASTERS, { recursive: true, force: true });
