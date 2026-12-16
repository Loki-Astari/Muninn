// Keeps a shallow clone of a remote git repository in the Muninn cache.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

async function git(args: string[], cwd?: string): Promise<void> {
  try {
    await execFileP('git', ['-c', 'protocol.ext.allow=never', ...args], {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      timeout: 5 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new Error((e.stderr || e.message).trim());
  }
}

export function checkGitUrl(url: string): void {
  if (!url.trim() || url.trim().startsWith('-')) throw new Error(`Not a usable git URL: "${url}"`);
}

/** Clones the repository into dir, or brings an existing clone up to date. */
export async function cloneOrUpdate(url: string, dir: string, branch?: string): Promise<void> {
  checkGitUrl(url);
  const hasClone = await fs.stat(path.join(dir, '.git')).then(() => true, () => false);

  if (hasClone) {
    await git(['fetch', '--depth', '1', 'origin', branch ?? 'HEAD'], dir);
    await git(['reset', '--hard', 'FETCH_HEAD'], dir);
    return;
  }

  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(path.dirname(dir), { recursive: true });
  try {
    await git(['clone', '--depth', '1', ...(branch ? ['--branch', branch] : []), '--', url, dir]);
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
}
