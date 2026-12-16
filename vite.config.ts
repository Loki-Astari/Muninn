import { defineConfig } from 'vite';

// The browser code lives in src/client and is built into dist/client,
// which the Node server serves as static files.
export default defineConfig({
  root: 'src/client',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    // The editor (CodeMirror + vim) is one large chunk, loaded only when a note is first edited,
    // from the local server; it is not worth splitting further.
    chunkSizeWarningLimit: 1000,
  },
});
