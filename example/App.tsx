import { AstroPlayer, type AstroMediaConfig } from 'astro-player';
import chapters from './media/demo-chapters.vtt?url';

/**
 * One minute of "Tears of Steel" (Blender Foundation, CC BY 3.0: its opening, 0:09.5–1:09.5) with its official
 * subtitles. scripts/demo-media.mjs fetches the excerpt and builds it with the package's own CLI
 * (`npx astro-media <master> --out <dir>` prints the entry below); the chapters are this example's own.
 */
const VIDEO: AstroMediaConfig = {
  id: 'tears-of-steel',
  title: 'Tears of Steel',
  src: '/media/demo/hls/master.m3u8',
  poster: '/media/demo/poster.webp',
  posterFallback: '/media/demo/poster.jpg',
  posterTime: 17.5,
  duration: 60,
  fps: 24,
  aspect: 1280 / 534, // a 2.4 : 1 picture
  lite: '/media/demo/hls/360p.mp4',
  storyboard: '/media/demo/storyboard.vtt',
  chapters,
  subtitles: [
    { src: '/media/demo/subtitles-en.vtt', srcLang: 'en', label: 'English' },
    { src: '/media/demo/subtitles-es.vtt', srcLang: 'es', label: 'Español' },
  ],
};

export function App() {
  return (
    <main className="example">
      <AstroPlayer media={VIDEO} className="example-player" />
      <p className="example-credit">
        Excerpt from <a href="https://mango.blender.org">Tears of Steel</a> — (CC) Blender Foundation |
        mango.blender.org · <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>
      </p>
    </main>
  );
}
