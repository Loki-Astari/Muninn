// Creates new notes. Only notes are created; any directories in the path are made along the way.

import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError, MARKDOWN, cleanRelPath, safeResolve } from './paths.ts';

/**
 * Turns what was typed into the path of a note: 'Meeting notes' -> 'Meeting notes.md',
 * '2027/january' -> '2027/january.md'. Refuses '..', hidden names and odd characters.
 */
export function notePath(typed: string): string {
  const hidden = typed.split('/').find((part) => part.trim().startsWith('.') && part.trim() !== '.' && part.trim() !== '..');
  if (hidden) throw new HttpError(400, `Names cannot start with '.': "${hidden.trim()}"`);
  const rel = cleanRelPath(typed.trim());
  if (!rel) throw new HttpError(400, 'Give the note a name');
  for (const part of rel.split('/')) {
    if (part !== part.trim()) throw new HttpError(400, `Names cannot start or end with a space: "${part}"`);
    if (/[\u0000-\u001f<>:"|?*]/.test(part)) throw new HttpError(400, `"${part}" contains a character that is not allowed in file names`);
  }
  return MARKDOWN.test(rel) ? rel : `${rel}.md`;
}

/** A new note starts with its name as the title. */
export function initialContent(rel: string): string {
  return `# ${path.posix.basename(rel).replace(MARKDOWN, '')}\n`;
}

/**
 * Creates the note at rel inside root (a real path), making missing directories.
 * Never overwrites: if the file exists the request is refused.
 */
export async function createNote(root: string, typed: string): Promise<string> {
  const rel = notePath(typed);
  const abs = path.join(root, ...rel.split('/'));

  // The deepest directory that already exists must be inside the MurderSpace once symbolic links
  // are followed; the directories below it are new, so they are too.
  let existing = path.dirname(abs);
  while (!(await fs.stat(existing).then((s) => s.isDirectory(), () => false))) {
    if (existing === root || !existing.startsWith(root)) break;
    existing = path.dirname(existing);
  }
  const real = await fs.realpath(existing).catch(() => '');
  if (real !== root && !real.startsWith(root + path.sep)) throw new HttpError(403, `Outside the MurderSpace: ${rel}`);

  try {
    await fs.mkdir(path.dirname(abs), { recursive: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'ENOTDIR') throw new HttpError(409, `Part of "${rel}" is a file, not a directory`);
    throw err;
  }
  try {
    // 'wx': create only; fails if the file is already there, with no gap between checking and creating.
    await fs.writeFile(abs, initialContent(rel), { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new HttpError(409, `"${rel}" already exists`);
    throw err;
  }
  return rel;
}

/**
 * Deletes the note at rel. Only markdown files are deleted, never directories, and a directory left
 * empty is left in place. A symbolic link is removed itself; the file it points to is kept.
 */
export async function deleteNote(root: string, typed: string): Promise<string> {
  const rel = cleanRelPath(typed);
  if (!MARKDOWN.test(rel)) throw new HttpError(400, `Only notes can be deleted: ${rel}`);
  await safeResolve(root, rel); // exists, and inside the MurderSpace once links are followed

  const abs = path.join(root, ...rel.split('/'));
  const stat = await fs.lstat(abs);
  if (!stat.isFile() && !stat.isSymbolicLink()) throw new HttpError(400, `Not a file: ${rel}`);
  await fs.unlink(abs);
  return rel;
}

/**
 * Saves the editor's content into the note at rel, which must already exist.
 * mtime is the modification time of the version that was edited: if the file has been saved since
 * (in neovim, say) the save is refused, unless mtime is null, which means overwrite.
 * Returns the new modification time.
 */
export async function saveNote(root: string, typed: string, content: string, mtime: number | null): Promise<number> {
  const rel = cleanRelPath(typed);
  if (!MARKDOWN.test(rel)) throw new HttpError(400, `Not a markdown file: ${rel}`);
  const abs = await safeResolve(root, rel);
  if (mtime !== null && (await fs.stat(abs)).mtimeMs !== mtime) {
    throw new HttpError(409, 'The file has changed on disk since you started editing it');
  }
  // Written in place (not replaced), so links to the file and editors that have it open keep working.
  await fs.writeFile(abs, content, 'utf8');
  return (await fs.stat(abs)).mtimeMs;
}
