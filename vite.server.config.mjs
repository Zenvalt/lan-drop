import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Standalone "start server" window. Built into server-app/dist and packaged
// as a single portable .exe by scripts/build-server-app.mjs.
export default defineConfig({
  root: 'server-app',
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
