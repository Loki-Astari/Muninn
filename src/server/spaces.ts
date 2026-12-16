// The MurderSpaces Muninn knows about: local directories, and remote git repositories
// that are cloned into ~/.Muninn/cache and shown read-only.

import { createHash } from 'node:crypto';
import fs, { type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { NewSpaceRequest, SpaceInfo, SpaceKind, SpaceStatus } from '../shared/types.ts';
import { type SpaceConfig, cacheDir, expandHome, loadConfig, updateConfig } from './config.ts';
import type { EventHub } from './events.ts';
import { checkGitUrl, cloneOrUpdate } from './git.ts';
import { HttpError, isHiddenName } from './paths.ts';
import { SETTINGS_FILE } from './settings.ts';

/** How long to wait after a change before telling the browser, so a burst of writes is one event. */
const CHANGE_DELAY_MS = 300;

/** Editor scratch files that should not trigger a reload (neovim writes '4913' to test a directory). */
const EDITOR_NOISE = /(~|\.sw[a-p]|\.tmp|^4913)$/;

export class Space {
  name: string;
  kind: SpaceKind;
  source: string;
  branch?: string;
  /** Real path of the directory being shown. */
  root = '';
  status: SpaceStatus = 'loading';
  error?: string;
  watcher?: FSWatcher;

  constructor(config: SpaceConfig) {
    this.name = config.name;
    this.kind = config.git ? 'git' : 'local';
    this.source = config.git ?? config.path ?? '';
    this.branch = config.branch;
  }

  info(): SpaceInfo {
    return {
      name: this.name,
      kind: this.kind,
      source: this.source,
      branch: this.branch,
      readOnly: this.kind === 'git',
      status: this.status,
      error: this.error,
    };
  }

  /** Where a git space is cloned: one directory per URL and branch. */
  cloneDir(): string {
    const hash = createHash('sha1').update(`${this.source}#${this.branch ?? ''}`).digest('hex').slice(0, 10);
    const slug = this.name.replace(/[^\w.-]+/g, '_').slice(0, 40);
    return path.join(cacheDir, `${slug}-${hash}`);
  }
}

export class SpaceManager {
  private spaces = new Map<string, Space>();
  private events: EventHub;
  lastOpened?: string;

  constructor(events: EventHub) {
    this.events = events;
  }

  async load(): Promise<void> {
    const config = await loadConfig();
    this.lastOpened = config.lastOpened;
    for (const sc of config.murderSpaces) {
      if (this.spaces.has(sc.name)) {
        console.warn(`Two MurderSpaces are called "${sc.name}"; using the first.`);
        continue;
      }
      const space = new Space(sc);
      this.spaces.set(space.name, space);
      void this.open(space);
    }
  }

  list(): SpaceInfo[] {
    return [...this.spaces.values()].map((s) => s.info());
  }

  /** The space, ready to be read. Throws an HttpError the browser can show otherwise. */
  ready(name: string): Space {
    const space = this.spaces.get(name);
    if (!space) throw new HttpError(404, `No MurderSpace called "${name}"`);
    if (space.status === 'loading') throw new HttpError(409, `"${name}" is still loading`);
    if (space.status === 'error') throw new HttpError(409, space.error ?? `"${name}" could not be opened`);
    return space;
  }

  /** The space, ready to be changed. Remote git spaces are read-only. */
  writable(name: string): Space {
    const space = this.ready(name);
    if (space.kind === 'git') throw new HttpError(403, `"${name}" is a git repository and is read-only`);
    return space;
  }

  async add(req: NewSpaceRequest): Promise<SpaceInfo> {
    const name = req.name?.trim();
    if (!name) throw new HttpError(400, 'A MurderSpace needs a name');
    if (this.spaces.has(name)) throw new HttpError(409, `There is already a MurderSpace called "${name}"`);

    const config: SpaceConfig = { name };
    if (req.git?.trim()) {
      try {
        checkGitUrl(req.git);
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
      config.git = req.git.trim();
      if (req.branch?.trim()) config.branch = req.branch.trim();
    } else if (req.path?.trim()) {
      const dir = path.resolve(expandHome(req.path.trim()));
      const stat = await fs.promises.stat(dir).catch(() => null);
      if (!stat?.isDirectory()) throw new HttpError(400, `Not a directory: ${dir}`);
      config.path = req.path.trim();
    } else {
      throw new HttpError(400, 'Give either a directory or a git URL');
    }

    await updateConfig((c) => c.murderSpaces.push(config));
    const space = new Space(config);
    this.spaces.set(name, space);
    void this.open(space);
    this.events.send({ type: 'spaces' });
    return space.info();
  }

  async setLastOpened(name: string): Promise<void> {
    if (!this.spaces.has(name) || this.lastOpened === name) return;
    this.lastOpened = name;
    await updateConfig((c) => {
      c.lastOpened = name;
    });
  }

  /** Fetches the latest commit of a git space. */
  async refresh(name: string): Promise<SpaceInfo> {
    const space = this.spaces.get(name);
    if (!space) throw new HttpError(404, `No MurderSpace called "${name}"`);
    if (space.kind !== 'git') throw new HttpError(400, `"${name}" is a local directory; it updates by itself`);
    if (space.status !== 'loading') await this.open(space);
    return space.info();
  }

  private async open(space: Space): Promise<void> {
    space.status = 'loading';
    space.error = undefined;
    this.events.send({ type: 'spaces' });
    try {
      if (space.kind === 'git') {
        console.log(`Fetching ${space.source} for "${space.name}"...`);
        await cloneOrUpdate(space.source, space.cloneDir(), space.branch);
        space.root = await fs.promises.realpath(space.cloneDir());
      } else {
        const dir = path.resolve(expandHome(space.source));
        const stat = await fs.promises.stat(dir).catch(() => null);
        if (!stat?.isDirectory()) throw new Error(`Directory not found: ${dir}`);
        space.root = await fs.promises.realpath(dir);
        this.watch(space);
      }
      space.status = 'ready';
    } catch (err) {
      space.status = 'error';
      space.error = (err as Error).message;
      console.error(`MurderSpace "${space.name}": ${space.error}`);
    }
    this.events.send({ type: 'spaces' });
    if (space.status === 'ready') this.events.send({ type: 'changed', space: space.name, paths: [''] });
  }

  /** Watches a local space so the browser can redisplay files edited elsewhere (neovim, git pull, ...). */
  private watch(space: Space): void {
    space.watcher?.close();
    let pending = new Set<string>();
    let timer: NodeJS.Timeout | undefined;

    try {
      space.watcher = fs.watch(space.root, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const rel = filename.toString().split(path.sep).join('/');
        if (rel === SETTINGS_FILE) return this.events.send({ type: 'settings', space: space.name });
        const parts = rel.split('/');
        if (parts.some(isHiddenName) || EDITOR_NOISE.test(parts[parts.length - 1])) return;
        pending.add(rel);
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.events.send({ type: 'changed', space: space.name, paths: [...pending] });
          pending = new Set();
        }, CHANGE_DELAY_MS);
      });
      space.watcher.on('error', (err) => console.error(`Watching "${space.name}": ${err.message}`));
    } catch (err) {
      console.error(`Cannot watch "${space.name}" for changes: ${(err as Error).message}`);
    }
  }
}
