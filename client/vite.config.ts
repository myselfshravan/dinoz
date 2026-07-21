import { defineConfig } from 'vite';

// The browser client. Vite is used only as the dev/bundle server for the
// renderer + input layer; it contains no game logic.
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      // Static files served directly; the WS endpoint lives on the server.
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
