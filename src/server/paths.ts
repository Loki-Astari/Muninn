// Turns a path from the browser into a file path, never letting it leave the MurderSpace.

import fs from 'node:fs/promises';
import path from 'node:path';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const MARKDOWN = /\.(md|markdown)$/i;

/** Names hidden from Muninn: dot files and directories (.git, .obsidian, ...) and node_modules. */
export function isHiddenName(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

/** Cleans a relative POSIX path: 'a//b/./c/' -> 'a/b/c'. Throws on '..' and hidden names. */
export function cleanRelPath(rel: string): string {
  const parts = rel.split('/').filter((p) => p !== '' && p !== '.');
  for (const p of parts) {
    if (p === '..' || p.includes('\\') || p.includes('\0')) throw new HttpError(400, `Bad path: ${rel}`);
    if (isHiddenName(p)) throw new HttpError(404, `Not found: ${rel}`);
  }
  return parts.join('/');
}

/**
 * Returns the real absolute path of rel inside root (itself a real path).
 * Symbolic links are followed, and anything that ends up outside root is refused.
 */
export async function safeResolve(root: string, rel: string): Promise<string> {
  const clean = cleanRelPath(rel);
  let real: string;
  try {
    real = await fs.realpath(path.join(root, ...clean.split('/')));
  } catch {
    throw new HttpError(404, `Not found: ${clean || '/'}`);
  }
  if (real !== root && !real.startsWith(root + path.sep)) throw new HttpError(403, `Outside the MurderSpace: ${clean}`);
  return real;
}
