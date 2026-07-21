import { defineConfig } from 'vite';

// The browser client. Vite is used only as the dev/bundle server for the
// renderer + input layer; it contains no game logic.
export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: ['dinoz.droidvm.dev'],
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:3100',
        ws: true,
      },
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
