import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  base: './',
  // Every chunk above 500 kB is a third-party library loaded only when needed: the wallet connection modal and
  // web-sdk (on connect), three.js (on the rail view). The pages a visitor lands on load none of them.
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
  server: { port: 5173 },
});
