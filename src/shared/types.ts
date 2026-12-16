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

export interface FileView {
  path: string;
  title: string;
  html: string;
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
  mtime: number;
}

export interface DirView {
  path: string;
  entries: DirEntry[];
}

export type ServerEvent =
  | { type: 'spaces' }
  | { type: 'changed'; space: string; paths: string[] };
