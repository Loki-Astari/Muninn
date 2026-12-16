// Builds the sidebar tree: directories and markdown files only.
// Directories with no markdown file anywhere below them are left out.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { TreeNode } from '../shared/types.ts';
import { MARKDOWN, isHiddenName } from './paths.ts';

/** abs is the directory on disk; rel is its path inside the MurderSpace ('' for the root). */
export async function buildTree(abs: string, rel = ''): Promise<TreeNode> {
  const node = await walk(abs, rel);
  return node ?? { name: path.posix.basename(rel), path: rel, type: 'dir', children: [] };
}

async function walk(abs: string, rel: string): Promise<TreeNode | null> {
  let entries;
  try {
    entries = await fs.readdir(abs, { withFileTypes: true });
  } catch {
    return null;
  }

  const found = await Promise.all(
    entries.map(async (entry): Promise<TreeNode | null> => {
      if (isHiddenName(entry.name)) return null;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const childAbs = path.join(abs, entry.name);

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        // Follow links to files. Links to directories are skipped: they can loop.
        const stat = await fs.stat(childAbs).catch(() => null);
        isFile = stat?.isFile() ?? false;
        isDir = false;
      }

      if (isDir) return walk(childAbs, childRel);
      if (isFile && MARKDOWN.test(entry.name)) return { name: entry.name, path: childRel, type: 'file' };
      return null;
    }),
  );

  const children = found.filter((n): n is TreeNode => n !== null);
  if (children.length === 0 && rel !== '') return null;

  children.sort((a, b) =>
    a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  return { name: path.posix.basename(rel), path: rel, type: 'dir', children };
}

export function countNotes(node: TreeNode): number {
  if (node.type === 'file') return 1;
  return (node.children ?? []).reduce((sum, child) => sum + countNotes(child), 0);
}
