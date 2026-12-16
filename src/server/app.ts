// The HTTP API used by the browser, plus the browser code itself.

import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type {
  DirEntry,
  DirView,
  FileView,
  NewNoteRequest,
  NewNoteResult,
  NewSpaceRequest,
  NoteSource,
  Preferences,
  PreviewRequest,
  PreviewResult,
  SaveNoteRequest,
  SaveNoteResult,
  SpacesResponse,
  TaskUpdate,
  TaskUpdateResult,
} from '../shared/types.ts';
import type { EventHub } from './events.ts';
import { readNoteInfo, renderMarkdown } from './markdown.ts';
import { createNote, deleteNote, saveNote } from './notes.ts';
import { loadConfig, updateConfig } from './config.ts';
import { HttpError, MARKDOWN, cleanRelPath, safeResolve } from './paths.ts';
import type { SpaceManager } from './spaces.ts';
import { readSettings } from './settings.ts';
import { updateTaskInFile } from './tasks.ts';
import { buildTree, countNotes } from './tree.ts';

const README = /^(readme|index|_index)\.(md|markdown)$/i;

export function createApp(spaces: SpaceManager, events: EventHub): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(onlyLocalhost);
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/spaces', (_req, res) => {
    const body: SpacesResponse = { spaces: spaces.list(), lastOpened: spaces.lastOpened };
    res.json(body);
  });

  app.post('/api/spaces', async (req, res) => {
    res.status(201).json(await spaces.add((req.body ?? {}) as NewSpaceRequest));
  });

  app.put('/api/last-opened', async (req, res) => {
    await spaces.setLastOpened(String(req.body?.name ?? ''));
    res.status(204).end();
  });

  app.post('/api/spaces/:space/refresh', async (req, res) => {
    res.json(await spaces.refresh(req.params.space));
  });

  app.get('/api/spaces/:space/settings', async (req, res) => {
    res.json(await readSettings(spaces.ready(req.params.space).root));
  });

  app.get('/api/spaces/:space/tree', async (req, res) => {
    res.json(await buildTree(spaces.ready(req.params.space).root));
  });

  app.get('/api/spaces/:space/file', async (req, res) => {
    const space = spaces.ready(req.params.space);
    const rel = cleanRelPath(String(req.query.path ?? ''));
    if (!MARKDOWN.test(rel)) throw new HttpError(400, `Not a markdown file: ${rel}`);
    const abs = await safeResolve(space.root, rel);
    const [src, stat] = await Promise.all([fs.readFile(abs, 'utf8'), fs.stat(abs)]);
    const { html, title } = renderMarkdown(src, { space: space.name, filePath: rel });
    const body: FileView = { path: rel, title, html, mtime: stat.mtimeMs };
    res.json(body);
  });

  // Creates a new note; directories in its path are created too.
  app.post('/api/spaces/:space/notes', async (req, res) => {
    const space = spaces.writable(req.params.space);
    const body = (req.body ?? {}) as Partial<NewNoteRequest>;
    if (typeof body.path !== 'string') throw new HttpError(400, 'Expected { path }');
    const result: NewNoteResult = { path: await createNote(space.root, body.path) };
    res.status(201).json(result);
  });

  // Deletes a note. Directories are never deleted, even when left empty.
  app.delete('/api/spaces/:space/notes', async (req, res) => {
    const space = spaces.writable(req.params.space);
    await deleteNote(space.root, String(req.query.path ?? ''));
    res.status(204).end();
  });

  // Ticks or unticks one task list item in a note.
  app.post('/api/spaces/:space/task', async (req, res) => {
    const space = spaces.writable(req.params.space);
    const body = (req.body ?? {}) as Partial<TaskUpdate>;
    if (!Number.isInteger(body.line) || typeof body.done !== 'boolean' || typeof body.mtime !== 'number') {
      throw new HttpError(400, 'Expected { path, line, done, mtime }');
    }
    const rel = cleanRelPath(String(body.path ?? ''));
    if (!MARKDOWN.test(rel)) throw new HttpError(400, `Not a markdown file: ${rel}`);
    const abs = await safeResolve(space.root, rel);
    const result: TaskUpdateResult = { mtime: await updateTaskInFile(abs, body.line!, body.done, body.mtime) };
    res.json(result);
  });

  // ---- editing

  app.get('/api/preferences', async (_req, res) => {
    const config = await loadConfig();
    const body: Preferences = { vim: config.editor?.vim ?? true };
    res.json(body);
  });

  app.put('/api/preferences', async (req, res) => {
    const body = (req.body ?? {}) as Partial<Preferences>;
    if (typeof body.vim !== 'boolean') throw new HttpError(400, 'Expected { vim: true | false }');
    await updateConfig((c) => {
      c.editor = { ...c.editor, vim: body.vim };
    });
    res.status(204).end();
  });

  // The markdown of a note, for the editor.
  app.get('/api/spaces/:space/source', async (req, res) => {
    const space = spaces.writable(req.params.space);
    const rel = cleanRelPath(String(req.query.path ?? ''));
    if (!MARKDOWN.test(rel)) throw new HttpError(400, `Not a markdown file: ${rel}`);
    const abs = await safeResolve(space.root, rel);
    const [content, stat] = await Promise.all([fs.readFile(abs, 'utf8'), fs.stat(abs)]);
    const body: NoteSource = { path: rel, content, mtime: stat.mtimeMs };
    res.json(body);
  });

  app.put('/api/spaces/:space/source', async (req, res) => {
    const space = spaces.writable(req.params.space);
    const body = (req.body ?? {}) as Partial<SaveNoteRequest>;
    if (typeof body.path !== 'string' || typeof body.content !== 'string' || (body.mtime !== null && typeof body.mtime !== 'number')) {
      throw new HttpError(400, 'Expected { path, content, mtime }');
    }
    const result: SaveNoteResult = { mtime: await saveNote(space.root, body.path, body.content, body.mtime ?? null) };
    res.json(result);
  });

  // Renders unsaved markdown for the editor's preview, exactly as the note would be shown.
  app.post('/api/spaces/:space/preview', async (req, res) => {
    const space = spaces.ready(req.params.space);
    const body = (req.body ?? {}) as Partial<PreviewRequest>;
    if (typeof body.path !== 'string' || typeof body.content !== 'string') throw new HttpError(400, 'Expected { path, content }');
    const rel = cleanRelPath(body.path);
    const result: PreviewResult = { html: renderMarkdown(body.content, { space: space.name, filePath: rel }).html };
    res.json(result);
  });

  app.get('/api/spaces/:space/dir', async (req, res) => {
    const space = spaces.ready(req.params.space);
    const rel = cleanRelPath(String(req.query.path ?? ''));
    const abs = await safeResolve(space.root, rel);
    if (!(await fs.stat(abs)).isDirectory()) throw new HttpError(400, `Not a directory: ${rel}`);

    const tree = await buildTree(abs, rel);
    const entries = await Promise.all((tree.children ?? []).map((node) => describe(path.join(abs, node.name), node)));
    const body: DirView = { path: rel, entries };
    res.json(body);
  });

  // Images and other files linked from the notes.
  app.get('/api/spaces/:space/raw/*file', async (req, res) => {
    const space = spaces.ready(req.params.space);
    const parts = (req.params as unknown as { file: string[] }).file;
    const abs = await safeResolve(space.root, parts.join('/'));
    // A file from a cloned repository must not run scripts here (an .svg or .html could).
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(abs, { dotfiles: 'allow' });
  });

  app.get('/api/events', (_req, res) => events.attach(res));

  app.use('/api', (_req, _res) => {
    throw new HttpError(404, 'No such API');
  });

  return app;
}

/** One entry of a directory listing: a note with its title and summary, or a sub-directory. */
async function describe(abs: string, node: import('../shared/types.ts').TreeNode): Promise<DirEntry> {
  if (node.type === 'file') {
    const info = await readNoteInfo(abs);
    return { name: node.name, path: node.path, type: 'file', ...info };
  }
  // A directory is described by its README or index note, when it has one.
  const readme = node.children?.find((c) => c.type === 'file' && README.test(c.name));
  const info = readme ? await readNoteInfo(path.join(abs, readme.name)) : undefined;
  const stat = await fs.stat(abs);
  return {
    name: node.name,
    path: node.path,
    type: 'dir',
    title: info?.title ?? node.name,
    summary: info?.summary ?? '',
    noteCount: countNotes(node),
    mtime: stat.mtimeMs,
  };
}

/**
 * Muninn serves files from your disk, so it only answers requests addressed to localhost.
 * This stops other web sites reaching it by pointing their own host name at 127.0.0.1.
 */
function onlyLocalhost(req: Request, res: Response, next: NextFunction): void {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return next();
  res.status(403).send('Muninn only answers on localhost');
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof Error ? err.message : String(err);
  if (status === 500) console.error(err);
  if (res.headersSent) return void res.end();
  res.status(status).json({ error: message });
}
