#!/usr/bin/env node
/**
 * astro-media — builds every video-derived asset an ASTRO video needs from one master file.
 *
 *   npx astro-media <master> [--out <dir>] [--base <url>] [--poster <seconds>] [--crop auto|W:H:X:Y]
 *   npx astro-media masters/intro.mp4 --out public/media/intro --poster 12
 *
 * --out     output folder (default: media/<master file name>)
 * --base    URL the output folder is served at (default: the part of --out after "public/", else
 *           "/<folder name>"). The storyboard's image URLs are written against it: Video.js resolves
 *           them against the page, not the VTT, so they are root-relative.
 * --poster  poster frame time in seconds (default: the middle)
 * --crop    for a master with black bars burnt into a 16:9 frame (a scope film). Every output gets the
 *           picture's real shape, so Fit / Fill frame the picture rather than the bars; the top rung is
 *           then re-encoded. `auto` takes ffmpeg cropdetect's most common box. Rungs are named and
 *           sized by their 16:9-equivalent size (1920 × 720 is "1080p", 1280 × 480 "720p"), and the
 *           storyboard stays 16:9 (letterboxed). Pass the printed aspect as the video's `aspect`.
 *
 * Master: any video ffmpeg reads. H.264 is copied as the top rung (exact frames); anything else is
 * encoded to H.264 first. Audio (optional) is copied when AAC, else encoded to AAC-LC.
 * Requires ffmpeg + ffprobe on PATH.
 *
 * Outputs
 *   hls/master.m3u8             HLS multivariant playlist (fMP4, read by Video.js HlsVideo + its quality feature)
 *   hls/<top>.mp4 + .m3u8       the master's own H.264 stream, remuxed without re-encoding where possible
 *   hls/720p … 360p             re-encodes on the master's keyframes, so segments align across renditions
 *   hls/audio.mp4 + .m3u8       the master's audio as its own rendition (one copy for every video rung)
 *   storyboard/sheet-NN.webp    sprite sheets, 10 × 6 tiles of 256 × 144, one tile every 2 s
 *   storyboard.vtt              WebVTT storyboard ("#xywh=" fragments) read by Video.js thumbnails
 *   poster.webp / poster.jpg    poster frame
 *
 * Each rendition is one fragmented MP4 addressed by byte ranges (single_file), so a browser can also play
 * it as a plain progressive file: the 360p one serves as the Up Next card preview (`lite`).
 * Chapters and subtitles are authored WebVTT, not generated here. The end prints the video's config.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const posterFlag = args.indexOf('--poster');
const POSTER_TIME = posterFlag >= 0 ? Number(args.splice(posterFlag, 2)[1]) : null;
const cropFlag = args.indexOf('--crop');
const CROP_ARG = cropFlag >= 0 ? args.splice(cropFlag, 2)[1] : null;
const outFlag = args.indexOf('--out');
const OUT_ARG = outFlag >= 0 ? args.splice(outFlag, 2)[1] : null;
const baseFlag = args.indexOf('--base');
const BASE_ARG = baseFlag >= 0 ? args.splice(baseFlag, 2)[1] : null;
const [masterArg] = args;
if (
  !masterArg || args.length > 1 || masterArg.startsWith('--') ||
  (POSTER_TIME !== null && !Number.isFinite(POSTER_TIME)) ||
  (CROP_ARG !== null && !/^(auto|\d+:\d+:\d+:\d+)$/.test(CROP_ARG))
) {
  console.error('Usage: astro-media <master> [--out <dir>] [--base <url>] [--poster <seconds>] [--crop auto|W:H:X:Y]');
  process.exit(1);
}

const MASTER = resolve(masterArg);
const slug = basename(MASTER, extname(MASTER)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'video';
const OUT = resolve(OUT_ARG ?? join('media', slug));
/** URL of OUT. Video.js resolves storyboard image URLs against the page, not the VTT, so they are root-relative. */
const URL_BASE = (() => {
  if (BASE_ARG) return BASE_ARG.replace(/\/+$/, '');
  const parts = relative(process.cwd(), OUT).split(sep);
  const pub = parts.indexOf('public');
  return '/' + (pub >= 0 ? parts.slice(pub + 1) : [basename(OUT)]).join('/');
})();
const HLS = join(OUT, 'hls');
const SHEETS = join(OUT, 'storyboard');

// Storyboard geometry: one tile every INTERVAL seconds.
const INTERVAL = 2;
const TILE_W = 256;
const TILE_H = 144;
const COLS = 10;
const ROWS = 6;
const PER_SHEET = COLS * ROWS;

/** Segments end on the first keyframe past this, i.e. on every master keyframe (4–5 s apart in the library). */
const SEGMENT_SECONDS = 2;

/** Re-encoded rungs below the master. */
const RUNGS = [
  { name: '720p', height: 720, bitrate: '1000k', maxrate: '1500k', bufsize: '2000k' },
  { name: '480p', height: 480, bitrate: '550k', maxrate: '800k', bufsize: '1100k' },
  { name: '360p', height: 360, bitrate: '330k', maxrate: '500k', bufsize: '700k' },
];

const ff = (ffArgs) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...ffArgs], { stdio: 'inherit' });

function probe(file) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,width,height,profile,level,avg_frame_rate,bit_rate,channels:format=duration',
    '-of', 'json', file,
  ]).toString();
  const json = JSON.parse(out);
  const v = json.streams.find((s) => s.codec_type === 'video');
  const a = json.streams.find((s) => s.codec_type === 'audio');
  // avg_frame_rate, not r_frame_rate: some masters report a 120 fps time base for 23.976 fps video.
  const [num, den] = v.avg_frame_rate.split('/').map(Number);
  return {
    codec: v.codec_name, width: v.width, height: v.height, profile: v.profile, level: v.level, fps: num / den, bitrate: Number(v.bit_rate) || 4_000_000,
    duration: Number(json.format.duration),
    audio: a ? { codec: a.codec_name, channels: a.channels ?? 2 } : null,
  };
}

/** RFC 6381 codec string for an H.264 stream (avc1.PPCCLL). */
function avcCodec({ profile, level }) {
  const idc = { Baseline: '42', 'Constrained Baseline': '42', Main: '4d', High: '64' }[profile] ?? '64';
  const constraints = idc === '42' ? 'e0' : '00';
  return `avc1.${idc}${constraints}${level.toString(16).padStart(2, '0')}`;
}

function vttTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(r, 3)}`;
}

/** Short side of the smallest 16:9 frame holding the picture: what a rung is named and sized by. */
const equivalentHeight = (w, h) => Math.round(Math.max(h, (w * 9) / 16));

/** Black-bar box of the master: cropdetect over one frame a second of the whole video. With reset 0 it
 *  keeps widening its box to every frame seen, so its last answer holds all of them; a dark frame alone
 *  reads its own dark edge as bar. */
function detectCrop(file, fps) {
  // cropdetect reports on stderr
  const out = spawnSync('ffmpeg', [
    '-hide_banner', '-i', file, '-map', '0:v:0',
    '-vf', `select='not(mod(n\\,${Math.max(1, Math.round(fps))}))',cropdetect=24:2:0`,
    '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stderr;
  return [...out.matchAll(/crop=(\d+:\d+:\d+:\d+)/g)].at(-1)?.[1] ?? null;
}

const hlsArgs = (name) => [
  '-f', 'hls',
  '-hls_time', String(SEGMENT_SECONDS),
  '-hls_playlist_type', 'vod',
  '-hls_segment_type', 'fmp4',
  '-hls_flags', 'single_file',
  '-hls_segment_filename', join(HLS, `${name}.mp4`),
  join(HLS, `${name}.m3u8`),
];

// A rebuild starts clean: no rungs or sheets left over from an earlier ladder.
rmSync(HLS, { recursive: true, force: true });
rmSync(SHEETS, { recursive: true, force: true });
mkdirSync(HLS, { recursive: true });
mkdirSync(SHEETS, { recursive: true });

const master = probe(MASTER);
const { duration } = master;

// The picture: the whole frame, or the --crop box (a box covering the whole frame is no crop).
const cropBox = CROP_ARG === 'auto' ? detectCrop(MASTER, master.fps) : CROP_ARG;
const [picW, picH] = cropBox ? cropBox.split(':').map(Number) : [master.width, master.height];
const crop = cropBox && (picW !== master.width || picH !== master.height) ? `crop=${cropBox},` : '';
const picture = crop ? { width: picW, height: picH } : { width: master.width, height: master.height };
const pictureSize = equivalentHeight(picture.width, picture.height);
/** Wider than 16:9: rungs are sized by width, so each keeps its 16:9-equivalent class. */
const wide = picture.width * 9 > picture.height * 16;
const top = `${pictureSize}p`;
/** The top rung is a stream copy only for an uncropped H.264 master; anything else is encoded. */
const encodeTop = !!crop || master.codec !== 'h264';

// 1. HLS ladder ----------------------------------------------------------------
if (encodeTop) {
  console.log(`Encoding ${top} (${picture.width}×${picture.height}${crop ? ', cropped' : `, from ${master.codec}`})…`);
  ff([
    '-i', MASTER, '-map', '0:v:0',
    ...(crop ? ['-vf', crop.slice(0, -1)] : []),
    '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    // The master's own bitrate (black bars cost it next to nothing), so the rung stays its size
    '-b:v', String(master.bitrate), '-maxrate', String(Math.round(master.bitrate * 1.5)), '-bufsize', String(master.bitrate * 2),
    '-fps_mode', 'passthrough', '-force_key_frames', 'source', '-sc_threshold', '0',
    ...hlsArgs(top),
  ]);
} else {
  console.log(`Remuxing ${top} (stream copy)…`);
  ff(['-i', MASTER, '-map', '0:v:0', '-c:v', 'copy', ...hlsArgs(top)]);
}

const even = (n) => Math.round(n / 2) * 2;
const rungs = RUNGS.filter((r) => r.height < pictureSize);
for (const rung of rungs) {
  console.log(`Encoding ${rung.name}…`);
  ff([
    '-i', MASTER, '-map', '0:v:0',
    '-vf', `${crop}scale=${wide ? `${even((rung.height * 16) / 9)}:-2` : `-2:${rung.height}`}:flags=lanczos`,
    '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-b:v', rung.bitrate, '-maxrate', rung.maxrate, '-bufsize', rung.bufsize,
    '-fps_mode', 'passthrough', // keep the master's frame timing (no duplicated frames from a coarse time base)
    '-force_key_frames', 'source', '-sc_threshold', '0', '-bf', '0', // no B-frame delay: every rung starts at t = 0
    ...hlsArgs(rung.name),
  ]);
}

let audio = null;
if (master.audio) {
  console.log('Packaging audio…');
  // AAC is copied; anything else is encoded to AAC-LC (what every MSE engine plays).
  const codec = master.audio.codec === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2'];
  ff(['-i', MASTER, '-map', '0:a:0', ...codec, ...hlsArgs('audio')]);
  audio = {
    channels: master.audio.channels,
    average: Math.round((statSync(join(HLS, 'audio.mp4')).size * 8) / duration),
  };
}

const variants = [top, ...rungs.map((r) => r.name)].map((name) => {
  const info = name === top && !encodeTop ? master : probe(join(HLS, `${name}.mp4`));
  const average = Math.round((statSync(join(HLS, `${name}.mp4`)).size * 8) / duration) + (audio?.average ?? 0);
  return { name, info, average, peak: Math.round(average * 1.6) };
});

let multivariant = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n\n';
if (audio) {
  multivariant +=
    `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Default",LANGUAGE="und",DEFAULT=YES,AUTOSELECT=YES,` +
    `CHANNELS="${audio.channels}",URI="audio.m3u8"\n`;
}
for (const v of variants) {
  multivariant +=
    `#EXT-X-STREAM-INF:BANDWIDTH=${v.peak},AVERAGE-BANDWIDTH=${v.average},` +
    `CODECS="${avcCodec(v.info)}${audio ? ',mp4a.40.2' : ''}",RESOLUTION=${v.info.width}x${v.info.height},` +
    `FRAME-RATE=${master.fps.toFixed(3)}${audio ? ',AUDIO="audio"' : ''}\n` +
    `${v.name}.m3u8\n`;
}
writeFileSync(join(HLS, 'master.m3u8'), multivariant);

// 2. Storyboard sprites --------------------------------------------------------
console.log('Generating storyboard…');
ff([
  '-i', MASTER,
  // A cropped picture is letterboxed back into the 16:9 tile: the preview box is 16:9 and covers it.
  '-vf', `fps=1/${INTERVAL},${crop}scale=${TILE_W}:${TILE_H}:flags=lanczos` +
    `${crop ? `:force_original_aspect_ratio=decrease,pad=${TILE_W}:${TILE_H}:-1:-1:black` : ''},tile=${COLS}x${ROWS}`,
  '-c:v', 'libwebp', '-quality', '72',
  join(SHEETS, 'sheet-%02d.webp'),
]);

const tileCount = Math.ceil(duration / INTERVAL);
let storyboard = 'WEBVTT\n\n';
for (let i = 0; i < tileCount; i++) {
  const sheet = Math.floor(i / PER_SHEET) + 1;
  const local = i % PER_SHEET;
  const x = (local % COLS) * TILE_W;
  const y = Math.floor(local / COLS) * TILE_H;
  const start = i * INTERVAL;
  const end = Math.min((i + 1) * INTERVAL, duration);
  storyboard += `${vttTime(start)} --> ${vttTime(end)}\n`;
  storyboard += `${URL_BASE}/storyboard/sheet-${String(sheet).padStart(2, '0')}.webp#xywh=${x},${y},${TILE_W},${TILE_H}\n\n`;
}
writeFileSync(join(OUT, 'storyboard.vtt'), storyboard);

// 3. Poster --------------------------------------------------------------------
const posterAt = POSTER_TIME ?? duration / 2;
console.log(`Extracting poster at ${posterAt} s…`);
const posterCrop = crop ? ['-vf', crop.slice(0, -1)] : [];
ff(['-ss', String(posterAt), '-i', MASTER, '-frames:v', '1', ...posterCrop, '-c:v', 'libwebp', '-quality', '80', join(OUT, 'poster.webp')]);
ff(['-ss', String(posterAt), '-i', MASTER, '-frames:v', '1', ...posterCrop, '-q:v', '4', join(OUT, 'poster.jpg')]);

console.log(`Done: ${OUT}. Duration ${duration.toFixed(3)} s, ${master.fps.toFixed(3)} fps, ${tileCount} storyboard tiles.`);
for (const v of variants) console.log(`  ${v.name}: ${v.info.width}×${v.info.height}, ${(v.average / 1000).toFixed(0)} kb/s average (with audio)`);

// The video's entry for <AstroPlayer media> (add chapters / subtitles if authored)
const lite = rungs.at(-1)?.name ?? top;
const config = {
  id: slug,
  title: basename(MASTER, extname(MASTER)),
  src: `${URL_BASE}/hls/master.m3u8`,
  poster: `${URL_BASE}/poster.webp`,
  posterFallback: `${URL_BASE}/poster.jpg`,
  posterTime: Number(posterAt.toFixed(3)),
  duration: Number(duration.toFixed(3)),
  fps: Number(master.fps.toFixed(3)),
  lite: `${URL_BASE}/hls/${lite}.mp4`,
  storyboard: `${URL_BASE}/storyboard.vtt`,
  ...(crop ? { aspect: Number((picture.width / picture.height).toFixed(4)) } : {}),
};
console.log('\nAstroMediaConfig:\n' + JSON.stringify(config, null, 2));
