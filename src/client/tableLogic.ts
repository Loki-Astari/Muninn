// Sorting and filtering rules for tables, kept free of the DOM so they can be unit tested.

export type ColumnKind = 'number' | 'date' | 'text';

/** '1,200' -> 1200, '$5.50' -> 5.5, '40%' -> 40, '-3' -> -3. Anything else -> null. */
export function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(/[\s,$€£¥%]/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null;
  return Number(cleaned);
}

/** Dates written as 2026-12-15 (optionally with a time), 2026/12/15, or 15 Dec 2026 / Dec 15, 2026. */
export function parseDate(text: string): number | null {
  const t = text.trim();
  const looksLikeDate =
    /^\d{4}[-/]\d{1,2}[-/]\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?)?$/.test(t) ||
    /^(\d{1,2} [A-Za-z]{3,9},? \d{4}|[A-Za-z]{3,9} \d{1,2},? \d{4})$/.test(t);
  if (!looksLikeDate) return null;
  const ms = Date.parse(t.replace(/\//g, '-'));
  return Number.isNaN(ms) ? null : ms;
}

/** A column is numbers or dates when every non-empty cell is one; otherwise it is text. */
export function columnKind(cells: string[]): ColumnKind {
  const filled = cells.map((c) => c.trim()).filter(Boolean);
  if (filled.length === 0) return 'text';
  if (filled.every((c) => parseNumber(c) !== null)) return 'number';
  if (filled.every((c) => parseDate(c) !== null)) return 'date';
  return 'text';
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function valueOf(text: string, kind: ColumnKind): number | null {
  return kind === 'number' ? parseNumber(text) : kind === 'date' ? parseDate(text) : null;
}

/** Compares two cells, ascending. Empty cells sort last whichever way the column is sorted (see sortRows). */
export function compareCells(a: string, b: string, kind: ColumnKind): number {
  if (kind === 'text') return collator.compare(a.trim(), b.trim());
  return (valueOf(a, kind) ?? 0) - (valueOf(b, kind) ?? 0);
}

/**
 * Returns the row indexes in sorted order. The sort is stable, and empty cells always go last.
 * rows[i][column] is the text of a cell.
 */
export function sortRows(rows: string[][], column: number, direction: 'asc' | 'desc', kind: ColumnKind): number[] {
  const sign = direction === 'asc' ? 1 : -1;
  return rows
    .map((_, i) => i)
    .sort((i, j) => {
      const a = rows[i][column] ?? '';
      const b = rows[j][column] ?? '';
      const aEmpty = !a.trim();
      const bEmpty = !b.trim();
      if (aEmpty || bEmpty) return aEmpty === bEmpty ? i - j : aEmpty ? 1 : -1;
      return sign * compareCells(a, b, kind) || i - j;
    });
}

/** The whole-row filter: every word must appear somewhere in the row (case is ignored). */
export function rowMatches(cells: string[], query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = cells.join('\t').toLowerCase();
  return words.every((w) => text.includes(w));
}

/**
 * A column filter:
 *   text       cell contains text
 *   =text      cell is exactly text
 *   !text      cell does not contain text
 *   >10 <10 >=10 <=10   compared as numbers, or as dates in a date column
 * Case is ignored. An empty filter matches everything.
 */
export function cellMatches(cell: string, filter: string, kind: ColumnKind): boolean {
  const f = filter.trim();
  if (!f) return true;
  const value = cell.trim().toLowerCase();

  const comparison = /^(>=|<=|>|<)\s*(.*)$/.exec(f);
  if (comparison) {
    const kindForCompare: ColumnKind = kind === 'date' ? 'date' : 'number';
    const target = valueOf(comparison[2], kindForCompare);
    const actual = valueOf(cell, kindForCompare);
    if (target === null) return true; // still typing, e.g. '>'
    if (actual === null) return false;
    switch (comparison[1]) {
      case '>': return actual > target;
      case '<': return actual < target;
      case '>=': return actual >= target;
      default: return actual <= target;
    }
  }
  if (f.startsWith('=')) return value === f.slice(1).trim().toLowerCase();
  if (f.startsWith('!')) {
    const text = f.slice(1).trim().toLowerCase();
    return !text || !value.includes(text);
  }
  return value.includes(f.toLowerCase());
}
