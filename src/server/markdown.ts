// Markdown rendering, front matter, and the title and summary shown in directory listings.

import fs from 'node:fs/promises';
import path from 'node:path';
import hljs from 'highlight.js';
import MarkdownIt, { type StateCore, type Token } from 'markdown-it';
import sanitizeHtml from 'sanitize-html';
import { parse as parseYaml } from 'yaml';
import type { TaskCount } from '../shared/types.ts';
import { MARKDOWN } from './paths.ts';

const SUMMARY_LENGTH = 200;

// ---------------------------------------------------------------- front matter

export interface FrontMatter {
  data: Record<string, unknown>;
  body: string;
  /** Line number (0-based) in the file where body starts. */
  bodyLine: number;
}

const YAML_FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const TOML_FRONT = /^\+\+\+[ \t]*\r?\n[\s\S]*?\r?\n\+\+\+[ \t]*(?:\r?\n|$)/;

/** Splits off YAML front matter. TOML front matter (Hugo's +++) is removed but not read. */
export function parseFrontMatter(src: string): FrontMatter {
  const text = src.replace(/^\uFEFF/, '');
  const split = (data: Record<string, unknown>, length: number): FrontMatter => ({
    data,
    body: text.slice(length),
    bodyLine: text.slice(0, length).split('\n').length - 1,
  });
  const yaml = YAML_FRONT.exec(text);
  if (yaml) {
    let data: unknown;
    try {
      data = parseYaml(yaml[1]);
    } catch {
      data = {};
    }
    const isObject = typeof data === 'object' && data !== null && !Array.isArray(data);
    return split(isObject ? (data as Record<string, unknown>) : {}, yaml[0].length);
  }
  const toml = TOML_FRONT.exec(text);
  return split({}, toml ? toml[0].length : 0);
}

// ---------------------------------------------------------------- markdown-it setup

const md = new MarkdownIt({
  html: true, // raw HTML is allowed, then cleaned by sanitize-html below
  linkify: true,
  highlight(code, lang) {
    const language = lang && hljs.getLanguage(lang) ? lang : '';
    if (!language) return '';
    const html = hljs.highlight(code, { language, ignoreIllegals: true }).value;
    return `<pre><code class="hljs language-${language}">${html}</code></pre>`;
  },
});

/** GitHub style heading ids, so '#some-heading' links work. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

md.core.ruler.push('heading_ids', (state: StateCore) => {
  const used = new Map<string, number>();
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'heading_open' || tokens[i].attrGet('id')) continue;
    const base = slugify(inlineText(tokens[i + 1])) || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    tokens[i].attrSet('id', n === 0 ? base : `${base}-${n}`);
  }
});

/** What the parser learns about a file while parsing it. */
type ParseEnv = {
  /** Line in the file where the markdown body starts (after front matter). */
  lineOffset?: number;
  tasks?: TaskCount;
};

/**
 * '- [ ] todo' and '- [x] done' become checkboxes. Each one records the line of the file
 * it came from (data-line), so ticking it in the browser can change that line.
 * They are rendered disabled; the browser enables them when the MurderSpace can be written.
 */
md.core.ruler.push('task_lists', (state: StateCore) => {
  const env = state.env as ParseEnv;
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i];
    if (inline.type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue;
    const first = inline.children?.[0];
    const match = first?.type === 'text' ? /^\[([ xX])\]\s+/.exec(first.content) : null;
    if (!first || !match) continue;

    const done = match[1] !== ' ';
    const line = (tokens[i - 2].map?.[0] ?? -1) + (env.lineOffset ?? 0);
    env.tasks ??= { done: 0, total: 0 };
    env.tasks.total++;
    if (done) env.tasks.done++;

    first.content = first.content.slice(match[0].length);
    const box = new state.Token('html_inline', '', 0);
    box.content = `<input type="checkbox" disabled data-line="${line}"${done ? ' checked' : ''}><span class="task-text">`;
    const close = new state.Token('html_inline', '', 0);
    close.content = '</span>';
    // The item's own text is wrapped, so styling a ticked item leaves a nested list alone.
    inline.children!.unshift(box);
    inline.children!.push(close);
    tokens[i - 2].attrJoin('class', 'task-list-item');
  }
});

function inlineText(token: Token | undefined): string {
  if (!token?.children) return token?.content ?? '';
  return token.children
    .map((t: Token) => {
      if (t.type === 'text' || t.type === 'code_inline') return t.content;
      if (t.type === 'softbreak' || t.type === 'hardbreak') return ' ';
      return '';
    })
    .join('');
}

// ---------------------------------------------------------------- links

export interface LinkContext {
  space: string;
  /** Path of the markdown file being rendered, relative to the MurderSpace root. */
  filePath: string;
}

export function encodePath(rel: string): string {
  return rel.split('/').map(encodeURIComponent).join('/');
}

/**
 * Rewrites a link or image URL found in a markdown file:
 *   other.md        -> /s/<space>/<dir>/other.md      (opened inside Muninn)
 *   sub/            -> /s/<space>/<dir>/sub/          (directory listing)
 *   pics/cat.png    -> /api/spaces/<space>/raw/<dir>/pics/cat.png
 * A path starting with '/' is taken from the MurderSpace root.
 * Absolute URLs (https:, mailto:, ...) and '#anchors' are left alone.
 */
export function rewriteUrl(url: string, ctx: LinkContext, kind: 'link' | 'image'): string {
  if (!url || url.startsWith('#') || url.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(url)) return url;

  const hashAt = url.indexOf('#');
  const hash = hashAt >= 0 ? url.slice(hashAt) : '';
  let target = (hashAt >= 0 ? url.slice(0, hashAt) : url).replace(/\?.*$/, '');
  try {
    target = decodeURIComponent(target);
  } catch {
    // keep it as written
  }

  const dir = path.posix.dirname(ctx.filePath);
  const isDir = target.endsWith('/') || target === '.' || target === '..';
  let resolved = target.startsWith('/')
    ? path.posix.normalize(target.slice(1) || '.')
    : path.posix.join(dir === '.' ? '' : dir, target);
  resolved = resolved.replace(/\/+$/, '');
  if (resolved === '.') resolved = '';
  if (resolved === '..' || resolved.startsWith('../')) return '#';

  const space = encodeURIComponent(ctx.space);
  if (kind === 'link' && MARKDOWN.test(resolved)) return `/s/${space}/${encodePath(resolved)}${hash}`;
  if (kind === 'link' && (isDir || !path.posix.extname(resolved))) {
    return `/s/${space}/${resolved ? encodePath(resolved) + '/' : ''}`;
  }
  return `/api/spaces/${space}/raw/${encodePath(resolved)}`;
}

function isExternal(url: string): boolean {
  return /^(https?:)?\/\//i.test(url) || /^mailto:/i.test(url);
}

// ---------------------------------------------------------------- rendering

function sanitize(html: string, ctx: LinkContext): string {
  return sanitizeHtml(html, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'img', 'input', 'details', 'summary', 'del', 's', 'ins', 'mark', 'kbd', 'sup', 'sub', 'dl', 'dt', 'dd',
    ]),
    allowedAttributes: {
      '*': ['id', 'class', 'title', 'align'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      input: ['type', 'checked', 'disabled', 'data-line'],
      ol: ['start'],
      th: ['style', 'colspan', 'rowspan'],
      td: ['style', 'colspan', 'rowspan'],
      details: ['open'],
    },
    allowedStyles: { '*': { 'text-align': [/^(left|right|center)$/] } },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['http', 'https', 'data'] },
    exclusiveFilter: (frame) => frame.tag === 'input' && frame.attribs.type !== 'checkbox',
    transformTags: {
      a: (tagName, attribs) => {
        if (attribs.href === undefined) return { tagName, attribs };
        const href = rewriteUrl(attribs.href ?? '', ctx, 'link');
        const result: Record<string, string> = { ...attribs, href };
        if (isExternal(href)) Object.assign(result, { target: '_blank', rel: 'noopener noreferrer' });
        return { tagName, attribs: result };
      },
      img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, src: rewriteUrl(attribs.src ?? '', ctx, 'image') } }),
      input: (tagName, attribs) => ({ tagName, attribs: { ...attribs, disabled: '' } }),
    },
  });
}

export function renderMarkdown(src: string, ctx: LinkContext): { html: string; title: string } {
  const { data, body, bodyLine } = parseFrontMatter(src);
  const env: ParseEnv = { lineOffset: bodyLine };
  const tokens = md.parse(body, env);
  const html = sanitize(md.renderer.render(tokens, md.options, {}), ctx);
  return { html, title: findTitle(data, tokens, path.posix.basename(ctx.filePath)) };
}

// ---------------------------------------------------------------- titles and summaries

export interface NoteInfo {
  title: string;
  summary: string;
  /** Present when the note has task list items. */
  tasks?: TaskCount;
}

function stringField(data: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/** Title: front matter 'title', else the first '# heading', else the file name. */
function findTitle(data: Record<string, unknown>, tokens: Token[], fileName: string): string {
  const fromFront = stringField(data, 'title');
  if (fromFront) return fromFront;
  const h1 = tokens.findIndex((t) => t.type === 'heading_open' && t.tag === 'h1');
  const fromHeading = h1 >= 0 ? inlineText(tokens[h1 + 1]).trim() : '';
  return fromHeading || fileName.replace(MARKDOWN, '');
}

/** Summary: front matter 'summary' or 'description', else the first paragraph of text. */
function findSummary(data: Record<string, unknown>, tokens: Token[]): string {
  const fromFront = stringField(data, 'summary', 'description');
  if (fromFront) return truncate(fromFront.replace(/\s+/g, ' '));

  // Prefer a top level paragraph; fall back to one inside a list or quote.
  const paragraphs = tokens.flatMap((t, i) => (t.type === 'paragraph_open' ? [{ level: t.level, inline: tokens[i + 1] }] : []));
  const texts = (list: typeof paragraphs) =>
    list.map((p) => inlineText(p.inline).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const text = texts(paragraphs.filter((p) => p.level === 0))[0] ?? texts(paragraphs)[0] ?? '';
  return truncate(text);
}

function truncate(text: string): string {
  if (text.length <= SUMMARY_LENGTH) return text;
  const cut = text.slice(0, SUMMARY_LENGTH);
  const space = cut.lastIndexOf(' ');
  return (space > SUMMARY_LENGTH / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '') + '…';
}

export function extractInfo(src: string, fileName: string): NoteInfo {
  const { data, body } = parseFrontMatter(src);
  const env: ParseEnv = {};
  const tokens = md.parse(body, env);
  const info: NoteInfo = { title: findTitle(data, tokens, fileName), summary: findSummary(data, tokens) };
  if (env.tasks) info.tasks = env.tasks;
  return info;
}

const infoCache = new Map<string, { mtimeMs: number; size: number; info: NoteInfo }>();

/** Reads a note's title and summary, cached until the file changes. */
export async function readNoteInfo(abs: string): Promise<NoteInfo & { mtime: number }> {
  const stat = await fs.stat(abs);
  const cached = infoCache.get(abs);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return { ...cached.info, mtime: stat.mtimeMs };
  }
  const info = extractInfo(await fs.readFile(abs, 'utf8'), path.basename(abs));
  infoCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, info });
  return { ...info, mtime: stat.mtimeMs };
}
