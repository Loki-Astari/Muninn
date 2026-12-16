# Changelog

All notable changes to Muninn are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-15

First version.

### Added

- MurderSpaces: local directories, and remote git repositories cloned read-only, listed in
  `~/.Muninn/config.json` and added from the sidebar.
- Sidebar tree of directories and notes; directories without notes are hidden.
- Directory listings with each note's title, summary and task count.
- Markdown rendering with syntax highlighting, tables, task lists and heading anchors; links between notes
  open inside Muninn.
- Live reload when notes change on disk.
- Ticking task list items saves them into the note.
- Sorting and filtering of tables in the browser.
- Creating notes (directories in the path are created too) and deleting notes from the sidebar.
- Editor with live preview and optional vim key bindings.
- Per-MurderSpace settings in `.muninn.json` (`completedTasks`).

[Unreleased]: https://github.com/Loki-Astari/Muninn/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Loki-Astari/Muninn/releases/tag/v0.1.0
