import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useLayoutEffect, useRef, type ComponentProps, type CSSProperties } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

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

/*
 * jsdom has no `CSS.supports`; the handle checks `:dir()` support once, when
 * table.tsx loads, so the check answers as a browser with `:dir()` does
 * before the module is imported. The no-support branch imports it afresh.
 */
vi.hoisted(() => {
  Object.assign(globalThis, { CSS: { supports: (query: string) => query === 'selector(:dir(rtl))' } });
});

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

  it('clears containerRef on unmount, and runs the cleanup a containerRef callback returns instead of calling it with null', () => {
    const containerRef = { current: null as HTMLDivElement | null };
    const first = render(
      <Table containerRef={containerRef}>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(containerRef.current).not.toBeNull();
    first.unmount();
    expect(containerRef.current).toBeNull();

    const seen: Array<HTMLDivElement | null> = [];
    const plain = render(
      <Table containerRef={(node) => void seen.push(node)}>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const wrapper = screen.getByRole('table').parentElement;
    plain.unmount();
    expect(seen).toEqual([wrapper, null]);

    const calls: Array<HTMLDivElement | null> = [];
    const cleanups: Array<HTMLDivElement> = [];
    const withCleanup = render(
      <Table
        containerRef={(node) => {
          calls.push(node);
          return () => {
            if (node) cleanups.push(node);
          };
        }}
      >
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const wrapperWithCleanup = screen.getByRole('table').parentElement;
    withCleanup.unmount();
    expect(calls).toEqual([wrapperWithCleanup]);
    expect(cleanups).toEqual([wrapperWithCleanup]);
  });

  it('gives the scroll wrapper the dir of Table at render', () => {
    render(
      <Table dir="rtl">
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table').parentElement?.getAttribute('dir')).toBe('rtl');
  });

  it('hands the table to a callback ref and runs the cleanup that callback returns', () => {
    const seen: Array<HTMLTableElement | null> = [];
    const cleanups: HTMLTableElement[] = [];
    const { unmount } = render(
      <Table
        ref={(node) => {
          seen.push(node);
          return () => {
            if (node) cleanups.push(node);
          };
        }}
      >
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const table = screen.getByRole('table');
    expect(seen).toEqual([table]);
    unmount();
    expect(cleanups).toEqual([table]);
    expect(seen).toEqual([table]);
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
  // jsdom lays nothing out and reports a declared width as the computed
  // one; a browser reports the used width, which is the rendered one
  // unless a test names another for a cell here.
  const usedWidths = new Map<Element, string>();
  beforeEach(() => {
    const original = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = original(element, pseudo);
      // A cell with no box has no used width: its declared one stands.
      const laidOut =
        (element instanceof HTMLTableCellElement && element.style.display !== 'none') || usedWidths.has(element);
      if (!laidOut) {
        return style;
      }
      const usedWidth = usedWidths.get(element) ?? `${element.getBoundingClientRect().width}px`;
      return new Proxy(style, {
        get: (target, key) => (key === 'width' ? usedWidth : Reflect.get(target, key, target)),
      });
    });
    onTestFinished(() => {
      spy.mockRestore();
      usedWidths.clear();
    });
  });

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

  // Every <th> reports the width written on it, as a fixed layout renders
  // it, and its entry in `widths` until one is written.
  function stubRenderedWidths(widths: number[]) {
    const cells = screen.getAllByRole('columnheader');
    cells.forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(
        () => ({ width: Number.parseFloat(cell.style.width) || (widths[index] ?? 0) }) as DOMRect,
      );
    });
    return cells;
  }

  function pointerEvent(type: string, init: Record<string, unknown>) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, button: 0, buttons: 1, ...init });
    return event;
  }

  // Three resizable text columns; `props` configures each head by index.
  function threeColumns(props: Array<{ resizeMinWidth?: number } | undefined> = []) {
    const labels = ['Name', 'Owner', 'Role'];
    return render(
      <Table>
        <TableHeader>
          <TableRow>
            {labels.map((label, index) => (
              <TableHead key={label} resizable {...(props[index] ?? {})}>
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Ada</TableCell>
            <TableCell>Grace</TableCell>
            <TableCell>Hopper</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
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

  it('an arrow key toward growth leaves a column alone when its neighbour renders below its floor', () => {
    renderResizable();
    const cells = stubWidths([100, 50]);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(cells[0]?.style.width).toBe('100px');
    expect(cells[1]?.style.width).toBe('50px');
    expect(handle.getAttribute('aria-valuenow')).toBe('100');
  });

  it('a step the clamp gives nothing to leaves fractional widths as they are', () => {
    renderResizable();
    const cells = stubRenderedWidths([100.75, 50]);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    // The neighbour's floor is its own width, so the step has nothing to
    // give and the pair keeps its measured widths.
    expect(cells[0]?.style.width).toBe('100.75px');
    expect(cells[1]?.style.width).toBe('50px');
    expect(handle.getAttribute('aria-valuenow')).toBe('101');
  });

  it('a press with no move freezes every column at its fractional width, one below its floor included', () => {
    const { container } = threeColumns();
    const cells = stubRenderedWidths([193.5, 79.25, 60.625]);
    const handles = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointerup', {}));
    expect(cells.map((cell) => cell.style.width)).toEqual(['193.5px', '79.25px', '60.625px']);
    expect(container.querySelector('table')?.style.width).toBe('333.375px');
  });

  it('the freeze reads every column before it writes one', () => {
    threeColumns();
    const cells = screen.getAllByRole('columnheader');
    const [first] = cells;
    const rendered = [193.5, 79.25, 60.625];
    // An automatic layout hands the columns still unsized what a sized one
    // gives up or takes: here a width on the first column moves the others.
    cells.forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(() => {
        const reflowed = index > 0 && first?.style.width !== '' ? 0.5 : 0;
        return { width: Number.parseFloat(cell.style.width) || (rendered[index] ?? 0) - reflowed } as DOMRect;
      });
    });
    fireEvent.keyDown(screen.getAllByRole('separator')[2] as HTMLElement, { key: 'ArrowLeft' });
    expect(cells.map((cell) => cell.style.width)).toEqual(['193.5px', '79.25px', '60.625px']);
  });

  it('freezes a column at its used width where the rect is in another unit or box', () => {
    const { container } = threeColumns();
    const cells = stubWidths([250, 125, 100]);
    const used = ['200px', '100px', '80px'];
    cells.forEach((cell, index) => usedWidths.set(cell, used[index] as string));
    const handles = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    expect(cells.map((cell) => cell.style.width)).toEqual(used);
    expect(container.querySelector('table')?.style.width).toBe('380px');
    // The drag steps from the used widths too.
    expect(handles[0]?.getAttribute('aria-valuenow')).toBe('200');
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointermove', { clientX: 10 }));
    expect(cells.map((cell) => cell.style.width)).toEqual(['210px', '90px', '80px']);
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointerup', {}));
  });

  it('an arrow key steps from the used widths where the rect is in another unit or box', () => {
    threeColumns();
    const cells = stubWidths([250, 125, 100]);
    ['200px', '100px', '80px'].forEach((width, index) => usedWidths.set(cells[index] as Element, width));
    fireEvent.keyDown(screen.getAllByRole('separator')[0] as HTMLElement, { key: 'ArrowRight' });
    expect(cells.map((cell) => cell.style.width)).toEqual(['212px', '88px', '80px']);
  });

  it('reports the width, the floor and the table width in one unit where the rects are in another', () => {
    const { container } = render(
      <Table style={{ minWidth: 350 }}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const cells = stubWidths([400, 400]);
    const table = container.querySelector('table') as HTMLTableElement;
    vi.spyOn(table, 'getBoundingClientRect').mockImplementation(() => ({ width: 800 }) as DOMRect);
    cells.forEach((cell) => usedWidths.set(cell, '200px'));
    usedWidths.set(table, '400px');
    const handle = screen.getByRole('separator');
    fireEvent.focus(handle);
    expect(handle.getAttribute('aria-valuenow')).toBe('200');
    expect(handle.getAttribute('aria-valuemin')).toBe('150');
    expect(handle.getAttribute('aria-valuemax')).toBe('400');
  });

  it("the last column stops at the table's min-width where that leaves it a fractional width", () => {
    const { container } = render(
      <Table style={{ minWidth: 300 }}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const cells = stubRenderedWidths([218.75, 81.25]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: -5 }));
    expect(cells.map((cell) => cell.style.width)).toEqual(['218.75px', '81.25px']);
    expect(container.querySelector('table')?.style.width).toBe('300px');
    fireEvent(handle, pointerEvent('pointerup', {}));
  });

  it("counts a hidden column at no width in the last column's floor before any resize", () => {
    const { container } = render(
      <Table style={{ minWidth: 800 }}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead style={{ display: 'none', width: 200 }}>Owner</TableHead>
            <TableHead resizable>Role</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    Array.from(container.querySelectorAll('th')).forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(() => ({ width: [300, 0, 500][index] }) as DOMRect);
    });
    const handle = screen.getByRole('separator');
    fireEvent.focus(handle);
    expect(handle.getAttribute('aria-valuenow')).toBe('500');
    expect(handle.getAttribute('aria-valuemin')).toBe('500');
  });

  it('a press leaves the declared width of a hidden column as it is, out of the table width', () => {
    const { container } = render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead resizable>Name</TableHead>
            <TableHead style={{ display: 'none', width: 200 }}>Owner</TableHead>
            <TableHead resizable>Role</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    // The hidden heading has no role to find it by.
    const cells = Array.from(container.querySelectorAll('th'));
    cells.forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(() => ({ width: [300, 0, 300][index] }) as DOMRect);
    });
    const handles = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    expect(cells.map((cell) => cell.style.width)).toEqual(['300px', '200px', '300px']);
    expect(container.querySelector('table')?.style.width).toBe('600px');
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointerup', {}));
  });

  // Three resizable text columns, the one at `hidden` with no box and a
  // declared 200px; the others render at `widths` until one is written.
  function renderWithHidden(hidden: number, widths: number[], tableStyle: CSSProperties = {}) {
    const { container } = render(
      <Table style={tableStyle}>
        <TableHeader>
          <TableRow>
            {['Name', 'Owner', 'Role'].map((label, index) => (
              <TableHead key={label} resizable style={index === hidden ? { display: 'none', width: 200 } : undefined}>
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
      </Table>,
    );
    // A hidden heading has no role to find it by.
    const cells = Array.from(container.querySelectorAll('th'));
    cells.forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(
        () =>
          ({
            width: index === hidden ? 0 : Number.parseFloat(cell.style.width) || (widths[index] ?? 0),
          }) as DOMRect,
      );
    });
    return {
      table: container.querySelector('table') as HTMLTableElement,
      handles: Array.from(container.querySelectorAll<HTMLElement>('[role="separator"]')),
      written: () => cells.map((cell) => cell.style.width),
    };
  }

  function dragBy(handle: HTMLElement, distance: number) {
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: distance }));
    fireEvent(handle, pointerEvent('pointerup', {}));
  }

  it.each([
    ['a drag', (handle: HTMLElement) => dragBy(handle, 12)],
    ['an arrow key', (handle: HTMLElement) => fireEvent.keyDown(handle, { key: 'ArrowRight' })],
  ])('%s trades width with the next visible column and leaves a hidden one between them alone', (_, widen) => {
    const { table, handles, written } = renderWithHidden(1, [300, 0, 300]);
    widen(handles[0] as HTMLElement);
    expect(written()).toEqual(['312px', '200px', '288px']);
    expect(table.style.width).toBe('600px');
    expect(handles[0]?.getAttribute('aria-valuenow')).toBe('312');
  });

  it.each([
    ['a drag', (handle: HTMLElement) => dragBy(handle, 12)],
    ['an arrow key', (handle: HTMLElement) => fireEvent.keyDown(handle, { key: 'ArrowRight' })],
  ])('%s on the last visible column before a hidden one changes the table width', (_, widen) => {
    const { table, handles, written } = renderWithHidden(2, [300, 300, 0]);
    widen(handles[1] as HTMLElement);
    expect(written()).toEqual(['300px', '312px', '200px']);
    expect(table.style.width).toBe('612px');
  });

  it("the last visible column stops at the table's min-width, and announces that floor at focus and during a drag", () => {
    const { table, handles, written } = renderWithHidden(2, [300, 300, 0], { minWidth: 550 });
    const handle = handles[1] as HTMLElement;
    fireEvent.focus(handle);
    expect(handle.getAttribute('aria-valuemin')).toBe('250');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    expect(handle.getAttribute('aria-valuemin')).toBe('250');
    fireEvent(handle, pointerEvent('pointermove', { clientX: -200 }));
    expect(written()).toEqual(['300px', '250px', '200px']);
    expect(table.style.width).toBe('550px');
    fireEvent(handle, pointerEvent('pointerup', {}));
  });

  it('a visible column of no width is still the neighbour', () => {
    threeColumns();
    const cells = stubRenderedWidths([300, 0, 300]);
    const handle = screen.getAllByRole('separator')[0] as HTMLElement;
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(cells.map((cell) => cell.style.width)).toEqual(['300px', '0px', '300px']);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(cells.map((cell) => cell.style.width)).toEqual(['288px', '12px', '300px']);
  });

  it('a resize after a column was hidden in a frozen table starts from the widths the others render at', () => {
    const { container } = render(
      <Table style={{ tableLayout: 'fixed', width: 600 }}>
        <TableHeader>
          <TableRow>
            {['Name', 'Owner', 'Role', 'Team'].map((label) => (
              <TableHead
                key={label}
                resizable
                style={{ width: 150, display: label === 'Owner' ? 'none' : undefined }}
              >
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const cells = Array.from(container.querySelectorAll('th'));
    // The fixed layout shares the hidden column's 150px among the others.
    for (const cell of cells) {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(
        () => ({ width: cell.style.width === '150px' ? 200 : Number.parseFloat(cell.style.width) }) as DOMRect,
      );
    }
    fireEvent.keyDown(container.querySelector('[role="separator"]') as HTMLElement, { key: 'ArrowRight' });
    expect(cells.map((cell) => cell.style.width)).toEqual(['212px', '150px', '188px', '200px']);
    expect(container.querySelector('table')?.style.width).toBe('600px');
  });

  // Text columns in a table with `tableStyle`, the one at `hidden` with no
  // box until `show`; each renders at the `px` width written on it, and at
  // its entry in `widths` until one is written.
  function renderHideable(
    widths: number[],
    { hidden, own, tableStyle }: { hidden?: number; own?: CSSProperties; tableStyle?: CSSProperties },
  ) {
    const { container } = render(
      <Table style={tableStyle}>
        <TableHeader>
          <TableRow>
            {widths.map((_, index) => (
              <TableHead key={index} resizable style={index === hidden ? { ...own, display: 'none' } : undefined}>
                {`Column ${index}`}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
      </Table>,
    );
    // A hidden heading has no role to find it by.
    const cells = Array.from(container.querySelectorAll('th'));
    cells.forEach((cell, index) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(() => {
        const { display, width } = cell.style;
        const rendered = width.endsWith('px') ? Number.parseFloat(width) : (widths[index] ?? 0);
        return { width: display === 'none' ? 0 : rendered } as DOMRect;
      });
    });
    return {
      table: container.querySelector('table') as HTMLTableElement,
      handles: Array.from(container.querySelectorAll<HTMLElement>('[role="separator"]')),
      written: () => cells.map((cell) => cell.style.width),
      show: () => {
        (cells[hidden ?? -1] as HTMLElement).style.display = '';
      },
    };
  }

  it('a resize of a table with its own fixed layout and no hidden column writes only the pair it moves', () => {
    const { table, handles, written } = renderHideable([150, 150, 150, 150], { tableStyle: { tableLayout: 'fixed' } });
    fireEvent.keyDown(handles[0] as HTMLElement, { key: 'ArrowRight' });
    expect(written()).toEqual(['162px', '138px', '', '']);
    expect(table.style.width).toBe('300px');
  });

  it('a resize of a table with its own fixed layout writes the visible columns while one is hidden', () => {
    const { table, handles, written } = renderHideable([200, 200, 200, 200], {
      hidden: 1,
      tableStyle: { tableLayout: 'fixed' },
    });
    fireEvent.keyDown(handles[0] as HTMLElement, { key: 'ArrowRight' });
    expect(written()).toEqual(['212px', '', '188px', '200px']);
    expect(table.style.width).toBe('600px');
  });

  it('a table with its own fixed layout resized while a column is hidden counts that column once it is shown', () => {
    const { table, handles, written, show } = renderHideable([200, 200, 200, 200], {
      hidden: 3,
      tableStyle: { tableLayout: 'fixed' },
    });
    fireEvent.keyDown(handles[0] as HTMLElement, { key: 'ArrowRight' });
    show();
    fireEvent.keyDown(handles[0] as HTMLElement, { key: 'ArrowRight' });
    expect(written()).toEqual(['224px', '176px', '200px', '200px']);
    expect(table.style.width).toBe('800px');
  });

  it('a resize writes a shown column that renders a few pixels wide', () => {
    const { table, handles, written, show } = renderHideable([300, 8, 300], { hidden: 1 });
    fireEvent.keyDown(handles[0] as HTMLElement, { key: 'ArrowRight' });
    show();
    fireEvent.keyDown(handles[2] as HTMLElement, { key: 'ArrowRight' });
    expect(written()).toEqual(['312px', '8px', '300px']);
    expect(table.style.width).toBe('620px');
  });

  it.each([
    ['a class width', undefined],
    ['an inline px width', { width: 200 }],
    ['an inline rem width', { width: '12.5rem' }],
    ['an inline calc() width', { width: 'calc(100px + 5rem)' }],
  ])('a column shown after a resize with %s counts in the floor the last column announces and stops at', (_, own) => {
    const { table, handles, written, show } = renderHideable([300, 200, 300], {
      hidden: 1,
      own,
      tableStyle: { minWidth: 600 },
    });
    fireEvent.keyDown(handles[0] as HTMLElement, { key: 'ArrowRight' });
    show();
    const last = handles[2] as HTMLElement;
    fireEvent.focus(last);
    expect(last.getAttribute('aria-valuemin')).toBe('88');
    for (let press = 0; press < 20; press += 1) {
      fireEvent.keyDown(last, { key: 'ArrowLeft' });
    }
    expect(written()).toEqual(['312px', '200px', '88px']);
    expect(table.style.width).toBe('600px');
  });

  it('a press leaves a shown column with a % width as it is, out of a new freeze', () => {
    const { table, handles, written, show } = renderHideable([300, 30, 300], { hidden: 1, own: { width: '30%' } });
    dragBy(handles[0] as HTMLElement, 12);
    show();
    fireEvent(handles[2] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handles[2] as HTMLElement, pointerEvent('pointerup', {}));
    expect(written()).toEqual(['312px', '30%', '288px']);
    expect(table.style.width).toBe('600px');
  });

  it('a press leaves the written widths as they are beside a shown column that renders at no width', () => {
    const { table, handles, written, show } = renderHideable([300, 0, 300], { hidden: 1 });
    dragBy(handles[0] as HTMLElement, 12);
    show();
    // Under a `zoom` a column renders a fraction of a pixel off its written width.
    usedWidths.set(handles[0]?.closest('th') as Element, '311.984px');
    fireEvent(handles[2] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handles[2] as HTMLElement, pointerEvent('pointerup', {}));
    expect(written()).toEqual(['312px', '', '288px']);
    expect(table.style.width).toBe('600px');
  });

  it('a new freeze writes a shown column of a class width and leaves one that renders at no width', () => {
    const { container } = render(
      <Table>
        <TableHeader>
          <TableRow>
            {['Name', 'Owner', 'Role', 'Team'].map((label, index) => (
              <TableHead key={label} resizable style={index === 1 || index === 2 ? { display: 'none' } : undefined}>
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const cells = Array.from(container.querySelectorAll('th'));
    // Under a `zoom` the column of no width keeps a fraction of a pixel.
    [300, 200, 0.015625, 300].forEach((rendered, index) => {
      const cell = cells[index] as HTMLElement;
      vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(
        () =>
          ({ width: cell.style.display === 'none' ? 0 : Number.parseFloat(cell.style.width) || rendered }) as DOMRect,
      );
    });
    const handles = Array.from(container.querySelectorAll<HTMLElement>('[role="separator"]'));
    dragBy(handles[0] as HTMLElement, 12);
    cells.forEach((cell) => {
      cell.style.display = '';
    });
    dragBy(handles[3] as HTMLElement, 0);
    expect(cells.map((cell) => cell.style.width)).toEqual(['312px', '200px', '', '288px']);
    expect(container.querySelector('table')?.style.width).toBe('800px');
  });

  // Three 300px columns in a table that reports `rect` screen pixels and
  // `offset` CSS pixels for its border box.
  function renderScaled(rect: number, offset: number) {
    const { container } = threeColumns();
    const cells = stubRenderedWidths([300, 300, 300]);
    const table = container.querySelector('table') as HTMLTableElement;
    const rectOf = vi
      .spyOn(table, 'getBoundingClientRect')
      .mockImplementation(() => ({ width: rect }) as DOMRect);
    vi.spyOn(table, 'offsetWidth', 'get').mockReturnValue(offset);
    return { cells, table, rectOf, handle: screen.getAllByRole('separator')[0] as HTMLElement };
  }

  it.each([
    ['a table scaled up', 1125, 900, 50, '340px'],
    ['a table scaled down', 720, 900, 40, '350px'],
    // 99.5 / (900.6 / 900) rounds to 99, and 99.5 to 100.
    ['a fractional width that offsetWidth rounds', 900.6, 900, 99.5, '400px'],
    // 100.6 / (901.2 / 900) rounds to 100, and 100.6 to 101.
    ['a scale that adds little over one pixel', 901.2, 900, 100.6, '400px'],
    ['a table with no rendered width', 0, 900, 50, '350px'],
    ['a table with no layout width', 900, 0, 50, '350px'],
    ['a table with no readable width', Number.NaN, 900, 50, '350px'],
  ])('a drag moves the boundary by the pointer path in CSS pixels: %s', (_, rect, offset, distance, width) => {
    const { cells, handle } = renderScaled(rect, offset);
    dragBy(handle, distance);
    expect(cells[0]?.style.width).toBe(width);
  });

  it('a drag reads no scale from the borders and padding of a content-box table', () => {
    const { cells, table, handle } = renderScaled(914, 914);
    usedWidths.set(table, '900px');
    dragBy(handle, 100);
    expect(cells[0]?.style.width).toBe('400px');
  });

  it('a drag keeps the scale of its press, and the next press reads it again', () => {
    const { cells, rectOf, handle } = renderScaled(1125, 900);
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    rectOf.mockImplementation(() => ({ width: 1800 }) as DOMRect);
    fireEvent(handle, pointerEvent('pointermove', { clientX: 50 }));
    expect(cells[0]?.style.width).toBe('340px');
    fireEvent(handle, pointerEvent('pointerup', {}));
    dragBy(handle, 50);
    expect(cells[0]?.style.width).toBe('365px');
  });

  it('an arrow key steps 12 CSS pixels whatever the scale', () => {
    const { cells, handle } = renderScaled(1125, 900);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(cells[0]?.style.width).toBe('312px');
  });

  it('freezes a column at its rect where the used width is the same one in fewer digits', () => {
    threeColumns();
    const cells = stubRenderedWidths([218.015625, 187.359375, 95.3125]);
    ['218.016px', '187.359px', '95.3125px'].forEach((width, index) => usedWidths.set(cells[index] as Element, width));
    const handles = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    expect(cells.map((cell) => cell.style.width)).toEqual(['218.015625px', '187.359375px', '95.3125px']);
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointerup', {}));
  });

  it('a step that stops at a fractional ceiling writes that ceiling', () => {
    renderResizable();
    const cells = stubWidths([100, 80.25]);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(cells[0]?.style.width).toBe('108.25px');
    expect(cells[1]?.style.width).toBe('72px');
  });

  it('a drag back to the press restores both widths', () => {
    renderResizable();
    const cells = stubWidths([200.25, 199.75]);
    const handle = screen.getByRole('separator');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 230 }));
    expect(cells[0]?.style.width).toBe('230.25px');
    expect(cells[1]?.style.width).toBe('169.75px');
    fireEvent(handle, pointerEvent('pointermove', { clientX: 200 }));
    expect(cells[0]?.style.width).toBe('200.25px');
    expect(cells[1]?.style.width).toBe('199.75px');
    // A move of less than half a pixel does not carry the boundary back.
    fireEvent(handle, pointerEvent('pointermove', { clientX: 200.125 }));
    expect(cells[0]?.style.width).toBe('200.25px');
    expect(cells[1]?.style.width).toBe('199.75px');
    expect(handle.getAttribute('aria-valuenow')).toBe('200');
    fireEvent(handle, pointerEvent('pointerup', {}));
  });

  it('a narrowing step does not round a column below its own width', () => {
    render(
      <Table style={{ tableLayout: 'fixed' }}>
        <TableHeader>
          <TableRow>
            <TableHead resizable style={{ width: '80.25px' }} resizeMinWidth={100}>
              Name
            </TableHead>
            <TableHead style={{ width: '200px' }}>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const cells = screen.getAllByRole('columnheader');
    for (const column of cells) {
      vi.spyOn(column, 'getBoundingClientRect').mockImplementation(
        () => ({ width: Number.parseFloat(column.style.width) }) as DOMRect,
      );
    }
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(cells[0]?.style.width).toBe('80.25px');
    expect(cells[1]?.style.width).toBe('200px');
  });

  it('a column below its own floor keeps its width at a press and a narrowing move, and can grow', () => {
    threeColumns([undefined, { resizeMinWidth: 100 }]);
    const cells = stubWidths([320, 80, 200]);
    const handles = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointermove', { clientX: -1 }));
    expect(cells[1]?.style.width).toBe('80px');
    fireEvent(handles[1] as HTMLElement, pointerEvent('pointermove', { clientX: 10 }));
    expect(cells[1]?.style.width).toBe('90px');
    expect(cells[2]?.style.width).toBe('190px');
    expect(handles[1]?.getAttribute('aria-valuenow')).toBe('90');
    expect(handles[1]?.getAttribute('aria-valuemin')).toBe('80');
  });

  it('a neighbour below its floor is not widened to it by the previous handle', () => {
    threeColumns();
    const cells = stubWidths([200, 50, 350]);
    const handles = screen.getAllByRole('separator') as HTMLElement[];
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handles[0] as HTMLElement, pointerEvent('pointermove', { clientX: 1 }));
    expect(cells[0]?.style.width).toBe('200px');
    expect(cells[1]?.style.width).toBe('50px');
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

  it('gives the page its own cursor and user-select back when a drag ends, is cancelled or unmounts', () => {
    const { unmount } = renderResizable();
    onTestFinished(() => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    });
    stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    document.body.style.cursor = 'wait';
    document.body.style.userSelect = 'text';
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointerup', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('wait');
    expect(document.body.style.userSelect).toBe('text');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointercancel', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('wait');
    expect(document.body.style.userSelect).toBe('text');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    unmount();
    expect(document.body.style.cursor).toBe('wait');
    expect(document.body.style.userSelect).toBe('text');
  });

  it('a lost pointer capture ends the drag and keeps the last width', () => {
    threeColumns();
    const cells = stubWidths([200, 200, 200]);
    const handle = screen.getAllByRole('separator')[0] as HTMLElement;
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 220 }));
    expect(cells[0]?.style.width).toBe('220px');
    expect(cells[1]?.style.width).toBe('180px');
    fireEvent(handle, pointerEvent('lostpointercapture', {}));
    expect(document.body.style.cursor).toBe('');
    fireEvent(handle, pointerEvent('pointermove', { clientX: 240 }));
    expect(cells[0]?.style.width).toBe('220px');
    expect(cells[1]?.style.width).toBe('180px');
    expect(cells[2]?.style.width).toBe('200px');
  });

  it('an ending event of another pointer leaves the drag on', () => {
    threeColumns();
    const cells = stubWidths([200, 200, 200]);
    const handle = screen.getAllByRole('separator')[0] as HTMLElement;
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200, pointerId: 1 }));
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200, pointerId: 2 }));
    fireEvent(handle, pointerEvent('lostpointercapture', { pointerId: 1 }));
    fireEvent(handle, pointerEvent('pointercancel', { pointerId: 1 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 220, pointerId: 2 }));
    expect(cells[0]?.style.width).toBe('220px');
    expect(cells[1]?.style.width).toBe('180px');
    expect(document.body.style.cursor).toBe('col-resize');
    fireEvent(handle, pointerEvent('pointerup', { pointerId: 1 }));
    expect(document.body.style.cursor).toBe('col-resize');
    fireEvent(handle, pointerEvent('pointerup', { pointerId: 2 }));
    expect(document.body.style.cursor).toBe('');
  });

  it('an ordinary release ends the drag once', () => {
    const { unmount } = renderResizable();
    onTestFinished(() => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    });
    stubWidths([200, 200]);
    const handle = screen.getByRole('separator');
    document.body.style.cursor = 'wait';
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointerup', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('wait');
    document.body.style.cursor = 'help';
    fireEvent(handle, pointerEvent('lostpointercapture', {}));
    expect(document.body.style.cursor).toBe('help');
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('col-resize');
    fireEvent(handle, pointerEvent('pointerup', { clientX: 0 }));
    expect(document.body.style.cursor).toBe('help');
    unmount();
  });

  // The lock restores a declaration only while it still reads as the drag
  // wrote it: every row replaces, clears or re-prioritises one of the two
  // declarations during the drag and states what the release must leave.
  type RestoreRow = [
    name: string,
    change: ((style: CSSStyleDeclaration) => void) | null,
    cursor: [string, string],
    userSelect: [string, string],
    overlapping?: boolean,
  ];

  it.each<RestoreRow>([
    ['untouched', null, ['wait', 'important'], ['text', '']],
    [
      'value replaced',
      (style) => style.setProperty('cursor', 'help'),
      ['help', ''],
      ['text', ''],
    ],
    [
      'cleared',
      (style) => style.removeProperty('cursor'),
      ['', ''],
      ['text', ''],
    ],
    [
      'priority changed',
      (style) => style.setProperty('cursor', 'col-resize', 'important'),
      ['col-resize', 'important'],
      ['text', ''],
    ],
    [
      'the other property changed',
      (style) => style.setProperty('user-select', 'all'),
      ['wait', 'important'],
      ['all', ''],
    ],
    ['two overlapping drags', null, ['wait', 'important'], ['text', ''], true],
  ])(
    "restores each of body's cursor and user-select only while it still reads as the drag wrote it: %s",
    (_name, change, cursor, userSelect, overlapping) => {
      if (overlapping) {
        threeColumns();
      } else {
        renderResizable();
      }
      stubWidths(overlapping ? [200, 200, 200] : [200, 200]);
      const style = document.body.style;
      style.setProperty('cursor', 'wait', 'important');
      style.setProperty('user-select', 'text');
      onTestFinished(() => {
        document.body.removeAttribute('style');
      });
      const read = (property: string): [string, string] => [
        style.getPropertyValue(property),
        style.getPropertyPriority(property),
      ];
      if (overlapping) {
        const handles = screen.getAllByRole('separator') as HTMLElement[];
        fireEvent(handles[0] as HTMLElement, pointerEvent('pointerdown', { clientX: 0, pointerId: 1 }));
        fireEvent(handles[2] as HTMLElement, pointerEvent('pointerdown', { clientX: 0, pointerId: 2 }));
        fireEvent(handles[0] as HTMLElement, pointerEvent('pointerup', { pointerId: 1 }));
        expect(read('cursor')).toEqual(['col-resize', '']);
        expect(read('user-select')).toEqual(['none', '']);
        fireEvent(handles[2] as HTMLElement, pointerEvent('pointerup', { pointerId: 2 }));
      } else {
        const handle = screen.getByRole('separator') as HTMLElement;
        fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
        change?.(style);
        fireEvent(handle, pointerEvent('pointerup', { pointerId: 1 }));
      }
      expect(read('cursor')).toEqual(cursor);
      expect(read('user-select')).toEqual(userSelect);
    },
  );

  it('a second press on a handle takes the lock once', () => {
    renderResizable();
    stubWidths([200, 200]);
    onTestFinished(() => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    });
    const handle = screen.getByRole('separator');
    document.body.style.cursor = 'wait';
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0, pointerId: 1 }));
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0, pointerId: 2 }));
    expect(document.body.style.cursor).toBe('col-resize');
    fireEvent(handle, pointerEvent('pointerup', { pointerId: 2 }));
    expect(document.body.style.cursor).toBe('wait');
  });

  it('an arrow key clamps a column below its own floor at its width', () => {
    renderResizable({ resizeMinWidth: 100 });
    const cells = stubWidths([80, 200]);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(cells[0]?.style.width).toBe('92px');
    expect(cells[1]?.style.width).toBe('188px');
    // Each press measures afresh: the stub reports the widths the previous
    // press wrote, and the column, still below its floor, is not narrowed
    // from the 92 px it has.
    stubWidths([92, 188]);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(cells[0]?.style.width).toBe('92px');
    expect(cells[1]?.style.width).toBe('188px');
  });

  it('a move with no button down ends the drag without applying its position', () => {
    threeColumns();
    const cells = stubWidths([200, 200, 200]);
    const handle = screen.getAllByRole('separator')[0] as HTMLElement;
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 220 }));
    expect(cells[0]?.style.width).toBe('220px');
    expect(cells[1]?.style.width).toBe('180px');
    fireEvent(handle, pointerEvent('pointermove', { clientX: 260, buttons: 0 }));
    expect(cells[0]?.style.width).toBe('220px');
    expect(cells[1]?.style.width).toBe('180px');
    expect(document.body.style.cursor).toBe('');
    fireEvent(handle, pointerEvent('pointermove', { clientX: 260 }));
    expect(cells[0]?.style.width).toBe('220px');
    expect(cells[1]?.style.width).toBe('180px');
    expect(cells[2]?.style.width).toBe('200px');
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
 * The resize by the table's reading direction: the handle sits on the
 * boundary a resize moves, that boundary follows the input, and the arrow
 * toward growth widens. jsdom derives no direction from a `dir` attribute
 * and resolves no logical property, so the computed `direction` the
 * component reads is stubbed from the nearest `dir` or inline `direction`
 * (or the test-only stand-in for a consumer class), and the stylesheet's
 * rules are cascaded here as a browser does to find the edge the handle
 * lands on. These are unit tests of the model; the painted side is not
 * measured here.
 */
describe('TableHead column resize by direction', () => {
  beforeEach(() => {
    const original = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = original(element, pseudo);
      let direction = 'ltr';
      for (let node: Element | null = element; node; node = node.parentElement) {
        // An inline `direction` other than `ltr` or `rtl` (`inherit`,
        // `unset`) takes the parent's, whatever the node's own `dir`.
        const inline = (node as HTMLElement).style?.direction;
        if (inline && inline !== 'ltr' && inline !== 'rtl') {
          continue;
        }
        // `data-test-css-direction` stands for a consumer class that sets
        // `direction`: the computed value, which no `dir` markup carries.
        const own =
          (node as HTMLElement).style?.direction ||
          node.getAttribute('data-test-css-direction') ||
          node.getAttribute('dir');
        if (own === 'ltr' || own === 'rtl') {
          direction = own;
          break;
        }
      }
      // jsdom lays nothing out and reports a declared width as the computed
      // one; a browser reports the used width, which is the rendered one.
      const usedWidth =
        element instanceof HTMLTableCellElement && element.style.display !== 'none'
          ? `${element.getBoundingClientRect().width}px`
          : undefined;
      return new Proxy(style, {
        get: (target, key) => {
          if (key === 'direction') {
            return direction;
          }
          return key === 'width' && usedWidth !== undefined ? usedWidth : Reflect.get(target, key, target);
        },
      });
    });
    onTestFinished(() => spy.mockRestore());
  });

  const css = extractRules(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'table.module.css'), 'utf8'));

  // A consumer's own stylesheet, after the kit's, and one before it; set by a test.
  let consumerRules: Array<{ selector: string; body: string }> = [];
  let consumerRulesBefore: Array<{ selector: string; body: string }> = [];
  afterEach(() => {
    consumerRules = [];
    consumerRulesBefore = [];
  });

  /*
   * A stylesheet selector matched against a rendered element, the module's
   * class names mapped to the built ones. jsdom's `:dir(ltr)` also matches an
   * element with no `dir` of its own under a right-to-left ancestor, so
   * `:dir()` is matched here as the spec defines it for `ltr` and `rtl`: the
   * nearest `dir` attribute on the element or an ancestor, `ltr` where there
   * is none (`auto` resolves to `ltr` on the Latin labels these tests use).
   * The element and its ancestors, all a selector here walks, carry their
   * direction while the selector is matched.
   */
  function markupDirectionOf(node: Element): 'ltr' | 'rtl' {
    return node.closest('[dir]')?.getAttribute('dir') === 'rtl' ? 'rtl' : 'ltr';
  }

  function matchesRule(element: Element, selector: string): boolean {
    // A `:where()` matches as its argument does where it stands; jsdom
    // cannot parse a complex selector inside it.
    let unwrapped = selector;
    for (let at = unwrapped.indexOf(':where('); at !== -1; at = unwrapped.indexOf(':where(')) {
      let depth = 0;
      let close = at + 6;
      for (; close < unwrapped.length; close += 1) {
        depth += unwrapped[close] === '(' ? 1 : unwrapped[close] === ')' ? -1 : 0;
        if (depth === 0) break;
      }
      unwrapped = unwrapped.slice(0, at) + unwrapped.slice(at + 7, close) + unwrapped.slice(close + 1);
    }
    const live = unwrapped
      .replace(/::after$/, '')
      .replace(/:dir\((ltr|rtl)\)/g, '[data-test-dir="$1"]')
      .replace(/\.([a-zA-Z][\w-]*)/g, (match, name: string) => {
        const built = (styles as Record<string, string>)[name];
        return built ? `.${built}` : match;
      });
    const chain: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      chain.push(node);
    }
    const directions = chain.map(markupDirectionOf);
    chain.forEach((node, index) => node.setAttribute('data-test-dir', directions[index] as string));
    try {
      return element.matches(live);
    } finally {
      chain.forEach((node) => node.removeAttribute('data-test-dir'));
    }
  }

  // A selector list split at its top-level commas.
  function splitTopLevel(list: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const char of list) {
      depth += char === '(' ? 1 : char === ')' ? -1 : 0;
      if (char === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    parts.push(current.trim());
    return parts;
  }

  /*
   * Selector specificity as (ids, classes, types), compared in that order:
   * `:where()` counts nothing, `:is()`, `:has()` and `:not()` count their
   * most specific argument, every other pseudo-class, a class and an
   * attribute count as a class, a pseudo-element and a type as a type.
   */
  function specificityOf(selector: string): number {
    let ids = 0;
    let classes = 0;
    let types = 0;
    let index = 0;
    const text = selector;
    const argumentAt = (open: number): [string, number] => {
      let depth = 0;
      for (let at = open; at < text.length; at += 1) {
        depth += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0;
        if (depth === 0) {
          return [text.slice(open + 1, at), at + 1];
        }
      }
      throw new Error(`unbalanced selector: ${text}`);
    };
    while (index < text.length) {
      const char = text[index] as string;
      if (char === '#') {
        ids += 1;
        index += 1;
        while (/[\w-]/.test(text[index] ?? '')) index += 1;
      } else if (char === '.') {
        classes += 1;
        index += 1;
        while (/[\w-]/.test(text[index] ?? '')) index += 1;
      } else if (char === '[') {
        classes += 1;
        index = text.indexOf(']', index) + 1;
      } else if (text.startsWith('::', index)) {
        types += 1;
        index += 2;
        while (/[\w-]/.test(text[index] ?? '')) index += 1;
      } else if (char === ':') {
        index += 1;
        const name = /^[\w-]+/.exec(text.slice(index))?.[0] ?? '';
        index += name.length;
        if (text[index] === '(') {
          const [argument, after] = argumentAt(index);
          index = after;
          if (name === 'where') {
            continue;
          }
          if (['is', 'has', 'not'].includes(name)) {
            const inner = Math.max(
              ...splitTopLevel(argument).map((part) => specificityOf(part.replace(/^[>+~]\s*/, ''))),
            );
            ids += Math.floor(inner / 1e6);
            classes += Math.floor((inner % 1e6) / 1e3);
            types += inner % 1e3;
            continue;
          }
        }
        classes += 1;
      } else if (/[a-zA-Z]/.test(char)) {
        types += 1;
        while (/[\w-]/.test(text[index] ?? '')) index += 1;
      } else {
        index += 1;
      }
    }
    return ids * 1e6 + classes * 1e3 + types;
  }

  /*
   * The physical margins and insets an element (or, with `after`, its
   * `::after`) ends up with, cascaded as a browser does: every matching
   * selector of the kit's rules and then of a consumer's, in specificity
   * and then source order, then the element's inline style; a logical
   * property mapped to a physical one on the element's computed direction
   * (the pseudo-element's is its element's); `inherit` taking the parent's
   * value (the element itself for its `::after`). What nothing sets is the
   * initial value: 0 for a margin, `auto` for an inset, `none` for a
   * translate.
   */
  const BOX = ['left', 'right', 'margin-left', 'margin-right', 'translate'] as const;
  type Box = Record<(typeof BOX)[number], string>;

  function boxOf(element: Element, after = false): Box {
    const box: Box = { left: 'auto', right: 'auto', 'margin-left': '0', 'margin-right': '0', translate: 'none' };
    const rtl = getComputedStyle(element).direction === 'rtl';
    const [start, end] = rtl ? ['right', 'left'] : ['left', 'right'];
    const matched: Array<{ weight: number; order: number; body: string }> = [];
    [...consumerRulesBefore, ...css, ...consumerRules].forEach((rule, order) => {
      // The kit's class names are the module's; a consumer's are its own.
      const kit = order >= consumerRulesBefore.length && order < consumerRulesBefore.length + css.length;
      const matches = kit ? matchesRule : (target: Element, selector: string) => target.matches(selector);
      for (const selector of splitTopLevel(rule.selector)) {
        if (selector.endsWith('::after') === after && matches(element, selector)) {
          matched.push({ weight: specificityOf(selector), order, body: rule.body });
        }
      }
    });
    matched.sort((one, other) => one.weight - other.weight || one.order - other.order);
    const inline = after ? '' : ((element as HTMLElement).getAttribute('style') ?? '');
    const parentBox = () => (after ? boxOf(element) : element.parentElement ? boxOf(element.parentElement) : box);
    for (const body of [...matched.map((rule) => rule.body), inline]) {
      for (const [property, value] of declarationMap(body)) {
        const set = (physical: keyof Box, raw: string) => {
          box[physical] = raw === 'inherit' ? parentBox()[physical] : raw;
        };
        if (property === 'margin' || property === 'margin-inline') {
          const parts = value.split(/\s+/);
          if (property === 'margin') {
            set('margin-left', parts[3] ?? parts[1] ?? parts[0] ?? '0');
            set('margin-right', parts[1] ?? parts[0] ?? '0');
          } else {
            set(`margin-${start}` as keyof Box, parts[0] ?? '0');
            set(`margin-${end}` as keyof Box, parts[1] ?? parts[0] ?? '0');
          }
        } else if (property === 'margin-inline-start' || property === 'inset-inline-start') {
          set((property.startsWith('margin') ? `margin-${start}` : start) as keyof Box, value);
        } else if (property === 'margin-inline-end' || property === 'inset-inline-end') {
          set((property.startsWith('margin') ? `margin-${end}` : end) as keyof Box, value);
        } else if ((BOX as readonly string[]).includes(property)) {
          set(property as keyof Box, value);
        }
      }
    }
    return box;
  }

  /*
   * A length the stylesheet writes, in px: `calc()`, a percentage of `base`
   * and the kit's own widths (the grab area's 8 px, the hairline's 1 px
   * `--border-width`) evaluated.
   */
  const WIDTHS: Record<string, number> = {
    '--_table-resizer-width': 8,
    '--border-width': 1,
  };

  function lengthOf(value: string, base: number): number {
    const expression = value
      .replace(/var\((--[\w-]+)\)/g, (_match, name: string) => String(WIDTHS[name]))
      .replace(/(-?[\d.]+)%/g, (_match, amount: string) => String((Number(amount) / 100) * base))
      .replace(/px/g, '')
      .replace(/calc/g, '');
    if (!/^[\d\s.+\-*/()]+$/.test(expression)) {
      throw new Error(`cannot evaluate ${value}`);
    }
    return Function(`return (${expression});`)() as number;
  }

  /*
   * The x of an absolutely positioned box of a set width in a containing
   * block `base` px wide, solved as CSS 2.1 (section 10.3.7) solves it. With
   * both insets set the box is over-constrained: one `auto` margin is solved
   * for, whatever its sign; two `auto` margins share the room, or, when the
   * room is negative, the start margin of the containing block's direction
   * is 0; with no `auto` margin that direction keeps the inset of its start
   * edge. With one inset `auto` the other places the box.
   */
  function xOf(box: Box, base: number, width: number, containerRtl: boolean): number {
    const left = box.left === 'auto' ? null : lengthOf(box.left, base);
    const right = box.right === 'auto' ? null : lengthOf(box.right, base);
    const marginLeft = box['margin-left'] === 'auto' ? null : lengthOf(box['margin-left'], base);
    const marginRight = box['margin-right'] === 'auto' ? null : lengthOf(box['margin-right'], base);
    if (left === null && right === null) {
      return containerRtl ? base - width : 0;
    }
    if (left === null) {
      return base - (right ?? 0) - (marginRight ?? 0) - width;
    }
    if (right === null) {
      return left + (marginLeft ?? 0);
    }
    const room = base - left - width - right;
    if (marginLeft !== null && marginRight !== null) {
      return containerRtl ? base - right - marginRight - width : left + marginLeft;
    }
    if (marginLeft === null && marginRight !== null) {
      return left + room - marginRight;
    }
    if (marginLeft !== null) {
      return left + marginLeft;
    }
    return room >= 0 ? left + room / 2 : containerRtl ? left + room : left;
  }

  /*
   * Where the handle, or with `hairline` its hairline, sits in a heading 100
   * px wide: its x and width in the heading's box. The hairline sits in the
   * handle's box, and a `translate` of `-50% 0` moves it back by half its own
   * width. The side is the edge of the heading the box reaches or straddles;
   * a box that reaches neither edge has none.
   */
  const CELL = 100;
  const HANDLE = 8;
  const HAIRLINE = 1;

  function placementOf(handle: Element, hairline = false): { side: string; x: number; width: number } {
    const heading = handle.parentElement as Element;
    const handleX = xOf(boxOf(handle), CELL, HANDLE, getComputedStyle(heading).direction === 'rtl');
    let x = handleX;
    let width = HANDLE;
    if (hairline) {
      const after = boxOf(handle, true);
      const shift = after.translate.startsWith('-50%') ? -HAIRLINE / 2 : 0;
      x = handleX + xOf(after, HANDLE, HAIRLINE, getComputedStyle(handle).direction === 'rtl') + shift;
      width = HAIRLINE;
    }
    const side = x <= 0 && x + width >= 0 ? 'left' : x <= CELL && x + width >= CELL ? 'right' : `none (x ${x})`;
    return { side, x, width };
  }

  function sideOf(handle: Element, hairline = false): string {
    return placementOf(handle, hairline).side;
  }

  // An inner handle straddles its edge by half its width each way.
  function expectStraddles(handle: Element, side: 'left' | 'right') {
    expect(placementOf(handle).x).toBe(side === 'left' ? -HANDLE / 2 : CELL - HANDLE / 2);
  }

  // The last column's handle and hairline sit wholly inside its cell.
  function expectInside(handle: Element) {
    for (const hairline of [false, true]) {
      const { x, width } = placementOf(handle, hairline);
      expect(x, hairline ? 'the hairline sits inside' : 'the handle sits inside').toBeGreaterThanOrEqual(0);
      expect(x + width, hairline ? 'the hairline sits inside' : 'the handle sits inside').toBeLessThanOrEqual(CELL);
    }
  }

  function tableOf(handle: Element): HTMLTableElement {
    return handle.closest('table') as HTMLTableElement;
  }

  function handleOf(name: string, root: ParentNode = document): HTMLElement {
    const cell = Array.from(root.querySelectorAll('th')).find(
      (candidate) => candidate.firstChild?.textContent?.trim() === name,
    );
    const handle = Array.from(cell?.children ?? []).find(
      (child): child is HTMLElement => child.getAttribute('role') === 'separator',
    );
    if (!handle) {
      throw new Error(`no handle in the heading "${name}"`);
    }
    return handle;
  }

  function widthOf(handle: Element): string {
    return (handle.closest('th') as HTMLTableCellElement).style.width;
  }

  function widthsOf(handle: Element): number[] {
    const row = (handle.closest('th') as HTMLTableCellElement).parentElement as HTMLElement;
    return Array.from(row.children).map((cell) => Number.parseFloat((cell as HTMLElement).style.width));
  }

  /*
   * Every <th> of the handle's header row renders the pixel width a resize
   * wrote on it, or 200 px before one did, as a browser lays out a pinned
   * fixed table.
   */
  function stubRendered(handle: Element) {
    const row = (handle.closest('th') as HTMLTableCellElement).parentElement as HTMLElement;
    for (const column of Array.from(row.children) as HTMLElement[]) {
      vi.spyOn(column, 'getBoundingClientRect').mockImplementation(
        () => ({ width: column.style.width.endsWith('px') ? Number.parseFloat(column.style.width) : 200 }) as DOMRect,
      );
    }
  }

  function pointerEvent(type: string, init: Record<string, unknown>) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, button: 0, buttons: 1, ...init });
    return event;
  }

  /*
   * Both inputs, each pressed or dragged as named. From the column's width
   * at the start, the named key widens it by 12 px and the other arrow
   * narrows it back; then a 40 px drag toward the side the named key points
   * to widens it by 40 px, and 80 px back narrows it 40 px below the start.
   */
  function expectWidensOn(handle: HTMLElement, key: 'ArrowRight' | 'ArrowLeft') {
    const cell = handle.closest('th') as HTMLTableCellElement;
    stubRendered(handle);
    const other = key === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
    const toward = key === 'ArrowRight' ? 1 : -1;
    const start = cell.getBoundingClientRect().width;
    fireEvent.keyDown(handle, { key });
    expect(cell.style.width, `${key} widens`).toBe(`${start + 12}px`);
    fireEvent.keyDown(handle, { key: other });
    expect(cell.style.width, `${other} narrows`).toBe(`${start}px`);
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 40 * toward }));
    expect(cell.style.width, `a drag toward ${key} widens`).toBe(`${start + 40}px`);
    fireEvent(handle, pointerEvent('pointermove', { clientX: -40 * toward }));
    expect(cell.style.width, `a drag toward ${other} narrows`).toBe(`${start - 40}px`);
    fireEvent(handle, pointerEvent('pointerup', { clientX: -40 * toward }));
  }

  function twoColumns(tableProps: ComponentProps<typeof Table> = {}, headProps: ComponentProps<typeof TableHead> = {}) {
    return (
      <Table {...tableProps}>
        <TableHeader>
          <TableRow>
            <TableHead resizable {...headProps}>
              Name
            </TableHead>
            <TableHead>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );
  }

  function twoColumnsLastResizable(tableProps: ComponentProps<typeof Table>, headDir?: 'ltr' | 'rtl') {
    return (
      <Table {...tableProps}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead resizable dir={headDir}>
              Owner
            </TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );
  }

  function wrapperOf(table: Element): HTMLElement {
    return table.parentElement as HTMLElement;
  }

  it('dir="ltr" on the table puts the handle on the right, and ArrowRight widens', () => {
    render(twoColumns({ dir: 'ltr' }));
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it('dir="rtl" on the table puts the handle on the left, and ArrowLeft widens', () => {
    render(twoColumns({ dir: 'rtl' }));
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('dir="ltr" inherited from an ancestor puts the handle on the right, and ArrowRight widens', () => {
    render(<div dir="ltr">{twoColumns()}</div>);
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it('dir="rtl" inherited from an ancestor puts the handle on the left, and ArrowLeft widens', () => {
    render(<div dir="rtl">{twoColumns()}</div>);
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('a CSS direction: rtl on the table under dir="ltr" puts the handle on the left, and ArrowLeft widens', () => {
    render(<div dir="ltr">{twoColumns({ style: { direction: 'rtl' } })}</div>);
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('a CSS direction: ltr on the table under dir="rtl" puts the handle on the right, and ArrowRight widens', () => {
    render(<div dir="rtl">{twoColumns({ style: { direction: 'ltr' } })}</div>);
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it("a heading with dir=\"rtl\" in a left-to-right table sits on the table's right, and ArrowRight widens", () => {
    render(twoColumns({ dir: 'ltr' }, { dir: 'rtl' }));
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it("a heading with dir=\"ltr\" in a right-to-left table sits on the table's left, and ArrowLeft widens", () => {
    render(twoColumns({ dir: 'rtl' }, { dir: 'ltr' }));
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it("a last heading whose own dir differs from its table's keeps the handle and hairline inside on the table's trailing edge", () => {
    const { unmount } = render(twoColumnsLastResizable({ dir: 'ltr' }, 'rtl'));
    expect(sideOf(handleOf('Owner'))).toBe('right');
    expect(sideOf(handleOf('Owner'), true)).toBe('right');
    expectInside(handleOf('Owner'));
    expectWidensOn(handleOf('Owner'), 'ArrowRight');
    unmount();
    render(twoColumnsLastResizable({ dir: 'rtl' }, 'ltr'));
    expect(sideOf(handleOf('Owner'))).toBe('left');
    expect(sideOf(handleOf('Owner'), true)).toBe('left');
    expectInside(handleOf('Owner'));
    expectWidensOn(handleOf('Owner'), 'ArrowLeft');
  });

  function nestedTables(outerDir: 'ltr' | 'rtl', innerDir: 'ltr' | 'rtl') {
    return (
      <Table dir={outerDir}>
        <TableHeader>
          <TableRow>
            <TableHead resizable>Outer first</TableHead>
            <TableHead resizable>
              Outer last
              <Table dir={innerDir}>
                <TableHeader>
                  <TableRow>
                    <TableHead resizable>Inner first</TableHead>
                    <TableHead resizable dir={outerDir}>
                      Inner own dir
                    </TableHead>
                    <TableHead>Inner last</TableHead>
                  </TableRow>
                </TableHeader>
              </Table>
            </TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );
  }

  it('an outer right-to-left table and a left-to-right table nested in it each keep their own side and sign', () => {
    render(nestedTables('rtl', 'ltr'));
    expectStraddles(handleOf('Outer first'), 'left');
    expectStraddles(handleOf('Inner first'), 'right');
    expectStraddles(handleOf('Inner own dir'), 'right');
    expectWidensOn(handleOf('Outer first'), 'ArrowLeft');
    expectWidensOn(handleOf('Inner first'), 'ArrowRight');
    expectWidensOn(handleOf('Inner own dir'), 'ArrowRight');
  });

  it('an outer left-to-right table and a right-to-left table nested in it each keep their own side and sign', () => {
    render(nestedTables('ltr', 'rtl'));
    expectStraddles(handleOf('Outer first'), 'right');
    expectStraddles(handleOf('Inner first'), 'left');
    expectStraddles(handleOf('Inner own dir'), 'left');
    expectWidensOn(handleOf('Outer first'), 'ArrowRight');
    expectWidensOn(handleOf('Inner first'), 'ArrowLeft');
    expectWidensOn(handleOf('Inner own dir'), 'ArrowLeft');
  });

  it('the last column of a left-to-right table on a left-to-right page sits inside on the right, the table takes no margin of the kit, and ArrowRight widens', () => {
    render(<div dir="ltr">{twoColumnsLastResizable({})}</div>);
    const handle = handleOf('Owner');
    expect(sideOf(handle)).toBe('right');
    expect(sideOf(handle, true)).toBe('right');
    expectInside(handle);
    const table = boxOf(tableOf(handle));
    expect([table['margin-left'], table['margin-right']]).toEqual(['0', '0']);
    expect(getComputedStyle(wrapperOf(tableOf(handle))).direction).toBe('ltr');
    expectWidensOn(handle, 'ArrowRight');
  });

  it('the last column of a right-to-left table on a right-to-left page sits inside on the left, the table takes no margin of the kit, and ArrowLeft widens', () => {
    render(<div dir="rtl">{twoColumnsLastResizable({})}</div>);
    const handle = handleOf('Owner');
    expect(sideOf(handle)).toBe('left');
    expect(sideOf(handle, true)).toBe('left');
    expectInside(handle);
    const table = boxOf(tableOf(handle));
    expect([table['margin-left'], table['margin-right']]).toEqual(['0', '0']);
    expect(getComputedStyle(wrapperOf(tableOf(handle))).direction).toBe('rtl');
    expectWidensOn(handle, 'ArrowLeft');
  });

  it('<Table dir="rtl"> on a left-to-right page gives its wrapper its dir, so the table sits at the wrapper\'s right with no margin of the kit, and its last column widens on ArrowLeft', () => {
    render(<div dir="ltr">{twoColumnsLastResizable({ dir: 'rtl' })}</div>);
    const handle = handleOf('Owner');
    expect(sideOf(handle)).toBe('left');
    expectInside(handle);
    const wrapper = wrapperOf(tableOf(handle));
    expect(wrapper.getAttribute('dir')).toBe('rtl');
    expect(getComputedStyle(wrapper).direction).toBe('rtl');
    const table = boxOf(tableOf(handle));
    expect([table['margin-left'], table['margin-right']]).toEqual(['0', '0']);
    expectWidensOn(handle, 'ArrowLeft');
  });

  it('<Table dir="ltr"> on a right-to-left page gives its wrapper its dir, so the table sits at the wrapper\'s left with no margin of the kit, and its last column widens on ArrowRight', () => {
    render(<div dir="rtl">{twoColumnsLastResizable({ dir: 'ltr' })}</div>);
    const handle = handleOf('Owner');
    expect(sideOf(handle)).toBe('right');
    expectInside(handle);
    const wrapper = wrapperOf(tableOf(handle));
    expect(wrapper.getAttribute('dir')).toBe('ltr');
    expect(getComputedStyle(wrapper).direction).toBe('ltr');
    const table = boxOf(tableOf(handle));
    expect([table['margin-left'], table['margin-right']]).toEqual(['0', '0']);
    expectWidensOn(handle, 'ArrowRight');
  });

  it('a dir="auto" stays on the table, and a table with no dir of its own leaves its wrapper without one', () => {
    const { unmount } = render(twoColumns({ dir: 'auto' }));
    expect(tableOf(handleOf('Name')).getAttribute('dir')).toBe('auto');
    expect(wrapperOf(tableOf(handleOf('Name'))).hasAttribute('dir')).toBe(false);
    unmount();
    render(<div dir="rtl">{twoColumns()}</div>);
    expect(wrapperOf(tableOf(handleOf('Name'))).hasAttribute('dir')).toBe(false);
  });

  it('an inline scroll fade on the wrapper mirrors with the dir the wrapper takes', () => {
    const utilities = extractRules(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'styles', 'utilities.css'), 'utf8'),
    );
    // The fade mirrors on the wrapper's own `:dir()`, which the nearest dir
    // attribute decides: the wrapper's own here.
    expect(utilities.map((rule) => rule.selector)).toContain('.scroll-fade-e:where(:dir(rtl))');
    render(<div dir="ltr">{twoColumnsLastResizable({ dir: 'rtl', containerClassName: 'scroll-fade-e' })}</div>);
    const wrapper = wrapperOf(tableOf(handleOf('Owner')));
    expect(wrapper.classList.contains('scroll-fade-e')).toBe(true);
    expect(wrapper.closest('[dir]')).toBe(wrapper);
    expect(wrapper.getAttribute('dir')).toBe('rtl');
    // The mirrored form matches the wrapper; the page's own direction is ltr.
    expect(wrapper.matches('.scroll-fade-e:dir(rtl)')).toBe(true);
    expect(wrapper.parentElement?.matches(':dir(rtl)')).toBe(false);
  });

  it("a direction in containerStyle gives the wrapper no dir, so its inline scroll fade keys on the dir around it", () => {
    const { unmount } = render(
      <div dir="ltr">
        {twoColumnsLastResizable({ dir: 'rtl', containerStyle: { direction: 'ltr' }, containerClassName: 'scroll-fade-e' })}
      </div>,
    );
    let wrapper = wrapperOf(tableOf(handleOf('Owner')));
    expect(wrapper.hasAttribute('dir')).toBe(false);
    // The fade's mirrored form keys on the wrapper's `:dir(rtl)`.
    expect(wrapper.matches('.scroll-fade-e:dir(rtl)')).toBe(false);
    expect(tableOf(handleOf('Owner')).getAttribute('dir')).toBe('rtl');
    unmount();
    render(
      <div dir="rtl">
        {twoColumnsLastResizable({ dir: 'ltr', containerStyle: { direction: 'ltr' }, containerClassName: 'scroll-fade-e' })}
      </div>,
    );
    wrapper = wrapperOf(tableOf(handleOf('Owner')));
    expect(wrapper.hasAttribute('dir')).toBe(false);
    expect(wrapper.matches('.scroll-fade-e:dir(rtl)')).toBe(true);
  });

  it('a direction changed by CSS alone, with no render and no interaction, moves the side at once and signs the next key', () => {
    render(twoColumns());
    const handle = handleOf('Name');
    expectStraddles(handle, 'right');
    tableOf(handle).style.direction = 'rtl';
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowLeft');
  });

  it('a direction class removed from Table with no render moves the handle of a heading that takes its direction from the table to the new trailing edge at once', () => {
    render(
      <div dir="ltr">
        {twoColumns({ dir: 'ltr', 'data-test-css-direction': 'rtl' } as ComponentProps<typeof Table>)}
      </div>,
    );
    const handle = handleOf('Name');
    expectStraddles(handle, 'left');
    tableOf(handle).removeAttribute('data-test-css-direction');
    // No render and no input on the handle.
    expectStraddles(handle, 'right');
    expectWidensOn(handle, 'ArrowRight');
  });

  it('an inline direction removed from a native table with no render moves the handle of a heading that takes its direction from the table to the moving edge at once', () => {
    render(
      <table dir="ltr" style={{ direction: 'rtl' }}>
        <thead>
          <tr>
            <TableHead resizable style={{ width: 100 }}>
              Name
            </TableHead>
            <TableHead style={{ width: 100 }}>Owner</TableHead>
          </tr>
        </thead>
      </table>,
    );
    const handle = handleOf('Name');
    expectStraddles(handle, 'left');
    tableOf(handle).style.direction = '';
    expectStraddles(handle, 'right');
    stubRendered(handle);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(widthsOf(handle)).toEqual([112, 88]);
  });

  it('a header element React reuses across a dir change of Table moves to the new side, and ArrowLeft widens', () => {
    // The same element instance in both renders: React does not render the
    // header again, so no handle code runs.
    const header = (
      <TableHeader>
        <TableRow>
          <TableHead resizable>Name</TableHead>
          <TableHead>Owner</TableHead>
        </TableRow>
      </TableHeader>
    );
    const { rerender } = render(<Table dir="ltr">{header}</Table>);
    const handle = handleOf('Name');
    expectStraddles(handle, 'right');
    rerender(<Table dir="rtl">{header}</Table>);
    expect(handleOf('Name')).toBe(handle);
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowLeft');
  });

  it('a heading with no dir of its own in a native right-to-left <table> sits on the left, and ArrowLeft widens', () => {
    render(
      <table dir="rtl">
        <thead>
          <tr>
            <TableHead resizable>Name</TableHead>
            <TableHead>Owner</TableHead>
          </tr>
        </thead>
      </table>,
    );
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it("a heading with its own dir in a native <table> takes the table's side and sign in both combinations, also in a row the table holds directly", () => {
    const { unmount } = render(
      <table dir="ltr">
        <thead>
          <tr>
            <TableHead resizable dir="rtl">
              Name
            </TableHead>
            <TableHead>Owner</TableHead>
          </tr>
        </thead>
      </table>,
    );
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
    unmount();
    render(
      <table dir="rtl">
        <thead>
          <tr>
            <TableHead resizable dir="ltr">
              Name
            </TableHead>
            <TableHead>Owner</TableHead>
          </tr>
        </thead>
      </table>,
    );
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
    cleanup();
    // A script may append a row to the table itself, with no row group.
    const table = document.createElement('table');
    table.setAttribute('dir', 'rtl');
    document.body.appendChild(table);
    onTestFinished(() => table.remove());
    const row = table.appendChild(document.createElement('tr'));
    render(
      <>
        <TableHead resizable dir="ltr">
          Name
        </TableHead>
        <TableHead>Owner</TableHead>
      </>,
      { container: row },
    );
    expect(row.parentElement).toBe(table);
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
    cleanup();
    // The mirror: a left-to-right table with a heading of the other direction.
    const ltrTable = document.createElement('table');
    ltrTable.setAttribute('dir', 'ltr');
    document.body.appendChild(ltrTable);
    onTestFinished(() => ltrTable.remove());
    const ltrRow = ltrTable.appendChild(document.createElement('tr'));
    render(
      <>
        <TableHead resizable dir="rtl">
          Name
        </TableHead>
        <TableHead>Owner</TableHead>
      </>,
      { container: ltrRow },
    );
    expect(ltrRow.parentElement).toBe(ltrTable);
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  function fourColumns(tableProps: ComponentProps<typeof Table> = {}) {
    return (
      <Table {...tableProps}>
        <TableHeader>
          <TableRow>
            <TableHead resizable>First</TableHead>
            <TableHead resizable>Second</TableHead>
            <TableHead resizable>Third</TableHead>
            <TableHead>Fourth</TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );
  }

  it('a direction change between the press and a move puts the boundary where the new direction takes the travel since the press', () => {
    // Right to left, rendered left to right before the move: 20 px right
    // widens the column, the same as a delta that reads no direction.
    const { rerender } = render(<div dir="ltr">{twoColumns({ dir: 'rtl' })}</div>);
    const handle = handleOf('Name');
    stubRendered(handle);
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200 }));
    rerender(<div dir="ltr">{twoColumns({ dir: 'ltr' })}</div>);
    fireEvent(handle, pointerEvent('pointermove', { clientX: 220 }));
    expect(widthsOf(handle)).toEqual([220, 180]);
    fireEvent(handle, pointerEvent('pointerup', { clientX: 220 }));
    cleanup();
    // Left to right, rendered right to left between two moves: the move
    // after the render takes the press's travel by the new direction, which
    // a delta that reads no direction, or the press's direction, does not.
    const reverse = render(fourColumns({ dir: 'ltr' }));
    const first = handleOf('First');
    stubRendered(first);
    fireEvent(first, pointerEvent('pointerdown', { pointerId: 1, clientX: 200 }));
    fireEvent(first, pointerEvent('pointermove', { pointerId: 1, clientX: 240 }));
    expect(widthsOf(first)).toEqual([240, 160, 200, 200]);
    reverse.rerender(fourColumns({ dir: 'rtl' }));
    fireEvent(first, pointerEvent('pointermove', { pointerId: 1, clientX: 239 }));
    expect(widthsOf(first)).toEqual([161, 239, 200, 200]);
    fireEvent(first, pointerEvent('pointerup', { pointerId: 1, clientX: 239 }));
  });

  it('a direction change by CSS alone during a drag puts the boundary at the next move where the new direction takes the travel since the press', () => {
    render(fourColumns());
    const first = handleOf('First');
    stubRendered(first);
    fireEvent(first, pointerEvent('pointerdown', { pointerId: 1, clientX: 200 }));
    fireEvent(first, pointerEvent('pointermove', { pointerId: 1, clientX: 240 }));
    expect(widthsOf(first)).toEqual([240, 160, 200, 200]);
    tableOf(first).style.direction = 'rtl';
    fireEvent(first, pointerEvent('pointermove', { pointerId: 1, clientX: 241 }));
    expect(widthsOf(first)).toEqual([159, 241, 200, 200]);
    fireEvent(first, pointerEvent('pointermove', { pointerId: 1, clientX: 231 }));
    expect(widthsOf(first)).toEqual([169, 231, 200, 200]);
    fireEvent(first, pointerEvent('pointerup', { pointerId: 1, clientX: 231 }));
  });

  it('two pointers on non-adjacent handles each move their own boundary', () => {
    render(fourColumns());
    const first = handleOf('First');
    const third = handleOf('Third');
    stubRendered(first);
    fireEvent(first, pointerEvent('pointerdown', { pointerId: 1, clientX: 200 }));
    fireEvent(third, pointerEvent('pointerdown', { pointerId: 2, clientX: 600 }));
    fireEvent(first, pointerEvent('pointermove', { pointerId: 1, clientX: 250 }));
    fireEvent(third, pointerEvent('pointermove', { pointerId: 2, clientX: 570 }));
    expect(widthsOf(first)).toEqual([250, 150, 170, 230]);
    fireEvent(first, pointerEvent('pointerup', { pointerId: 1, clientX: 250 }));
    fireEvent(third, pointerEvent('pointermove', { pointerId: 2, clientX: 560 }));
    expect(widthsOf(first)).toEqual([250, 150, 160, 240]);
    fireEvent(third, pointerEvent('pointerup', { pointerId: 2, clientX: 560 }));
  });

  it('a drag in a fixed table whose headings declare 100 px and render 200 px steps from the rendered widths, as the press does', () => {
    render(
      <Table style={{ tableLayout: 'fixed', width: 400 }}>
        <TableHeader>
          <TableRow>
            <TableHead resizable style={{ width: 100 }}>
              Name
            </TableHead>
            <TableHead style={{ width: 100 }}>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const handle = handleOf('Name');
    const row = (handle.closest('th') as HTMLElement).parentElement as HTMLElement;
    // The fixed layout stretches both declared widths to half the table
    // until a resize writes one.
    for (const column of Array.from(row.children) as HTMLElement[]) {
      vi.spyOn(column, 'getBoundingClientRect').mockImplementation(
        () => ({ width: column.style.width === '100px' ? 200 : Number.parseFloat(column.style.width) }) as DOMRect,
      );
    }
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 12 }));
    expect(widthsOf(handle)).toEqual([212, 188]);
    fireEvent(handle, pointerEvent('pointerup', { clientX: 12 }));
  });

  it('a first move after a layout change alone steps from the press: the boundary follows the pointer from where it was pressed', () => {
    render(
      <Table style={{ tableLayout: 'fixed' }}>
        <TableHeader>
          <TableRow>
            <TableHead resizable style={{ width: '50%' }}>
              Name
            </TableHead>
            <TableHead style={{ width: '50%' }}>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    const handle = handleOf('Name');
    const row = (handle.closest('th') as HTMLElement).parentElement as HTMLElement;
    // Two 50% columns of a 400 px wrapper, then the wrapper shrinks to 300 px
    // before the first move; nothing writes either width.
    let rendered = 200;
    for (const column of Array.from(row.children) as HTMLElement[]) {
      vi.spyOn(column, 'getBoundingClientRect').mockImplementation(() =>
        column.style.width.endsWith('px')
          ? ({ width: Number.parseFloat(column.style.width) } as DOMRect)
          : ({ width: rendered } as DOMRect),
      );
    }
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 200 }));
    rendered = 150;
    fireEvent(handle, pointerEvent('pointermove', { clientX: 210 }));
    expect(widthsOf(handle)).toEqual([210, 190]);
    fireEvent(handle, pointerEvent('pointerup', { clientX: 210 }));
  });

  /*
   * A consumer class (stood in for by `data-test-css-direction`) turning the
   * table. The wrapper takes its `dir` from Table's props alone, so it keeps
   * the direction they give, or the surrounding one where they give none,
   * whatever the class does; each handle reads the table's computed
   * direction itself. The model resolves every computed direction from the
   * nearest `dir`, inline `direction` or stand-in; it shows the attributes
   * and the modelled cascade, not where a browser holds a wider table or how
   * far it scrolls.
   */
  const cssTurned = (direction: 'ltr' | 'rtl', props: ComponentProps<typeof Table> = {}) =>
    ({ ...props, 'data-test-css-direction': direction }) as ComponentProps<typeof Table>;

  // Page, case, the wrapper's `dir`, the table's trailing side, the key that widens, the props.
  const CLASS_TURNED = [
    ['ltr', 'dir="ltr" turned rtl', 'ltr', 'left', 'ArrowLeft', cssTurned('rtl', { dir: 'ltr' })],
    ['ltr', 'no dir, turned rtl', null, 'left', 'ArrowLeft', cssTurned('rtl')],
    ['rtl', 'dir="rtl" turned ltr', 'rtl', 'right', 'ArrowRight', cssTurned('ltr', { dir: 'rtl' })],
    ['rtl', 'no dir, turned ltr', null, 'right', 'ArrowRight', cssTurned('ltr')],
  ] as const;

  it.each(CLASS_TURNED)(
    'on a %s page a Table with %s by a consumer class keeps its wrapper at dir %s (the page\'s where null) through renders, and the table takes no margin of the kit',
    (page, _name, wrapperDir, _side, _key, props) => {
      const { rerender } = render(<div dir={page}>{twoColumns(props)}</div>);
      const table = tableOf(handleOf('Name'));
      const wrapper = wrapperOf(table);
      expect(getComputedStyle(table).direction).not.toBe(getComputedStyle(wrapper).direction);
      expect(wrapper.getAttribute('dir')).toBe(wrapperDir);
      expect(getComputedStyle(wrapper).direction).toBe(wrapperDir ?? page);
      const writes = dirWritesOf(wrapper);
      rerender(<div dir={page}>{twoColumns({ ...props, label: 'Again' })}</div>);
      expect(writes()).toBe(0);
      expect(wrapper.getAttribute('dir')).toBe(wrapperDir);
      // A narrower table sits at the wrapper's start, the page's side.
      const box = boxOf(table);
      expect([box['margin-left'], box['margin-right']]).toEqual(['0', '0']);
    },
  );

  it('the wrapper of a table whose computed direction agrees with it gets no write, on a render or on hydration, and keeps the server markup', async () => {
    const tree = <div dir="ltr">{twoColumns({ dir: 'rtl' })}</div>;
    const errors: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(String(args[0]));
    });
    onTestFinished(() => consoleError.mockRestore());
    const html = renderToString(tree);
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    onTestFinished(() => container.remove());
    const wrapper = wrapperOf(container.querySelector('table') as HTMLElement);
    const attributesOf = (element: Element) => element.getAttributeNames().map((name) => [name, element.getAttribute(name)]);
    const server = attributesOf(wrapper);
    const setAttribute = vi.spyOn(wrapper, 'setAttribute');
    const removeAttribute = vi.spyOn(wrapper, 'removeAttribute');
    const root = hydrateRoot(container, tree);
    await act(async () => {});
    onTestFinished(() => act(() => root.unmount()));
    expect(errors).toEqual([]);
    expect(setAttribute).not.toHaveBeenCalled();
    expect(removeAttribute).not.toHaveBeenCalled();
    expect(attributesOf(wrapper)).toEqual(server);
    // A render of the same tree writes nothing either.
    act(() => root.render(<div dir="ltr">{twoColumns({ dir: 'rtl', className: 'again' })}</div>));
    expect(setAttribute).not.toHaveBeenCalled();
    expect(removeAttribute).not.toHaveBeenCalled();
  });

  it('a direction in containerStyle leaves the wrapper with no dir and no write, whatever the table\'s computed direction', () => {
    const { rerender } = render(
      <div dir="ltr">{twoColumns(cssTurned('ltr', { dir: 'rtl', containerStyle: { direction: 'rtl' } }))}</div>,
    );
    const wrapper = wrapperOf(tableOf(handleOf('Name')));
    expect(wrapper.hasAttribute('dir')).toBe(false);
    const setAttribute = vi.spyOn(wrapper, 'setAttribute');
    const removeAttribute = vi.spyOn(wrapper, 'removeAttribute');
    rerender(
      <div dir="ltr">{twoColumns(cssTurned('ltr', { dir: 'rtl', containerStyle: { direction: 'rtl' }, className: 'again' }))}</div>,
    );
    expect(setAttribute).not.toHaveBeenCalled();
    expect(removeAttribute).not.toHaveBeenCalled();
    expect(wrapper.hasAttribute('dir')).toBe(false);
  });

  it('the wrapper of a hydrated Table turned against its dir by a class keeps the rendered dir, in the server markup and once hydrated', async () => {
    const tree = <div dir="ltr">{twoColumns(cssTurned('ltr', { dir: 'rtl' }))}</div>;
    const errors: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(String(args[0]));
    });
    onTestFinished(() => consoleError.mockRestore());
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    onTestFinished(() => container.remove());
    const wrapper = wrapperOf(container.querySelector('table') as HTMLElement);
    expect(wrapper.getAttribute('dir')).toBe('rtl');
    const writes = dirWritesOf(wrapper);
    const root = hydrateRoot(container, tree);
    await act(async () => {});
    onTestFinished(() => act(() => root.unmount()));
    expect(errors).toEqual([]);
    expect(writes()).toBe(0);
    expect(wrapper.getAttribute('dir')).toBe('rtl');
  });

  it("the wrapper takes no dir with a direction in containerStyle, else the ltr or rtl of the table's style, else of its dir", () => {
    const wrapperDirOf = (props: ComponentProps<typeof Table>) => {
      const { container, unmount } = render(<div dir="ltr">{twoColumns(props)}</div>);
      const value = (container.querySelector('table') as HTMLElement).parentElement?.getAttribute('dir') ?? null;
      unmount();
      return value;
    };
    // 1. Any direction in containerStyle: no dir.
    expect(wrapperDirOf({ dir: 'rtl', containerStyle: { direction: 'rtl' } })).toBeNull();
    expect(wrapperDirOf({ dir: 'rtl', style: { direction: 'rtl' }, containerStyle: { direction: 'ltr' } })).toBeNull();
    expect(wrapperDirOf({ dir: 'rtl', containerStyle: { direction: 'inherit' } })).toBeNull();
    // 2. Else the ltr or rtl of the table's style, also against its dir.
    expect(wrapperDirOf({ style: { direction: 'rtl' } })).toBe('rtl');
    expect(wrapperDirOf({ dir: 'rtl', style: { direction: 'ltr' } })).toBe('ltr');
    // 3. Else the ltr or rtl of its dir, in any case.
    expect(wrapperDirOf({ dir: 'rtl' })).toBe('rtl');
    expect(wrapperDirOf({ dir: 'RTL' })).toBe('rtl');
    expect(wrapperDirOf({ dir: 'ltr' })).toBe('ltr');
    // 4. Another style value, auto, or nothing: no dir.
    expect(wrapperDirOf({ dir: 'rtl', style: { direction: 'inherit' } })).toBeNull();
    expect(wrapperDirOf({ dir: 'auto' })).toBeNull();
    // An empty direction, which React does not write (untyped or cast code
    // can pass one), is not given.
    const empty = '' as 'ltr';
    expect(wrapperDirOf({ dir: 'rtl', style: { direction: empty } })).toBe('rtl');
    expect(wrapperDirOf({ dir: 'rtl', containerStyle: { direction: empty } })).toBe('rtl');
    expect(wrapperDirOf({ dir: 'rtl', containerStyle: { direction: empty }, style: { direction: 'ltr' } })).toBe('ltr');
    expect(wrapperDirOf({ dir: 'AUTO' })).toBeNull();
    expect(wrapperDirOf({})).toBeNull();
  });

  it("the server markup gives the wrapper the same dir by the same four rules", () => {
    const wrapperDirIn = (props: ComponentProps<typeof Table>) => {
      const container = document.createElement('div');
      container.innerHTML = renderToString(twoColumns(props));
      return (container.querySelector('table') as HTMLElement).parentElement?.getAttribute('dir') ?? null;
    };
    expect(wrapperDirIn({ dir: 'rtl', containerStyle: { direction: 'rtl' } })).toBeNull();
    expect(wrapperDirIn({ dir: 'rtl', style: { direction: 'ltr' } })).toBe('ltr');
    expect(wrapperDirIn({ dir: 'rtl' })).toBe('rtl');
    expect(wrapperDirIn({ dir: 'rtl', style: { direction: 'unset' } })).toBeNull();
  });

  it.each([false, undefined, null, 1])('a dir, a style direction or a containerStyle direction of %s renders, and the wrapper takes no dir from it', (value) => {
    const wrapperDirOf = (props: ComponentProps<typeof Table>) => {
      const { container, unmount } = render(<div dir="ltr">{twoColumns(props)}</div>);
      const result = (container.querySelector('table') as HTMLElement).parentElement?.getAttribute('dir') ?? null;
      unmount();
      return result;
    };
    const odd = value as never;
    expect(wrapperDirOf({ dir: odd })).toBeNull();
    expect(wrapperDirOf({ dir: 'rtl', style: { direction: odd } })).toBe('rtl');
    expect(wrapperDirOf({ dir: 'rtl', containerStyle: { direction: odd } })).toBe('rtl');
  });

  it("a Table whose dir is against the direction in its style: the wrapper follows the style, and the handle of a heading with its own dir marks the mismatch and sits on the moving edge of the computed direction", () => {
    render(<div dir="ltr">{twoColumns({ dir: 'ltr', style: { direction: 'rtl' } }, { dir: 'rtl' })}</div>);
    const handle = handleOf('Name');
    expect(wrapperOf(tableOf(handle)).getAttribute('dir')).toBe('rtl');
    // The table's own dir keeps its `:dir()` ltr, against its computed rtl.
    expect(handle.getAttribute(MISMATCH)).toBe('true');
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowLeft');
  });

  /** The writes of `names` on an element, by `setAttribute` and `removeAttribute`. */
  function dirWritesOf(element: Element, names: string[] = ['dir']) {
    const set = vi.spyOn(element, 'setAttribute');
    const remove = vi.spyOn(element, 'removeAttribute');
    return () => [...set.mock.calls, ...remove.mock.calls].filter(([name]) => names.includes(name)).length;
  }

  it('a class added to a Table with no render turns the table and its handle at once, and the wrapper keeps no dir through the next render', () => {
    const { rerender } = render(<div dir="ltr">{twoColumns()}</div>);
    const handle = handleOf('Name');
    const table = tableOf(handle);
    const wrapper = wrapperOf(table);
    table.setAttribute('data-test-css-direction', 'rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    expect(table.hasAttribute('dir')).toBe(false);
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowLeft');
    rerender(<div dir="ltr">{twoColumns(cssTurned('rtl'))}</div>);
    expect(wrapper.hasAttribute('dir')).toBe(false);
    expect(getComputedStyle(wrapper).direction).toBe('ltr');
    expectStraddles(handle, 'left');
  });

  it('the server markup and the hydrated markup of a Table turned by a class carry no dir on the table or its wrapper, with no hydration error', async () => {
    const tree = <div dir="ltr">{twoColumns(cssTurned('rtl'))}</div>;
    const errors: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(String(args[0]));
    });
    onTestFinished(() => consoleError.mockRestore());
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    onTestFinished(() => container.remove());
    const table = container.querySelector('table') as HTMLElement;
    expect(table.hasAttribute('dir')).toBe(false);
    expect(wrapperOf(table).hasAttribute('dir')).toBe(false);
    const root = hydrateRoot(container, tree);
    await act(async () => {});
    onTestFinished(() => act(() => root.unmount()));
    expect(errors).toEqual([]);
    expect(table.getAttributeNames().sort()).toEqual(['class', 'data-test-css-direction']);
    expect(wrapperOf(table).hasAttribute('dir')).toBe(false);
  });

  it('renders of a Table turned by a class write no dir on the table or its wrapper', () => {
    for (const props of [cssTurned('rtl', { dir: 'ltr' }), cssTurned('rtl')]) {
      const { rerender, unmount } = render(<div dir="ltr">{twoColumns(props)}</div>);
      const table = tableOf(handleOf('Name'));
      const tableWrites = dirWritesOf(table);
      const wrapperWrites = dirWritesOf(wrapperOf(table));
      for (const label of ['One', 'Two', 'Three']) {
        rerender(<div dir="ltr">{twoColumns({ ...props, label })}</div>);
      }
      expect(wrapperOf(table).getAttribute('dir')).toBe(props.dir ?? null);
      expect(tableWrites() + wrapperWrites()).toBe(0);
      unmount();
    }
  });

  it.each(['callback', 'object'] as const)(
    'a wrapper dir the consumer writes through a %s containerRef stays through renders, also while a class turns the table against it',
    (kind) => {
      function Consumer({ turned, label }: { turned: boolean; label?: string }) {
        const objectRef = useRef<HTMLDivElement>(null);
        const callbackRef = useCallback((node: HTMLDivElement | null) => {
          node?.setAttribute('dir', 'rtl');
        }, []);
        useLayoutEffect(() => {
          if (kind === 'object') {
            objectRef.current?.setAttribute('dir', 'rtl');
          }
        }, []);
        const props = { containerRef: kind === 'object' ? objectRef : callbackRef, label };
        return twoColumns(turned ? cssTurned('ltr', props) : props);
      }
      const { rerender } = render(
        <div dir="ltr">
          <Consumer turned={false} />
        </div>,
      );
      const table = tableOf(handleOf('Name'));
      const wrapper = wrapperOf(table);
      expect(wrapper.getAttribute('dir')).toBe('rtl');
      rerender(
        <div dir="ltr">
          <Consumer turned={false} label="Again" />
        </div>,
      );
      // The table inherits the consumer's direction.
      expect(wrapper.getAttribute('dir')).toBe('rtl');
      expect(getComputedStyle(table).direction).toBe('rtl');
      rerender(
        <div dir="ltr">
          <Consumer turned />
        </div>,
      );
      // A class turns the table left-to-right: the wrapper keeps the consumer's `dir`.
      expect(getComputedStyle(table).direction).toBe('ltr');
      expect(wrapper.getAttribute('dir')).toBe('rtl');
      rerender(
        <div dir="ltr">
          <Consumer turned={false} />
        </div>,
      );
      expect(wrapper.getAttribute('dir')).toBe('rtl');
    },
  );

  it('a wrapper style.direction the consumer writes is never touched, also while a class turns the table against it', () => {
    const containerRef = (node: HTMLDivElement | null) => {
      if (node) {
        node.style.direction = 'rtl';
      }
    };
    const { rerender } = render(<div dir="ltr">{twoColumns({ containerRef })}</div>);
    const table = tableOf(handleOf('Name'));
    const wrapper = wrapperOf(table);
    rerender(<div dir="ltr">{twoColumns({ containerRef, label: 'Again' })}</div>);
    expect(wrapper.style.direction).toBe('rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    rerender(<div dir="ltr">{twoColumns(cssTurned('ltr', { containerRef }))}</div>);
    expect(getComputedStyle(table).direction).toBe('ltr');
    expect(wrapper.style.direction).toBe('rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    rerender(<div dir="ltr">{twoColumns({ containerRef })}</div>);
    expect(wrapper.style.direction).toBe('rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
  });

  it('a table dir the consumer writes through ref is never overwritten or removed, and the wrapper takes no dir from it', () => {
    let written = 'rtl';
    const ref = (node: HTMLTableElement | null) => {
      node?.setAttribute('dir', written);
    };
    const { rerender } = render(<div dir="ltr">{twoColumns({ ref })}</div>);
    const table = tableOf(handleOf('Name'));
    const wrapper = wrapperOf(table);
    // A `dir` outside the props: the wrapper keeps the page's direction.
    expect(table.getAttribute('dir')).toBe('rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    rerender(<div dir="ltr">{twoColumns({ ref, label: 'Again' })}</div>);
    expect(table.getAttribute('dir')).toBe('rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    written = 'ltr';
    table.setAttribute('dir', written);
    rerender(<div dir="ltr">{twoColumns({ ref, label: 'Once more' })}</div>);
    expect(table.getAttribute('dir')).toBe('ltr');
    expect(wrapper.hasAttribute('dir')).toBe(false);
  });

  it('a table style.direction a script writes is never touched, and the wrapper takes no dir from it', () => {
    const { rerender } = render(<div dir="ltr">{twoColumns()}</div>);
    const table = tableOf(handleOf('Name'));
    const wrapper = wrapperOf(table);
    table.style.direction = 'ltr';
    rerender(<div dir="ltr">{twoColumns({ label: 'Agree' })}</div>);
    expect(table.style.direction).toBe('ltr');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    table.style.direction = 'rtl';
    rerender(<div dir="ltr">{twoColumns({ label: 'Turned' })}</div>);
    expect(table.style.direction).toBe('rtl');
    expect(getComputedStyle(table).direction).toBe('rtl');
    expect(wrapper.hasAttribute('dir')).toBe(false);
    table.style.direction = '';
    rerender(<div dir="ltr">{twoColumns({ label: 'Cleared' })}</div>);
    expect(table.style.direction).toBe('');
    expect(wrapper.hasAttribute('dir')).toBe(false);
  });

  it('a Table with dir="rtl" whose class sets direction: inherit takes the direction of its wrapper where that differs from its dir: side and sign follow the inherited direction', () => {
    // containerStyle turns the wrapper left-to-right and gives it no dir, so
    // the inherited direction is against the table's own dir="rtl".
    render(
      <div dir="ltr">
        {twoColumns(cssTurned('inherit' as 'rtl', { dir: 'rtl', containerStyle: { direction: 'ltr' } }))}
      </div>,
    );
    const handle = handleOf('Name');
    const table = tableOf(handle);
    expect(wrapperOf(table).hasAttribute('dir')).toBe(false);
    expect(getComputedStyle(table).direction).toBe('ltr');
    expectStraddles(handle, 'right');
    expectWidensOn(handle, 'ArrowRight');
  });

  it('a Table with dir="rtl" whose class sets direction: inherit follows its wrapper, not its own dir, where the wrapper computes left-to-right', () => {
    // A consumer class on the wrapper turns it left-to-right.
    const containerRef = (node: HTMLDivElement | null) => {
      node?.setAttribute('data-test-css-direction', 'ltr');
    };
    render(<div dir="ltr">{twoColumns(cssTurned('inherit' as 'rtl', { dir: 'rtl', containerRef }))}</div>);
    const handle = handleOf('Name');
    const table = tableOf(handle);
    expect(getComputedStyle(wrapperOf(table)).direction).toBe('ltr');
    expect(getComputedStyle(table).direction).toBe('ltr');
    expectStraddles(handle, 'right');
    expectWidensOn(handle, 'ArrowRight');
  });

  it.each([
    ['ltr', 'rtl', 'inherit', 'right', 'ArrowRight'],
    ['ltr', 'rtl', 'unset', 'right', 'ArrowRight'],
    ['rtl', 'ltr', 'inherit', 'left', 'ArrowLeft'],
    ['rtl', 'ltr', 'unset', 'left', 'ArrowLeft'],
  ] as const)(
    'on a %s page <Table dir="%s"> with direction: %s in style takes the page\'s direction: no dir on the wrapper, no write, the handle on the %s, and %s widens',
    (page, dir, direction, side, key) => {
      const props = { dir, style: { direction } } as ComponentProps<typeof Table>;
      const { rerender } = render(<div dir={page}>{twoColumns(props)}</div>);
      const handle = handleOf('Name');
      const wrapper = wrapperOf(tableOf(handle));
      expect(wrapper.hasAttribute('dir')).toBe(false);
      const writes = dirWritesOf(wrapper);
      rerender(<div dir={page}>{twoColumns({ ...props, label: 'Again' })}</div>);
      expect(writes()).toBe(0);
      expectStraddles(handle, side);
      expectWidensOn(handle, key);
    },
  );

  it("server markup places the handle by CSS alone, an own-dir heading on its table's side, with no attribute of the kit", () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(
      <div dir="ltr">
        {twoColumns({ dir: 'rtl' }, { dir: 'ltr' })}
        {twoColumns({ dir: 'ltr' }, { dir: 'rtl' })}
      </div>,
    );
    document.body.appendChild(container);
    onTestFinished(() => container.remove());
    const [rtlTable, ltrTable] = Array.from(container.querySelectorAll('[role="separator"]'));
    expectStraddles(rtlTable as Element, 'left');
    expectStraddles(ltrTable as Element, 'right');
    for (const table of Array.from(container.querySelectorAll('table'))) {
      expect(table.getAttributeNames().sort()).toEqual(['class', 'dir']);
    }
    expect(wrapperOf(tableOf(rtlTable as Element)).getAttribute('dir')).toBe('rtl');
  });

  // A heading turned by CSS against the table: the inputs follow the table.
  it('in a left-to-right table a heading turned right-to-left by CSS alone takes the sign of the table, not of the heading: ArrowRight widens', () => {
    render(twoColumns({ dir: 'ltr' }, { style: { direction: 'rtl' } }));
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it('in a right-to-left table a heading turned left-to-right by CSS alone takes the sign of the table, not of the heading: ArrowLeft widens', () => {
    render(twoColumns({ dir: 'rtl' }, { style: { direction: 'ltr' } }));
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  function nativeOwnDir(container: 'ltr' | 'rtl', table: 'ltr' | 'rtl', containerStyle?: CSSProperties) {
    return (
      <div dir={container} style={containerStyle}>
        <table dir={table}>
          <thead>
            <tr>
              <TableHead resizable>Name</TableHead>
              <TableHead>Owner</TableHead>
            </tr>
          </thead>
        </table>
      </div>
    );
  }

  it('a dir change on Table moves the side and the sign at once, with no attribute added to the table and no mismatch attribute on the handle', () => {
    const { rerender } = render(twoColumns({ dir: 'ltr' }));
    expectStraddles(handleOf('Name'), 'right');
    rerender(twoColumns({ dir: 'rtl' }));
    expectStraddles(handleOf('Name'), 'left');
    expect(tableOf(handleOf('Name')).getAttributeNames().sort()).toEqual(['class', 'dir']);
    expect(handleOf('Name').hasAttribute(MISMATCH)).toBe(false);
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('a stale marker: a CSS direction cleared with no render is brought in line by ArrowRight before its step, and the handle is on the moving edge after it', () => {
    render(
      <div dir="ltr">
        <Table dir="ltr" style={{ direction: 'rtl' }}>
          <TableHeader>
            <TableRow>
              <TableHead resizable dir="rtl" style={{ width: 100 }}>
                Name
              </TableHead>
              <TableHead style={{ width: 100 }}>Owner</TableHead>
            </TableRow>
          </TableHeader>
        </Table>
      </div>,
    );
    const handle = handleOf('Name');
    stubRendered(handle);
    expect(handle.hasAttribute('data-fx-table-direction-mismatch')).toBe(true);
    expectStraddles(handle, 'left');
    tableOf(handle).style.direction = '';
    // No render: the marker is stale until the key.
    expect(handle.hasAttribute('data-fx-table-direction-mismatch')).toBe(true);
    const th = handle.closest('th') as HTMLElement;
    const changes = new MutationObserver(() => {});
    changes.observe(th, { attributes: true, subtree: true, attributeFilter: ['style', MISMATCH] });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    const order = changes.takeRecords().map((record) => record.attributeName);
    changes.disconnect();
    // The key brings the marker in line before its step writes a width.
    expect(order.indexOf(MISMATCH)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(MISMATCH)).toBeLessThan(order.indexOf('style'));
    expect(handle.hasAttribute('data-fx-table-direction-mismatch')).toBe(false);
    expect(widthsOf(handle)).toEqual([112, 88]);
    expectStraddles(handle, 'right');
  });

  it('a native <table dir="rtl"> turned left-to-right by CSS, with a first heading dir="ltr", puts the handle on the moving right edge', () => {
    render(
      <table dir="rtl" style={{ direction: 'ltr' }}>
        <thead>
          <tr>
            <TableHead resizable dir="ltr" style={{ width: 100 }}>
              Name
            </TableHead>
            <TableHead style={{ width: 100 }}>Owner</TableHead>
          </tr>
        </thead>
      </table>,
    );
    const handle = handleOf('Name');
    expect(handle.hasAttribute('data-fx-table-direction-mismatch')).toBe(true);
    expectStraddles(handle, 'right');
    stubRendered(handle);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(widthsOf(handle)).toEqual([112, 88]);
  });

  it.each(CLASS_TURNED)(
    'on a %s page a Table with %s by a consumer class, its wrapper at dir %s, keeps every handle on the table\'s %s edge, and %s widens',
    (page, _name, _wrapperDir, side, key, props) => {
      for (const headDir of [undefined, 'ltr', 'rtl'] as const) {
        const label = `heading dir ${headDir ?? 'none'}`;
        const inner = render(<div dir={page}>{twoColumns(props, { dir: headDir })}</div>);
        expect(placementOf(handleOf('Name')).x, label).toBe(side === 'left' ? -HANDLE / 2 : CELL - HANDLE / 2);
        expectWidensOn(handleOf('Name'), key);
        inner.unmount();
        const last = render(<div dir={page}>{twoColumnsLastResizable(props, headDir)}</div>);
        expect(sideOf(handleOf('Owner')), label).toBe(side);
        expect(sideOf(handleOf('Owner'), true), label).toBe(side);
        expectInside(handleOf('Owner'));
        expectWidensOn(handleOf('Owner'), key);
        last.unmount();
      }
    },
  );

  it("a class added with a render to a Table with no dir leaves its wrapper without a dir, and the handle of a heading with dir=\"ltr\" marks the mismatch itself and moves to the table's trailing left edge", () => {
    const { rerender } = render(<div dir="ltr">{twoColumns({}, { dir: 'ltr' })}</div>);
    const handle = handleOf('Name');
    expectStraddles(handle, 'right');
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    rerender(<div dir="ltr">{twoColumns(cssTurned('rtl'), { dir: 'ltr' })}</div>);
    expect(wrapperOf(tableOf(handle)).hasAttribute('dir')).toBe(false);
    expect(tableOf(handle).hasAttribute('dir')).toBe(false);
    // The table's `:dir()` is the page's, against its computed direction:
    // the handle, rendered again, carries the marker.
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowLeft');
  });

  it('a class removed from a Table with no dir with no render leaves the marked handle of a heading with its own dir on its side until the next key, which reads the table again and puts it on the moving edge', () => {
    render(<div dir="ltr">{twoColumns(cssTurned('rtl'), { dir: 'ltr' })}</div>);
    const handle = handleOf('Name');
    expect(wrapperOf(tableOf(handle)).hasAttribute('dir')).toBe(false);
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    tableOf(handle).removeAttribute('data-test-css-direction');
    // The table is left-to-right again, but the handle has not run.
    expect(getComputedStyle(tableOf(handle)).direction).toBe('ltr');
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    stubRendered(handle);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(widthOf(handle)).toBe('212px');
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
  });

  it('a class removed from a Table with no dir with no render leaves the marked handle of a heading with its own dir on its side until the handle renders again, which puts it on the moving edge', () => {
    const { rerender } = render(<div dir="ltr">{twoColumns(cssTurned('rtl'), { dir: 'ltr' })}</div>);
    const handle = handleOf('Name');
    tableOf(handle).removeAttribute('data-test-css-direction');
    expectStraddles(handle, 'left');
    rerender(<div dir="ltr">{twoColumns({}, { dir: 'ltr' })}</div>);
    expect(wrapperOf(tableOf(handle)).hasAttribute('dir')).toBe(false);
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
    expectWidensOn(handle, 'ArrowRight');
  });

  it("a render of Table that changes the table's direction by its style, with the header reused and no render of the handle, keeps the handle's side until its next render, press or key (here a key, which reads the table again); Table reads no handle", () => {
    const header = (
      <TableHeader>
        <TableRow>
          <TableHead resizable dir="ltr" style={{ width: 200 }}>
            Name
          </TableHead>
          <TableHead>Owner</TableHead>
        </TableRow>
      </TableHeader>
    );
    const { rerender } = render(
      <div dir="ltr">
        <Table dir="ltr" style={{ direction: 'rtl' }}>
          {header}
        </Table>
      </div>,
    );
    const handle = handleOf('Name');
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    const set = vi.spyOn(handle, 'setAttribute');
    const removed = vi.spyOn(handle, 'removeAttribute');
    rerender(
      <div dir="ltr">
        <Table dir="ltr" style={{ direction: 'ltr' }}>
          {header}
        </Table>
      </div>,
    );
    expect(handleOf('Name')).toBe(handle);
    // The handle has not rendered, so it has not read the table yet.
    expect(set).not.toHaveBeenCalled();
    expect(removed).not.toHaveBeenCalled();
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowRight');
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
  });

  it('hydration of a table whose dir markup and computed direction agree moves no handle, sets no mismatch attribute and logs no hydration error', async () => {
    const tree = <div dir="ltr">{twoColumns({ dir: 'rtl' }, { dir: 'ltr' })}</div>;
    const errors: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(String(args[0]));
    });
    onTestFinished(() => consoleError.mockRestore());
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    onTestFinished(() => container.remove());
    const handle = container.querySelector('[role="separator"]') as HTMLElement;
    const before = { x: placementOf(handle).x, attributes: tableOf(handle).getAttributeNames().sort() };
    const root = hydrateRoot(container, tree);
    await act(async () => {});
    onTestFinished(() => act(() => root.unmount()));
    expect(errors).toEqual([]);
    expect(container.querySelector('[role="separator"]')).toBe(handle);
    expect({ x: placementOf(handle).x, attributes: tableOf(handle).getAttributeNames().sort() }).toEqual(before);
    expect(before.x).toBe(-HANDLE / 2);
    expect(container.querySelector('[data-fx-table-direction-mismatch]')).toBeNull();
  });

  it('hydration of a table turned by CSS against its markup reports no mismatch, and the marker appears on the handle of a heading with its own dir only once hydrated', async () => {
    const tree = (
      <div dir="ltr">
        <table dir="ltr" style={{ direction: 'rtl' }}>
          <thead>
            <tr>
              <TableHead resizable dir="ltr">
                Name
              </TableHead>
              <TableHead>Owner</TableHead>
            </tr>
          </thead>
        </table>
      </div>
    );
    const errors: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(String(args[0]));
    });
    onTestFinished(() => consoleError.mockRestore());
    const html = renderToString(tree);
    expect(html).not.toContain('data-fx-table-direction-mismatch');
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    onTestFinished(() => container.remove());
    const handle = container.querySelector('[role="separator"]') as HTMLElement;
    // Server markup: the heading's logical rule, its own ltr inline end.
    expect(placementOf(handle).x).toBe(CELL - HANDLE / 2);
    const root = hydrateRoot(container, tree);
    await act(async () => {});
    onTestFinished(() => act(() => root.unmount()));
    expect(errors).toEqual([]);
    expect(container.querySelector('[role="separator"]')).toBe(handle);
    expect(handle.hasAttribute('data-fx-table-direction-mismatch')).toBe(true);
    // Once hydrated: the table's computed rtl trailing edge.
    expect(placementOf(handle).x).toBe(-HANDLE / 2);
  });

  it('in a Table given direction: rtl in style on a left-to-right page, a heading with dir="rtl" sits on the left, and ArrowLeft widens', () => {
    render(<div dir="ltr">{twoColumns({ style: { direction: 'rtl' } }, { dir: 'rtl' })}</div>);
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('in a Table given direction: rtl in style on a left-to-right page, a heading with dir="ltr" sits on the left, and ArrowLeft widens', () => {
    render(<div dir="ltr">{twoColumns({ style: { direction: 'rtl' } }, { dir: 'ltr' })}</div>);
    expectStraddles(handleOf('Name'), 'left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('in a Table given direction: ltr in style on a right-to-left page, a heading with dir="ltr" sits on the right, and ArrowRight widens', () => {
    render(<div dir="rtl">{twoColumns({ style: { direction: 'ltr' } }, { dir: 'ltr' })}</div>);
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it('in a Table given direction: ltr in style on a right-to-left page, a heading with dir="rtl" sits on the right, and ArrowRight widens', () => {
    render(<div dir="rtl">{twoColumns({ style: { direction: 'ltr' } }, { dir: 'rtl' })}</div>);
    expectStraddles(handleOf('Name'), 'right');
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it('for the last column of a table turned left-to-right by CSS alone on a right-to-left page, the handle and hairline sit inside on the right', () => {
    for (const headDir of ['ltr', 'rtl'] as const) {
      const { unmount } = render(<div dir="rtl">{twoColumnsLastResizable({ style: { direction: 'ltr' } }, headDir)}</div>);
      expect(sideOf(handleOf('Owner')), headDir).toBe('right');
      expect(sideOf(handleOf('Owner'), true), headDir).toBe('right');
      expectInside(handleOf('Owner'));
      unmount();
    }
  });

  const MISMATCH = 'data-fx-table-direction-mismatch';

  // A native table with the kit's TableHead, no Table around it.
  function nativeTwoColumns(tableStyle: CSSProperties, headDir: 'ltr' | 'rtl') {
    return (
      <table style={tableStyle}>
        <thead>
          <tr>
            <TableHead resizable dir={headDir}>
              Name
            </TableHead>
            <TableHead>Owner</TableHead>
          </tr>
        </thead>
      </table>
    );
  }

  const MISMATCH_CELLS = [
    ['ltr', 'rtl', 'rtl', 'left'],
    ['ltr', 'rtl', 'ltr', 'left'],
    ['rtl', 'ltr', 'ltr', 'right'],
    ['rtl', 'ltr', 'rtl', 'right'],
  ] as const;

  it.each(MISMATCH_CELLS)(
    'in Table and in a native table the handle marks the mismatch, sits on the table edge and widens toward it (page %s, table CSS %s, heading %s)',
    (page, table, head, side) => {
      for (const native of [false, true]) {
        const label = native ? 'native' : 'Table';
        const { unmount } = render(
          <div dir={page}>
            {native
              ? nativeTwoColumns({ direction: table }, head)
              : twoColumns({ dir: page, 'data-test-css-direction': table } as ComponentProps<typeof Table>, { dir: head })}
          </div>,
        );
        const handle = handleOf('Name');
        expect(handle.hasAttribute(MISMATCH), label).toBe(true);
        expect(document.querySelectorAll(`[${MISMATCH}]`), label).toHaveLength(1);
        expect(placementOf(handle).x, label).toBe(side === 'left' ? -HANDLE / 2 : CELL - HANDLE / 2);
        expectWidensOn(handle, side === 'left' ? 'ArrowLeft' : 'ArrowRight');
        unmount();
      }
    },
  );

  it('the mismatch attribute appears and goes away with a render that changes whether the CSS direction agrees with the dir markup', () => {
    const tree = (tableProps: ComponentProps<typeof Table>) => (
      <div dir="ltr">{twoColumns(tableProps, { dir: 'rtl' })}</div>
    );
    const { rerender } = render(tree({}));
    const handle = handleOf('Name');
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
    const css = (direction: 'ltr' | 'rtl') => ({ 'data-test-css-direction': direction }) as ComponentProps<typeof Table>;
    rerender(tree({ ...css('rtl'), dir: 'ltr' }));
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    rerender(tree({ ...css('rtl'), dir: 'rtl' }));
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'left');
    rerender(tree({ ...css('ltr'), dir: 'rtl' }));
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'right');
    rerender(tree({}));
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
    expect(tableOf(handle).hasAttribute(MISMATCH)).toBe(false);
  });

  it('a direction changed by CSS alone brings the attribute in line at the press, before the drag steps', () => {
    render(<div dir="ltr">{twoColumns({}, { dir: 'rtl' })}</div>);
    const handle = handleOf('Name');
    stubRendered(handle);
    expectStraddles(handle, 'right');
    tableOf(handle).style.direction = 'rtl';
    // No render and no input yet: the attribute waits.
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    // The press takes the pointer before anything renders: the attribute is
    // in line by then.
    const atCapture: boolean[] = [];
    Object.assign(handle, {
      setPointerCapture: () => atCapture.push(handle.hasAttribute(MISMATCH)),
      hasPointerCapture: () => false,
    });
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    expect(atCapture).toEqual([true]);
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    expect(widthOf(handle)).toBe('200px');
    fireEvent(handle, pointerEvent('pointermove', { clientX: -30 }));
    expect(widthOf(handle)).toBe('230px');
    // A CSS change during the drag, and a move to where the new direction
    // keeps the width: the move renders nothing and brings the attribute in
    // line.
    tableOf(handle).style.direction = '';
    fireEvent(handle, pointerEvent('pointermove', { clientX: 30 }));
    expect(widthOf(handle)).toBe('230px');
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
    fireEvent(handle, pointerEvent('pointerup', { clientX: 30 }));
  });

  it('a direction changed by CSS alone brings the attribute in line at an arrow key, with the step signed by the new direction', () => {
    render(<div dir="ltr">{twoColumns({}, { dir: 'rtl' })}</div>);
    const handle = handleOf('Name');
    stubRendered(handle);
    tableOf(handle).style.direction = 'rtl';
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expect(document.querySelectorAll(`[${MISMATCH}]`)).toHaveLength(1);
    expectStraddles(handle, 'left');
    expect(widthOf(handle)).toBe('212px');
    // And back: the next key reads the agreeing direction and clears it.
    tableOf(handle).style.direction = '';
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handle, 'right');
    expect(widthOf(handle)).toBe('224px');
  });

  it("a handle in a nested table reads its own table: only the mismatched table's handle carries the attribute", () => {
    render(
      <div dir="ltr">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead resizable dir="rtl">
                Outer
              </TableHead>
              <TableHead>
                Outer last
                {nativeTwoColumns({ direction: 'rtl' }, 'rtl')}
              </TableHead>
            </TableRow>
          </TableHeader>
        </Table>
      </div>,
    );
    expect(handleOf('Outer').hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handleOf('Outer'), 'right');
    expect(handleOf('Name').hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handleOf('Name'), 'left');
    cleanup();
    render(
      <div dir="ltr">
        <Table {...({ dir: 'ltr', 'data-test-css-direction': 'rtl' } as ComponentProps<typeof Table>)}>
          <TableHeader>
            <TableRow>
              <TableHead resizable dir="rtl">
                Outer
              </TableHead>
              <TableHead>
                Outer last
                {nativeTwoColumns({ direction: 'ltr' }, 'rtl')}
              </TableHead>
            </TableRow>
          </TableHeader>
        </Table>
      </div>,
    );
    expect(handleOf('Outer').hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handleOf('Outer'), 'left');
    expect(handleOf('Name').hasAttribute(MISMATCH)).toBe(false);
    expectStraddles(handleOf('Name'), 'right');
  });

  it('nothing carries the mismatch attribute where the direction comes from dir markup alone or agrees with it', () => {
    const trees = [
      twoColumns({ dir: 'ltr' }),
      twoColumns({ dir: 'rtl' }),
      <div dir="rtl">{twoColumns()}</div>,
      twoColumns({ dir: 'ltr' }, { dir: 'rtl' }),
      twoColumns({ dir: 'rtl' }, { dir: 'ltr' }),
      twoColumns({ dir: 'auto' }),
      twoColumns({ dir: 'rtl', style: { direction: 'rtl' } }),
      <div dir="rtl">{twoColumns({ style: { direction: 'rtl' } })}</div>,
      twoColumns({ dir: 'ltr' }, { style: { direction: 'rtl' } }),
      twoColumns({ dir: 'rtl', containerStyle: { direction: 'rtl' } }),
      <div dir="rtl">{nestedTables('rtl', 'ltr')}</div>,
      ownDirectionRows({ dir: 'ltr' }, { section: 'rtl', row: 'ltr' }),
      fourColumns({ dir: 'rtl' }),
      <div dir="rtl">{nativeTwoColumns({}, 'ltr')}</div>,
      <div dir="ltr">{nativeTwoColumns({ direction: 'ltr' }, 'rtl')}</div>,
    ];
    for (const [index, tree] of trees.entries()) {
      const { container, unmount } = render(tree);
      expect(container.querySelector('[role="separator"]'), `tree ${index}`).not.toBeNull();
      expect(container.querySelectorAll(`[${MISMATCH}]`), `tree ${index}`).toHaveLength(0);
      unmount();
    }
  });

  it('an ordinary table, its computed direction equal to its :dir(), gets no attribute written or removed by a render, and no direction attribute by a key or a drag', () => {
    const tree = () => (
      <div dir="ltr">
        <Table dir="rtl">
          <TableHeader>
            <TableRow>
              <TableHead resizable dir="ltr">
                Name
              </TableHead>
              <TableHead resizable>Middle</TableHead>
              <TableHead resizable dir="rtl">
                Owner
              </TableHead>
            </TableRow>
          </TableHeader>
        </Table>
      </div>
    );
    const { container, rerender } = render(tree());
    const changes = new MutationObserver(() => {});
    changes.observe(container, { attributes: true, subtree: true });
    const calls = Array.from(container.querySelectorAll('*')).flatMap((element) => [
      vi.spyOn(element, 'setAttribute'),
      vi.spyOn(element, 'removeAttribute'),
    ]);
    const written = () => calls.flatMap((spy) => spy.mock.calls.map(([name]) => name));
    // Every handle renders again with each of these, and reads its table.
    for (let round = 0; round < 3; round += 1) {
      rerender(tree());
    }
    expect(changes.takeRecords().map((record) => record.attributeName)).toEqual([]);
    expect(written()).toEqual([]);
    const handle = handleOf('Name');
    stubRendered(handle);
    for (const name of ['Name', 'Middle', 'Owner']) {
      fireEvent.keyDown(handleOf(name), { key: 'ArrowLeft' });
      fireEvent(handleOf(name), pointerEvent('pointerdown', { clientX: 0 }));
      fireEvent(handleOf(name), pointerEvent('pointermove', { clientX: -10 }));
      fireEvent(handleOf(name), pointerEvent('pointerup', { clientX: -10 }));
    }
    const direction = (name: string | null) => name === 'dir' || name === MISMATCH;
    expect(changes.takeRecords().map((record) => record.attributeName).filter(direction)).toEqual([]);
    changes.disconnect();
    expect(written().filter(direction)).toEqual([]);
    expect(container.querySelectorAll(`[${MISMATCH}]`)).toHaveLength(0);
  });

  it('server markup carries no mismatch attribute, also for a table turned by CSS against its markup', () => {
    // The table's dir markup is ltr and its style turns it rtl: the wrapper
    // follows the style, the table keeps its own dir.
    const tree = <div dir="ltr">{twoColumns({ dir: 'ltr', style: { direction: 'rtl' } }, { dir: 'rtl' })}</div>;
    const html = renderToString(tree);
    expect(html).toContain('role="separator"');
    expect(html).not.toContain(MISMATCH);
    // On the client the same tree has the mismatch the server markup omits.
    render(tree);
    expect(handleOf('Name').getAttribute(MISMATCH)).toBe('true');
  });

  it.each([
    ['an engine without :dir()', { supports: () => false }],
    ['an environment without CSS.supports', {}],
    ['an environment without CSS', undefined],
  ] as const)(
    'in %s no :dir() selector is matched, the handle sets no attribute and the inputs keep the sign of the computed direction',
    async (_name, stub) => {
      vi.resetModules();
      vi.stubGlobal('CSS', stub);
      // An engine that cannot parse `:dir()` throws on it.
      const matches = Element.prototype.matches;
      const spy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
        if (selector.includes(':dir(')) {
          throw new SyntaxError(`'${selector}' is not a valid selector`);
        }
        return matches.call(this, selector);
      });
      onTestFinished(() => {
        spy.mockRestore();
        vi.unstubAllGlobals();
        vi.resetModules();
      });
      const fresh = await import('./table');
      // A native table: no wrapper brings its markup and computed directions
      // in line, so where `:dir()` is known this tree sets the attribute.
      render(
        <div dir="ltr">
          <table dir="ltr" style={{ direction: 'rtl' }}>
            <thead>
              <tr>
                <fresh.TableHead resizable dir="rtl">
                  Name
                </fresh.TableHead>
                <fresh.TableHead>Owner</fresh.TableHead>
              </tr>
            </thead>
          </table>
        </div>,
      );
      const handle = handleOf('Name');
      expect(handle.hasAttribute(MISMATCH)).toBe(false);
      expectWidensOn(handle, 'ArrowLeft');
      expect(handle.hasAttribute(MISMATCH)).toBe(false);
      cleanup();
      // A Table turned against its markup by a class: no attribute either,
      // and the wrapper keeps the page's direction.
      render(
        <div dir="ltr">
          <fresh.Table {...({ 'data-test-css-direction': 'rtl' } as ComponentProps<typeof Table>)}>
            <fresh.TableHeader>
              <fresh.TableRow>
                <fresh.TableHead resizable>Name</fresh.TableHead>
                <fresh.TableHead>Owner</fresh.TableHead>
              </fresh.TableRow>
            </fresh.TableHeader>
          </fresh.Table>
        </div>,
      );
      expect(wrapperOf(tableOf(handleOf('Name'))).hasAttribute('dir')).toBe(false);
      expectWidensOn(handleOf('Name'), 'ArrowLeft');
      expect(document.querySelectorAll(`[${MISMATCH}]`)).toHaveLength(0);
    },
  );

  it('a heading turned by a CSS direction alone in a native table turned by CSS against its dir carries the attribute and sits on the table\'s trailing edge', () => {
    render(
      <div dir="ltr">
        <table dir="ltr" style={{ direction: 'rtl' }}>
          <thead>
            <tr>
              <TableHead resizable style={{ direction: 'ltr' }}>
                Name
              </TableHead>
              <TableHead>Owner</TableHead>
            </tr>
          </thead>
        </table>
      </div>,
    );
    const handle = handleOf('Name');
    expect(handle.hasAttribute(MISMATCH)).toBe(true);
    expectStraddles(handle, 'left');
    expectWidensOn(handle, 'ArrowLeft');
  });

  it("a row with dir=\"ltr\" in a table turned right-to-left by CSS alone on a left-to-right page keeps the handles on the table's left, and ArrowLeft widens", () => {
    render(<div dir="ltr">{ownDirectionRows({ style: { direction: 'rtl' } }, { section: 'rtl', row: 'ltr' })}</div>);
    expectStraddles(handleOf('Name'), 'left');
    expect(sideOf(handleOf('Owner'))).toBe('left');
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it('a value other than the kit value on the marker leaves the handle where the table puts it', () => {
    const { rerender } = render(<div dir="ltr">{twoColumns({ dir: 'ltr' })}</div>);
    const handle = handleOf('Name');
    handle.setAttribute(MISMATCH, 'consumer');
    rerender(<div dir="ltr">{twoColumns({ dir: 'ltr', label: 'Again' })}</div>);
    expect(handle.getAttribute(MISMATCH)).toBe('consumer');
    expectStraddles(handle, 'right');
    expectWidensOn(handle, 'ArrowRight');
  });

  it('the marker carries the kit value, and a value a consumer writes on it stays when the table needs no marker', () => {
    const { rerender } = render(<div dir="ltr">{twoColumns({ dir: 'ltr', style: { direction: 'rtl' } }, { dir: 'rtl' })}</div>);
    const handle = handleOf('Name');
    expect(handle.getAttribute(MISMATCH)).toBe('true');
    rerender(<div dir="ltr">{twoColumns({ dir: 'ltr' }, { dir: 'rtl' })}</div>);
    expect(handle.hasAttribute(MISMATCH)).toBe(false);
    handle.setAttribute(MISMATCH, 'consumer');
    rerender(<div dir="ltr">{twoColumns({ dir: 'ltr', label: 'Again' }, { dir: 'rtl' })}</div>);
    stubRendered(handle);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent(handle, pointerEvent('pointerdown', { clientX: 0 }));
    fireEvent(handle, pointerEvent('pointermove', { clientX: 10 }));
    fireEvent(handle, pointerEvent('pointerup', { clientX: 10 }));
    expect(handle.getAttribute(MISMATCH)).toBe('consumer');
    // Where the table needs the marker again, the kit leaves the value as is.
    rerender(<div dir="ltr">{twoColumns({ dir: 'ltr', style: { direction: 'rtl' } }, { dir: 'rtl' })}</div>);
    expect(handle.getAttribute(MISMATCH)).toBe('consumer');
  });

  it("the grab area's side rules of a heading with its own dir have no specificity and come after the base insets; the last hairline's have the base hairline rule's specificity and come after it", () => {
    const selectors = css.flatMap((rule, index) => splitTopLevel(rule.selector).map((selector) => ({ selector, index })));
    const sides = selectors.filter(({ selector }) => selector.startsWith(':where(table:dir('));
    // Six rules, each in the row-group and the direct-row form, unmarked and marked.
    expect(sides).toHaveLength(24);
    const grab = sides.filter(({ selector }) => !selector.endsWith('::after'));
    const hairline = sides.filter(({ selector }) => selector.endsWith('::after'));
    expect(grab).toHaveLength(16);
    expect(hairline).toHaveLength(8);
    const indexOf = (selector: string) => {
      const own = selectors.find((candidate) => candidate.selector === selector);
      expect(own, selector).toBeDefined();
      return (own as { index: number }).index;
    };
    for (const side of grab) {
      expect(side.selector.endsWith(')'), side.selector).toBe(true);
      expect(specificityOf(side.selector), side.selector).toBe(specificityOf(':where(.columnResizer)'));
      const base = side.selector.includes(':last-child') ? 'th:last-child > .columnResizer' : '.columnResizer';
      expect(side.index, side.selector).toBeGreaterThan(indexOf(base));
    }
    const base = 'th:last-child > .columnResizer::after';
    for (const side of hairline) {
      expect(specificityOf(side.selector), side.selector).toBe(specificityOf(base));
      expect(side.index, side.selector).toBeGreaterThan(indexOf(base));
    }
  });

  it.each([
    ['right: 0; margin-right: -4px;', 96],
    ['right: 8px;', 84],
    ['right: auto;', -4],
  ] as const)(
    'in this orientation, a heading with dir="rtl" in a left-to-right table, a one-class rule on the handle loaded before the kit gives the x the base gives, which pins the side rule at no specificity: `%s` at x %d',
    (body, x) => {
      consumerRulesBefore = [{ selector: '[role="separator"]', body }];
      render(twoColumns({ dir: 'ltr' }, { dir: 'rtl' }));
      expect(placementOf(handleOf('Name')).x).toBe(x);
    },
  );

  it("stylesheet guard: a two-class rule on the handle after the kit's (not a supported use) wins over the side rule of a heading with its own dir, as over the base rule", () => {
    consumerRules = [{ selector: '.clip [role="separator"]', body: 'left: auto; right: 0;' }];
    render(twoColumns({ dir: 'ltr' }, { dir: 'rtl', className: 'clip' }));
    expect(placementOf(handleOf('Name')).x).toBe(CELL - HANDLE);
  });

  it("a consumer's margin on a native table in a container of the other direction wins over the table's own end margin, and the handle stays on the table's edge", () => {
    consumerRules = [{ selector: 'table', body: 'margin: 0 32px;' }];
    render(nativeOwnDir('ltr', 'rtl'));
    const table = boxOf(tableOf(handleOf('Name')));
    expect([table['margin-left'], table['margin-right']]).toEqual(['32px', '32px']);
    expectStraddles(handleOf('Name'), 'left');
  });

  it("a Table given direction in style against the page sits in a wrapper of that dir and takes no margin of the kit", () => {
    render(<div dir="ltr">{twoColumnsLastResizable({ style: { direction: 'rtl' } })}</div>);
    const rtlTable = boxOf(tableOf(handleOf('Owner')));
    expect(wrapperOf(tableOf(handleOf('Owner'))).getAttribute('dir')).toBe('rtl');
    expect([rtlTable['margin-left'], rtlTable['margin-right']]).toEqual(['0', '0']);
    cleanup();
    render(<div dir="rtl">{twoColumnsLastResizable({ style: { direction: 'ltr' } })}</div>);
    const ltrTable = boxOf(tableOf(handleOf('Owner')));
    expect(wrapperOf(tableOf(handleOf('Owner'))).getAttribute('dir')).toBe('ltr');
    expect([ltrTable['margin-left'], ltrTable['margin-right']]).toEqual(['0', '0']);
  });

  it.each([
    ['ltr', 'ltr', ['0', '0']],
    ['rtl', 'rtl', ['0', '0']],
    ['ltr', 'rtl', ['auto', '0']],
    ['rtl', 'ltr', ['0', 'auto']],
  ] as const)(
    'a native resizable <table> in a %s flex container with dir="%s" takes the inline margins %j: an auto end margin only against the container',
    (container, table, margins) => {
      render(nativeOwnDir(container, table, { display: 'flex' }));
      const box = boxOf(tableOf(handleOf('Name')));
      expect([box['margin-left'], box['margin-right']]).toEqual(margins);
    },
  );

  it.each([
    ['a dir against it takes the margin', { dir: 'rtl' }, ['auto', '0']],
    ['a class against it keeps the wrapper\'s anchoring', cssTurned('rtl'), ['0', '0']],
  ] as const)('a Table whose containerStyle names ltr on a left-to-right page and %s', (_name, props, margins) => {
    render(<div dir="ltr">{twoColumns({ ...props, containerStyle: { direction: 'ltr' } })}</div>);
    const table = tableOf(handleOf('Name'));
    expect(wrapperOf(table).hasAttribute('dir')).toBe(false);
    const box = boxOf(table);
    expect([box['margin-left'], box['margin-right']]).toEqual(margins);
  });

  it('a native table turned by a class in a container of its dir takes no margin of the kit', () => {
    render(
      <div dir="ltr">
        <table data-test-css-direction="rtl">
          <thead>
            <tr>
              <TableHead resizable>Name</TableHead>
              <TableHead>Owner</TableHead>
            </tr>
          </thead>
        </table>
      </div>,
    );
    const box = boxOf(tableOf(handleOf('Name')));
    expect([box['margin-left'], box['margin-right']]).toEqual(['0', '0']);
  });

  it('a native right-to-left <table> with a resizable heading takes an auto left margin, which holds it at its own start in a left-to-right container', () => {
    render(
      <div dir="ltr">
        <table dir="rtl">
          <thead>
            <tr>
              <TableHead>Name</TableHead>
              <TableHead resizable>Owner</TableHead>
            </tr>
          </thead>
        </table>
      </div>,
    );
    const table = boxOf(tableOf(handleOf('Owner')));
    expect([table['margin-left'], table['margin-right']]).toEqual(['auto', '0']);
    expect(sideOf(handleOf('Owner'))).toBe('left');
    expectInside(handleOf('Owner'));
  });

  /*
   * A row or a row group with a direction of its own. The columns stay in
   * the table's order, so the trailing edge is the table's; the heading
   * inherits the row's or the row group's `dir`, which `:dir()` matches.
   */
  function ownDirectionRows(
    tableProps: ComponentProps<typeof Table>,
    { section, row }: { section?: 'ltr' | 'rtl'; row?: 'ltr' | 'rtl' },
  ) {
    return (
      <Table {...tableProps}>
        <TableHeader dir={section}>
          <TableRow dir={row}>
            <TableHead resizable>Name</TableHead>
            <TableHead resizable>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );
  }

  it("a row with dir=\"rtl\" in a left-to-right table keeps the handles on the table's right, and ArrowRight widens", () => {
    render(ownDirectionRows({ dir: 'ltr' }, { row: 'rtl' }));
    expectStraddles(handleOf('Name'), 'right');
    expect(sideOf(handleOf('Owner'))).toBe('right');
    expect(sideOf(handleOf('Owner'), true)).toBe('right');
    expectInside(handleOf('Owner'));
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it("a row with dir=\"ltr\" in a right-to-left table keeps the handles on the table's left, and ArrowLeft widens", () => {
    render(ownDirectionRows({ dir: 'rtl' }, { row: 'ltr' }));
    expectStraddles(handleOf('Name'), 'left');
    expect(sideOf(handleOf('Owner'))).toBe('left');
    expect(sideOf(handleOf('Owner'), true)).toBe('left');
    expectInside(handleOf('Owner'));
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it("a row group with dir=\"rtl\" in a left-to-right table keeps the handles on the table's right, and ArrowRight widens", () => {
    render(ownDirectionRows({ dir: 'ltr' }, { section: 'rtl' }));
    expectStraddles(handleOf('Name'), 'right');
    expect(sideOf(handleOf('Owner'))).toBe('right');
    expectInside(handleOf('Owner'));
    expectWidensOn(handleOf('Name'), 'ArrowRight');
  });

  it("a row group with dir=\"ltr\" in a right-to-left table keeps the handles on the table's left, and ArrowLeft widens", () => {
    render(ownDirectionRows({ dir: 'rtl' }, { section: 'ltr' }));
    expectStraddles(handleOf('Name'), 'left');
    expect(sideOf(handleOf('Owner'))).toBe('left');
    expectInside(handleOf('Owner'));
    expectWidensOn(handleOf('Name'), 'ArrowLeft');
  });

  it("consumer rows: with a pinned heading's inline offsets of the consumer, the modelled cascade still puts its handle on the table's edge", () => {
    render(
      <Table dir="rtl">
        <TableHeader>
          <TableRow>
            <TableHead resizable pinned style={{ left: 0, right: 0, insetInlineStart: 0 }}>
              Name
            </TableHead>
            <TableHead>Owner</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    expectStraddles(handleOf('Name'), 'left');
  });

  it.each([
    ['ltr', 'rtl', 'right'],
    ['rtl', 'ltr', 'left'],
  ] as const)(
    'consumer rows: with inline margins and a more specific consumer rule on a %s table, its row group, its row and a heading with dir="%s", the modelled cascade still puts the handle on the %s edge',
    (tableDir, headDir, side) => {
      const inline = { marginLeft: 16, marginRight: 24 };
      consumerRules = [
        { selector: '.page .consumer-table, .page .consumer-section, .page .consumer-row, .page .consumer-head', body: 'margin: 0 auto; margin-inline: 12px;' },
      ];
      render(
        <div className="page">
          <Table dir={tableDir} className="consumer-table" style={inline}>
            <TableHeader className="consumer-section" style={inline}>
              <TableRow className="consumer-row" style={inline}>
                <TableHead resizable dir={headDir} className="consumer-head" style={inline}>
                  Name
                </TableHead>
                <TableHead resizable className="consumer-head" style={inline}>
                  Owner
                </TableHead>
              </TableRow>
            </TableHeader>
          </Table>
        </div>,
      );
      expect(placementOf(handleOf('Name')).x).toBe(side === 'left' ? -HANDLE / 2 : CELL - HANDLE / 2);
      expect(sideOf(handleOf('Owner'))).toBe(side);
      expect(sideOf(handleOf('Owner'), true)).toBe(side);
      expectInside(handleOf('Owner'));
    },
  );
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
