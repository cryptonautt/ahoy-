import { defineConfig } from 'vite';

// The game server runs separately (port 8787). In dev the browser talks to it through this proxy on the page's own origin
// (ws(s)://<page host>/ws), so it works the same on localhost, on another machine and behind Codespaces' per-port URLs.
export default defineConfig({
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:8787',
        ws: true,
        changeOrigin: false,
      },
    },
  },
});
