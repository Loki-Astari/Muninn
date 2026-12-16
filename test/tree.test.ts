import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cleanRelPath, safeResolve } from '../src/server/paths.ts';
import { buildTree, countNotes } from '../src/server/tree.ts';
import type { TreeNode } from '../src/shared/types.ts';

const sample = path.resolve(import.meta.dirname, '../examples/sample-space');

function paths(node: TreeNode): string[] {
  return [node.path, ...(node.children ?? []).flatMap(paths)];
}

test('the tree holds only markdown files and the directories that contain them', async () => {
  const tree = await buildTree(sample);
  assert.deepEqual(paths(tree), [
    '',
    'journal',
    'journal/2026',
    'journal/2026/2026-12-15.md',
    'projects',
    'projects/muninn',
    'projects/muninn/design.md',
    'projects/muninn/ideas.md',
    'projects/reading-list.md',
    'README.md',
    'todo.md',
  ]);
  assert.equal(countNotes(tree), 6);
});

test('paths cannot leave the MurderSpace or reach hidden files', async () => {
  const root = await fs.realpath(sample);
  assert.throws(() => cleanRelPath('../x'), /Bad path/);
  assert.throws(() => cleanRelPath('a/../../x'), /Bad path/);
  assert.throws(() => cleanRelPath('.hidden/secret.md'), /Not found/);
  assert.equal(cleanRelPath('/a//b/./c/'), 'a/b/c');
  assert.equal(await safeResolve(root, 'README.md'), path.join(root, 'README.md'));
  await assert.rejects(safeResolve(root, 'nope.md'), /Not found/);
});

test('a symbolic link pointing outside the MurderSpace is refused', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'muninn-')));
  try {
    await fs.symlink('/etc/hosts', path.join(dir, 'escape.md'));
    await assert.rejects(safeResolve(dir, 'escape.md'), /Outside/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
