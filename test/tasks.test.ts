import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { extractInfo, renderMarkdown } from '../src/server/markdown.ts';
import { setTask, updateTaskInFile } from '../src/server/tasks.ts';

const NOTE = `---
title: T
---
# Tasks

- [ ] one
  - [x] nested
1. [X] numbered
> - [ ] quoted
- not a task
`;

/** The data-line of every rendered checkbox. */
function checkboxLines(src: string): number[] {
  const { html } = renderMarkdown(src, { space: 's', filePath: 'n.md' });
  return [...html.matchAll(/data-line="(\d+)"/g)].map((m) => Number(m[1]));
}

describe('task list items', () => {
  test('each checkbox knows its line in the file, front matter included', () => {
    const lines = NOTE.split('\n');
    const found = checkboxLines(NOTE);
    assert.deepEqual(found, [5, 6, 7, 8]);
    for (const line of found) assert.match(lines[line], /\[[ xX]\]/);
  });

  test('tasks are counted for directory listings', () => {
    assert.deepEqual(extractInfo(NOTE, 'n.md').tasks, { done: 2, total: 4 });
    assert.equal(extractInfo('# no tasks', 'n.md').tasks, undefined);
  });

  test('setTask ticks and unticks only that line', () => {
    const ticked = setTask(NOTE, 5, true);
    assert.equal(ticked.split('\n')[5], '- [x] one');
    assert.equal(setTask(ticked, 5, false), NOTE);
    assert.equal(setTask(NOTE, 7, false).split('\n')[7], '1. [ ] numbered');
    assert.equal(setTask(NOTE, 8, true).split('\n')[8], '> - [x] quoted');
    assert.equal(setTask(NOTE, 6, true), NOTE, 'already done: unchanged');
  });

  test('setTask keeps CRLF line endings', () => {
    assert.equal(setTask('- [ ] a\r\n- [ ] b\r\n', 1, true), '- [ ] a\r\n- [x] b\r\n');
  });

  test('setTask refuses a line that is not a task', () => {
    assert.throws(() => setTask(NOTE, 9, true), /not a task/);
    assert.throws(() => setTask(NOTE, 99, true), /not a task/);
  });

  test('updateTaskInFile refuses when the file changed since it was shown', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'muninn-'));
    const file = path.join(dir, 'todo.md');
    try {
      await fs.writeFile(file, NOTE);
      const shown = (await fs.stat(file)).mtimeMs;
      const after = await updateTaskInFile(file, 5, true, shown);
      assert.match(await fs.readFile(file, 'utf8'), /- \[x\] one/);
      await assert.rejects(updateTaskInFile(file, 8, true, shown), /changed/);
      await updateTaskInFile(file, 8, true, after);
      assert.match(await fs.readFile(file, 'utf8'), /> - \[x\] quoted/);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
