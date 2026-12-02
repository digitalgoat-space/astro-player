import { useEffect, type RefObject } from 'react';

/*
 * The mini dock's scanlines, with a no-signal shimmer (MiniDock). Moving lines this fine (≈ 3px period)
 * with CSS resamples them every frame and they shake in place, so here they never move: each pixel row
 * of the dock keeps its line, and only its brightness changes — soft brighter bands rolling down, a
 * faint hum drifting up, and every line flickering on its own. Lines run along x only, so the canvas is
 * one device pixel wide and as tall as the dock in device pixels, stretched across by CSS
 * (MiniDock.css, `.astro-mini-dock-lines`): one column of pixels per frame.
 *
 * Colour and base alphas are tokens (`--rgb-glow`, `--dock-scan-hi` / `--dock-scan-lo`); the line
 * period is the CSS one (`--dock-scan` × `--du`), resolved by the browser into the canvas's
 * `scroll-margin-top`. Runs only while the dock is on screen; under reduced motion the lines stand still.
 */

/** Bars of brighter lines rolling down: height and travel time, as fractions of the dock / seconds */
const BANDS = [
  { height: 0.36, period: 15, gain: 0.18 },
  { height: 0.1, period: 8, gain: 0.12 },
] as const;
/** Faint hum stripes drifting up the screen */
const HUM = { wavelength: 0.16, period: 10, gain: 0.05 };
/** Each line's own flicker: a new level about `rate` times a second, eased in */
const TWINKLE = { rate: 1.7, gain: 0.1 };

/** 0…1, stable per (a, b) */
function hash(a: number, b: number) {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function useDockLines(canvasRef: RefObject<HTMLCanvasElement | null>) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let rows = 0;
    let image: ImageData | null = null;
    let base = new Float32Array(0); // each row's alpha at rest
    let line = new Int32Array(0); // each row's scanline
    let raf = 0;
    let onScreen = true;

    const measure = () => {
      const style = getComputedStyle(canvas);
      const dpr = window.devicePixelRatio || 1;
      rows = Math.max(1, Math.round(canvas.clientHeight * dpr));
      const period = Math.max(2, (parseFloat(style.scrollMarginTop) || 3) * dpr);
      const hi = parseFloat(style.getPropertyValue('--dock-scan-hi')) || 0;
      const lo = parseFloat(style.getPropertyValue('--dock-scan-lo')) || 0;
      const [r, g, b] = style.getPropertyValue('--rgb-glow').trim().split(/\s+/).map(Number);

      canvas.width = 1;
      canvas.height = rows;
      image = ctx.createImageData(1, rows);
      base = new Float32Array(rows);
      line = new Int32Array(rows);
      // The lit half of each period, as coverage of each pixel row (anti-aliased like the CSS gradient)
      const lit = (x: number) => Math.floor(x / period) * (period / 2) + Math.min(x % period, period / 2);
      for (let y = 0; y < rows; y++) {
        base[y] = lo + (hi - lo) * (lit(y + 1) - lit(y));
        line[y] = Math.floor((y + 0.5) / period);
        image.data[y * 4] = r;
        image.data[y * 4 + 1] = g;
        image.data[y * 4 + 2] = b;
      }
    };

    const draw = (t: number, moving: boolean) => {
      if (!image) return;
      const data = image.data;
      const centres = BANDS.map((band) => ((t / band.period) % 1) * (1 + band.height) - band.height / 2);
      for (let y = 0; y < rows; y++) {
        let gain = 1;
        if (moving) {
          const v = y / rows;
          for (let i = 0; i < BANDS.length; i++) {
            const d = (v - centres[i]) / (BANDS[i].height / 2);
            if (d > -1 && d < 1) gain += BANDS[i].gain * (0.5 + 0.5 * Math.cos(Math.PI * d));
          }
          gain += HUM.gain * (0.5 + 0.5 * Math.sin(2 * Math.PI * (v / HUM.wavelength + t / HUM.period)));
          const n = line[y];
          const u = t * TWINKLE.rate + hash(n, 7) * 10;
          const k = Math.floor(u);
          let f = u - k;
          f = f * f * (3 - 2 * f);
          const level = hash(n, k) + (hash(n, k + 1) - hash(n, k)) * f;
          gain *= 1 + TWINKLE.gain * (level * 2 - 1);
        }
        data[y * 4 + 3] = Math.min(255, base[y] * gain * 255);
      }
      ctx.putImageData(image, 0, 0);
    };

    const frame = (ms: number) => {
      draw(ms / 1000, true);
      raf = requestAnimationFrame(frame);
    };

    const run = () => {
      cancelAnimationFrame(raf);
      if (still.matches || !onScreen) draw(performance.now() / 1000, !still.matches);
      else raf = requestAnimationFrame(frame);
    };

    measure();
    run();

    const resize = new ResizeObserver(() => {
      measure();
      draw(performance.now() / 1000, !still.matches);
    });
    resize.observe(canvas);
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      run();
    });
    visibility.observe(canvas);
    still.addEventListener('change', run);

    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      visibility.disconnect();
      still.removeEventListener('change', run);
    };
  }, [canvasRef]);
}
