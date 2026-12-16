# Muninn

[![CI](https://github.com/Loki-Astari/Muninn/actions/workflows/ci.yml/badge.svg)](https://github.com/Loki-Astari/Muninn/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Muninn (one of Odin's ravens: *memory*) shows the markdown notes in a directory in your web browser.

A **MurderSpace** (a murder is a flock of crows) is a directory, and everything under it, holding markdown
notes plus any images or other files they link to. It is meant to be kept in source control. A MurderSpace
can also be a remote git repository, which Muninn clones and shows read-only.

## Running

Needs Node 23.6 or later (Node runs the TypeScript directly) and `git` for remote MurderSpaces.

```bash
npm install
npm start          # builds the browser code, then serves http://localhost:4100/
npm run dev        # same, but rebuilds the browser code as you edit it
npm test           # unit tests
npm run check      # type-check server and browser code
```

## Configuration: `~/.Muninn/config.json`

Created empty on first start. MurderSpaces can be added here or with **+ Add MurderSpace…** in the sidebar.

```json
{
  "port": 4100,
  "murderSpaces": [
    { "name": "Notes", "path": "~/Notes" },
    { "name": "Awesome", "git": "https://github.com/sindresorhus/awesome.git", "branch": "main" }
  ],
  "lastOpened": "Notes"
}
```

- `path`: a local directory. Muninn watches it, so a note edited in another editor is redisplayed.
- `git`: a remote repository, shallow-cloned into `~/.Muninn/cache/`. Use **refresh** in the sidebar to fetch
  the latest commit. `branch` is optional.
- `port`: optional; the `PORT` environment variable overrides it.
- `editor.vim`: vim key bindings in the editor (default `true`); also set from the editor's toolbar.
- `MUNINN_HOME` (environment variable): use a directory other than `~/.Muninn`.

## MurderSpace settings: `.muninn.json`

Optional, at the root of a MurderSpace, so the settings are kept in source control with the notes.
Changes are picked up straight away by open pages.

```json
{
  "completedTasks": "muted"
}
```

- `completedTasks`: how a ticked task list item is shown: `"normal"`, `"muted"` (greyed, the default)
  or `"strikethrough"` (greyed and struck through).

## Task lists

`- [ ] todo` and `- [x] done` items (numbered and nested ones too) are shown as checkboxes. In a local
MurderSpace, ticking one saves the change into the markdown file, so the state is kept in source control.
If the file was saved elsewhere since it was displayed, the tick is refused and the page reloads.
Remote git MurderSpaces are read-only. Directory listings show how many of a note's tasks are done.

## Editing notes

Click **Edit** on a note (or press `e`). The editor opens with a live preview beside it, rendered exactly as
the note will be shown. Remote git MurderSpaces are read-only.

| | Vim on | Vim off |
|---|---|---|
| Save | `:w`, Ctrl/Cmd-S, **Save** | Ctrl/Cmd-S, **Save** |
| Close | `:q` (`:q!` discards changes), **Close** | **Close** |
| Save and close | `:wq`, `:x` | |

- **Vim** and **Preview** can be switched off in the editor's toolbar. Vim is a personal preference, kept in
  `~/.Muninn/config.json` (`"editor": { "vim": true }`); the preview choice is remembered by the browser.
- Leaving the editor with unsaved changes (Close, another note, the back button, closing the tab) asks first.
- If the note changes on disk while you edit it (in neovim, say): with no unsaved changes the editor simply
  loads the new version; otherwise it offers to load the disk version or keep yours. Saving over a newer
  version on disk always asks before overwriting.
- Windows (CRLF) line endings are kept. The editor code loads only when a note is first edited.

## New notes

Hover over a directory (or the MurderSpace name) in the sidebar and click **+**. Type a name and press Enter;
Escape cancels. The note is created in that directory and opened.

- Only notes are created. A path makes the directories it needs: `2027/january/Plans` creates
  `2027/january/Plans.md`. A leading `/` starts from the MurderSpace root.
- `.md` is added unless the name already ends in it. A new note starts with its name as the title (`# Plans`).
- An existing file is never overwritten. Remote git MurderSpaces are read-only, so they have no **+**.

## Deleting notes

Hover over a note in the sidebar and click the trash can, then confirm. Only the note is deleted: its directory
is left on disk even when empty (it then drops out of the sidebar, as directories without notes do). A
symbolic link is removed itself, not the file it points to. Remote git MurderSpaces are read-only.

## Tables

Sorting and filtering happen only in the browser; the markdown file is never changed.

- Click a column header to sort: ascending ▲, descending ▼, then back to the order in the file. Columns of
  numbers (`1,024`, `$5`, `40%`) and dates (`2026-12-15`, `15 Dec 2026`) sort by value; text sorts naturally
  (`item 2` before `item 10`). Empty cells always go last.
- The magnifying glass at a table's top left shows and hides its filter tools (hidden at first; hiding them
  clears the filters, sorting stays). **Filter rows…** keeps rows containing every word typed, anywhere
  in the row. **Column filters** adds a filter under each header:
  `text` contains, `=text` exact, `!text` does not contain, `>10` `<10` `>=10` `<=10` compare numbers, or dates
  in a date column (`>2026-01-01`). **Reset** clears all of it. Escape clears the box you are in.
- What you choose stays in place when the note is redisplayed after an edit.

## What is shown

- The sidebar lists directories and markdown files (`.md`, `.markdown`) only. A directory with no markdown file
  anywhere below it is not listed. Dot files and directories (`.git`, ...) and `node_modules` are skipped.
- A directory shows a listing of its notes and sub-directories, each with a title and a summary:
  - **title**: front matter `title`, else the first `# heading`, else the file name;
  - **summary**: front matter `summary` or `description`, else the first paragraph (cut to about 200 characters).
  - A sub-directory's title and summary come from its `README.md` or `index.md`, when it has one.
- Relative links between notes open inside Muninn; images and other linked files are served from the
  MurderSpace. A link starting with `/` is taken from the MurderSpace root.

## Layout

```
src/server/   Node + Express: config, spaces (local and git), tree, markdown rendering, file watching
src/client/   Browser code (plain TypeScript, bundled by Vite)
src/shared/   Types used by both
test/         Unit tests (node:test)
examples/     A small MurderSpace to try things on
```

## Safety

Muninn listens on 127.0.0.1 only and refuses requests addressed to any host but localhost. Paths cannot leave
a MurderSpace (symbolic links included), markdown is sanitised before display, and linked files are served
with a sandbox policy so an SVG or HTML file from a cloned repository cannot run scripts.

## Contributing

Bug reports, ideas and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Please report
security problems privately, as described in [SECURITY.md](SECURITY.md). Changes are listed in
[CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © Loki Astari
