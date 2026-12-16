// Reads and writes ~/.Muninn/config.json.
// Set MUNINN_HOME to use a different directory (handy for testing).

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface SpaceConfig {
  name: string;
  /** Local directory. */
  path?: string;
  /** Remote git URL, cloned (read-only) into the Muninn cache. */
  git?: string;
  branch?: string;
}

export interface MuninnConfig {
  port?: number;
  murderSpaces: SpaceConfig[];
  lastOpened?: string;
  editor?: { vim?: boolean };
}

export const muninnHome = process.env.MUNINN_HOME
  ? path.resolve(process.env.MUNINN_HOME)
  : path.join(os.homedir(), '.Muninn');

export const configFile = path.join(muninnHome, 'config.json');
export const cacheDir = path.join(muninnHome, 'cache');

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export async function loadConfig(): Promise<MuninnConfig> {
  let text: string;
  try {
    text = await fs.readFile(configFile, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    const fresh: MuninnConfig = { murderSpaces: [] };
    await saveConfig(fresh);
    console.log(`Created ${configFile}`);
    return fresh;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${configFile} is not valid JSON: ${(err as Error).message}`);
  }
  return validate(raw);
}

function validate(raw: unknown): MuninnConfig {
  if (typeof raw !== 'object' || raw === null) throw new Error(`${configFile}: expected a JSON object`);
  const obj = raw as Record<string, unknown>;
  const list = obj.murderSpaces ?? [];
  if (!Array.isArray(list)) throw new Error(`${configFile}: "murderSpaces" must be an array`);

  const murderSpaces: SpaceConfig[] = [];
  for (const item of list) {
    const s = item as Record<string, unknown>;
    if (typeof s?.name !== 'string' || !s.name.trim()) {
      console.warn(`${configFile}: skipping a MurderSpace with no name`);
      continue;
    }
    if (typeof s.path !== 'string' && typeof s.git !== 'string') {
      console.warn(`${configFile}: skipping "${s.name}": it needs a "path" or a "git" URL`);
      continue;
    }
    murderSpaces.push({
      name: s.name.trim(),
      path: typeof s.path === 'string' ? s.path : undefined,
      git: typeof s.git === 'string' ? s.git : undefined,
      branch: typeof s.branch === 'string' ? s.branch : undefined,
    });
  }
  return {
    ...obj,
    port: typeof obj.port === 'number' ? obj.port : undefined,
    murderSpaces,
    lastOpened: typeof obj.lastOpened === 'string' ? obj.lastOpened : undefined,
    editor: typeof obj.editor === 'object' && obj.editor !== null ? (obj.editor as MuninnConfig['editor']) : undefined,
  };
}

/** Writes the whole file atomically, so a crash never leaves half a config. */
export async function saveConfig(config: MuninnConfig): Promise<void> {
  await fs.mkdir(muninnHome, { recursive: true });
  const tmp = `${configFile}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(config, null, 2) + '\n', 'utf8');
  await fs.rename(tmp, configFile);
}

/** Re-reads the file, applies a change and writes it back, so hand edits made while Muninn runs are kept. */
export async function updateConfig(change: (config: MuninnConfig) => void): Promise<MuninnConfig> {
  const config = await loadConfig();
  change(config);
  await saveConfig(config);
  return config;
}
