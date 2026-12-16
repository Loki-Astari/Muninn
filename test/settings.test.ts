import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from '../src/server/markdown.ts';
import { parseSettings } from '../src/server/settings.ts';
import { DEFAULT_SETTINGS } from '../src/shared/types.ts';

test('settings are read from .muninn.json', () => {
  assert.deepEqual(parseSettings('{ "completedTasks": "strikethrough" }'), {
    settings: { completedTasks: 'strikethrough' },
    warnings: [],
  });
});

test('bad settings fall back to the defaults, with a warning', () => {
  const badValue = parseSettings('{ "completedTasks": "bold", "colour": 1 }');
  assert.deepEqual(badValue.settings, DEFAULT_SETTINGS);
  assert.equal(badValue.warnings.length, 2);
  assert.match(parseSettings('{ nope').warnings[0], /not valid JSON/);
  assert.match(parseSettings('[]').warnings[0], /JSON object/);
});

test("a task's own text is wrapped, so styling it leaves nested lists alone", () => {
  const { html } = renderMarkdown('- [x] parent\n  - [ ] child', { space: 's', filePath: 'n.md' });
  assert.match(html, /checked \/><span class="task-text">parent<\/span>/);
  assert.match(html, /data-line="1" \/><span class="task-text">child<\/span>/);
});
