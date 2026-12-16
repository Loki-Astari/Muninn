import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cellMatches, columnKind, parseDate, parseNumber, rowMatches, sortRows } from '../src/client/tableLogic.ts';

describe('reading cells', () => {
  test('numbers', () => {
    assert.equal(parseNumber('1,024'), 1024);
    assert.equal(parseNumber('$5.50'), 5.5);
    assert.equal(parseNumber('40%'), 40);
    assert.equal(parseNumber('-3'), -3);
    assert.equal(parseNumber('3 apples'), null);
    assert.equal(parseNumber(''), null);
  });

  test('dates', () => {
    assert.ok(parseDate('2026-12-15'));
    assert.ok(parseDate('2026/1/5'));
    assert.ok(parseDate('15 Dec 2026'));
    assert.ok(parseDate('Dec 15, 2026'));
    assert.equal(parseDate('version 2'), null);
    assert.ok(parseDate('2026-01-02')! < parseDate('2026-11-30')!);
  });

  test('column kinds ignore empty cells', () => {
    assert.equal(columnKind(['1', '', '2.5']), 'number');
    assert.equal(columnKind(['2026-01-01', '', '2025-06-30']), 'date');
    assert.equal(columnKind(['1', 'two']), 'text');
    assert.equal(columnKind(['', '']), 'text');
  });
});

describe('sorting', () => {
  const rows = [['b', '10'], ['', '2'], ['item 10', ''], ['item 2', '1,000'], ['A', '-1']];
  const col = (order: number[], c: number) => order.map((i) => rows[i][c]);

  test('text sorts naturally, ignoring case, empty cells last both ways', () => {
    assert.deepEqual(col(sortRows(rows, 0, 'asc', 'text'), 0), ['A', 'b', 'item 2', 'item 10', '']);
    assert.deepEqual(col(sortRows(rows, 0, 'desc', 'text'), 0), ['item 10', 'item 2', 'b', 'A', '']);
  });

  test('numbers sort by value', () => {
    assert.deepEqual(col(sortRows(rows, 1, 'asc', 'number'), 1), ['-1', '2', '10', '1,000', '']);
  });

  test('the sort is stable', () => {
    const same = [['x', '1'], ['x', '2'], ['x', '3']];
    assert.deepEqual(sortRows(same, 0, 'desc', 'text'), [0, 1, 2]);
  });
});

describe('filtering', () => {
  test('the row filter needs every word somewhere in the row', () => {
    assert.ok(rowMatches(['Mind of the Raven', 'Bernd Heinrich'], 'raven heinrich'));
    assert.ok(!rowMatches(['Mind of the Raven', 'Bernd Heinrich'], 'raven gaiman'));
    assert.ok(rowMatches(['anything'], '  '));
  });

  test('column filters', () => {
    assert.ok(cellMatches('Bernd Heinrich', 'heinrich', 'text'));
    assert.ok(cellMatches('Crow', '=crow', 'text'));
    assert.ok(!cellMatches('Crows', '=crow', 'text'));
    assert.ok(cellMatches('Raven', '!crow', 'text'));
    assert.ok(!cellMatches('Crow', '!crow', 'text'));
    assert.ok(cellMatches('1,024', '>1000', 'number'));
    assert.ok(!cellMatches('310', '>=311', 'number'));
    assert.ok(cellMatches('2026-03-02', '>2026-01-01', 'date'));
    assert.ok(!cellMatches('2025-11-20', '>2026-01-01', 'date'));
    assert.ok(!cellMatches('', '>1', 'number'), 'an empty cell fails a comparison');
    assert.ok(cellMatches('x', '>', 'number'), 'a half typed filter hides nothing');
  });
});
