# astro-player

https://github.com/user-attachments/assets/72e0bbd1-9049-4905-9de5-1da56b28803e

<p align="left">
  <a href="https://www.npmjs.com/package/astro-player"><img src="https://img.shields.io/npm/v/astro-player?color=5CE1FF&labelColor=0B1218" alt="npm version"></a>
  <a href="https://github.com/digitalgoat-space/astro-player/actions/workflows/ci.yml"><img src="https://github.com/digitalgoat-space/astro-player/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5CE1FF?labelColor=0B1218" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Video.js-v10-5CE1FF?labelColor=0B1218" alt="Video.js v10">
  <img src="https://img.shields.io/badge/React-19-5CE1FF?labelColor=0B1218" alt="React 19">
</p>

**ASTRO** is a cinematic video player for React: a [Video.js v10](https://videojs.org) skin with a
sci-fi *Visor HUD*, **Time Warp** (10 s forward or back, played at 10× instead of jumping), a
floating mini player and six colour themes.

- **Visor HUD.** Controls sit on curved 3D planes: arc-framed side rails, a chapter title overhead, a
  glass play orb and a tilted, ticked seek bar with storyboard previews.
- **Time Warp.** → plays the next 10 s at 10× and lands without a loading pause. ← plays the last 10 s
  *backwards*, from frames the player has already shown (Reverse Warp). Press again to stack another 10 s.
- **Freeze Field.** Pausing freezes the frame under a frost field with a frame-accurate T-LOCK counter.
- **Mini player.** Press `I` (or the rail button) and the player flies into a draggable corner
  window that keeps playing. It goes fullscreen from there.
- **Panels.** Quality (real HLS renditions), speed, subtitles with a draggable plate, a full transcript,
  display (brightness / contrast / fit or fill), loop, sleep timer, audio processing and colour themes.
- **Fluid layout.** The player follows its *own* size (container queries): desktop visor, tablet
  dock, portrait and landscape phone layouts.
- **Accessible.** Labelled controls, live announcements, full keyboard use, and every animation honours
  `prefers-reduced-motion`.

## Install

```sh
npm install astro-player @videojs/react@~10.3.0 react react-dom
```

React 19 and Video.js `@videojs/react` 10.3 are peer dependencies.

## Quick start

```tsx
import { AstroPlayer } from 'astro-player';
import 'astro-player/style.css';
import 'astro-player/fonts.css'; // optional: ASTRO's own typefaces

export function Trailer() {
  return <AstroPlayer media={{ id: 'intro', src: '/media/intro.mp4' }} />;
}
```

That is all the player needs: an `id` and a `src`. Paths are URLs your app serves; with Vite or
Next.js, files in `public/` are served from `/`, so `public/media/intro.mp4` is `/media/intro.mp4`.

Each other field of `media` turns on a feature (see [Media config](#media-config)). An HLS video
prepared with [`astro-media`](#preparing-media-astro-media), with every extra:

```tsx
export function Trailer() {
  return (
    <AstroPlayer
      media={{
        id: 'intro',
        title: 'Intro',
        src: '/media/intro/hls/master.m3u8',
        poster: '/media/intro/poster.webp',
        storyboard: '/media/intro/storyboard.vtt',
        chapters: '/media/intro/chapters.vtt',
        subtitles: [{ src: '/media/intro/subtitles-en.vtt', srcLang: 'en', label: 'English' }],
      }}
    />
  );
}
```

By default the player is a 16:9 box as wide as its parent. Pass a `className` to give it any other
size; the player fills that box.

**Next.js (App Router) and other React Server Components setups.** The package is marked
`'use client'`, so you can render `<AstroPlayer>` from a server component. Import the two stylesheets
in your root layout.

## Switching videos

The player shows one video. To switch between videos, keep your own list and your own picker, and
pass the chosen video as `media`. A new `src` remounts the player at 00:00. Set `autoPlay` so the
new video starts on its own.

```tsx
import { useState } from 'react';
import { AstroPlayer, type AstroMediaConfig } from 'astro-player';

const VIDEOS: AstroMediaConfig[] = [
  { id: 'one', title: 'Episode One', src: '/media/one/hls/master.m3u8' },
  { id: 'two', title: 'Episode Two', src: '/media/two/hls/master.m3u8' },
];

export function Episodes() {
  const [video, setVideo] = useState(VIDEOS[0]);
  const [picked, setPicked] = useState(false);
  return (
    <>
      <AstroPlayer media={video} autoPlay={picked} />
      <nav aria-label="Episodes">
        {VIDEOS.map((v) => (
          <button key={v.id} type="button" onClick={() => (setVideo(v), setPicked(true))}>
            {v.title}
          </button>
        ))}
      </nav>
    </>
  );
}
```

At the end of a video, the end screen offers Replay.

## Preparing media: `astro-media`

The package ships a CLI that turns one master file into everything the player can use. It needs
`ffmpeg` and `ffprobe` on your `PATH`.

```sh
npx astro-media masters/intro.mp4 --out public/media/intro --poster 12
```

| Output | Used for |
|---|---|
| `hls/master.m3u8` + `1080p` / `720p` / `480p` / `360p` (fMP4) | playback and the quality panel |
| `hls/audio.mp4` | one audio rendition shared by every rung |
| `storyboard.vtt` + `storyboard/sheet-NN.webp` | timeline previews |
| `poster.webp` / `poster.jpg` | the poster and the Up Next card |

When it finishes, the CLI prints a ready-made `AstroMediaConfig` for the video. Chapters and subtitles
are WebVTT files that you write yourself.

- `--out <dir>`: the output folder.
- `--base <url>`: the URL that folder is served at. By default it is the part of the path after
  `public/`.
- `--crop auto|W:H:X:Y`: for a master with black bars burnt into the frame. It also prints the
  `aspect` to set on the video.

## Media config

Only `id` and `src` are required. Each other field turns on a feature, and the player hides what a
video doesn't provide.

| Field | Type | Effect |
|---|---|---|
| `id` | `string` | Unique key of the video |
| `src` | `string` | HLS playlist (`.m3u8`) or a progressive file (`.mp4`, `.webm`) |
| `title` | `string` | Top HUD (without chapters), mini player. Defaults to the file name |
| `poster`, `posterFallback` | `string` | Poster; WebP with a JPEG fallback |
| `storyboard` | `string` | Thumbnail VTT → timeline preview |
| `chapters` | `string` | Chapters VTT → chapter titles and timeline segments |
| `subtitles` | `{ src, srcLang, label }[]` | Subtitle tracks (the first starts on) + transcript. None: CC and transcript hide |
| `duration` | `number` | Seconds, shown before metadata loads |
| `lite`, `posterTime` | `string`, `number` | Low-bitrate file previewed on the Up Next card, from `posterTime` |
| `fps` | `number` | Frame rate for the Freeze Field counter (detected when absent) |
| `aspect` | `number` | Picture aspect when it isn't 16:9 (portrait layouts centre by it) |

**HLS with fMP4 segments** (what `astro-media` produces) gets everything. **A progressive file** plays
too, with fewer features: there is no quality panel, and Reverse Warp uses only the frames already
shown. A cross-origin progressive file needs CORS headers and `crossOrigin="anonymous"` before Reverse
Warp and the ambient glow can read its frames.

## `<AstroPlayer>` props

| Prop | Default | |
|---|---|---|
| `media` | — | The video (required). A new `src` remounts the player |
| `autoPlay` | `false` | Start once loaded |
| `className` | — | Extra class on the player's box (`.astro-player`) |
| `defaultTheme` | `'electric'` | `electric`, `violet`, `emerald`, `solar`, `crimson`, `aurora` (`THEMES`) |
| `onThemeChange` | — | The viewer picked a theme in Settings |
| `storageKey` | `'astro'` | Prefix of the saved settings (`astro.theme`); `null` saves nothing |
| `temporal` | `TEMPORAL` | Time Warp tuning: `warpSpan`, `warpRate`, `reverseFps`, `reverseHistory`, `reverseMaxHeight`, `fallbackFps` |
| `playbackRates` | `[0.5 … 2]` | Speeds in the speed panel |
| `crossOrigin` | — | CORS mode of the media request |
| `onPlayingChange` | — | Playing / stopped (a Reverse Warp counts as playing) |

## Keyboard

| Key | Action |
|---|---|
| `Space` / `K` | Play / pause |
| `→` / `L` | Time Warp +10 s |
| `←` / `J` | Reverse Warp −10 s |
| `↑` / `↓` | Volume |
| `M` | Mute |
| `F` | Fullscreen |
| `I` | Mini player |
| `C` | Subtitles |
| `0`–`9`, `Home`, `End` | Jump to 0–90 %, the start, the end |
| `<` / `>` | Speed down / up |
| `Esc` | Close the transcript / dock the mini player |

## Styling and isolation

- **Your page stays untouched.** Every class is `astro-*`. Tokens (CSS custom properties) are
  declared on the player's own roots, not `:root`. The base reset applies only inside the player.
- **Theming.** Override any token on `.astro-player`, for example
  `--ratio-player: 4 / 3`. The colour themes swap only the accent tokens.
- **Sizing is in `rem`.** The HUD is drawn for a 16px root font size; a page that changes
  `html { font-size }` scales the HUD with it.
- **Fonts.** Chakra Petch, Michroma and Space Grotesk (latin subsets) come from `astro-player/fonts.css`.
  Leave it out and set `--font-display`, `--font-title` and `--font-label` to use your own.

## Browser support

The player targets current evergreen browsers (Chrome / Edge, Safari, Firefox). It uses popovers,
container queries and CSS anchor positioning, and falls back where an engine lacks them. Reverse Warp
needs `requestVideoFrameCallback` and `OffscreenCanvas`. It fills gaps in its frame history with
WebCodecs (`VideoDecoder`); without these it does a plain 10 s skip back.

## Known limits

- When you pick a quality, the player clears Video.js' forward buffer so the new rendition starts
  sooner. This reaches into the HLS engine's internals (`@videojs/spf`), which is why the peer
  dependency is pinned to `~10.3.0`. Re-check it before raising that range.
- The HLS engine keeps 30 s ahead and two segments behind, and `<HlsVideo>` doesn't expose that
  setting.

## Development

```sh
npm install
npm run dev          # example page at http://localhost:5174 (fetches and builds its demo film first)
npm test             # Vitest unit tests (Reverse Warp)
npm run typecheck
npm run build        # dist/: index.js, types, style.css, fonts.css
```

No media is committed; all of it is built through `astro-media` into `tests/fixtures/`, and later
runs reuse it. The tests use a synthetic test pattern and a tone (`scripts/test-media.mjs`). The
example plays one minute of [Tears of Steel](https://mango.blender.org) by the Blender Foundation,
licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), with its official subtitles.
`scripts/demo-media.mjs` fetches only that minute (≈ 30 MB) on the first `npm run dev`. Both need
`ffmpeg`.

## License

[MIT](LICENSE). Video.js, React and the typefaces (SIL Open Font License, via `@fontsource`) are
dependencies under their own licenses.
