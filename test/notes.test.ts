import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { createNote, deleteNote, initialContent, notePath, saveNote } from '../src/server/notes.ts';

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

describe('deleteNote', () => {
  async function withSpace(run: (root: string) => Promise<void>): Promise<void> {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'muninn-')));
    try {
      await run(root);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  test('deletes the note and leaves its directory, even when empty', () =>
    withSpace(async (root) => {
      await createNote(root, 'a/b/Only');
      assert.equal(await deleteNote(root, 'a/b/Only.md'), 'a/b/Only.md');
      assert.deepEqual(await fs.readdir(path.join(root, 'a/b')), []);
    }));

  test('deletes only notes', () =>
    withSpace(async (root) => {
      await fs.mkdir(path.join(root, 'dir.md'));
      await fs.writeFile(path.join(root, 'pic.png'), '');
      await assert.rejects(deleteNote(root, 'pic.png'), /Only notes/);
      await assert.rejects(deleteNote(root, 'dir.md'), /Not a file/);
      await assert.rejects(deleteNote(root, 'missing.md'), /Not found/);
      await assert.rejects(deleteNote(root, '../x.md'), /Bad path/);
    }));

  test('a symbolic link is removed, not the file it points to', () =>
    withSpace(async (root) => {
      await fs.writeFile(path.join(root, 'real.md'), 'keep');
      await fs.symlink(path.join(root, 'real.md'), path.join(root, 'link.md'));
      await deleteNote(root, 'link.md');
      assert.equal(await fs.readFile(path.join(root, 'real.md'), 'utf8'), 'keep');
      await assert.rejects(fs.lstat(path.join(root, 'link.md')));
    }));
});

describe('saveNote', () => {
  async function withNote(run: (root: string, file: string, mtime: number) => Promise<void>): Promise<void> {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'muninn-')));
    const file = path.join(root, 'n.md');
    try {
      await fs.writeFile(file, '# Old\n');
      await run(root, file, (await fs.stat(file)).mtimeMs);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  test('saves the content and returns the new modification time', () =>
    withNote(async (root, file, mtime) => {
      const after = await saveNote(root, 'n.md', '# New\r\nkept as given\r\n', mtime);
      assert.equal(await fs.readFile(file, 'utf8'), '# New\r\nkept as given\r\n');
      assert.equal(after, (await fs.stat(file)).mtimeMs);
    }));

  test('refuses when the file changed since editing began, unless told to overwrite', () =>
    withNote(async (root, file, mtime) => {
      await new Promise((r) => setTimeout(r, 15));
      await fs.writeFile(file, '# Changed in neovim\n');
      await assert.rejects(saveNote(root, 'n.md', 'mine', mtime), /changed on disk/);
      assert.equal(await fs.readFile(file, 'utf8'), '# Changed in neovim\n');
      await saveNote(root, 'n.md', 'mine', null);
      assert.equal(await fs.readFile(file, 'utf8'), 'mine');
    }));

  test('only saves existing notes inside the MurderSpace', () =>
    withNote(async (root) => {
      await assert.rejects(saveNote(root, 'new.md', 'x', null), /Not found/);
      await assert.rejects(saveNote(root, 'x.txt', 'x', null), /Not a markdown/);
      await assert.rejects(saveNote(root, '../n.md', 'x', null), /Bad path/);
    }));
});
