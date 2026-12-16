// Sortable, filterable tables. Everything happens in the browser: the markdown file is never changed.
//
// - Click a column header to sort: ascending, descending, then back to the order in the file.
// - The magnifying glass at a table's top left shows the filter tools: a box that matches the whole row,
//   and per-column filters (see cellMatches in tableLogic.ts for what they accept). They start hidden.

import { type ColumnKind, cellMatches, columnKind, rowMatches, sortRows } from './tableLogic.ts';

/** What the reader chose for one table; kept so a live reload of the same note keeps it. */
export interface TableState {
  columns: number;
  sortColumn: number;
  direction: 'asc' | 'desc' | null;
  query: string;
  columnFilters: string[];
  /** The filter tools are shown (the magnifying glass was clicked). */
  showTools: boolean;
  showColumnFilters: boolean;
}

/** Adds sorting and filtering to every suitable table in root. saved holds the choices from the last render. */
export function enhanceTables(root: HTMLElement, saved: TableState[] = []): TableState[] {
  const states: TableState[] = [];
  root.querySelectorAll('table').forEach((table, index) => {
    const state = enhanceTable(table, saved[index]);
    if (state) states[index] = state;
  });
  return states;
}

function enhanceTable(table: HTMLTableElement, saved: TableState | undefined): TableState | null {
  const headerRow = table.tHead?.rows[0];
  const body = table.tBodies[0];
  // Only plain tables: one header row, and no merged cells to confuse the columns.
  if (!headerRow || !body || table.tBodies.length > 1 || table.querySelector('[colspan],[rowspan]')) return null;

  const headers = [...headerRow.cells];
  const columns = headers.length;
  const rows = [...body.rows];
  if (rows.length === 0 || rows.some((r) => r.cells.length !== columns)) return null;

  const texts = rows.map((r) => [...r.cells].map((c) => c.textContent ?? ''));
  const kinds: ColumnKind[] = headers.map((_, col) => columnKind(texts.map((t) => t[col])));

  const state: TableState =
    saved && saved.columns === columns
      ? saved
      : { columns, sortColumn: -1, direction: null, query: '', columnFilters: headers.map(() => ''), showTools: false, showColumnFilters: false };

  // ---- sort buttons in the header cells
  const arrows = headers.map((th, col) => {
    const button = document.createElement('button');
    button.className = 'sort-button';
    button.title = 'Sort by this column';
    button.append(...th.childNodes);
    const arrow = document.createElement('span');
    arrow.className = 'sort-arrow';
    button.append(arrow);
    th.append(button);
    button.addEventListener('click', () => {
      if (state.sortColumn !== col) {
        state.sortColumn = col;
        state.direction = 'asc';
      } else {
        state.direction = state.direction === 'asc' ? 'desc' : state.direction === 'desc' ? null : 'asc';
      }
      applyRows();
    });
    return arrow;
  });

  // ---- the filter toolbar and the row of column filters
  const wrap = document.createElement('div');
  wrap.className = 'table-wrap';
  table.replaceWith(wrap);
  const scroller = document.createElement('div');
  scroller.className = 'table-scroll';
  scroller.append(table);

  const count = document.createElement('span');
  count.className = 'table-count';

  // The toolbar: a magnifying glass at the table's top left, which shows and hides the filter tools.
  const toolbar = document.createElement('div');
  toolbar.className = 'table-tools';
  const tools = document.createElement('div');
  tools.className = 'table-filter-tools';

  const search = filterInput('Filter rows…', state.query, (value) => {
    state.query = value;
    applyRows();
  });
  search.type = 'search';
  search.className = 'table-search';

  const filterRow = document.createElement('tr');
  filterRow.className = 'column-filters';
  headers.forEach((_, col) => {
    const th = document.createElement('th');
    const hint = kinds[col] === 'number' ? '>10, =5…' : kinds[col] === 'date' ? '>2026-01-01…' : 'contains…';
    th.append(
      filterInput(hint, state.columnFilters[col] ?? '', (value) => {
        state.columnFilters[col] = value;
        applyRows();
      }),
    );
    filterRow.append(th);
  });
  table.tHead!.append(filterRow);

  const clearFilters = (): void => {
    state.query = '';
    state.columnFilters = headers.map(() => '');
    wrap.querySelectorAll('input').forEach((input) => (input.value = ''));
  };

  const columnToggle = document.createElement('button');
  columnToggle.className = 'table-toggle';
  columnToggle.textContent = 'Column filters';
  columnToggle.title = 'Filter each column: text, =exact, !not, >10, <=2026-01-01';
  columnToggle.addEventListener('click', () => {
    state.showColumnFilters = !state.showColumnFilters;
    if (!state.showColumnFilters) {
      state.columnFilters = headers.map(() => ''); // hiding them clears them
      filterRow.querySelectorAll('input').forEach((input) => (input.value = ''));
    }
    applyRows();
  });

  const reset = document.createElement('button');
  reset.className = 'table-toggle';
  reset.textContent = 'Reset';
  reset.title = 'Clear the filters and go back to the order in the file';
  reset.addEventListener('click', () => {
    clearFilters();
    state.sortColumn = -1;
    state.direction = null;
    applyRows();
  });

  const magnifier = document.createElement('button');
  magnifier.className = 'table-magnifier';
  magnifier.append(magnifierIcon());
  magnifier.addEventListener('click', () => {
    state.showTools = !state.showTools;
    // Hidden filters would hide rows with no sign why, so closing the tools clears them. Sorting stays.
    if (!state.showTools) clearFilters();
    applyRows();
    if (state.showTools) search.focus();
  });

  tools.append(search, columnToggle, reset, count);
  toolbar.append(magnifier, tools);
  wrap.append(toolbar, scroller);

  // ---- put the rows in order (a function declaration, so the handlers above can call it) and hide those filtered out
  function applyRows(): void {
    const order =
      state.direction && state.sortColumn >= 0 && state.sortColumn < columns
        ? sortRows(texts, state.sortColumn, state.direction, kinds[state.sortColumn])
        : rows.map((_, i) => i);
    body.append(...order.map((i) => rows[i]));

    let visible = 0;
    rows.forEach((row, i) => {
      const show =
        rowMatches(texts[i], state.query) &&
        (!state.showTools || !state.showColumnFilters || state.columnFilters.every((f, col) => cellMatches(texts[i][col], f, kinds[col])));
      row.hidden = !show;
      if (show) visible++;
    });

    headers.forEach((th, col) => {
      const dir = col === state.sortColumn ? state.direction : null;
      arrows[col].textContent = dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : '↕';
      arrows[col].classList.toggle('active', dir !== null);
      th.setAttribute('aria-sort', dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none');
    });

    tools.hidden = !state.showTools;
    filterRow.hidden = !state.showTools || !state.showColumnFilters;
    columnToggle.classList.toggle('active', state.showColumnFilters);
    magnifier.classList.toggle('active', state.showTools);
    magnifier.title = state.showTools ? 'Hide the filters (clears them)' : 'Filter this table';
    magnifier.setAttribute('aria-expanded', String(state.showTools));
    const filtered = visible !== rows.length;
    count.textContent = filtered ? `${visible} of ${rows.length} rows` : `${rows.length} rows`;
    count.classList.toggle('filtered', filtered);
  }

  applyRows();
  return state;
}

function filterInput(placeholder: string, value: string, onChange: (value: string) => void): HTMLInputElement {
  const input = document.createElement('input');
  input.placeholder = placeholder;
  input.value = value;
  input.spellcheck = false;
  input.addEventListener('input', () => onChange(input.value));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      onChange('');
    }
  });
  return input;
}

/** A magnifying glass, drawn as SVG so it looks the same everywhere and takes the text colour. */
function magnifierIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(ns, 'circle');
  Object.entries({ cx: '6.5', cy: '6.5', r: '4.5' }).forEach(([k, v]) => circle.setAttribute(k, v));
  const handle = document.createElementNS(ns, 'line');
  Object.entries({ x1: '10', y1: '10', x2: '14.5', y2: '14.5' }).forEach(([k, v]) => handle.setAttribute(k, v));
  for (const shape of [circle, handle]) {
    shape.setAttribute('fill', 'none');
    shape.setAttribute('stroke', 'currentColor');
    shape.setAttribute('stroke-width', '2');
    shape.setAttribute('stroke-linecap', 'round');
    svg.append(shape);
  }
  return svg;
}
