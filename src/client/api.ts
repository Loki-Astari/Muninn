// Calls to the Muninn server.

import type {
  DirView,
  FileView,
  NewNoteResult,
  NewSpaceRequest,
  NoteSource,
  Preferences,
  PreviewResult,
  SaveNoteRequest,
  SaveNoteResult,
  SpaceInfo,
  SpaceSettingsResponse,
  SpacesResponse,
  TaskUpdate,
  TaskUpdateResult,
  TreeNode,
} from '../shared/types.ts';

/** An error answer from the server; status 409 means the file changed on disk. */
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.error ?? `${res.status} ${res.statusText}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const sendJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const spaceUrl = (space: string) => `/api/spaces/${encodeURIComponent(space)}`;

export const api = {
  spaces: () => call<SpacesResponse>('/api/spaces'),
  addSpace: (req: NewSpaceRequest) => call<SpaceInfo>('/api/spaces', sendJson('POST', req)),
  setLastOpened: (name: string) => call<void>('/api/last-opened', sendJson('PUT', { name })),
  refresh: (space: string) => call<SpaceInfo>(`${spaceUrl(space)}/refresh`, { method: 'POST' }),
  settings: (space: string) => call<SpaceSettingsResponse>(`${spaceUrl(space)}/settings`),
  tree: (space: string) => call<TreeNode>(`${spaceUrl(space)}/tree`),
  file: (space: string, path: string) => call<FileView>(`${spaceUrl(space)}/file?path=${encodeURIComponent(path)}`),
  createNote: (space: string, path: string) => call<NewNoteResult>(`${spaceUrl(space)}/notes`, sendJson('POST', { path })),
  deleteNote: (space: string, path: string) =>
    call<void>(`${spaceUrl(space)}/notes?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  source: (space: string, path: string) => call<NoteSource>(`${spaceUrl(space)}/source?path=${encodeURIComponent(path)}`),
  saveSource: (space: string, req: SaveNoteRequest) => call<SaveNoteResult>(`${spaceUrl(space)}/source`, sendJson('PUT', req)),
  preview: (space: string, path: string, content: string) =>
    call<PreviewResult>(`${spaceUrl(space)}/preview`, sendJson('POST', { path, content })),
  preferences: () => call<Preferences>('/api/preferences'),
  setPreferences: (prefs: Preferences) => call<void>('/api/preferences', sendJson('PUT', prefs)),
  setTask: (space: string, update: TaskUpdate) => call<TaskUpdateResult>(`${spaceUrl(space)}/task`, sendJson('POST', update)),
  dir: (space: string, path: string) => call<DirView>(`${spaceUrl(space)}/dir?path=${encodeURIComponent(path)}`),
};
