// Builds the interface (ui/) into dist/ui, which the server serves and the exe embeds.
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  root: 'ui',
  base: '/',
  plugins: [preact()],
  build: {
    outDir: '../dist/ui',
    emptyOutDir: true,
    assetsInlineLimit: 0, // fonts stay separate files; nothing is fetched from the internet
    target: 'es2022',
    sourcemap: false,
  },
});
