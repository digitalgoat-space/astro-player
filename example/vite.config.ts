import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/* The example page, built against the package's source: `astro-player` resolves to src/, as an app
   resolves the published package to dist/. The media is the generated demo video
   (npm run media:demo → tests/fixtures/example/media/demo), served at /media/demo/. */
const src = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../tests/fixtures/example', import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^astro-player$/, replacement: src('index.ts') },
      // The source imports its CSS module by module; the built package ships it as one file
      { find: /^astro-player\/style\.css$/, replacement: src('styles/base.css') },
      { find: /^astro-player\/fonts\.css$/, replacement: src('styles/fonts.css') },
    ],
  },
  build: { outDir: fileURLToPath(new URL('../dist-example', import.meta.url)), emptyOutDir: true },
  server: { port: 5174 },
  preview: { port: 4174 },
});
