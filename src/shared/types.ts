// Types shared by the server (src/server) and the browser (src/client).
// All paths are POSIX style and relative to the MurderSpace root; '' is the root.

export type SpaceKind = 'local' | 'git';
export type SpaceStatus = 'ready' | 'loading' | 'error';

export interface SpaceInfo {
  name: string;
  kind: SpaceKind;
  /** Local directory, or the git URL for a remote space. */
  source: string;
  branch?: string;
  readOnly: boolean;
  status: SpaceStatus;
  error?: string;
}

export interface SpacesResponse {
  spaces: SpaceInfo[];
  lastOpened?: string;
}

export interface NewSpaceRequest {
  name: string;
  path?: string;
  git?: string;
  branch?: string;
}

export interface TreeNode {
  name: string;
  path: string;
  type: 'dir' | 'file';
  children?: TreeNode[];
}

export interface TaskCount {
  done: number;
  total: number;
}

export interface FileView {
  path: string;
  title: string;
  html: string;
  /** Modification time of the file as rendered; sent back when ticking a task. */
  mtime: number;
}

export interface TaskUpdate {
  path: string;
  /** 0-based line of the task in the file (the checkbox's data-line). */
  line: number;
  done: boolean;
  /** FileView.mtime of the version the browser shows. */
  mtime: number;
}

/** A note's markdown, for the editor. */
export interface NoteSource {
  path: string;
  content: string;
  mtime: number;
}

export interface SaveNoteRequest {
  path: string;
  content: string;
  /** NoteSource.mtime of the version being edited; null to overwrite whatever is on disk. */
  mtime: number | null;
}

export interface SaveNoteResult {
  mtime: number;
}

export interface PreviewRequest {
  path: string;
  content: string;
}

export interface PreviewResult {
  html: string;
}

/** Personal preferences, kept in ~/.Muninn/config.json. */
export interface Preferences {
  /** Vim key bindings in the editor. */
  vim: boolean;
}

export interface NewNoteRequest {
  /** What was typed, relative to the MurderSpace root: 'Ideas', '2027/january', 'plans/q1.md'. */
  path: string;
}

export interface NewNoteResult {
  /** The path of the note created, '.md' included. */
  path: string;
}

export interface TaskUpdateResult {
  mtime: number;
}

export interface DirEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  title: string;
  summary: string;
  /** For directories: number of markdown files anywhere below it. */
  noteCount?: number;
  /** For notes with task list items. */
  tasks?: TaskCount;
  mtime: number;
}

export interface DirView {
  path: string;
  entries: DirEntry[];
}

/** How a ticked task list item is shown. */
export const COMPLETED_TASK_STYLES = ['normal', 'muted', 'strikethrough'] as const;
export type CompletedTaskStyle = (typeof COMPLETED_TASK_STYLES)[number];

/** Display settings for a MurderSpace, read from .muninn.json at its root. */
export interface SpaceSettings {
  completedTasks: CompletedTaskStyle;
}

export const DEFAULT_SETTINGS: SpaceSettings = {
  completedTasks: 'muted',
};

export interface SpaceSettingsResponse {
  settings: SpaceSettings;
  /** Problems found in .muninn.json; the defaults are used for anything wrong. */
  warnings: string[];
}

export type ServerEvent =
  | { type: 'spaces' }
  | { type: 'changed'; space: string; paths: string[] }
  | { type: 'settings'; space: string };
