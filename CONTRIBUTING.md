# Contributing to Muninn

Thanks for your interest in Muninn. Bug reports, ideas and pull requests are all welcome.

## Reporting bugs and asking for features

Use the [issue tracker](https://github.com/Loki-Astari/Muninn/issues). The templates ask for what helps most:
what you did, what you expected, what happened, and your Node version, OS and browser.

Security problems should **not** go in a public issue: see [SECURITY.md](SECURITY.md).

## Setting up

You need Node 23.6 or later (Node runs the TypeScript directly; see `.nvmrc`) and `git`.

```bash
git clone git@github.com:Loki-Astari/Muninn.git
cd Muninn
npm install
npm run dev        # serves http://localhost:4100/ and rebuilds the browser code as you edit
```

To work without touching your own `~/.Muninn`, point Muninn at another directory:

```bash
MUNINN_HOME=/tmp/muninn-dev npm run dev
```

`examples/sample-space` is a small MurderSpace with notes, tasks, tables and images to try changes on.

## Before sending a pull request

```bash
npm run check      # type-checks the server and the browser code
npm test           # unit tests (node:test)
npm run build      # builds the browser code
```

CI runs the same three on Linux and macOS.

- Keep pull requests focused: one feature or fix each.
- Add or update tests in `test/` for server code and for browser logic that does not need the DOM
  (see `src/client/tableLogic.ts` for the pattern).
- Update `README.md` when behaviour changes, and add a line to `CHANGELOG.md` under **Unreleased**.
- Keep code readable top to bottom: short comments that say *why*, not *what*.

## How the code is laid out

| Path | What it holds |
|---|---|
| `src/server/` | Node + Express: config, MurderSpaces (local and git), tree, markdown rendering, notes, tasks, file watching |
| `src/client/` | Browser code: plain TypeScript bundled by Vite (no framework); the editor is loaded on demand |
| `src/shared/` | Types used by both |
| `test/` | Unit tests |

Two rules the code relies on:

- **Paths from the browser are never trusted.** Server code turns them into file paths only through
  `cleanRelPath` and `safeResolve` in `src/server/paths.ts`, which keep every request inside its MurderSpace.
- **Markdown is sanitised on the server** before it reaches the browser (`src/server/markdown.ts`).
  The browser inserts only that HTML.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part you agree to abide by it.

## Licence

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
