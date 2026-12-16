// The note editor: CodeMirror with optional vim key bindings, and a live preview.
// It is loaded only when a note is first edited, so viewing notes stays light.
//
//   Save:   :w   Ctrl/Cmd-S   the Save button        Close:  :q   (:q! discards)   the Close button
//   Both:   :wq  :x

import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { Vim, vim } from '@replit/codemirror-vim';
import { basicSetup } from 'codemirror';
import { ApiError, api } from './api.ts';
import { confirmAction, el, showToast } from './ui.ts';

export interface EditorOptions {
  space: string;
  path: string;
  /** Where the editor is drawn. */
  container: HTMLElement;
  /** Called when the editor is closed (Close, :q, :wq); the caller redisplays the note. */
  onClose: () => void;
}

export interface NoteEditor {
  isDirty(): boolean;
  /** The note changed on disk (seen by the file watcher). */
  diskChanged(): Promise<void>;
  /** Removes the editor; it does not ask about unsaved changes. */
  destroy(): void;
}

const PREVIEW_DELAY_MS = 250;
const PREVIEW_KEY = 'muninn.editor.preview';

/** The editor on screen; the vim ex commands (:w, :q) act on it. */
let active: Editor | null = null;

Vim.defineEx('write', 'w', () => void active?.save());
Vim.defineEx('quit', 'q', (_cm, params) => void active?.close(/!/.test(params.input ?? '')));
Vim.defineEx('wq', 'wq', () => void active?.saveAndClose());
Vim.defineEx('xit', 'x', () => void active?.saveAndClose());

export async function openEditor(options: EditorOptions): Promise<NoteEditor> {
  const [source, prefs] = await Promise.all([
    api.source(options.space, options.path),
    api.preferences().catch(() => ({ vim: true })),
  ]);
  const editor = new Editor(options, source.content, source.mtime, prefs.vim);
  active = editor;
  return editor;
}

class Editor implements NoteEditor {
  private options: EditorOptions;
  private view: EditorView;
  private mtime: number;
  /** The document as last loaded or saved, to tell whether there are unsaved changes. */
  private savedDoc: Text;
  private vimCompartment = new Compartment();
  private saving = false;
  private previewTimer: number | undefined;
  private previewTicket = 0;

  private status: HTMLSpanElement;
  private banner: HTMLDivElement;
  private panes: HTMLDivElement;
  private preview: HTMLElement;

  constructor(options: EditorOptions, content: string, mtime: number, vimOn: boolean) {
    this.options = options;
    this.mtime = mtime;

    // ---- toolbar
    this.status = el('span', { className: 'editor-status' });
    const previewToggle = toggle('Preview', localStorage.getItem(PREVIEW_KEY) !== 'off', (on) => {
      localStorage.setItem(PREVIEW_KEY, on ? 'on' : 'off');
      this.panes.classList.toggle('with-preview', on);
      if (on) this.renderPreview();
    });
    const vimToggle = toggle('Vim', vimOn, (on) => {
      this.view.dispatch({ effects: this.vimCompartment.reconfigure(on ? vim({ status: true }) : []) });
      this.view.focus();
      api.setPreferences({ vim: on }).catch((err: Error) => showToast(`Preference not saved: ${err.message}`));
    });
    const saveButton = el('button', { className: 'primary', textContent: 'Save', title: 'Save (Ctrl/Cmd-S, or :w in vim)' });
    saveButton.addEventListener('click', () => void this.save());
    const closeButton = el('button', { textContent: 'Close', title: 'Stop editing (:q in vim)' });
    closeButton.addEventListener('click', () => void this.close(false));

    const toolbar = el(
      'div',
      { className: 'editor-toolbar' },
      el('span', { className: 'editor-path', textContent: options.path }),
      this.status,
      el('span', { className: 'editor-spacer' }),
      previewToggle,
      vimToggle,
      saveButton,
      closeButton,
    );
    this.banner = el('div', { className: 'editor-banner', hidden: true });

    // ---- editor and preview
    const editorPane = el('div', { className: 'editor-pane' });
    this.preview = el('article', { className: 'markdown-body' });
    this.panes = el(
      'div',
      { className: 'editor-panes' + (localStorage.getItem(PREVIEW_KEY) !== 'off' ? ' with-preview' : '') },
      editorPane,
      el('div', { className: 'preview-pane' }, this.preview),
    );
    options.container.replaceChildren(el('div', { className: 'editor-page' }, toolbar, this.banner, this.panes));

    this.view = new EditorView({ parent: editorPane, state: this.createState(content, vimOn) });
    this.savedDoc = this.view.state.doc;
    this.updateStatus();
    this.renderPreview();
    this.view.focus();
  }

  private createState(content: string, vimOn: boolean): EditorState {
    return EditorState.create({
      doc: content,
      extensions: [
        this.vimCompartment.of(vimOn ? vim({ status: true }) : []), // vim's keys must come before the others
        basicSetup,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        EditorView.lineWrapping,
        // Keep Windows line endings in files that have them.
        content.includes('\r\n') ? EditorState.lineSeparator.of('\r\n') : [],
        keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (void this.save(), true) }]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          this.updateStatus();
          this.schedulePreview();
        }),
      ],
    });
  }

  isDirty(): boolean {
    return !this.view.state.doc.eq(this.savedDoc);
  }

  private updateStatus(text?: string): void {
    this.status.textContent = text ?? (this.isDirty() ? 'Unsaved changes' : 'Saved');
    this.status.classList.toggle('dirty', this.isDirty());
  }

  // ---- saving

  /** Saves; returns true if the note on disk now holds what is in the editor. */
  async save(overwrite = false): Promise<boolean> {
    if (this.saving) return false;
    if (!this.isDirty() && !overwrite) return true;
    this.saving = true;
    this.updateStatus('Saving…');
    const doc = this.view.state.doc;
    try {
      const result = await api.saveSource(this.options.space, {
        path: this.options.path,
        content: doc.toString(), // joined with the file's own line separator
        mtime: overwrite ? null : this.mtime,
      });
      this.mtime = result.mtime;
      this.savedDoc = doc;
      this.banner.hidden = true;
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        this.saving = false;
        const ok = await confirmAction(
          'Changed on disk',
          `“${this.options.path}” has been saved somewhere else since you started editing. Overwrite it with your version?`,
          'Overwrite',
        );
        this.view.focus();
        return ok ? this.save(true) : false;
      }
      showToast(`Not saved: ${(err as Error).message}`);
      return false;
    } finally {
      this.saving = false;
      this.updateStatus();
    }
  }

  async saveAndClose(): Promise<void> {
    if (await this.save()) this.close(true);
  }

  /** Closes the editor. With unsaved changes it asks first, unless force (:q!). */
  async close(force: boolean): Promise<void> {
    if (!force && this.isDirty()) {
      const ok = await confirmAction('Discard changes?', 'This note has unsaved changes. Close the editor and lose them?', 'Discard');
      if (!ok) return this.view.focus();
    }
    this.destroy();
    this.options.onClose();
  }

  destroy(): void {
    clearTimeout(this.previewTimer);
    this.view.destroy();
    if (active === this) active = null;
  }

  // ---- changes on disk

  async diskChanged(): Promise<void> {
    let source;
    try {
      source = await api.source(this.options.space, this.options.path);
    } catch {
      return this.showBanner('This note is no longer on disk (deleted or renamed). Saving will fail.', []);
    }
    if (source.mtime === this.mtime) return; // our own save

    // Compare text the same way the editor holds it (line separators aside).
    const disk = source.content.replace(/\r\n/g, '\n');
    if (disk === this.view.state.doc.toString().replace(/\r\n/g, '\n')) {
      this.mtime = source.mtime;
      this.savedDoc = this.view.state.doc;
      return this.updateStatus();
    }
    if (!this.isDirty()) return this.load(source.content, source.mtime); // nothing to lose: follow the disk

    const load = el('button', { textContent: 'Load the disk version', title: 'Your unsaved changes are lost' });
    load.addEventListener('click', () => this.load(source.content, source.mtime));
    const keep = el('button', { textContent: 'Keep mine', title: 'Saving will ask before overwriting' });
    keep.addEventListener('click', () => {
      this.banner.hidden = true;
      this.view.focus();
    });
    this.showBanner('This note was changed on disk while you were editing it.', [load, keep]);
  }

  private load(content: string, mtime: number): void {
    const cursor = Math.min(this.view.state.selection.main.head, content.length);
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: content }, selection: { anchor: cursor } });
    this.mtime = mtime;
    this.savedDoc = this.view.state.doc;
    this.banner.hidden = true;
    this.updateStatus();
    this.view.focus();
  }

  private showBanner(text: string, buttons: HTMLButtonElement[]): void {
    this.banner.replaceChildren(el('span', { textContent: text }), ...buttons);
    this.banner.hidden = false;
  }

  // ---- preview

  private schedulePreview(): void {
    clearTimeout(this.previewTimer);
    this.previewTimer = window.setTimeout(() => this.renderPreview(), PREVIEW_DELAY_MS);
  }

  private async renderPreview(): Promise<void> {
    if (!this.panes.classList.contains('with-preview')) return;
    const ticket = ++this.previewTicket;
    try {
      const { html } = await api.preview(this.options.space, this.options.path, this.view.state.doc.toString());
      if (ticket !== this.previewTicket) return; // a newer preview is on its way
      const pane = this.preview.parentElement!;
      const scroll = pane.scrollTop;
      this.preview.innerHTML = html; // sanitised by the server
      pane.scrollTop = scroll;
    } catch (err) {
      if (ticket === this.previewTicket) this.preview.replaceChildren(el('p', { className: 'error', textContent: (err as Error).message }));
    }
  }
}

function toggle(label: string, on: boolean, onChange: (on: boolean) => void): HTMLLabelElement {
  const box = el('input', { type: 'checkbox', checked: on });
  box.addEventListener('change', () => onChange(box.checked));
  return el('label', { className: 'editor-toggle' }, box, label);
}
