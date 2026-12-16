import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { createNote, initialContent, notePath } from '../src/server/notes.ts';

describe('notePath', () => {
  test('adds .md and keeps the name as typed', () => {
    assert.equal(notePath('Meeting notes'), 'Meeting notes.md');
    assert.equal(notePath('2027/january'), '2027/january.md');
    assert.equal(notePath('plans/q1.md'), 'plans/q1.md');
    assert.equal(notePath('  a//b/  '), 'a/b.md');
  });

  test('refuses bad names', () => {
    assert.throws(() => notePath(''), /name/);
    assert.throws(() => notePath('../x'), /Bad path/);
    assert.throws(() => notePath('.secret'), /cannot start with '.'/);
    assert.throws(() => notePath('a/.git/x'), /cannot start with '.'/);
    assert.throws(() => notePath('what?'), /not allowed/);
    assert.throws(() => notePath('a /b'), /space/);
  });

  test('a new note is titled with its name', () => {
    assert.equal(initialContent('2027/Meeting notes.md'), '# Meeting notes\n');
  });
});

describe('createNote', () => {
  async function withSpace(run: (root: string) => Promise<void>): Promise<void> {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'muninn-')));
    try {
      await run(root);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  test('creates the note and the directories in its path', () =>
    withSpace(async (root) => {
      assert.equal(await createNote(root, '2027/january/Plans'), '2027/january/Plans.md');
      assert.equal(await fs.readFile(path.join(root, '2027/january/Plans.md'), 'utf8'), '# Plans\n');
    }));

  test('never overwrites a note', () =>
    withSpace(async (root) => {
      await fs.writeFile(path.join(root, 'Keep.md'), 'precious');
      await assert.rejects(createNote(root, 'Keep'), /already exists/);
      assert.equal(await fs.readFile(path.join(root, 'Keep.md'), 'utf8'), 'precious');
    }));

  test('refuses a path through a file', () =>
    withSpace(async (root) => {
      await fs.writeFile(path.join(root, 'plain'), '');
      await assert.rejects(createNote(root, 'plain/x'), /is a file/);
    }));

  test('refuses to follow a symbolic link out of the MurderSpace', () =>
    withSpace(async (root) => {
      const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'muninn-out-')));
      try {
        await fs.symlink(outside, path.join(root, 'link'));
        await assert.rejects(createNote(root, 'link/new/escape'), /Outside/);
        assert.deepEqual(await fs.readdir(outside), []);
      } finally {
        await fs.rm(outside, { recursive: true, force: true });
      }
    }));
});
