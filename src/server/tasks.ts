// Ticks and unticks task list items ('- [ ] todo' / '- [x] done') in a markdown file.
// The state lives in the file itself, so it is kept in source control with the notes.

import fs from 'node:fs/promises';
import { HttpError } from './paths.ts';

/** A list item that starts with a checkbox, possibly inside a '>' quote: '  - [ ] text', '> 1. [x] text'. */
const TASK_LINE = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/;

/**
 * Returns src with the checkbox on the given line (0-based) set to done.
 * Throws a 409 HttpError if that line is not a task, or is not in the state the caller expects
 * (which means the file changed since the browser showed it).
 */
export function setTask(src: string, line: number, done: boolean): string {
  const lines = src.split('\n'); // a '\r' stays on the end of its line, so CRLF files keep their endings
  const text = lines[line];
  const match = text === undefined ? null : TASK_LINE.exec(text);
  if (!match) throw new HttpError(409, `Line ${line + 1} is not a task any more; the file has changed`);

  const isDone = match[2] !== ' ';
  if (isDone === done) return src; // already as asked: nothing to do

  lines[line] = match[1] + (done ? '[x]' : '[ ]') + text.slice(match[0].length);
  return lines.join('\n');
}

/**
 * Updates the task in the file at abs. mtime is the modification time of the version the browser
 * displayed: if the file has been saved since then (in neovim, say), the change is refused.
 * Returns the file's new modification time.
 */
export async function updateTaskInFile(abs: string, line: number, done: boolean, mtime: number): Promise<number> {
  const before = await fs.stat(abs);
  if (before.mtimeMs !== mtime) throw new HttpError(409, 'The file has changed since it was displayed');

  const src = await fs.readFile(abs, 'utf8');
  const updated = setTask(src, line, done);
  if (updated !== src) {
    // Written in place (not replaced) so an editor that has the file open sees the same file.
    await fs.writeFile(abs, updated, 'utf8');
  }
  return (await fs.stat(abs)).mtimeMs;
}
