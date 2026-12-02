#!/usr/bin/env node
/**
 * The example's video (npm run dev / build:example): one minute of "Tears of Steel" by the Blender
 * Foundation, CC BY 3.0 — (CC) Blender Foundation | mango.blender.org. The excerpt is read straight
 * from the Foundation's server (ffmpeg seeks the remote 720p file with range requests, so only that
 * minute is fetched, ≈ 30 MB), turned into ASTRO's HLS ladder by bin/astro-media.mjs, and kept only in
 * the git-ignored tests/fixtures/example (the example's public dir: served at /media/demo). The film's
 * official subtitles are cut to the same minute. Nothing of it is committed; the example page credits
 * the film and marks it as an excerpt, as the license asks.
 *
 * Requires ffmpeg + ffprobe on PATH (with https). `--force` rebuilds.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'tests', 'fixtures', 'example', 'media', 'demo');
const WORK = join(ROOT, 'tests', 'fixtures', 'masters-demo');
const force = process.argv.includes('--force');

const BASE = 'https://download.blender.org/demo/movies/ToS';
const FILM = `${BASE}/tears_of_steel_720p.mov`;
// The excerpt: the film's opening, 0:09.5–1:09.5 — the launch, Thom and Celia on the bridge,
// "40 years later", the lab, and the title card (the logo texts before it are left out)
const START = 9.5;
const LENGTH = 60;
const POSTER_AT = 17.5; // seconds into the excerpt: Thom and Celia on the bridge
const FADE = 0.5; // soft edges at the cuts
// Official subtitles of the film (SubRip), cut to the excerpt and converted to WebVTT
const SUBTITLES = [
  { file: 'TOS-en.srt', out: 'subtitles-en.vtt' },
  { file: 'TOS-es.srt', out: 'subtitles-es.vtt' },
];

// Each part is checked on its own, so a run that failed half-way (e.g. on the subtitles) resumes there
const haveVideo = !force && existsSync(join(OUT, 'hls', 'master.m3u8'));
const haveSubtitles = !force && SUBTITLES.every((s) => existsSync(join(OUT, s.out)));
if (haveVideo && haveSubtitles) process.exit(0);

/** Fetch with a few retries: the Foundation's server sometimes drops a connection. */
async function fetchText(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (i >= tries) throw new Error(`demo-media: ${url} failed: ${err.message}`);
      console.log(`Demo media: ${url} failed (${err.message}), retrying…`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

const toSeconds = (t) => {
  const [h, m, s] = t.replace(',', '.').split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
};
const toStamp = (sec) => {
  const ms = Math.round(sec * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};

/** SubRip → WebVTT, keeping the cues inside the excerpt, shifted to start at 0. */
function excerptVtt(srt) {
  const cues = srt
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n');
      const at = lines.findIndex((l) => l.includes('-->'));
      if (at < 0) return null;
      const [from, to] = lines[at].split('-->').map((s) => toSeconds(s.trim()));
      return { from: from - START, to: to - START, text: lines.slice(at + 1).join('\n') };
    })
    .filter((c) => c && c.to > 0 && c.from < LENGTH)
    .map((c) => `${toStamp(Math.max(0, c.from))} --> ${toStamp(Math.min(LENGTH, c.to))}\n${c.text}`);
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

if (!haveVideo) {
  mkdirSync(WORK, { recursive: true });
  const master = join(WORK, 'tears-of-steel.mp4');
  console.log('Demo media: fetching one minute of Tears of Steel (CC BY 3.0 Blender Foundation)…');
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-ss', String(START), '-i', FILM, '-t', String(LENGTH),
    '-vf', `fade=t=in:d=${FADE},fade=t=out:st=${LENGTH - FADE}:d=${FADE}`,
    '-af', `afade=t=in:d=${FADE},afade=t=out:st=${LENGTH - FADE}:d=${FADE}`,
    // A keyframe every 4 s (24 fps), as astro-media expects of a master (its segments end on them)
    '-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-g', '96', '-keyint_min', '96', '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    '-movflags', '+faststart', master,
  ], { stdio: 'inherit', cwd: ROOT });
  rmSync(OUT, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [join(ROOT, 'bin', 'astro-media.mjs'), master, '--out', OUT, '--base', '/media/demo', '--poster', String(POSTER_AT)],
    { stdio: 'inherit', cwd: ROOT },
  );
  rmSync(WORK, { recursive: true, force: true });
}

for (const s of SUBTITLES) {
  if (!force && existsSync(join(OUT, s.out))) continue;
  writeFileSync(join(OUT, s.out), excerptVtt(await fetchText(`${BASE}/subtitles/${s.file}`)));
}
