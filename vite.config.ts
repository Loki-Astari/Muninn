import { defineConfig } from 'vite';

// The browser code lives in src/client and is built into dist/client,
// which the Node server serves as static files.
export default defineConfig({
  root: 'src/client',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
});
