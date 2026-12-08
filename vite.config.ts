import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths allow the production bundle to load cleanly both over
  // HTTP and from local file:// URLs inside the Electron desktop wrapper.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
