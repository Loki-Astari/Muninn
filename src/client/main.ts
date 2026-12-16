// Muninn in the browser: the MurderSpace picker, the tree of notes, and the main view.
//
// Pages have their own URLs, so the back button and bookmarks work:
//   /s/<space>/                 the root directory of a MurderSpace
//   /s/<space>/some/dir/        a directory listing
//   /s/<space>/some/note.md     a note

import { DEFAULT_SETTINGS, type DirEntry, type ServerEvent, type SpaceInfo, type SpaceSettings, type TreeNode } from '../shared/types.ts';
import { api } from './api.ts';
import { type TableState, enhanceTables } from './tables.ts';
import type { NoteEditor } from './editor.ts';
import { confirmAction, el, showToast } from './ui.ts';
import './styles.css';

const MARKDOWN = /\.(md|markdown)$/i;
const ADD_SPACE = '\u0000add';

interface Route {
  space: string;
  path: string;
  kind: 'dir' | 'file';
}

const state = {
  spaces: [] as SpaceInfo[],
  lastOpened: undefined as string | undefined,
  route: null as Route | null,
  tree: null as TreeNode | null,
  treeError: '',
  expanded: new Set<string>(),
  /** The 'new note' input open in the tree, if any. */
  creating: null as { dir: string; value: string; error: string; busy: boolean } | null,
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const spaceSelect = $<HTMLSelectElement>('space-select');
const spaceInfo = $<HTMLDivElement>('space-info');
const treeNav = $<HTMLElement>('tree');
const main = $<HTMLElement>('main');

// ------------------------------------------------------------------ small helpers

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

function routeUrl(route: Route): string {
  const base = `/s/${encodeURIComponent(route.space)}/`;
  if (!route.path) return base;
  return base + encodePath(route.path) + (route.kind === 'dir' ? '/' : '');
}

function parseLocation(): Route | null {
  const match = /^\/s\/([^/]+)\/?(.*)$/.exec(location.pathname);
  if (!match) return null;
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const path = match[2].split('/').filter(Boolean).map(decode).join('/');
  return { space: decode(match[1]), path, kind: MARKDOWN.test(path) ? 'file' : 'dir' };
}

const displayName = (name: string) => name.replace(MARKDOWN, '');
const formatDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function currentSpace(): SpaceInfo | undefined {
  return state.spaces.find((s) => s.name === state.route?.space);
}

// ------------------------------------------------------------------ navigation

async function navigate(url: string, push = true): Promise<void> {
  if (!(await leaveEditor())) return;
  if (push) history.pushState(null, '', url);
  await showLocation();
}

async function showLocation(): Promise<void> {
  let route = parseLocation();
  if (!route) {
    const name = state.lastOpened && state.spaces.some((s) => s.name === state.lastOpened)
      ? state.lastOpened
      : state.spaces[0]?.name;
    if (!name) {
      state.route = null;
      renderSpacePicker();
      renderTree();
      renderWelcome();
      return;
    }
    route = { space: name, path: '', kind: 'dir' };
    history.replaceState(null, '', routeUrl(route));
  }

  const spaceChanged = route.space !== state.route?.space;
  state.route = route;
  if (spaceChanged) {
    state.expanded = loadExpanded(route.space);
    state.tree = null;
    state.creating = null;
    renderSpacePicker();
    void api.setLastOpened(route.space).catch(() => {});
    state.lastOpened = route.space;
    await Promise.all([loadTree(), loadSettings()]);
  }
  expandTo(route.path);
  renderTree();
  await renderMain();
}

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest('a');
  const href = link?.getAttribute('href');
  if (!link || !href || link.target || !href.startsWith('/s/')) return;
  event.preventDefault();
  navigate(href);
});

window.addEventListener('popstate', async () => {
  // The URL has already changed; if the reader keeps editing, put it back.
  const editingUrl = state.route ? routeUrl(state.route) : '/';
  if (!(await leaveEditor())) return history.pushState(null, '', editingUrl);
  await showLocation();
});

window.addEventListener('beforeunload', (event) => {
  if (editor?.isDirty()) event.preventDefault(); // the browser asks before leaving
});

// 'e' edits the note on screen (when not typing somewhere).
document.addEventListener('keydown', (event) => {
  if (event.key !== 'e' || event.metaKey || event.ctrlKey || event.altKey || editor) return;
  const target = event.target as HTMLElement;
  if (target.closest('input, textarea, select, [contenteditable], dialog')) return;
  event.preventDefault();
  void startEditing();
});

// ------------------------------------------------------------------ the MurderSpace picker

function renderSpacePicker(): void {
  spaceSelect.replaceChildren(
    ...state.spaces.map((s) => {
      const suffix = s.status === 'loading' ? ' (loading…)' : s.status === 'error' ? ' (error)' : '';
      return el('option', { value: s.name, textContent: s.name + suffix });
    }),
    el('option', { value: ADD_SPACE, textContent: '+ Add MurderSpace…' }),
  );
  if (!state.spaces.length) spaceSelect.prepend(el('option', { value: '', textContent: 'No MurderSpaces yet' }));
  spaceSelect.value = state.route?.space ?? '';

  const space = currentSpace();
  spaceInfo.replaceChildren();
  if (space?.kind === 'git') {
    const refresh = el('button', { className: 'link-button', textContent: 'refresh', title: 'Fetch the latest commit' });
    refresh.disabled = space.status === 'loading';
    refresh.addEventListener('click', () => {
      refresh.disabled = true;
      api.refresh(space.name).catch((err: Error) => alert(err.message));
    });
    spaceInfo.append(el('span', { className: 'badge', textContent: 'git · read-only' }), ' ', refresh);
  }
  if (space) spaceInfo.title = space.source + (space.branch ? ` (${space.branch})` : '');
}

spaceSelect.addEventListener('change', () => {
  const value = spaceSelect.value;
  if (value === ADD_SPACE) {
    spaceSelect.value = state.route?.space ?? '';
    openAddDialog();
  } else if (value) {
    navigate(routeUrl({ space: value, path: '', kind: 'dir' }));
  }
});

// ------------------------------------------------------------------ the tree

async function loadTree(): Promise<void> {
  const route = state.route;
  if (!route) return;
  try {
    state.tree = await api.tree(route.space);
    state.treeError = '';
  } catch (err) {
    state.tree = null;
    state.treeError = (err as Error).message;
  }
}

function loadExpanded(space: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(`muninn.expanded.${space}`) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function saveExpanded(): void {
  if (state.route) localStorage.setItem(`muninn.expanded.${state.route.space}`, JSON.stringify([...state.expanded]));
}

/** Opens every directory above path, so the selected item is visible in the tree. */
function expandTo(path: string): void {
  const parts = path.split('/').filter(Boolean);
  const dirs = state.route?.kind === 'file' ? parts.slice(0, -1) : parts;
  for (let i = 1; i <= dirs.length; i++) state.expanded.add(dirs.slice(0, i).join('/'));
  saveExpanded();
}

function renderTree(): void {
  const route = state.route;
  if (!route) return void treeNav.replaceChildren();
  if (!state.tree) {
    const message = currentSpace()?.status === 'loading' ? 'Loading…' : state.treeError;
    return void treeNav.replaceChildren(el('p', { className: 'muted', textContent: message }));
  }

  const rootRow = el(
    'div',
    { className: 'row tree-root' + (route.kind === 'dir' && route.path === '' ? ' selected' : '') },
    el('a', { href: routeUrl({ space: route.space, path: '', kind: 'dir' }), textContent: route.space }),
    addNoteButton(''),
  );
  const children = state.tree.children ?? [];
  renderingTree = true;
  treeNav.replaceChildren(
    rootRow,
    children.length || state.creating?.dir === ''
      ? treeList(children, route, '')
      : el('p', { className: 'muted', textContent: 'No markdown files here.' }),
  );
  renderingTree = false;

  // Rebuilding the tree (after a change on disk, say) must not lose what is being typed.
  const input = treeNav.querySelector<HTMLInputElement>('.new-note input');
  if (input && document.activeElement !== input) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

function treeList(nodes: TreeNode[], route: Route, dir: string): HTMLUListElement {
  return el(
    'ul',
    { className: 'tree' },
    state.creating?.dir === dir ? newNoteItem(state.creating) : null,
    ...nodes.map((node) => treeItem(node, route)),
  );
}

// ------------------------------------------------------------------ deleting notes

/** The trash can shown on a note's row in the tree. */
function deleteNoteButton(node: TreeNode): HTMLButtonElement | null {
  if (currentSpace()?.readOnly) return null;
  const button = el('button', { className: 'row-action delete-note', title: `Delete ${node.path}` });
  button.append(trashIcon());
  button.addEventListener('click', (event) => {
    event.preventDefault();
    void deleteNote(node.path);
  });
  return button;
}

async function deleteNote(path: string): Promise<void> {
  const route = state.route;
  if (!route) return;
  const ok = await confirmAction(
    'Delete note?',
    `“${path}” will be deleted from disk. Its directory is left as it is. If the MurderSpace is in git, it can be got back from there.`,
    'Delete',
  );
  if (!ok) return;

  try {
    await api.deleteNote(route.space, path);
  } catch (err) {
    showToast(`Not deleted: ${(err as Error).message}`);
    return;
  }
  await loadTree();
  // Showing the deleted note, or a directory it was the last note of? Move up to one still in the tree.
  const shownPath = state.route?.path ?? '';
  if (state.route?.space === route.space && (shownPath === path || !inTree(shownPath))) {
    let dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    while (dir && !inTree(dir)) dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
    navigate(routeUrl({ space: route.space, path: dir, kind: 'dir' }));
  } else {
    renderTree();
  }
}

/** Whether path is a directory or note shown in the tree ('' is the root, always there). */
function inTree(path: string): boolean {
  if (!path) return true;
  let nodes = state.tree?.children ?? [];
  const parts = path.split('/');
  for (let i = 0; i < parts.length; i++) {
    const node = nodes.find((n) => n.name === parts[i]);
    if (!node) return false;
    nodes = node.children ?? [];
  }
  return true;
}

function trashIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5');
  shape.setAttribute('fill', 'none');
  shape.setAttribute('stroke', 'currentColor');
  shape.setAttribute('stroke-width', '1.4');
  shape.setAttribute('stroke-linecap', 'round');
  shape.setAttribute('stroke-linejoin', 'round');
  svg.append(shape);
  return svg;
}

// ------------------------------------------------------------------ new notes

/** True while the tree is being rebuilt, when the input losing focus is not the reader leaving it. */
let renderingTree = false;

/** The '+' shown on a directory row; it opens an input for a new note in that directory. */
function addNoteButton(dir: string): HTMLButtonElement | null {
  if (currentSpace()?.readOnly) return null;
  const button = el('button', {
    className: 'row-action add-note',
    textContent: '+',
    title: `New note in ${dir || state.route?.space || 'this MurderSpace'}`,
  });
  button.addEventListener('click', (event) => {
    event.preventDefault();
    state.creating = { dir, value: '', error: '', busy: false };
    if (dir) {
      state.expanded.add(dir);
      saveExpanded();
    }
    renderTree();
  });
  return button;
}

function newNoteItem(creating: NonNullable<typeof state.creating>): HTMLLIElement {
  const input = el('input', {
    value: creating.value,
    placeholder: 'Note name, or path/to/note',
    spellcheck: false,
    disabled: creating.busy,
  });
  input.title = 'Enter creates the note; folders in the path are created too. Escape cancels.';
  input.addEventListener('input', () => {
    creating.value = input.value;
    creating.error = '';
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void submitNewNote(creating);
    if (event.key === 'Escape') cancelNewNote();
  });
  input.addEventListener('blur', () => {
    if (!renderingTree && !creating.busy) cancelNewNote();
  });
  return el(
    'li',
    { className: 'new-note' },
    el('div', { className: 'row' }, el('span', { className: 'twisty', textContent: '+' }), input),
    creating.error ? el('p', { className: 'error', textContent: creating.error }) : null,
  );
}

function cancelNewNote(): void {
  if (!state.creating) return;
  state.creating = null;
  renderTree();
}

async function submitNewNote(creating: NonNullable<typeof state.creating>): Promise<void> {
  const route = state.route;
  const typed = creating.value.trim();
  if (!route || !typed || creating.busy) return;
  // A leading '/' starts from the MurderSpace root; anything else is inside the directory clicked.
  const path = typed.startsWith('/') ? typed.slice(1) : creating.dir ? `${creating.dir}/${typed}` : typed;

  creating.busy = true;
  try {
    const note = await api.createNote(route.space, path);
    state.creating = null;
    await loadTree();
    await navigate(routeUrl({ space: route.space, path: note.path, kind: 'file' }));
    await startEditing(); // a new note holds only its title: start writing
  } catch (err) {
    creating.busy = false;
    creating.error = (err as Error).message;
    renderTree();
  }
}

function treeItem(node: TreeNode, route: Route): HTMLLIElement {
  const selected = node.path === route.path && node.type === route.kind;
  const link = el('a', {
    href: routeUrl({ space: route.space, path: node.path, kind: node.type }),
    textContent: node.type === 'file' ? displayName(node.name) : node.name,
    title: node.path,
  });

  if (node.type === 'file') {
    return el(
      'li',
      { className: 'file' },
      el('div', { className: 'row' + (selected ? ' selected' : '') }, el('span', { className: 'twisty' }), link, deleteNoteButton(node)),
    );
  }

  const open = state.expanded.has(node.path);
  const twisty = el('button', { className: 'twisty', textContent: '▸', title: open ? 'Collapse' : 'Expand' });
  twisty.setAttribute('aria-expanded', String(open));
  twisty.addEventListener('click', () => {
    if (state.expanded.has(node.path)) state.expanded.delete(node.path);
    else state.expanded.add(node.path);
    saveExpanded();
    renderTree();
  });

  return el(
    'li',
    { className: 'dir' + (open ? ' open' : '') },
    el('div', { className: 'row' + (selected ? ' selected' : '') }, twisty, link, addNoteButton(node.path)),
    open ? treeList(node.children ?? [], route, node.path) : null,
  );
}

// ------------------------------------------------------------------ the main view

let renderCount = 0;

async function renderMain(keepScroll = false): Promise<void> {
  const route = state.route;
  if (!route || editor) return;
  const ticket = ++renderCount;
  const scroll = keepScroll ? main.scrollTop : 0;
  const space = state.spaces.find((s) => s.name === route.space);

  if (!space) return showMessage('Unknown MurderSpace', `There is no MurderSpace called “${route.space}”.`);
  if (space.status === 'loading') return showMessage(space.name, space.kind === 'git' ? `Fetching ${space.source}…` : 'Loading…');
  if (space.status === 'error') return showMessage(space.name, space.error ?? 'This MurderSpace could not be opened.', true);

  try {
    const content = route.kind === 'file' ? await fileView(route) : await dirView(route);
    if (ticket !== renderCount) return; // a newer navigation won
    main.replaceChildren(breadcrumbs(route), content);
    main.scrollTop = scroll;
    if (!keepScroll && location.hash) {
      document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
    }
  } catch (err) {
    if (ticket === renderCount) showMessage('Not available', (err as Error).message, true);
  }
}

// ------------------------------------------------------------------ task lists

/** How the reader has sorted and filtered the tables of the note on screen. */
let tables: { key: string; states: TableState[] } = { key: '', states: [] };

/** The note on screen, and the modification time of the version shown. */
let shown: { space: string; path: string; mtime: number } | null = null;

/** Saves run one after another, each using the modification time the previous one returned. */
let saving: Promise<void> = Promise.resolve();

/** Lets the checkboxes of a task list be ticked; each tick is saved into the markdown file. */
function enableTasks(article: HTMLElement): void {
  for (const box of article.querySelectorAll<HTMLInputElement>('input[type=checkbox][data-line]')) {
    box.disabled = false;
    box.title = 'Tick to save into the file';
  }
  article.addEventListener('change', (event) => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox' || !box.dataset.line) return;
    const line = Number(box.dataset.line);
    const done = box.checked;
    saving = saving.then(() => saveTask(box, line, done));
  });
}

async function saveTask(box: HTMLInputElement, line: number, done: boolean): Promise<void> {
  const note = shown;
  if (!note) return;
  box.classList.add('saving');
  try {
    const result = await api.setTask(note.space, { path: note.path, line, done, mtime: note.mtime });
    note.mtime = result.mtime;
  } catch (err) {
    box.checked = !done;
    showToast(`Not saved: ${(err as Error).message}`);
    await renderMain(true); // show the file as it is now
  } finally {
    box.classList.remove('saving');
  }
}

function showMessage(title: string, text: string, isError = false): void {
  document.title = `${title} · Muninn`;
  main.replaceChildren(el('div', { className: 'message' }, el('h1', { textContent: title }), el('p', { className: isError ? 'error' : 'muted', textContent: text })));
}

// ------------------------------------------------------------------ editing

let editor: NoteEditor | null = null;

/** Opens the editor on the note on screen. */
async function startEditing(): Promise<void> {
  const route = state.route;
  if (!route || route.kind !== 'file' || editor || currentSpace()?.readOnly) return;
  try {
    const { openEditor } = await import('./editor.ts'); // loaded on first use
    const opened = await openEditor({
      space: route.space,
      path: route.path,
      container: main,
      onClose: () => {
        editor = null;
        main.classList.remove('editing');
        void renderMain();
      },
    });
    editor = opened;
    main.classList.add('editing');
  } catch (err) {
    showToast(`Cannot edit: ${(err as Error).message}`);
  }
}

/** Closes the editor before showing something else. Resolves false if the reader keeps editing. */
async function leaveEditor(): Promise<boolean> {
  if (!editor) return true;
  if (editor.isDirty()) {
    const ok = await confirmAction('Discard changes?', 'This note has unsaved changes. Leave the editor and lose them?', 'Discard');
    if (!ok) return false;
  }
  editor?.destroy();
  editor = null;
  main.classList.remove('editing');
  return true;
}

function breadcrumbs(route: Route): HTMLElement {
  const parts = route.path.split('/').filter(Boolean);
  const nav = el('nav', { className: 'breadcrumbs' });
  nav.append(el('a', { href: routeUrl({ space: route.space, path: '', kind: 'dir' }), textContent: route.space }));
  parts.forEach((part, i) => {
    const isLast = i === parts.length - 1;
    const path = parts.slice(0, i + 1).join('/');
    nav.append(el('span', { className: 'sep', textContent: '/' }));
    nav.append(
      isLast
        ? el('span', { textContent: part })
        : el('a', { href: routeUrl({ space: route.space, path, kind: 'dir' }), textContent: part }),
    );
  });
  if (route.kind === 'file' && !currentSpace()?.readOnly) {
    const edit = el('button', { className: 'edit-button', textContent: 'Edit', title: 'Edit this note (e)' });
    edit.addEventListener('click', () => void startEditing());
    nav.append(edit);
  }
  return nav;
}

async function fileView(route: Route): Promise<HTMLElement> {
  const file = await api.file(route.space, route.path);
  document.title = `${file.title} · Muninn`;
  const article = el('article', { className: 'markdown-body' });
  article.innerHTML = file.html; // already sanitised by the server
  shown = { space: route.space, path: route.path, mtime: file.mtime };
  if (!currentSpace()?.readOnly) enableTasks(article);

  // Sorting and filtering are kept when the same note is redisplayed (after an edit in neovim, say).
  const key = `${route.space}\u0000${route.path}`;
  tables = { key, states: enhanceTables(article, tables.key === key ? tables.states : []) };
  return el(
    'div',
    { className: 'page' },
    article,
    el('footer', { className: 'muted', textContent: `${route.path} · modified ${formatDate(file.mtime)}` }),
  );
}

async function dirView(route: Route): Promise<HTMLElement> {
  const dir = await api.dir(route.space, route.path);
  const name = route.path.split('/').pop() || route.space;
  document.title = `${name} · Muninn`;
  const list = dir.entries.length
    ? el('ul', { className: 'listing' }, ...dir.entries.map((entry) => listingItem(route.space, entry)))
    : el('p', { className: 'muted', textContent: 'No markdown files here.' });
  return el('div', { className: 'page' }, el('h1', { textContent: name }), list);
}

function listingItem(space: string, entry: DirEntry): HTMLLIElement {
  const isDir = entry.type === 'dir';
  const meta = isDir
    ? `${entry.name}/ · ${entry.noteCount} note${entry.noteCount === 1 ? '' : 's'}`
    : `${entry.name} · ${formatDate(entry.mtime)}`;
  const tasks = entry.tasks
    ? el('span', {
        className: 'task-count' + (entry.tasks.done === entry.tasks.total ? ' all-done' : ''),
        textContent: `✓ ${entry.tasks.done}/${entry.tasks.total}`,
        title: `${entry.tasks.done} of ${entry.tasks.total} tasks done`,
      })
    : null;
  return el(
    'li',
    { className: isDir ? 'dir' : 'file' },
    el('a', { href: routeUrl({ space, path: entry.path, kind: entry.type }), className: 'title' }, el('span', { className: 'icon', textContent: isDir ? '📁' : '📄' }), entry.title),
    el('div', { className: 'meta muted' }, meta, tasks),
    entry.summary ? el('p', { className: 'summary', textContent: entry.summary }) : null,
  );
}

function renderWelcome(): void {
  document.title = 'Muninn';
  const add = el('button', { textContent: 'Add a MurderSpace' });
  add.addEventListener('click', openAddDialog);
  main.replaceChildren(
    el(
      'div',
      { className: 'message' },
      el('h1', { textContent: 'Welcome to Muninn' }),
      el('p', { textContent: 'A MurderSpace is a directory of markdown notes, or a git repository of them. Add one to start.' }),
      add,
    ),
  );
}

// ------------------------------------------------------------------ adding a MurderSpace

const dialog = $<HTMLDialogElement>('add-dialog');
const form = $<HTMLFormElement>('add-form');
const addError = $<HTMLParagraphElement>('add-error');

function openAddDialog(): void {
  form.reset();
  addError.hidden = true;
  updateDialogKind();
  dialog.showModal();
}

function updateDialogKind(): void {
  const kind = (form.elements.namedItem('kind') as RadioNodeList).value;
  form.dataset.kind = kind;
  (form.elements.namedItem('path') as HTMLInputElement).required = kind === 'local';
  (form.elements.namedItem('git') as HTMLInputElement).required = kind === 'git';
}

form.addEventListener('change', updateDialogKind);
$('add-cancel').addEventListener('click', () => dialog.close());

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const value = (key: string) => String(data.get(key) ?? '').trim();
  const isGit = value('kind') === 'git';
  const submit = $<HTMLButtonElement>('add-submit');
  submit.disabled = true;
  try {
    const space = await api.addSpace({
      name: value('name'),
      ...(isGit ? { git: value('git'), branch: value('branch') || undefined } : { path: value('path') }),
    });
    await loadSpaces();
    dialog.close();
    navigate(routeUrl({ space: space.name, path: '', kind: 'dir' }));
  } catch (err) {
    addError.textContent = (err as Error).message;
    addError.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

// ------------------------------------------------------------------ MurderSpace settings (.muninn.json)

/** Reads the settings of the current MurderSpace and applies them to the page. */
async function loadSettings(): Promise<void> {
  const space = state.route?.space;
  if (!space) return;
  let settings: SpaceSettings = DEFAULT_SETTINGS;
  try {
    const res = await api.settings(space);
    settings = res.settings;
    if (res.warnings.length) showToast(res.warnings.join('\n'));
  } catch {
    // space not ready yet: keep the defaults until it is
  }
  if (space === state.route?.space) applySettings(settings);
}

function applySettings(settings: SpaceSettings): void {
  document.body.dataset.completedTasks = settings.completedTasks;
}

// ------------------------------------------------------------------ live updates

async function loadSpaces(): Promise<void> {
  const res = await api.spaces();
  state.spaces = res.spaces;
  state.lastOpened ??= res.lastOpened;
}

let treeTimer: number | undefined;

function onServerEvent(event: ServerEvent): void {
  if (event.type === 'spaces') {
    const before = currentSpace()?.status;
    void loadSpaces().then(async () => {
      renderSpacePicker();
      const after = currentSpace()?.status;
      if (state.route && before !== after) {
        await Promise.all([loadTree(), loadSettings()]);
        renderTree();
        await renderMain();
      }
    });
    return;
  }

  const route = state.route;
  if (!route || event.space !== route.space) return;
  if (event.type === 'settings') return void loadSettings();
  if (event.paths.includes('')) void loadSettings(); // the whole space was (re)loaded

  // Refresh the tree for any change: files may have been added, removed or renamed.
  clearTimeout(treeTimer);
  treeTimer = window.setTimeout(async () => {
    await loadTree();
    renderTree();
  }, 100);

  const touchesView = event.paths.some((p) => {
    if (p === '') return true;
    if (route.kind === 'file') return p === route.path || !MARKDOWN.test(p); // the note itself, or an image it shows
    const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    return parent === route.path || p.startsWith(route.path ? route.path + '/' : '');
  });
  if (!touchesView) return;
  if (editor) {
    if (route.kind === 'file' && event.paths.includes(route.path)) void editor.diskChanged();
  } else {
    void renderMain(true);
  }
}

function listen(): void {
  const source = new EventSource('/api/events');
  source.onmessage = (message) => onServerEvent(JSON.parse(message.data) as ServerEvent);
}

// ------------------------------------------------------------------ start

async function start(): Promise<void> {
  try {
    await loadSpaces();
  } catch (err) {
    showMessage('Muninn is not answering', (err as Error).message, true);
    return;
  }
  listen();
  await showLocation();
}

void start();
