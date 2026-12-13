import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declarationMap, extractRules } from '../../__test-utils__/css-rules';
import { readThemeTokens } from '../../__test-utils__/theme-tokens';

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from './table';
import styles from './table.module.css';

afterEach(cleanup);

function renderTable() {
  return render(
    <Table data-testid="table">
      <TableCaption>A list of recent invoices.</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Invoice</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow data-testid="row-1">
          <TableCell>INV001</TableCell>
          <TableCell>Paid</TableCell>
        </TableRow>
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>Total</TableCell>
          <TableCell>1</TableCell>
        </TableRow>
      </TableFooter>
    </Table>,
  );
}

describe('Table', () => {
  it('renders the correct native element per part, with its kit class', () => {
    renderTable();
    const table = screen.getByTestId('table');
    expect(table.tagName).toBe('TABLE');
    expect(table.className).toContain(styles.table);

    const row = screen.getByTestId('row-1');
    expect(row.tagName).toBe('TR');
    expect(row.className).toContain(styles.tableRow);
    expect(row.parentElement).toHaveProperty('tagName', 'TBODY');
    expect(row.parentElement?.className).toContain(styles.tableBody);

    const cell = screen.getByText('INV001');
    expect(cell.tagName).toBe('TD');
    expect(cell.className).toContain(styles.tableCell);

    const head = screen.getByText('Invoice');
    expect(head.tagName).toBe('TH');
    expect(head.className).toContain(styles.tableHead);
    expect(head.closest('thead')?.className).toContain(styles.tableHeader);

    const footerCell = screen.getByText('Total');
    expect(footerCell.closest('tfoot')?.className).toContain(styles.tableFooter);

    const caption = screen.getByText('A list of recent invoices.');
    expect(caption.tagName).toBe('CAPTION');
    expect(caption.className).toContain(styles.tableCaption);
  });

  it('wraps the table in a scrollable, keyboard-reachable container', () => {
    // Table renders two elements (see table.tsx): the source's own
    // horizontal-scroll wrapper, plus <table> itself. tabIndex={0} is this
    // kit's own addition over the source, so the scroll region is reachable
    // by keyboard (WCAG 2.1.1), not only by dragging a scrollbar.
    renderTable();
    const table = screen.getByTestId('table');
    const wrapper = table.parentElement;
    expect(wrapper).toHaveProperty('tagName', 'DIV');
    expect(wrapper?.className).toContain(styles.tableContainer);
    expect(wrapper?.getAttribute('tabindex')).toBe('0');
    // Without label the wrapper stays roleless and nameless — the table
    // inside speaks for itself.
    expect(wrapper?.getAttribute('role')).toBeNull();
    expect(wrapper?.getAttribute('aria-label')).toBeNull();
  });

  it('names the focusable scroll wrapper via label', () => {
    render(<Table data-testid="table" label="Quarterly results" />);
    const wrapper = screen.getByTestId('table').parentElement;
    // aria-label on a bare div is ignored by the accname algorithm — the
    // label prop must bring role="region" with it for the name to land.
    expect(wrapper?.getAttribute('role')).toBe('region');
    expect(wrapper?.getAttribute('aria-label')).toBe('Quarterly results');
    expect(screen.getByRole('region', { name: 'Quarterly results' })).toBe(wrapper);
  });

  it.each([
    ['Table', Table, styles.table],
    ['TableHeader', TableHeader, styles.tableHeader],
    ['TableBody', TableBody, styles.tableBody],
    ['TableFooter', TableFooter, styles.tableFooter],
    ['TableCaption', TableCaption, styles.tableCaption],
  ] as const)('merges a consumer className on %s without dropping the kit class', (_name, Part, kitClass) => {
    render(<Part data-testid="part" className="consumer" />);
    const part = screen.getByTestId('part');
    expect(part.className).toContain(kitClass);
    expect(part.className).toContain('consumer');
  });

  it('merges a consumer className on TableRow without dropping the kit class', () => {
    render(
      <table>
        <tbody>
          <TableRow data-testid="part" className="consumer" />
        </tbody>
      </table>,
    );
    const part = screen.getByTestId('part');
    expect(part.className).toContain(styles.tableRow);
    expect(part.className).toContain('consumer');
  });

  it.each([
    ['TableHead', TableHead, styles.tableHead],
    ['TableCell', TableCell, styles.tableCell],
  ] as const)('merges a consumer className on %s without dropping the kit class', (_name, Part, kitClass) => {
    render(
      <table>
        <tbody>
          <tr>
            <Part data-testid="part" className="consumer" />
          </tr>
        </tbody>
      </table>,
    );
    const part = screen.getByTestId('part');
    expect(part.className).toContain(kitClass);
    expect(part.className).toContain('consumer');
  });

  it('forwards native th/td props such as colSpan and scope', () => {
    render(
      <table>
        <tbody>
          <tr>
            <TableHead scope="col" data-testid="head">
              Name
            </TableHead>
            <TableCell colSpan={2} data-testid="cell">
              Value
            </TableCell>
          </tr>
        </tbody>
      </table>,
    );
    expect(screen.getByTestId('head')).toHaveProperty('scope', 'col');
    expect(screen.getByTestId('cell')).toHaveProperty('colSpan', 2);
  });

  it.each(['selected', 'stale', 'restricted'])(
    'forwards data-state="%s" to TableRow for the row-state style hooks',
    (state) => {
      render(
        <table>
          <tbody>
            <TableRow data-testid="row" data-state={state} />
          </tbody>
        </table>,
      );
      expect(screen.getByTestId('row').getAttribute('data-state')).toBe(state);
    },
  );

  it('applies the compact density class from the density prop', () => {
    render(
      <Table density="compact">
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table').className).toContain(styles.densityCompact);
  });

  it('stays density-default without the prop', () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table').className).not.toContain(styles.densityCompact);
  });

  it('puts containerClassName and containerStyle on the scroll wrapper, not on the table', () => {
    // The wrapper is the sticky header's scroll container, so a height has
    // to land on it for the header to stay in place.
    render(
      <Table containerClassName="capped" containerStyle={{ maxHeight: 220 }}>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const table = screen.getByRole('table');
    const wrapper = table.parentElement;
    expect(wrapper?.className).toContain(styles.tableContainer);
    expect(wrapper?.className).toContain('capped');
    expect(wrapper?.style.maxHeight).toBe('220px');
    expect(table.className).not.toContain('capped');
    expect(table.style.maxHeight).toBe('');
  });

  it('hands the scroll wrapper to containerRef, as an object or a callback, leaving ref on the table', () => {
    const containerRef = { current: null as HTMLDivElement | null };
    const tableRef = { current: null as HTMLTableElement | null };
    const { unmount } = render(
      <Table containerRef={containerRef} ref={tableRef}>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    // The wrapper is what a caller measures or scrolls; ref keeps meaning
    // the <table>, as it does for every other prop.
    expect(containerRef.current).toBe(screen.getByRole('table').parentElement);
    expect(tableRef.current).toBe(screen.getByRole('table'));
    unmount();

    const seen: Array<HTMLDivElement | null> = [];
    render(
      <Table containerRef={(node) => void seen.push(node)}>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(seen[0]).toBe(screen.getByRole('table').parentElement);
  });

  it('keeps the table an accessible grid: role=table with the expected row/cell counts', () => {
    // Guards against a wrapper or a display value quietly breaking the
    // table's implicit ARIA roles — none of the parts here use flexbox or
    // grid display, so the browser's default table/row/cell roles survive.
    renderTable();
    expect(screen.getByRole('table').className).toContain(styles.table);
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getAllByRole('cell')).toHaveLength(4);
  });
});

/*
 * Column resize. jsdom reports every rect as zero, so each case installs its
 * own widths through getBoundingClientRect before acting: what is under test
 * is the arithmetic and the wiring, not the browser's layout.
 */
describe('TableHead column resize', () => {
  function renderResizable(props: { resizeMinWidth?: number } = {}) {
    return render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead resizable {...props}>
              Name
            </TableHead>
            <TableHead>Owner</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Ada</TableCell>
            <TableCell>Grace</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
  }

  // Every <th> in the header row reports `width`, so the component's own
  // measurement has something to read.
  function stubWidths(widths: number[]) {
    const cells = screen.getAllByRole('columnheader');
    cells.forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(
        () => ({ width: widths[index] ?? 0 }) as DOMRect,
      );
    });
    return cells;
  }

  function pointerEvent(type: string, init: Record<string, unknown>) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, button: 0, ...init });
    return event;
  }

  it('renders no handle unless the column asks for one', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    expect(screen.queryByRole('separator')).toBeNull();
  });

  it('names the handle after its column and reports the width live', () => {
    renderResizable();
    const [nameCell] = stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    expect(handle.getAttribute('aria-label')).toBe('Name width');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 40 }));
    expect(handle.getAttribute('aria-label')).toBe('Name width, 240 pixels');
    expect(nameCell?.style.width).toBe('240px');
  });

  it('reports its width, floor and table width as the separator value, kept in range', () => {
    const { container } = renderResizable();
    const handle = screen.getAllByRole('separator')[0] as HTMLElement;
    // jsdom lays nothing out, so the mount reading is a zero width under
    // the 72px floor: the floor is lowered to it rather than reported above
    // the value.
    expect(handle.getAttribute('aria-valuenow')).toBe('0');
    expect(handle.getAttribute('aria-valuemin')).toBe('0');
    stubWidths([200, 200]);
    const table = container.querySelector('table') as HTMLTableElement;
    vi.spyOn(table, 'getBoundingClientRect').mockImplementation(() => ({ width: 400 }) as DOMRect);
    fireEvent.focus(handle);
    expect(handle.getAttribute('aria-valuenow')).toBe('200');
    expect(handle.getAttribute('aria-valuemin')).toBe('72');
    expect(handle.getAttribute('aria-valuemax')).toBe('400');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 40 }));
    expect(handle.getAttribute('aria-valuenow')).toBe('240');
  });

  it("bases the last column's floor on the other columns' rendered widths before any resize", () => {
    render(
      <Table style={{ minWidth: 450 }}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    stubWidths([200, 300]);
    const handle = screen.getByRole('separator');
    fireEvent.focus(handle);
    expect(handle.getAttribute('aria-valuemin')).toBe('250');
    expect(handle.getAttribute('aria-valuenow')).toBe('300');
  });

  it("re-reads a column the neighbour's handle resized when its own handle takes focus", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead resizable>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const cells = stubWidths([200, 200]);
    const [first, second] = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(first as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(first as HTMLElement, pointerEvent('pointermove', { clientX: 40 }));
    vi.spyOn(cells[1] as HTMLElement, 'getBoundingClientRect').mockImplementation(
      () => ({ width: 160 }) as DOMRect,
    );
    fireEvent.focus(second as HTMLElement);
    expect(second?.getAttribute('aria-valuenow')).toBe('160');
  });

  it('trades width with the trailing neighbour and leaves the total stable', () => {
    renderResizable();
    const cells = stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 30 }));
    expect(cells[0]?.style.width).toBe('230px');
    expect(cells[1]?.style.width).toBe('170px');
  });

  it('freezes every column and fixes the layout on the first drag', () => {
    const { container } = renderResizable();
    const cells = stubWidths([200, 140]);
    const table = container.querySelector('table');
    expect(table?.style.tableLayout).toBe('');
    fireEvent(screen.getByRole('separator'), pointerEvent('pointerdown', { clientX: 0 }));
    expect(table?.style.tableLayout).toBe('fixed');
    expect(cells[1]?.style.width).toBe('140px');
  });

  it('clamps at the dragged column floor and at the neighbour floor', () => {
    renderResizable();
    const cells = stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    // 72 is the floor for a column carrying text.
    fireEvent(handle, pointerEvent('pointermove', { clientX: -500 }));
    expect(cells[0]?.style.width).toBe('72px');
    fireEvent(handle, pointerEvent('pointermove', { clientX: 500 }));
    expect(cells[1]?.style.width).toBe('72px');
  });

  it('takes a per-column floor over the default one', () => {
    renderResizable({ resizeMinWidth: 120 });
    const cells = stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: -500 }));
    expect(cells[0]?.style.width).toBe('120px');
  });

  it('moves the boundary 12px per arrow-key press', () => {
    renderResizable();
    const cells = stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(cells[0]?.style.width).toBe('212px');
    expect(handle.getAttribute('aria-label')).toBe('Name width, 212 pixels');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    // The second press re-measures, and the stub still reports 200.
    expect(cells[0]?.style.width).toBe('188px');
  });

  function renderLastResizable(tableStyle?: { minWidth: number }) {
    return render(
      <Table style={tableStyle}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
  }

  it('pins the table to its columns so the last column can narrow and widen', () => {
    const { container } = renderLastResizable();
    stubWidths([200, 300]);
    const table = container.querySelector('table');
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    expect(table?.style.width).toBe('500px');
    fireEvent(handle, pointerEvent('pointermove', { clientX: -80 }));
    expect(table?.style.width).toBe('420px');
    expect(handle.getAttribute('aria-label')).toBe('Owner width, 220 pixels');
    fireEvent(handle, pointerEvent('pointermove', { clientX: 60 }));
    expect(table?.style.width).toBe('560px');
  });

  it('stops the last column where the table min-width would take over', () => {
    // Below the floor the browser would widen the table back and spread the
    // difference, so the announced width would not be the rendered one.
    const { container } = renderLastResizable({ minWidth: 450 });
    const cells = stubWidths([200, 300]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: -200 }));
    expect(cells[1]?.style.width).toBe('250px');
    expect(container.querySelector('table')?.style.width).toBe('450px');
    expect(handle.getAttribute('aria-label')).toBe('Owner width, 250 pixels');
  });

  it('leaves a body cursor it did not set alone on pointer-up and unmount', () => {
    const { unmount } = renderResizable();
    document.body.style.cursor = 'wait';
    document.body.style.userSelect = 'text';
    fireEvent(screen.getByRole('separator'), pointerEvent('pointerup', { clientX: 0 }));
    unmount();
    expect(document.body.style.cursor).toBe('wait');
    expect(document.body.style.userSelect).toBe('text');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  });

  it('releases the page lock when the drag ends and when the header unmounts', () => {
    const { unmount } = renderResizable();
    stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');
    fireEvent(handle, pointerEvent('pointerup', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('');

    fireEvent(screen.getByRole('separator'), pointerEvent('pointerdown', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('col-resize');
    unmount();
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
  });
});

/*
 * The handle's grab geometry. jsdom computes no layout, so the real check
 * is the browser measurement (a resizable table's wrapper scrollWidth must
 * equal its clientWidth, which the measurement harness runs separately);
 * this guard pins the source decisions that produce it: the geometry lives
 * in the stylesheet, the last header cell's own handle and hairline sit
 * wholly inside the cell, and the component sets no inline style on the
 * handle.
 */
describe('TableHead column resize geometry', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'table.module.css'), 'utf8');
  const rules = extractRules(css);
  const LAST = 'th:last-child > .columnResizer';

  it('keeps the handle geometry in the stylesheet and the last handle inside its cell', () => {
    const resizer = declarationMap(rules.find((rule) => rule.selector === '.columnResizer')?.body ?? '');
    expect(resizer.get('--_table-resizer-width')).toBe('8px');
    expect(resizer.get('width')).toBe('var(--_table-resizer-width)');
    expect(resizer.get('inset-inline-end')).toBe('calc(var(--_table-resizer-width) / -2)');

    const last = declarationMap(rules.find((rule) => rule.selector === LAST)?.body ?? '');
    expect(last.get('inset-inline-end')).toBe('0');

    const lastHairline = declarationMap(rules.find((rule) => rule.selector === `${LAST}::after`)?.body ?? '');
    expect(lastHairline.get('inset-inline-end')).toBe('0');
    expect(lastHairline.get('left')).toBe('auto');
    expect(lastHairline.get('translate')).toBe('none');
  });

  it('keys the last-handle rules on the handle of the last header cell only, not on a nested table\'s', () => {
    // A table nested in the outer table's last header cell: its first
    // handle sits inside that cell too, but is no handle OF that cell.
    const selectors = rules
      .filter((rule) => rule.selector.startsWith('th:last-child') && rule.selector.includes('.columnResizer'))
      .map((rule) => rule.selector);
    expect(selectors).toEqual([LAST, `${LAST}::after`]);
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead resizable>Outer first</TableHead>
            <TableHead resizable>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead resizable>Inner first</TableHead>
                    <TableHead resizable>Inner last</TableHead>
                  </TableRow>
                </TableHeader>
              </Table>
            </TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const live = LAST.replace('.columnResizer', `.${styles.columnResizer}`);
    const handleOf = (name: string) => {
      const cell = screen.getByText(name).closest('th');
      return Array.from(cell?.children ?? []).find((child) => child.getAttribute('role') === 'separator');
    };
    const matched = (name: string) => handleOf(name)?.matches(live);
    expect([matched('Outer first'), matched('Inner first'), matched('Inner last')]).toEqual([false, false, true]);
    const outerLast = Array.from(document.querySelectorAll('thead')[0]?.rows[0]?.cells[1]?.children ?? []).find(
      (child) => child.getAttribute('role') === 'separator',
    );
    expect(outerLast?.matches(live)).toBe(true);
  });

  it('sets no inline style on a rendered handle', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead resizable>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const handles = screen.getAllByRole('separator');
    expect(handles).toHaveLength(2);
    for (const handle of handles) {
      expect(handle.getAttribute('style'), 'the handle takes its geometry from .columnResizer').toBeNull();
    }
  });
});

/*
 * The collection view's own metrics. jsdom computes no layout, so they are
 * asserted on the stylesheet, plus the one thing that is a rendering fact:
 * the omitted variant and variant="default" take the same code path.
 */
describe('Table collection view', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'table.module.css'), 'utf8'),
  );

  function declared(selector: string, prop: string) {
    const rule = rules.find((candidate) => candidate.selector === selector);
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  it('renders variant="default" and an omitted variant as the same class list', () => {
    const { container } = render(
      <>
        <Table>
          <TableBody>
            <TableRow>
              <TableCell>Omitted</TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <Table variant="default">
          <TableBody>
            <TableRow>
              <TableCell>Explicit</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </>,
    );
    const [omitted, explicit] = Array.from(container.querySelectorAll('table'));
    expect(omitted?.className).toBe(explicit?.className);
  });

  it('fixes the layout on a floor wide enough for its own columns', () => {
    expect(declared('.variantCollection', 'table-layout')).toBe('fixed');
    expect(declared('.variantCollection', 'min-width')).toBe('960px');
  });

  it('sticks the header on its own fill at the drawn 40', () => {
    expect(declared('.variantCollection .tableHead', 'position')).toBe('sticky');
    expect(declared('.variantCollection .tableHead', 'height')).toBe('var(--control-height-lg)');
    expect(declared('.variantCollection .tableHead', 'padding')).toBe('0 var(--space-3)');
    expect(declared('.variantCollection .tableHead', 'background-color')).toBe('var(--card)');
    expect(declared('.variantCollection .tableHead', 'color')).toBe('var(--muted-foreground)');
    // The mono role's line is 14; the drawn label sits on 16, and one
    // consumer is not enough to add a step to a shared role.
    expect(declared('.variantCollection .tableHead', 'line-height')).toBe('16px');
  });

  it('gives the row its drawn height and lets the cell wrap', () => {
    expect(declared('.variantCollection .tableBody .tableRow', 'height')).toBe('4rem');
    expect(declared('.variantCollection .tableCell', 'padding')).toBe(
      'var(--space-3) var(--space-2)',
    );
    expect(declared('.variantCollection .tableCell', 'white-space')).toBe('normal');
  });

  it('draws the row focus ring inset and marks a pending row', () => {
    // An outline would be clipped at the scrollport's edge.
    expect(declared('.variantCollection .tableBody .tableRow:focus-visible', 'box-shadow')).toBe(
      'inset 0 0 0 var(--border-width-focus) var(--primary)',
    );
    expect(declared('.variantCollection .tableBody .tableRow[data-pending]', '--_table-row-fill')).toBe(
      'var(--muted)',
    );
    expect(declared('.variantCollection .tableBody .tableRow[tabindex]', 'cursor')).toBe('pointer');
    // Declared after the activatable rule, so an activatable row that is
    // also pending reads as pending rather than as clickable.
    expect(declared('.variantCollection .tableBody .tableRow[data-pending]', 'cursor')).toBe(
      'progress',
    );
  });
});

/*
 * What a grid built on the Table parts relies on, on top of the collection
 * view: a pinned header that does not drag the collection layout with it, a
 * row rule that survives the separated borders model, and a hover tint that
 * is actually visible. jsdom lays nothing out, so these are asserted on the
 * stylesheet, plus the one rendering fact: the class lands on the table.
 */
describe('Table sticky header and row rules', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'table.module.css'), 'utf8'),
  );

  function declared(selector: string, prop: string) {
    const rule = rules.find((candidate) => candidate.selector === selector);
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  function renderRows(props: Parameters<typeof Table>[0] = {}) {
    return render(
      <Table {...props}>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
  }

  it('marks the table sticky only when asked, whatever the variant', () => {
    renderRows();
    expect(screen.getByRole('table').className).not.toContain(styles.stickyHeader);
    cleanup();
    renderRows({ stickyHeader: true });
    const plain = screen.getByRole('table');
    expect(plain.className).toContain(styles.stickyHeader);
    // Independent of the collection view: none of its layout comes with it.
    expect(plain.className).not.toContain(styles.variantCollection);
    cleanup();
    renderRows({ stickyHeader: true, variant: 'collection' });
    expect(screen.getByRole('table').className).toContain(styles.stickyHeader);
  });

  // `:where()` holds the rule at two classes of specificity, level with
  // `.variantCollection .tableHead`, so the collection view keeps its own fill.
  const PINNED = ':where(.stickyHeader) .tableHeader .tableHead';

  it('pins the header cells on an opaque fill, and keeps the layout out of it', () => {
    expect(declared(PINNED, 'position')).toBe('sticky');
    expect(declared(PINNED, 'top')).toBe('0');
    // A consumer hook with the kit's own fill as its fallback, so a caller sets
    // --table-header-fill without a selector of its own to beat this one.
    expect(declared(PINNED, 'background-color')).toBe('var(--table-header-fill, var(--card))');
    expect(rules.some((rule) => declarationMap(rule.body).has('--table-header-fill'))).toBe(false);
    // The collection view's layout stays the collection view's.
    expect(declared('.stickyHeader', 'table-layout')).toBeUndefined();
    expect(declared('.stickyHeader', 'min-width')).toBeUndefined();
    // Opaque in both themes: a hex with no alpha channel.
    const { light, dark } = readThemeTokens();
    for (const [theme, tokens] of [['light', light], ['dark', dark]] as const) {
      expect(tokens.get('--card'), `${theme} --card`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  // The vitest CSS-module proxy hands back a name for any key, defined or not,
  // so what proves `.tableHeader` is a real exported class is a selector that
  // names it (the build only exports what the stylesheet mentions). Matching
  // that selector against a rendered table then shows which cells it reaches.
  it('pins the cells of the header group, not a TableHead used as a row header', () => {
    const { container } = render(
      <Table stickyHeader>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableHead scope="row">Row header</TableHead>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const asDomSelector = PINNED.replace(
      /\.(\w+)/g,
      (_, name: string) => `.${(styles as Record<string, string>)[name]}`,
    );
    const pinned = Array.from(container.querySelectorAll(asDomSelector));
    expect(pinned.map((cell) => cell.textContent)).toEqual(['Name']);
    // The body-row heading is still a TableHead and still looks like one.
    expect(screen.getByText('Row header').className).toContain(styles.tableHead);
  });

  it('leaves the collection view its own header fill when both are set', () => {
    const order = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
    // Equal specificity, so the later rule wins the fill.
    expect(order('.variantCollection .tableHead')).toBeGreaterThan(order(PINNED));
    expect(declared('.variantCollection .tableHead', 'background-color')).toBe('var(--card)');
  });

  it('switches to separated borders only for the sticky header, so its rule stays with it', () => {
    expect(declared('.table', 'border-collapse')).toBe('collapse');
    expect(declared('.stickyHeader', 'border-collapse')).toBe('separate');
    expect(declared('.stickyHeader', 'border-spacing')).toBe('0');
    // Same specificity as `.table`, so the later one wins.
    const order = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
    expect(order('.stickyHeader')).toBeGreaterThan(order('.table'));
  });

  it('draws the row rule under the cells, since a separated table ignores a row border', () => {
    const rule = 'var(--border-width) solid var(--border)';
    expect(declared('.tableHead', 'border-bottom')).toBe(rule);
    expect(declared('.tableCell', 'border-bottom')).toBe(rule);
    expect(declared('.tableRow', 'border-bottom')).toBeUndefined();
    // The last row's rule is still dropped, now cell by cell.
    expect(declared('.tableBody:last-child .tableRow:last-child > *', 'border-bottom')).toBe('0');
    expect(declared('.tableFooter .tableRow:last-child > *', 'border-bottom')).toBe('0');
  });

  it('tints a hovered row with a fill that differs from both backdrops in both themes', () => {
    // The tint is a hook with the kit's hover step behind it: a table that must not tint under the
    // pointer for a while sets the hook, and the kit declares it nowhere itself.
    const hover = 'var(--table-row-hover-fill, var(--card-hover))';
    expect(declared(".tableBody .tableRow:hover,\n.tableBody .tableRow:has([aria-expanded='true'])", '--_table-row-fill')).toBe(
      hover,
    );
    expect(rules.some((rule) => declarationMap(rule.body).has('--table-row-hover-fill'))).toBe(false);
    // A row is transparent, so the tint has to read against whatever is behind
    // the table: --surface inside a card, --background on a bare page. --muted
    // is drawn equal to --background in light and to every surface in dark
    // (tokens.test.ts pins it), which is why it painted nothing.
    const { light, dark } = readThemeTokens();
    for (const [theme, tokens] of [['light', light], ['dark', dark]] as const) {
      const fill = tokens.get('--card-hover');
      expect(fill, `${theme} --card-hover`).toBeDefined();
      expect(fill, `${theme} vs --surface`).not.toBe(tokens.get('--surface'));
      expect(fill, `${theme} vs --background`).not.toBe(tokens.get('--background'));
    }
  });
});

/*
 * A pinned column's cell: the class lands on the cells that ask for it, and the stylesheet makes
 * them stick and fill from the row. jsdom lays nothing out, so the rest is asserted on the CSS.
 */
describe('Table pinned cells', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'table.module.css'), 'utf8'),
  );

  function declared(selector: string, prop: string) {
    const rule = rules.find((candidate) => candidate.selector === selector);
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  const HEADER_STEP = ':where(.stickyHeader) .tableHeader .tableHead';
  const PINNED_HEADER_STEP = `${HEADER_STEP}.pinned`;

  function renderPinned(props: Parameters<typeof Table>[0] = {}) {
    return render(
      <Table {...props}>
        <TableHeader>
          <TableRow>
            <TableHead pinned>Name</TableHead>
            <TableHead>Email</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell pinned>Ada</TableCell>
            <TableCell>ada@example.com</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
  }

  it('marks the cells that ask to be pinned, on both cell parts, and no others', () => {
    renderPinned();
    expect(screen.getByRole('columnheader', { name: 'Name' }).className).toContain(styles.pinned);
    expect(screen.getByRole('cell', { name: 'Ada' }).className).toContain(styles.pinned);
    expect(screen.getByRole('columnheader', { name: 'Email' }).className).not.toContain(
      styles.pinned,
    );
    expect(screen.getByRole('cell', { name: 'ada@example.com' }).className).not.toContain(
      styles.pinned,
    );
  });

  it('keeps the caller\'s own class and inline offset on a pinned cell', () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell pinned className="mine" style={{ insetInlineStart: 40 }}>
              a
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const cell = screen.getByRole('cell');
    expect(cell.className).toContain('mine');
    expect(cell.className).toContain(styles.pinned);
    expect(cell.style.insetInlineStart).toBe('40px');
  });

  it('sticks, and takes the row\'s own fill over an opaque base', () => {
    expect(declared('.pinned', 'position')).toBe('sticky');
    // The base is a hook with the kit's raised surface behind it, so a table on --background
    // sets one property rather than writing a selector that beats this one.
    expect(declared('.pinned', 'background-color')).toBe('var(--table-pinned-fill, var(--card))');
    // The row's fill is read, never repeated per state: hover, the open-disclosure hold, selected,
    // stale and restricted all reach a pinned cell by setting `--_table-row-fill` on the row.
    expect(declared('.pinned', 'background-image')).toMatch(
      /^linear-gradient\(\s*var\(--_table-row-fill, transparent\),\s*var\(--_table-row-fill, transparent\)\s*\)$/,
    );
    expect(rules.some((rule) => /\.pinned\b/.test(rule.selector) && /:hover|data-state/.test(rule.selector))).toBe(
      false,
    );
    // The gradient is only the row's tint: what makes the cell opaque at rest is the base, a hex
    // with no alpha channel in both themes.
    const { light, dark } = readThemeTokens();
    for (const [theme, tokens] of [['light', light], ['dark', dark]] as const) {
      expect(tokens.get('--card'), `${theme} --card`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('declares the pin after the header cell\'s own `position: relative`', () => {
    // Same specificity, so the later rule wins the position.
    const order = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
    expect(declared('.tableHead', 'position')).toBe('relative');
    expect(order('.pinned')).toBeGreaterThan(order('.tableHead'));
  });

  it('stacks a pinned header cell one step above the header cells it scrolls under', () => {
    const z = (selector: string) => Number(declared(selector, 'z-index'));
    expect(z(PINNED_HEADER_STEP)).toBeGreaterThan(z(HEADER_STEP));
    expect(z('.variantCollection .tableHead.pinned')).toBeGreaterThan(
      z('.variantCollection .tableHead'),
    );
    // In a plain header, a pinned heading stacks above the resize handle of the column after it:
    // the handle hangs over the edge into this column, comes later in the document, and would
    // otherwise cover the heading at the same step and take its pointer.
    expect(z('.tableHead.pinned')).toBeGreaterThan(z('.columnResizer'));
    // The sticky-header and collection rules, one class more, are the ones that stay on top.
    expect(z(PINNED_HEADER_STEP)).toBeGreaterThan(z('.tableHead.pinned'));
    // And a pinned body cell sits above the cells beside it, which have no step of their own.
    expect(z('.pinned')).toBeGreaterThan(0);
  });

  it('draws a focused collection row\'s ring on its pinned cells, whose fill covers the row\'s own', () => {
    const ring = 'var(--border-width-focus) solid var(--primary)';
    const focused = '.variantCollection .tableBody .tableRow:focus-visible';
    expect(declared(`${focused} > .pinned::after`, 'border-block')).toBe(ring);
    expect(declared(`${focused} > .pinned::after`, 'inset')).toBe('0');
    expect(declared(`${focused} > .pinned:first-child::after`, 'border-inline-start')).toBe(ring);
    expect(declared(`${focused} > .pinned:last-child::after`, 'border-inline-end')).toBe(ring);
  });

  it('reaches the pinned cell of the header group and no pinned body cell', () => {
    const { container } = renderPinned({ stickyHeader: true });
    const asDomSelector = PINNED_HEADER_STEP.replace(
      /\.(\w+)/g,
      (_, name: string) => `.${(styles as Record<string, string>)[name]}`,
    );
    const reached = Array.from(container.querySelectorAll(asDomSelector));
    expect(reached.map((cell) => cell.textContent)).toEqual(['Name']);
  });
});
