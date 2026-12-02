import react from '@vitejs/plugin-react';
import { copyFileSync, mkdirSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import dts from 'vite-plugin-dts';

/* The library build: one ES module (dist/index.js) with its types, and one stylesheet (dist/style.css).
   React, React DOM and Video.js are peer dependencies — the host's own copies are used. */

/** dist/fonts.css: the @fontsource imports as they are; the host's bundler resolves them (a dependency). */
function copyFonts(): Plugin {
  return {
    name: 'astro-fonts-css',
    apply: 'build',
    closeBundle() {
      mkdirSync('dist', { recursive: true });
      copyFileSync('src/styles/fonts.css', 'dist/fonts.css');
    },
  };
}

const external = (id: string) =>
  ['react', 'react-dom', '@videojs/react'].some((dep) => id === dep || id.startsWith(`${dep}/`));

export default defineConfig({
  plugins: [
    react(),
    dts({ tsconfigPath: './tsconfig.json', include: ['src'] }),
    copyFonts(),
  ],
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'index',
      cssFileName: 'style',
    },
    cssCodeSplit: false,
    sourcemap: true,
    // Modern engines only: the player needs popover, anchor positioning fallbacks, container queries
    target: 'es2022',
    rollupOptions: {
      external,
      // The player is all hooks: mark it a client component for React Server Components hosts (Next.js
      // App Router). Other bundlers read the line as a plain string and ignore it.
      output: { banner: "'use client';" },
    },
  },
});
