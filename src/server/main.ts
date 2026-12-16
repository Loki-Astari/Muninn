// Muninn: shows the markdown notes in your MurderSpaces in a web browser.
//
//   npm start      build the browser code, then serve it
//   npm run dev    serve with live rebuilding of the browser code (Vite)

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp, errorHandler } from './app.ts';
import { configFile, loadConfig } from './config.ts';
import { EventHub } from './events.ts';
import { SpaceManager } from './spaces.ts';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dev = process.env.MUNINN_DEV === '1';

async function main(): Promise<void> {
  const config = await loadConfig();
  const port = Number(process.env.PORT) || config.port || 4100;

  const events = new EventHub();
  const spaces = new SpaceManager(events);
  await spaces.load();
  const app = createApp(spaces, events);

  if (dev) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      configFile: path.join(projectDir, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const clientDir = path.join(projectDir, 'dist/client');
    app.use((_req, res, next) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: https: http:; style-src 'self' 'unsafe-inline'; script-src 'self'",
      );
      next();
    });
    app.use(express.static(clientDir, { index: 'index.html' }));
    // Every page (/, /s/<space>/<path>) is the same single page app.
    app.get('/{*any}', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));
  }
  app.use(errorHandler);

  const server = app.listen(port, '127.0.0.1', () => {
    console.log(`Muninn is flying at http://localhost:${port}/`);
    console.log(`MurderSpaces are listed in ${configFile}`);
  });
  server.on('error', (err) => {
    console.error(`Cannot start Muninn: ${err.message}`);
    process.exit(1);
  });
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
