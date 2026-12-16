import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { extractInfo, parseFrontMatter, renderMarkdown, rewriteUrl, slugify } from '../src/server/markdown.ts';

describe('extractInfo', () => {
  test('uses front matter title and summary first', () => {
    const info = extractInfo('---\ntitle: T\nsummary: S\n---\n# Heading\n\nBody text.', 'a.md');
    assert.deepEqual(info, { title: 'T', summary: 'S' });
  });

  test('description works as a summary', () => {
    assert.equal(extractInfo('---\ndescription: D\n---\nBody.', 'a.md').summary, 'D');
  });

  test('falls back to the first heading and first paragraph', () => {
    const info = extractInfo('# My *note*\n\nFirst `para`\ngraph.\n\nSecond.', 'a.md');
    assert.deepEqual(info, { title: 'My note', summary: 'First para graph.' });
  });

  test('falls back to the file name and a list paragraph', () => {
    const info = extractInfo('## Not h1\n\n- only a list item', 'shopping-list.md');
    assert.deepEqual(info, { title: 'shopping-list', summary: 'only a list item' });
  });

  test('cuts long summaries at a word', () => {
    const summary = extractInfo('word '.repeat(100), 'a.md').summary;
    assert.ok(summary.length <= 201, `too long: ${summary.length}`);
    assert.ok(summary.endsWith('word…'));
  });

  test('ignores broken YAML and Hugo TOML front matter', () => {
    assert.equal(extractInfo('---\n: : [\n---\nText.', 'a.md').summary, 'Text.');
    assert.equal(extractInfo('+++\ntitle = "x"\n+++\nText.', 'a.md').summary, 'Text.');
  });
});

describe('parseFrontMatter', () => {
  test('leaves files without front matter alone', () => {
    assert.deepEqual(parseFrontMatter('# x\n---\n'), { data: {}, body: '# x\n---\n', bodyLine: 0 });
  });

  test('knows the line where the body starts', () => {
    assert.equal(parseFrontMatter('---\na: 1\nb: 2\n---\nbody').bodyLine, 4);
  });
});

describe('rewriteUrl', () => {
  const ctx = { space: 'My Notes', filePath: 'a/b/note.md' };
  test('relative note links open in Muninn', () => {
    assert.equal(rewriteUrl('other.md#top', ctx, 'link'), '/s/My%20Notes/a/b/other.md#top');
    assert.equal(rewriteUrl('../c%20d.md', ctx, 'link'), '/s/My%20Notes/a/c%20d.md');
    assert.equal(rewriteUrl('/README.md', ctx, 'link'), '/s/My%20Notes/README.md');
  });
  test('directory links show the listing', () => {
    assert.equal(rewriteUrl('../', ctx, 'link'), '/s/My%20Notes/a/');
    assert.equal(rewriteUrl('sub', ctx, 'link'), '/s/My%20Notes/a/b/sub/');
    assert.equal(rewriteUrl('/', ctx, 'link'), '/s/My%20Notes/');
  });
  test('images and other files are served raw', () => {
    assert.equal(rewriteUrl('img/x.png', ctx, 'image'), '/api/spaces/My%20Notes/raw/a/b/img/x.png');
    assert.equal(rewriteUrl('doc.pdf', ctx, 'link'), '/api/spaces/My%20Notes/raw/a/b/doc.pdf');
  });
  test('absolute URLs and anchors are kept, escapes are blocked', () => {
    assert.equal(rewriteUrl('https://x.org/a.md', ctx, 'link'), 'https://x.org/a.md');
    assert.equal(rewriteUrl('#here', ctx, 'link'), '#here');
    assert.equal(rewriteUrl('../../../etc/passwd', ctx, 'image'), '#');
  });
});

describe('renderMarkdown', () => {
  const ctx = { space: 's', filePath: 'n.md' };
  test('removes scripts and event handlers', () => {
    const { html } = renderMarkdown('<script>alert(1)</script><img src="x.png" onerror="alert(1)">\n\n[x](javascript:alert(1))', ctx);
    assert.ok(!/<script|onerror|href="javascript/i.test(html), html);
    assert.ok(html.includes('src="/api/spaces/s/raw/x.png"'), html);
  });
  test('adds heading ids, task lists and highlighting', () => {
    const { html, title } = renderMarkdown('# Hello World\n\n- [x] done\n\n```js\nlet a = 1;\n```', ctx);
    assert.equal(title, 'Hello World');
    assert.ok(html.includes('<h1 id="hello-world">'), html);
    assert.ok(/<input type="checkbox"[^>]*checked/.test(html), html);
    assert.ok(html.includes('hljs-keyword'), html);
  });
  test('external links open in a new tab', () => {
    const { html } = renderMarkdown('<https://example.com>', ctx);
    assert.ok(html.includes('target="_blank"'), html);
  });
  test('slugify', () => {
    assert.equal(slugify('What’s new in v1.2?'), 'whats-new-in-v12');
  });
});
