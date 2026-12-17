import { act } from '@testing-library/react';
import { useState } from 'react';
import type { MockInstance } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { render } from '../../../../../__test-utils__/render-with-user';
import { Checkbox } from '../../../../checkbox/public.js';
import { DataGrid } from '../../../data-grid';
import type { DataGridLoadResult } from '../../../data-grid-types';
import { DataGridOrderPlugin } from '../../../plugins/order/order-plugin';
import { createDataGridPlugin } from '../../plugins/plugins-helpers';
import tableStyles from '../../../../table/table.module.css';
import type { ColumnSortSource, DataGridTableColumn } from '../table-types';

vi.stubGlobal(
  'ResizeObserver',
  vi.fn(function () {
    return {
      observe: vi.fn(),
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    };
  }),
);

type ResizeCallback = (entries: ResizeObserverEntry[]) => void;

/**
 * A controllable `ResizeObserver` mock, scoped to the "min-content auto-sizing" describe block
 * below via `beforeEach`/`afterEach` -- the rest of this file's tests run under the no-op stub
 * above, which never fires. Tracks one entry per constructed observer (both `DataGridTableHeader`'s
 * shared sticky observer and `DataGridHeaderCell`'s per-column min-content observer end up here),
 * each remembering the elements it was asked to `observe`, so `fireResizeOn` can find and invoke
 * only the observer(s) actually watching a given element -- mirroring how the browser only notifies
 * observers that requested that element.
 */
let resizeObserverInstances: { callback: ResizeCallback; elements: Set<Element> }[];

function installControllableResizeObserver() {
  resizeObserverInstances = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private elements = new Set<Element>();

      constructor(private callback: ResizeCallback) {
        resizeObserverInstances.push({ callback: this.callback, elements: this.elements });
      }

      observe(el: Element) {
        this.elements.add(el);
      }

      unobserve(el: Element) {
        this.elements.delete(el);
      }

      disconnect() {
        this.elements.clear();
      }
    },
  );
}

function fireResizeOn(el: Element, width: number) {
  const entry = {
    target: el,
    contentRect: { width, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 },
  } as unknown as ResizeObserverEntry;

  // The callback calls setMinContentWidth, which updates the Zustand store and re-renders
  // DataGridHeaderCell -- act() flushes that synchronously so the DOM reflects it immediately
  // after this call returns, matching a real ResizeObserver callback (which React also treats
  // as an external event needing a wrapped commit).
  act(() => {
    for (const instance of resizeObserverInstances) {
      if (instance.elements.has(el)) instance.callback([entry]);
    }
  });
}

interface TestItem {
  id: number;
  name: string;
  email: string;
}

const testData: TestItem[] = [{ id: 1, name: 'John Doe', email: 'john@example.com' }];

function loadData(): Promise<DataGridLoadResult<TestItem>> {
  return Promise.resolve({ results: testData, total: testData.length });
}

function CustomHeader({ column }: { column: DataGridTableColumn<TestItem> }) {
  const label = typeof column.label === 'function' ? column.label() : column.label;
  return <span>{label}</span>;
}

// Mirrors a "select-all" checkbox rendered via a column's `headerComponent` -- the shape the
// alignment bug was reported against.
function SelectAllHeader() {
  return <Checkbox aria-label="Select all" />;
}

function renderGridWithColumns(
  columns: DataGridTableColumn<TestItem>[],
  name: string,
  tableLayout?: 'fixed' | 'auto',
) {
  return render(
    <DataGrid name={name} load={loadData} columns={columns} tableLayout={tableLayout} />,
  );
}

// Registers a real 'header-cell-end' slot (the order plugin's sort icon) so header cells go
// through the genuine endSlot-present branch, not a stand-in.
function renderGridWithOrderPlugin(columns: DataGridTableColumn<TestItem>[], name: string) {
  return render(
    <DataGrid name={name} load={loadData} columns={columns}>
      <DataGridOrderPlugin defaultOrder={{ id: 'name', direction: 'asc' }} />
    </DataGrid>,
  );
}

function findHeader(scope: HTMLElement, label: string) {
  const cells = within(scope).getAllByRole('columnheader');
  return cells.find((cell) => cell.textContent?.includes(label));
}

// The order plugin renders two buttons named after the column once it is sorted, the label and
// the direction icon, so the name alone is ambiguous. The label comes first: the icon sits in the
// cell's end slot, after the content.
function sortLabel(header: HTMLElement) {
  return within(header).getAllByRole('button')[0];
}

describe('DataGridHeaderCell — overflow', () => {

  it('defaults data-overflow to "nowrap" when headerOverflow is omitted, truncating with a title fallback', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'email', label: 'Email Address', width: 80 },
    ];
    await renderGridWithColumns(columns, 'overflow_default_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');

    // nowrap is the default AND the only single-line/truncating mode -- it always clips with an
    // ellipsis and auto-sets title, there is no separate bare hard-clip default anymore.
    expect(emailHeader).toBeDefined();
    expect(emailHeader!.dataset.overflow).toBe('nowrap');
    expect(emailHeader!.title).toBe('Email Address');
  });

  it('marks the th with data-overflow="nowrap" when headerOverflow is explicitly "nowrap"', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'email', label: 'Email Address', width: 80, headerOverflow: 'nowrap' },
    ];
    await renderGridWithColumns(columns, 'overflow_nowrap_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');

    expect(emailHeader).toBeDefined();
    expect(emailHeader!.dataset.overflow).toBe('nowrap');
  });

  it('marks the th with data-overflow="wrap" when headerOverflow is "wrap"', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'email', label: 'Email Address', width: 80, headerOverflow: 'wrap' },
    ];
    await renderGridWithColumns(columns, 'overflow_wrap_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');

    expect(emailHeader!.dataset.overflow).toBe('wrap');
  });

  it('sets a title fallback from the label when headerOverflow is "nowrap", not for a "wrap" sibling', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100, headerOverflow: 'wrap' },
      { id: 'email', label: 'Email Address', width: 80, headerOverflow: 'nowrap' },
    ];
    await renderGridWithColumns(columns, 'overflow_title_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');
    const nameHeader = findHeader(table, 'Name');

    expect(emailHeader!.title).toBe('Email Address');
    expect(nameHeader!.title).toBe('');
  });

  it('omits the title fallback when a custom headerComponent is set, even with headerOverflow nowrap', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      {
        id: 'email',
        label: 'Email Address',
        width: 80,
        headerOverflow: 'nowrap',
        headerComponent: CustomHeader,
      },
    ];
    await renderGridWithColumns(columns, 'overflow_custom_component_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');

    expect(emailHeader!.dataset.overflow).toBe('nowrap');
    expect(emailHeader!.title).toBe('');
  });

  it('calls no label function for a column with a custom headerComponent', async () => {
    // A custom header component does not render the column's label, so its label function, which
    // may read data that is not ready, is not called to render the header; the header itself
    // renders.
    const selectLabel = vi.fn(() => 'Select');
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'select', label: selectLabel, headerComponent: SelectAllHeader },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'label_function_custom_header_grid', 'fixed');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('checkbox', { name: 'Select all' })).toBeInTheDocument();
    expect(selectLabel).not.toHaveBeenCalled();
  });

  it('wraps a plain string label in an element so the ellipsis rule can apply', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'email', label: 'Email Address', width: 80, headerOverflow: 'nowrap' },
    ];
    await renderGridWithColumns(columns, 'overflow_label_wrapper_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');

    const label = within(emailHeader!).getByText('Email Address');
    expect(label.tagName).toBe('SPAN');
  });

  it('applies headerOverflow alongside sticky, width, and a custom headerComponent', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      {
        id: 'email',
        label: 'Email Address',
        width: 80,
        sticky: true,
        headerOverflow: 'nowrap',
        headerComponent: CustomHeader,
      },
      { id: 'name', label: 'Name', width: 100 },
    ];
    await renderGridWithColumns(columns, 'overflow_combo_grid');

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');

    expect(emailHeader).toBeDefined();
    expect(emailHeader!.dataset.overflow).toBe('nowrap');
    // The pin is Table's: it makes a `pinned` cell sticky.
    expect(emailHeader!.className).toContain(tableStyles.pinned);
    expect(emailHeader!.style.width).toBe('80px');
    expect(within(emailHeader!).getByText('Email Address')).toBeInTheDocument();
  });

  describe('headerTruncate (deprecated alias)', () => {
    it('aliases headerTruncate: true to data-overflow="nowrap" and warns once', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      const columns: DataGridTableColumn<TestItem>[] = [
        { id: 'name', label: 'Name', width: 100, headerOverflow: 'wrap' },
        { id: 'email', label: 'Email Address', width: 80, headerTruncate: true },
      ];
      await renderGridWithColumns(columns, 'truncate_alias_grid');

      const table = await screen.findByRole('table');
      const emailHeader = findHeader(table, 'Email Address');

      expect(emailHeader!.dataset.overflow).toBe('nowrap');
      expect(emailHeader!.title).toBe('Email Address');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"email"'));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('headerOverflow'));

      warnSpy.mockRestore();
    });

    it('does not alias headerTruncate: false', async () => {
      const columns: DataGridTableColumn<TestItem>[] = [
        { id: 'name', label: 'Name', width: 100 },
        { id: 'email', label: 'Email Address', width: 80, headerTruncate: false },
      ];
      await renderGridWithColumns(columns, 'truncate_false_grid');

      const table = await screen.findByRole('table');
      const emailHeader = findHeader(table, 'Email Address');

      expect(emailHeader!.dataset.overflow).toBe('nowrap');
    });

    it('lets an explicit headerOverflow win over a deprecated headerTruncate', async () => {
      const columns: DataGridTableColumn<TestItem>[] = [
        {
          id: 'email',
          label: 'Email Address',
          width: 80,
          headerTruncate: true,
          headerOverflow: 'wrap',
        },
      ];
      await renderGridWithColumns(columns, 'truncate_explicit_override_grid');

      const table = await screen.findByRole('table');
      const emailHeader = findHeader(table, 'Email Address');

      expect(emailHeader!.dataset.overflow).toBe('wrap');
    });
  });

  describe('tableLayout regression guard', () => {
    it('applies the fixed-mode header width mapping by default (no tableLayout prop)', async () => {
      const columns: DataGridTableColumn<TestItem>[] = [{ id: 'name', label: 'Name', width: 200 }];
      await renderGridWithColumns(columns, 'layout_default_grid');

      const table = await screen.findByRole('table');
      const nameHeader = findHeader(table, 'Name');

      expect(nameHeader!.style.width).toBe('200px');
      expect(nameHeader!.style.minInlineSize).toBe('200px');
    });
  });

  describe('auto-mode maxWidth cap', () => {
    it.each(['wrap', 'nowrap'] as const)(
      'marks the th data-capped and carries the cap var for headerOverflow="%s"',
      async (headerOverflow) => {
        const columns: DataGridTableColumn<TestItem>[] = [
          { id: 'email', label: 'Email Address', maxWidth: 160, headerOverflow },
        ];
        await renderGridWithColumns(columns, `header_cap_${headerOverflow}_auto_grid`, 'auto');

        const table = await screen.findByRole('table');
        const emailHeader = findHeader(table, 'Email Address');

        expect(emailHeader!.dataset.capped).toBe('true');
        expect(emailHeader!.style.getPropertyValue('--_data-grid-col-max')).toBe('160px');
      },
    );

    it('does not mark the th data-capped under tableLayout="fixed" even with maxWidth set', async () => {
      const columns: DataGridTableColumn<TestItem>[] = [
        { id: 'email', label: 'Email Address', maxWidth: 160 },
      ];
      await renderGridWithColumns(columns, 'header_cap_fixed_grid', 'fixed');

      const table = await screen.findByRole('table');
      const emailHeader = findHeader(table, 'Email Address');

      expect(emailHeader!.dataset.capped).toBeUndefined();
    });
  });
});

describe('DataGridHeaderCell — headerComponent fills the row', () => {

  // A header cell's `.contentRow` shrink-wraps to its own min-content size by default -- fine for
  // a default text label, but it left-shrink-wraps a custom `headerComponent` (e.g. a select-all
  // checkbox) instead of letting it fill/center the way a body cell does. `data-header-fill` on
  // the `<th>` is the signal DataGridCell's CSS reads to fill it instead -- driven by
  // `column.headerComponent` alone, deliberately NOT by whether the grid has a `header-cell-end`
  // slot registered (that array is table-wide, not per-column -- see DataGridHeaderCell's
  // `fillContent` comment), so it fires identically whether or not the order plugin (or any
  // other that adds a header-cell-end slot) happens to be registered on the grid.

  it('marks a custom headerComponent header with data-header-fill on a plugin-less grid', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'select', label: 'Select', width: 40, headerComponent: SelectAllHeader },
      { id: 'name', label: 'Name', width: 100 },
    ];
    await renderGridWithColumns(columns, 'header_fill_no_plugin_grid');

    const table = await screen.findByRole('table');
    const selectHeader = within(table).getAllByRole('columnheader')[0];
    const checkbox = within(selectHeader).getByRole('checkbox', { name: 'Select all' });

    expect(selectHeader.dataset.headerFill).toBe('true');
    // Structure otherwise unchanged: still a contentRow wrapping the content span (endSlot stays
    // empty -- no plugin registered), with the checkbox inside that content span.
    expect(checkbox.parentElement).toBe(selectHeader.firstElementChild!.children[0]);
  });

  it('marks a custom headerComponent header with data-header-fill even when the order plugin registers a table-wide header-cell-end slot', async () => {
    // This is the reported bug (a consumer's Users grid): DataGridOrderPlugin's slot is
    // table-wide and non-empty for every column once registered, even though its sort icon only
    // ever renders for the one actively-sorted column ('name' here, via defaultOrder) -- so an
    // endSlot-based signal would wrongly treat the unrelated 'select' column as "has a real end
    // slot" and keep it shrink-wrapped. `data-header-fill` must still fire for 'select' because
    // it's driven by `headerComponent`, not by the table-wide slot array.
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'select', label: 'Select', width: 40, headerComponent: SelectAllHeader },
      { id: 'name', label: 'Name', width: 100 },
    ];
    await renderGridWithOrderPlugin(columns, 'header_fill_with_order_plugin_grid');

    const table = await screen.findByRole('table');
    const selectHeader = within(table).getAllByRole('columnheader')[0];
    const checkbox = within(selectHeader).getByRole('checkbox', { name: 'Select all' });

    expect(selectHeader.dataset.headerFill).toBe('true');
    // Structure stays intact: contentRow + endSlot still render (the slot is registered
    // table-wide), with the checkbox inside the content span exactly as without the plugin.
    const contentRow = selectHeader.firstElementChild!;
    expect(contentRow.children).toHaveLength(2);
    expect(checkbox.parentElement).toBe(contentRow.children[0]);
  });

  it('does not mark a default-label header with data-header-fill on a plugin-less grid', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [{ id: 'name', label: 'Name', width: 100 }];
    await renderGridWithColumns(columns, 'header_fill_default_label_no_plugin_grid');

    const table = await screen.findByRole('table');
    const nameHeader = findHeader(table, 'Name')!;

    expect(nameHeader.dataset.headerFill).toBeUndefined();
  });

  it('does not mark a default-label header with data-header-fill when the order plugin is registered', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [{ id: 'name', label: 'Name', width: 100 }];
    await renderGridWithOrderPlugin(columns, 'header_fill_default_label_with_plugin_grid');

    const table = await screen.findByRole('table');
    const nameHeader = findHeader(table, 'Name')!;

    // 'name' is the actively-sorted column (defaultOrder) and gets a real, visible end slot (see
    // the test below), but it has no headerComponent, so it must not get the fill marker either.
    expect(nameHeader.dataset.headerFill).toBeUndefined();
  });

  it('does not mark a min-content column with data-header-fill even when it has a custom headerComponent', async () => {
    // A min-content column's `.contentRow` must keep shrink-wrapping -- it's the ResizeObserver
    // measurement target (see DataGridHeaderCell) -- so `fillContent` is excluded for it
    // regardless of `headerComponent`.
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'select', label: 'Select', width: 'min-content', headerComponent: SelectAllHeader },
    ];
    await renderGridWithColumns(columns, 'header_fill_min_content_grid');

    const table = await screen.findByRole('table');
    const selectHeader = within(table).getAllByRole('columnheader')[0];

    expect(selectHeader.dataset.headerFill).toBeUndefined();
  });

  it('still renders the contentRow wrapper and endSlot span when a real header-cell-end slot is registered', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'email', label: 'Email', width: 100 },
    ];
    await renderGridWithOrderPlugin(columns, 'real_end_slot_grid');

    const table = await screen.findByRole('table');
    const nameHeader = findHeader(table, 'Name')!;

    // contentRow wraps two children -- content span and endSlot span.
    const contentRow = nameHeader.firstElementChild!;
    expect(contentRow.children).toHaveLength(2);
    // The order plugin's sort icon is active for this column (defaultOrder targets 'name'), so
    // the endSlot span (the wrapper's second child) actually renders a visible control, not just
    // an empty wrapper.
    const endSlot = contentRow.children[1];
    expect(within(endSlot as HTMLElement).getByRole('button')).toBeInTheDocument();
  });
});

describe('DataGridHeaderCell — min-content sizing measurement', () => {

  beforeEach(() => {
    installControllableResizeObserver();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    // Restore the file-level no-op stub other describe blocks in this file rely on.
    vi.stubGlobal(
      'ResizeObserver',
      vi.fn(function () {
        return {
          observe: vi.fn(),
          unobserve: vi.fn(),
          disconnect: vi.fn(),
        };
      }),
    );
  });

  function getContentRow(header: HTMLElement): HTMLElement {
    return header.firstElementChild as HTMLElement;
  }

  it('applies the measured content width as the column\'s width under tableLayout="auto"', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'status', label: 'Status', width: 'min-content' },
    ];
    await renderGridWithColumns(columns, 'min_content_measure_grid', 'auto');

    const table = await screen.findByRole('table');
    const statusHeader = findHeader(table, 'Status')!;

    fireResizeOn(getContentRow(statusHeader), 40);

    expect(statusHeader.style.width).toBe('40px');
    expect(statusHeader.style.minInlineSize).toBe('40px');
  });

  it('re-measures and applies an updated width when the content size changes', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'status', label: 'Status', width: 'min-content' },
    ];
    await renderGridWithColumns(columns, 'min_content_remeasure_grid', 'auto');

    const table = await screen.findByRole('table');
    const statusHeader = findHeader(table, 'Status')!;
    const contentRow = getContentRow(statusHeader);

    fireResizeOn(contentRow, 40);
    expect(statusHeader.style.width).toBe('40px');

    fireResizeOn(contentRow, 65);
    expect(statusHeader.style.width).toBe('65px');
  });

  it('re-measures a min-content column whose label change changes its width', async () => {
    // The column's wrapper is unclamped and observed, so a label that lays out wider resizes it,
    // and the observer's report after the change applies the new width.
    const columns = (label: string): DataGridTableColumn<TestItem>[] => [
      { id: 'name', label: 'Name' },
      { id: 'status', label, width: 'min-content' },
    ];
    const name = 'min_content_label_change_grid';
    const { rerender } = await renderGridWithColumns(columns('Status'), name, 'auto');

    const table = await screen.findByRole('table');
    fireResizeOn(getContentRow(findHeader(table, 'Status')!), 40);
    expect(findHeader(table, 'Status')!.style.width).toBe('40px');

    rerender(
      <DataGrid name={name} load={loadData} columns={columns('Current status')} tableLayout="auto" />,
    );
    const header = findHeader(table, 'Current status')!;
    fireResizeOn(getContentRow(header), 96);
    expect(header.style.width).toBe('96px');
  });

  it('applies the measured content width as the column\'s fixed track under tableLayout="fixed"', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'status', label: 'Status', width: 'min-content' },
    ];
    await renderGridWithColumns(columns, 'min_content_measure_fixed_grid', 'fixed');

    const table = await screen.findByRole('table');
    const statusHeader = findHeader(table, 'Status')!;

    fireResizeOn(getContentRow(statusHeader), 40);

    expect(statusHeader.style.width).toBe('40px');
    expect(statusHeader.style.minInlineSize).toBe('40px');
  });

  it('disables data-overflow for a min-content column under auto (keeps the measurement target unconstrained)', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'status', label: 'Status', width: 'min-content' },
    ];
    await renderGridWithColumns(columns, 'min_content_overflow_disabled_grid', 'auto');

    const table = await screen.findByRole('table');
    const statusHeader = findHeader(table, 'Status')!;

    expect(statusHeader.dataset.overflow).toBeUndefined();
  });

  it('still sets a title fallback from the label despite disabling data-overflow for measurement', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'status', label: 'Status', width: 'min-content' },
    ];
    await renderGridWithColumns(columns, 'min_content_title_grid', 'auto');

    const table = await screen.findByRole('table');
    const statusHeader = findHeader(table, 'Status')!;

    expect(statusHeader.title).toBe('Status');
  });

  it('does not measure a sibling column that is not width: "min-content"', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'status', label: 'Status', width: 'min-content' },
    ];
    await renderGridWithColumns(columns, 'min_content_sibling_untouched_grid', 'auto');

    const table = await screen.findByRole('table');
    const nameHeader = findHeader(table, 'Name')!;

    // A fixed numeric width is unaffected by any of this -- resolveColumnStyle applies it
    // directly, and DataGridHeaderCell never attaches an observer for it.
    fireResizeOn(getContentRow(nameHeader), 999);
    expect(nameHeader.style.width).toBe('100px');
  });
});

describe("DataGridHeaderCell -- the flexible column's floor measurement", () => {
  // jsdom lays nothing out, so the label's laid-out width is what the range read is stubbed to
  // return -- the read `measureFlexibleHeaderWidth` makes, which the column's own width cannot
  // change. The store write dedup is what keeps a re-fired observer from re-rendering anything.
  beforeEach(() => {
    installControllableResizeObserver();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal(
      'ResizeObserver',
      vi.fn(function () {
        return {
          observe: vi.fn(),
          unobserve: vi.fn(),
          disconnect: vi.fn(),
        };
      }),
    );
  });

  function getContentRow(header: HTMLElement): HTMLElement {
    return header.firstElementChild as HTMLElement;
  }

  function tableFloor(table: HTMLElement): string | null {
    return table.style.getPropertyValue('--_data-grid-measured-min-inline-size') || null;
  }

  // Stands in for the laid-out label the range read reports, keyed by the content element the
  // range was drawn over. The stand-in restores itself when the test ends.
  function stubRangeWidths(widths: Map<Element, number>): Map<Element, number> {
    const spy = vi.spyOn(document, 'createRange').mockImplementation(() => {
      let target: Node | null = null;
      return {
        selectNodeContents: (node: Node) => {
          target = node;
        },
        getBoundingClientRect: () => ({
          width: widths.get(target as Element) ?? 0,
          height: 0,
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
        }),
      } as unknown as Range;
    });
    onTestFinished(() => spy.mockRestore());
    return widths;
  }

  function contentSpan(header: HTMLElement): Element {
    return getContentRow(header).firstElementChild as Element;
  }

  // jsdom has no `document.fonts`; the stand-in records the event type each effect subscribed and
  // what it subscribed, so a test can dispatch the font set's own load event, check the type and
  // check the subscription's cleanup.
  // A font set that records its subscriptions and delivers the events dispatched on it.
  function stubFontSet() {
    const added: { type: string; listener: EventListener }[] = [];
    const removed: { type: string; listener: EventListener }[] = [];
    const target = new EventTarget();
    const set = {
      addEventListener: (type: string, listener: EventListener) => {
        added.push({ type, listener });
        target.addEventListener(type, listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        removed.push({ type, listener });
        target.removeEventListener(type, listener);
      },
      dispatchEvent: (event: Event) => target.dispatchEvent(event),
    };
    Object.defineProperty(document, 'fonts', { value: set, configurable: true });
    onTestFinished(() => {
      Reflect.deleteProperty(document, 'fonts');
    });
    return { added, removed, dispatch: (type: string) => set.dispatchEvent(new Event(type)) };
  }

  it("feeds a widthless column's measured label into the table floor under the fixed layout, rounded up to the grid the floor is laid out on", async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_fixed_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    stubRangeWidths(new Map([[contentSpan(descriptionHeader), 98.23]]));

    // 200 of tracks plus the label's own laid-out width: the column keeps its label beside the
    // tracks. The label read of 98.23 lands a step below the 1/64 px grid point 98.234375, and
    // the floor is written at that rounded-up value -- a floor between two grid points would be
    // laid out at the lower one, and the fraction is the width the label loses at the clip edge.
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');
    // The column itself stays trackless: the floor is the table's, not the column's width.
    expect(descriptionHeader.style.width).toBe('');
  });

  it('keeps the floor off under tableLayout="auto", which sizes widthless columns itself', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_auto_grid', 'auto');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    stubRangeWidths(new Map([[contentSpan(descriptionHeader), 98.23]]));

    fireResizeOn(getContentRow(descriptionHeader), 10);

    expect(tableFloor(table)).toBeNull();
  });

  it('floors the table whatever the container fits, the floor not reading the container', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_wide_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    stubRangeWidths(new Map([[contentSpan(descriptionHeader), 98.23]]));

    // The wrapper's inline size plays no part in the floor: a container far wider than the tracks
    // is floored at the same sum, which the table's own `inline-size: 100%` then fills.
    const wrapper = table.parentElement as HTMLElement;
    Object.defineProperty(wrapper, 'clientWidth', { value: 10000, configurable: true });
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');
  });

  it("leaves the floor unwritten for a widthless column with a custom header component, which it does not measure", async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'actions', label: 'Actions', headerComponent: CustomHeader },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_header_component_grid', 'fixed');

    const table = await screen.findByRole('table');
    const actionsHeader = findHeader(table, 'Actions')!;
    stubRangeWidths(new Map([[contentSpan(actionsHeader), 98.23]]));

    fireResizeOn(getContentRow(actionsHeader), 10);

    // The custom header's laid-out content follows the column's own width, so nothing measures it
    // and the sum cannot account for the column: no floor is written, and the engine's own
    // sizing, which covers that column, stands.
    expect(tableFloor(table)).toBeNull();
  });

  it('leaves the floor unwritten while a label renderer the kit does not register is in place', async () => {
    // A `header-cell-label` component the kit does not ship may lay the label out in a box of its
    // own whose leading margin the range read does not follow, so the read would sit below what
    // the label contributes to the engine's own floor: no widthless column is measured and no
    // floor is written while such a registration is in place. The kit's own renderers (the
    // default label, the order plugin's, see `kit-header-cell-labels`) measure on.
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    renderGridWithCustomLabel(columns, 'flexible_floor_custom_label_grid');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    stubRangeWidths(new Map([[contentSpan(descriptionHeader), 98.23]]));

    fireResizeOn(getContentRow(descriptionHeader), 10);

    expect(tableFloor(table)).toBeNull();

    // The kit's own label is what the measure box and the per-column observer serve: the custom
    // label renderer's column carries neither, so a table-level guard is not the only thing
    // standing between such a grid and a measurement of it.
    expect(descriptionHeader.querySelector('[data-grid-header-label-measure]')).toBeNull();
    expect(resizeObserverInstances.flatMap((instance) => [...instance.elements])).not.toContain(
      getContentRow(descriptionHeader),
    );
  });

  // Stands in for the rendered rectangle and the layout width of the boxes `boxes` names: an
  // ancestor's scale shows as a rendered width that differs from the layout width. Every other
  // element reads 0 for both, as jsdom reports. The stand-in restores itself when the test ends,
  // and the returned function restores it earlier.
  function stubBoxes(boxes: (element: HTMLElement) => { layout: number; rendered: number } | undefined) {
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function stubbedRect(this: HTMLElement) {
        const width = boxes(this)?.rendered ?? 0;
        return { width, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 } as DOMRect;
      });
    const offset = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockImplementation(function stubbedOffsetWidth(this: HTMLElement) {
        return boxes(this)?.layout ?? 0;
      });
    const restore = () => {
      rect.mockRestore();
      offset.mockRestore();
    };
    onTestFinished(restore);
    return restore;
  }

  function isLabelMeasureBox(element: Element): boolean {
    return element.hasAttribute('data-grid-header-label-measure');
  }

  it('writes no floor while the label renders inside a scaled ancestor, and re-floors from a measurement taken unscaled', async () => {
    // The guard reads the label's measure box: its rendered rectangle at half
    // its layout width is an ancestor's scale(.5), and a measurement taken off
    // the scaled boxes is not kept. The floor returns with the next
    // measurement the observers take once the label renders unscaled again.
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    const unscale = stubBoxes((element) =>
      isLabelMeasureBox(element) ? { layout: 98, rendered: 49.1171875 } : undefined,
    );
    await renderGridWithColumns(columns, 'flexible_floor_scaled_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    stubRangeWidths(new Map([[contentSpan(descriptionHeader), 98.23]]));

    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBeNull();

    unscale();
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');
  });

  it('clears the stored label width a scaled measurement rejects, so a label changed under the scale leaves no stale floor', async () => {
    // Measured unscaled, then rendered inside a scale(.5), then given a longer
    // label: the new label's measurement is rejected while the store holds the
    // old label's width. The rejection clears that width, so the floor is
    // unwritten until a measurement taken unscaled writes the new label's.
    const widths = stubRangeWidths(new Map());
    const { rerender } = render(<RelabelledGrid label="Description" />);
    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298px');

    const unscale = stubBoxes((element) =>
      isLabelMeasureBox(element) ? { layout: 140, rendered: 70 } : undefined,
    );
    widths.set(contentSpan(descriptionHeader), 70);
    // The commit that changes the label measures it, under the scale.
    rerender(<RelabelledGrid label="Description of the thing" />);
    expect(tableFloor(table)).toBeNull();
    // A further report under the scale changes nothing.
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBeNull();

    unscale();
    widths.set(contentSpan(descriptionHeader), 140);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('340px');
  });

  it('clears the stored label width while the end slot renders scaled', async () => {
    // The end slot's box is the other read the measurement takes off the
    // rendered boxes, so its scale rejects the measurement as the label's does.
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_scaled_slot_grid', 'fixed');
    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    stubRangeWidths(new Map([[contentSpan(descriptionHeader), 98.23]]));
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');

    const endSlot = getContentRow(descriptionHeader).lastElementChild;
    stubBoxes((element) => (element === endSlot ? { layout: 16, rendered: 8 } : undefined));
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBeNull();
  });

  it('keeps one floor through repeated reports when the floor itself changes how scaled the table reads', async () => {
    // A scale(.998): the label's 98 px box paints 97.804 px, under the pixel
    // the check reads, so the label is measured. The table's own box is the
    // one the floor changes: 440 px without the floor (439.12 px painted, under
    // a pixel apart) and 540 px with it (538.92 px painted, more than a pixel
    // apart). The verdict comes from the label's box alone, so writing the
    // floor does not turn the next report into a rejection, and the floor
    // holds through every report.
    stubBoxes((element) => {
      if (isLabelMeasureBox(element)) return { layout: 98, rendered: 97.804 };
      if (element.tagName === 'TABLE') {
        const layout = tableFloor(element) ? 540 : 440;
        return { layout, rendered: layout * 0.998 };
      }
      return undefined;
    });
    const widths = stubRangeWidths(new Map());
    render(<RelabelledGrid label="Description" />);
    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 97.8);

    const floors: (string | null)[] = [];
    for (let report = 0; report < 4; report += 1) {
      fireResizeOn(getContentRow(descriptionHeader), 10);
      floors.push(tableFloor(table));
    }
    expect(floors).toEqual(['297.8125px', '297.8125px', '297.8125px', '297.8125px']);
  });

  // A real ResizeObserver reports once when it starts watching, so the re-created observer of a
  // label change re-measures on its own. This stand-in does the same, on its own task like the
  // real one, and records itself so `fireResizeOn` can drive it too.
  function installSelfReportingResizeObserver() {
    const entry = {
      target: null,
      contentRect: { width: 0, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 },
    } as unknown as ResizeObserverEntry;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private elements = new Set<Element>();

        constructor(private callback: ResizeCallback) {
          resizeObserverInstances.push({ callback: this.callback, elements: this.elements });
        }

        observe(el: Element) {
          this.elements.add(el);
          // A real observer reports on its own task, not inside the effect that started watching.
          setTimeout(() => this.callback([{ ...entry, target: el }]), 0);
        }

        unobserve(el: Element) {
          this.elements.delete(el);
        }

        disconnect() {
          this.elements.clear();
        }
      },
    );
  }

  function RelabelledGrid({ label }: { label: string }) {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label },
    ];
    return <DataGrid name="flexible_floor_relabel_grid" load={loadData} columns={columns} tableLayout="fixed" />;
  }

  it('re-measures when the label changes, which the clamped wrapper may not report', async () => {
    installSelfReportingResizeObserver();
    const widths = stubRangeWidths(new Map());

    const { rerender } = render(<RelabelledGrid label="Description" />);
    const table = await screen.findByRole('table');
    // The mount's own report measured 0 (the stub below was not set yet): 200 tracks, 0 measured.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(tableFloor(table)).toBe('200px');

    const descriptionHeader = findHeader(table, 'Description')!;
    const contentRow = getContentRow(descriptionHeader);
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(contentRow, 10);
    expect(tableFloor(table)).toBe('298px');

    // The label changes while the clamped wrapper may keep its old size, so the label itself, not
    // only the wrapper's size, re-runs the measurement: the commit that changed the label measures
    // it directly, and the re-created observer reports on its own besides. The new label lays out
    // at 140.
    widths.set(contentSpan(descriptionHeader), 140);
    rerender(<RelabelledGrid label="Description of the thing" />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(tableFloor(table)).toBe('340px');
  });

  function ColumnsGrid({ count }: { count: 2 | 3 }) {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
      ...(count === 3 ? [{ id: 'notes', label: 'Notes' } as DataGridTableColumn<TestItem>] : []),
    ];
    return <DataGrid name="flexible_floor_columns_grid" load={loadData} columns={columns} tableLayout="fixed" />;
  }

  it("re-measures when the set of columns changes, counting the column it gains and not the one it loses", async () => {
    installSelfReportingResizeObserver();
    const widths = stubRangeWidths(new Map());

    const { rerender } = render(<ColumnsGrid count={2} />);
    const table = await screen.findByRole('table');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(tableFloor(table)).toBe('200px');

    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298px');

    // A column the set gains is measured by its own observer once it mounts.
    rerender(<ColumnsGrid count={3} />);
    const notesHeader = findHeader(table, 'Notes')!;
    widths.set(contentSpan(notesHeader), 46);
    fireResizeOn(getContentRow(notesHeader), 10);
    expect(tableFloor(table)).toBe('344px');

    // A column the set loses stops counting: the sum reads the visible columns, and the removed
    // column's stale measurement stays in the store but out of the floor.
    rerender(<ColumnsGrid count={2} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(tableFloor(table)).toBe('298px');
  });

  // One mounted grid that walks covered -> uncovered -> covered for each way a column leaves the
  // sum: a custom header component, a percent width, a wrapping header, and a hidden uncovered
  // column shown. While the grid is uncovered the variable is taken off the table's style, so the
  // table's floor is the engine's own; when coverage returns it is written again with the sum.
  function CoverageGrid({ variant }: { variant: 'plain' | 'custom' | 'percent' | 'wrap' | 'shown' }) {
    const descriptionByVariant: Record<typeof variant, DataGridTableColumn<TestItem>> = {
      plain: { id: 'description', label: 'Description' },
      custom: { id: 'description', label: 'Description', headerComponent: CustomHeader },
      percent: { id: 'description', label: 'Description', width: '50%' },
      wrap: { id: 'description', label: 'Description', headerOverflow: 'wrap' },
      shown: { id: 'description', label: 'Description' },
    };
    const description = descriptionByVariant[variant];
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      description,
      ...(variant === 'shown'
        ? [{ id: 'extra', label: 'Extra', width: '50%', visible: false } as DataGridTableColumn<TestItem>]
        : []),
    ];
    return (
      <DataGrid name="flexible_floor_coverage_grid" load={loadData} columns={columns} tableLayout="fixed">
        <CoverageVisibilityToggle />
      </DataGrid>
    );
  }

  let coverageToggle: { setVisible: (id: string, visible: boolean) => void } | undefined;
  const CoverageVisibilityToggle = createDataGridPlugin('coverage_visibility_plugin', (context) => {
    const api = {
      setVisible: (id: string, visible: boolean) => context.updateColumnVisibility(id, visible),
      onPropsChange: () => {},
    };
    coverageToggle = api;
    return api;
  });

  function setCovered(table: HTMLElement, widths: Map<Element, number>) {
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298px');
  }

  it('drops the floor for one uncovered column and writes it back with the sum once covered again', async () => {
    const widths = stubRangeWidths(new Map());
    const { rerender } = render(<CoverageGrid variant="plain" />);
    const table = await screen.findByRole('table');
    setCovered(table, widths);

    // A widthless column that gains a custom header component stops being measured: the sum
    // cannot account for it, so the variable comes off the table's style and the engine's own
    // floor stands.
    rerender(<CoverageGrid variant="custom" />);
    expect(tableFloor(table)).toBeNull();
    expect(table.style.getPropertyValue('--_data-grid-measured-min-inline-size')).toBe('');
    rerender(<CoverageGrid variant="plain" />);
    setCovered(table, widths);

    // A percent width is a share of the container the sum cannot read.
    rerender(<CoverageGrid variant="percent" />);
    expect(tableFloor(table)).toBeNull();
    expect(table.style.getPropertyValue('--_data-grid-measured-min-inline-size')).toBe('');
    rerender(<CoverageGrid variant="plain" />);
    setCovered(table, widths);

    // A wrapping header lays its label out inside the width the column has, so nothing measures it.
    rerender(<CoverageGrid variant="wrap" />);
    expect(tableFloor(table)).toBeNull();
    expect(table.style.getPropertyValue('--_data-grid-measured-min-inline-size')).toBe('');
    rerender(<CoverageGrid variant="plain" />);
    setCovered(table, widths);

    // A hidden percent column takes no part in the sum while hidden; shown, it uncovers the grid.
    rerender(<CoverageGrid variant="shown" />);
    setCovered(table, widths);
    await act(async () => {
      coverageToggle!.setVisible('extra', true);
    });
    expect(tableFloor(table)).toBeNull();
    expect(table.style.getPropertyValue('--_data-grid-measured-min-inline-size')).toBe('');
    await act(async () => {
      coverageToggle!.setVisible('extra', false);
    });
    expect(tableFloor(table)).toBe('298px');
  });

  // One mounted grid whose second column walks the two measuring modes: widthless (the flexible
  // label read) and `min-content` (the wrapper's content-box read).
  function WidthModeGrid({ width }: { width: DataGridTableColumn<TestItem>['width'] }) {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description', width },
    ];
    return <DataGrid name="flexible_floor_width_mode_grid" load={loadData} columns={columns} tableLayout="fixed" />;
  }

  it('does not count a flexible measurement a column switched away from, until the min-content measurement lands', async () => {
    const widths = stubRangeWidths(new Map());
    const { rerender } = render(<WidthModeGrid width={undefined} />);
    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98.23);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');

    // Widthless to `min-content`: the stored flexible label measurement is not the min-content
    // column's value (it counts no body content and lays the header out differently), so the
    // switch drops it. Until the new measurement lands the column has no track and the floor
    // stays unwritten, instead of counting the stale value.
    rerender(<WidthModeGrid width="min-content" />);
    expect(tableFloor(table)).toBeNull();
    expect(descriptionHeader.style.width).toBe('');

    // The min-content measurement lands and the floor counts it as the column's track.
    fireResizeOn(getContentRow(descriptionHeader), 40);
    expect(tableFloor(table)).toBe('240px');
    expect(descriptionHeader.style.width).toBe('40px');
  });

  it('re-floors a min-content column that becomes flexible from its label in the same commit, not from the stale track', async () => {
    const widths = stubRangeWidths(new Map());
    const { rerender } = render(<WidthModeGrid width="min-content" />);
    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    fireResizeOn(getContentRow(descriptionHeader), 40);
    expect(tableFloor(table)).toBe('240px');

    // `min-content` to widthless: the stored min-content measurement is not the label's width, so
    // the switch drops it and the commit that renders the flexible column measures its label at
    // once -- the floor is written from the fresh label measurement, with no observer report in
    // between, and the stale 40 px track counts nothing.
    widths.set(contentSpan(descriptionHeader), 98.23);
    rerender(<WidthModeGrid width={undefined} />);
    expect(tableFloor(table)).toBe('298.234375px');
  });

  it('writes no floor for a grid with a column group, though every leaf column is covered', async () => {
    const widths = stubRangeWidths(new Map());
    const groupedColumns = [
      {
        id: 'details',
        label: 'Details',
        columns: [
          { id: 'name', label: 'Name', width: 200 } as DataGridTableColumn<TestItem>,
          { id: 'description', label: 'Description' } as DataGridTableColumn<TestItem>,
        ],
      },
    ];
    render(
      <DataGrid name="flexible_floor_grouped_grid" load={loadData} columns={groupedColumns} tableLayout="fixed" />,
    );
    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);

    // The group's own header label is part of the engine's floor and not of the sum, which reads
    // the leaf columns alone: a group label wider than its child columns' tracks would make the
    // written floor lower the table's minimum, so the group leaves the grid uncovered and the
    // engine's own sizing stands.
    expect(tableFloor(table)).toBeNull();
  });

  it("writes no inline floor on a nested percent-only grid's table while the outer grid's floor is written", async () => {
    const widths = stubRangeWidths(new Map());
    // The inner grid writes no floor of its own: its one column is a percent track. That the
    // inner table does not inherit the outer grid's floor through the private custom property is
    // the table rule's reset, which jsdom does not cascade; `data-grid-table.module.css.test.ts`
    // checks the reset in the stylesheet.
    function NestedGrid() {
      const nestedColumns: DataGridTableColumn<TestItem>[] = [
        { id: 'inner', label: 'Inner', width: '50%' },
      ];
      return <DataGrid name="flexible_floor_nested_inner_grid" load={loadData} columns={nestedColumns} tableLayout="fixed" />;
    }
    const outerColumns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'host', label: 'Host', render: () => <NestedGrid /> },
      { id: 'description', label: 'Description' },
    ];
    render(
      <DataGrid name="flexible_floor_nested_outer_grid" load={loadData} columns={outerColumns} tableLayout="fixed" />,
    );
    // The inner grid's table mounts once its own load resolves, so the wait is for the second one.
    await waitFor(() => expect(screen.getAllByRole('table')).toHaveLength(2));
    const [outerTable, innerTable] = screen.getAllByRole('table');
    const descriptionHeader = findHeader(outerTable, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);

    // The outer grid's own floor is on its table's style.
    expect(tableFloor(outerTable)).toBe('298px');
    // The inner grid's table carries no floor in its style attribute.
    expect(tableFloor(innerTable)).toBeNull();
  });

  it('keeps the flexible label in the flow the content span truncates, with the measure box beside it', async () => {
    const widths = stubRangeWidths(new Map());
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_label_flow_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    const row = getContentRow(descriptionHeader);
    const content = contentSpan(descriptionHeader);
    // The visible label is the content span's own inline content: no wrapper element sits between
    // the truncating span and the text, so the ellipsis cuts the line's inline content as it does
    // on a column with a definite track.
    expect(content.textContent).toBe('Description');
    expect(content.children).toHaveLength(1);
    // The measure box sits beside the content span, inside the row and never under the
    // truncating span: a box in the span's subtree would take part in the range read the
    // measurement makes over that span's contents.
    const measureBox = row.querySelector('[data-grid-header-label-measure]');
    expect(measureBox).not.toBeNull();
    expect(measureBox!.parentElement!.parentElement).toBe(row);
    expect(content.contains(measureBox)).toBe(false);
    // The whole box is removed from the accessibility tree, so the label's accessible name stays
    // the visible label's alone.
    expect(measureBox!.parentElement!.getAttribute('aria-hidden')).toBe('true');
    // No atomic inline wrapper around the visible label: the ellipsis keeps cutting the line.
    expect(descriptionHeader.querySelector('[data-grid-header-label-box]')).toBeNull();
    // The end slot stays the row's last element child, right after the measure box's wrapper, and
    // the measurement reads the slot's own box there.
    expect(row.lastElementChild!.previousElementSibling).toBe(measureBox!.parentElement);

    widths.set(content, 98);
    fireResizeOn(row, 10);
    expect(tableFloor(table)).toBe('298px');
  });

  it('keeps the header text at the label once, with no second text node the measure box adds', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_label_text_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    // The cell's DOM text is the label once: the measure box carries its label in an attribute and
    // renders it as generated content, so no text node of it joins the cell's subtree.
    expect(descriptionHeader.textContent).toBe('Description');
    const textNodes: Text[] = [];
    const walker = document.createTreeWalker(descriptionHeader, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.textContent?.trim()) textNodes.push(node);
    }
    expect(textNodes.map((node) => node.textContent)).toEqual(['Description']);
    // A text query over the document finds the label exactly once, the way a consumer's own
    // testing-library query over the page reads the grid.
    expect(screen.getAllByText('Description')).toHaveLength(1);
  });

  it("re-measures when the label's own box changes, which the clamped wrapper does not report", async () => {
    const widths = stubRangeWidths(new Map());
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_label_box_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    // The measure box lays the label out at its full width beside the content span.
    const labelMeasure = getContentRow(descriptionHeader).querySelector(
      '[data-grid-header-label-measure]',
    );
    expect(labelMeasure).not.toBeNull();
    expect(labelMeasure!.parentElement!.parentElement).toBe(getContentRow(descriptionHeader));
    const labelMeasureElement = labelMeasure as HTMLElement;

    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298px');

    // A web font that swaps in lays the label out wider while the nowrap clamp holds the wrapper
    // and the content span at the column's width, so neither of them reports. The measure box's
    // own size is the label's full laid-out width, so its report re-runs the measurement -- in
    // every engine that reads the floor, with no font event involved.
    widths.set(contentSpan(descriptionHeader), 120);
    fireResizeOn(labelMeasureElement, 0);
    expect(tableFloor(table)).toBe('320px');
  });

  function LabelledColumnsGrid({ label, count }: { label: string; count: 2 | 3 }) {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label },
      ...(count === 3 ? [{ id: 'notes', label: 'Notes' } as DataGridTableColumn<TestItem>] : []),
    ];
    return <DataGrid name="flexible_floor_commit_grid" load={loadData} columns={columns} tableLayout="fixed" />;
  }

  it('measures in the commit that changes the label or adds a column, before any observer reports', async () => {
    // The label's laid-out width, stood in for by the text the range is drawn over: a gained
    // column's element does not exist until its commit runs, so the stand-in keys on the text.
    const rangeSpy = vi.spyOn(document, 'createRange').mockImplementation(() => {
      let target: Node | null = null;
      const widthOf = (node: Node | null) => {
        const text = node?.textContent ?? '';
        if (text === 'Description of the thing') return 140;
        if (text === 'Notes') return 46;
        return 0;
      };
      return {
        selectNodeContents: (node: Node) => {
          target = node;
        },
        getBoundingClientRect: () => ({
          width: widthOf(target),
          height: 0,
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
        }),
      } as unknown as Range;
    });
    onTestFinished(() => rangeSpy.mockRestore());

    const { rerender } = render(<LabelledColumnsGrid label="Description" count={2} />);
    const table = await screen.findByRole('table');
    // No observer has reported: the mount commit's own measurement read the unstubbed label as 0,
    // which the sum counts as landed, so the floor holds the tracks alone.
    expect(tableFloor(table)).toBe('200px');

    rerender(<LabelledColumnsGrid label="Description of the thing" count={2} />);
    // The commit that changed the label measured it: no observer report and no timer ran in
    // between, so the floor is right in the frame the new label first paints in.
    expect(tableFloor(table)).toBe('340px');

    // The commit that mounts a gained column measures its label the same way.
    rerender(<LabelledColumnsGrid label="Description of the thing" count={3} />);
    expect(tableFloor(table)).toBe('386px');
  });

  it('drops a hidden column from the floor, its measurement staying in the store unread', async () => {
    installSelfReportingResizeObserver();
    const widths = stubRangeWidths(new Map());
    let toggleApi: { setVisible: (id: string, visible: boolean) => void; onPropsChange: () => void } | undefined;

    // The public API a plugin receives carries `updateColumnVisibility`, the same store write the
    // configuration panel's own toggles make.
    const VisibilityToggle = createDataGridPlugin('visibility_toggle_floor_plugin', (context) => {
      const api = {
        setVisible: (id: string, visible: boolean) => context.updateColumnVisibility(id, visible),
        onPropsChange: () => {},
      };
      toggleApi = api;
      return api;
    });

    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
      { id: 'notes', label: 'Notes' },
    ];
    render(
      <DataGrid name="flexible_floor_visibility_grid" load={loadData} columns={columns} tableLayout="fixed">
        <VisibilityToggle />
      </DataGrid>,
    );
    const table = await screen.findByRole('table');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const descriptionHeader = findHeader(table, 'Description')!;
    const notesHeader = findHeader(table, 'Notes')!;
    widths.set(contentSpan(descriptionHeader), 98);
    widths.set(contentSpan(notesHeader), 46);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    fireResizeOn(getContentRow(notesHeader), 10);
    expect(tableFloor(table)).toBe('344px');

    // Hiding a column takes it out of the visible set the sum reads, so the floor loses its label
    // without any re-measurement.
    await act(async () => {
      toggleApi!.setVisible('notes', false);
    });
    expect(tableFloor(table)).toBe('298px');
  });

  // A label component registered as the grid's `header-cell-label`: its content may lay out in a
  // box of its own that the label measure box does not follow, so no column of such a grid is
  // measured, and a font load re-measures nothing either.
  function BoxedCustomLabel({ column }: { column: DataGridTableColumn<TestItem> }) {
    const label = typeof column.label === 'function' ? column.label() : column.label;
    return (
      <span style={{ display: 'inline-block', width: 24 }} aria-hidden="true">
        {label}
      </span>
    );
  }

  const CustomLabelPlugin = createDataGridPlugin('custom_header_label_plugin', (context) => {
    context.registerComponent('header-cell-label', BoxedCustomLabel);
    return {};
  });

  function renderGridWithCustomLabel(columns: DataGridTableColumn<TestItem>[], name: string) {
    return render(
      <DataGrid name={name} load={loadData} columns={columns} tableLayout="fixed">
        <CustomLabelPlugin />
      </DataGrid>,
    );
  }

  it('measures nothing for a label renderer the kit does not register, and subscribes no font load listener for it', async () => {
    // A `header-cell-label` component the kit does not ship may lay the label out in a box of its
    // own whose leading margin the range read does not follow, so the read would sit below what
    // the label contributes to the engine's own floor: the column is not measured, no floor is
    // written and no re-measure is subscribed while such a registration is in place. The kit's
    // own renderers (the default label, the order plugin's, see `kit-header-cell-labels`) measure
    // on, and their font swaps are covered by the measure box.
    const fonts = stubFontSet();
    const widths = stubRangeWidths(new Map());

    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    renderGridWithCustomLabel(columns, 'flexible_floor_fonts_grid');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98.23);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBeNull();
    expect(fonts.added).toEqual([]);

    // The custom label's column carries neither the measure box nor the per-column measurement
    // observer: the box and the observer are the kit's own label's measurement gear, and
    // a custom label's laid-out width is one the range read does not follow.
    expect(descriptionHeader.querySelector('[data-grid-header-label-measure]')).toBeNull();
    expect(resizeObserverInstances.flatMap((instance) => [...instance.elements])).not.toContain(
      getContentRow(descriptionHeader),
    );
  });

  it('subscribes no font load listener while the label is the kit\'s own, whose measure box covers the swap', async () => {
    const fonts = stubFontSet();
    const widths = stubRangeWidths(new Map());

    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_default_label_fonts_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98.23);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');

    // The measure box lays the label text out at its full width, so its own reports cover a font
    // swap for the kit's own label: no font set listener is subscribed, and a load event alone
    // moves nothing.
    expect(fonts.added).toEqual([]);
    // A label laid out wider would show in a re-measure; a load event on the font set alone
    // takes none.
    widths.set(contentSpan(descriptionHeader), 120);
    await act(async () => {
      fonts.dispatch('loadingdone');
    });
    expect(tableFloor(table)).toBe('298.234375px');
  });

  it('measures a grid running the order plugin, whose label renderer the kit registers itself', async () => {
    // The order plugin replaces the default label with its own, and it is one of the kit's own
    // renderers: it lays the label text out inline in the cell's content span, so the range read
    // measures it and the floor stays covered while the plugin runs.
    const widths = stubRangeWidths(new Map());
    renderGridWithOrderPlugin(
      [
        { id: 'name', label: 'Name', width: 200 },
        { id: 'description', label: 'Description' },
      ],
      'flexible_floor_order_label_grid',
    );

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98.23);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298.234375px');
  });

  it("re-measures when the header's end slot changes, which the clamped wrapper does not report", async () => {
    const widths = stubRangeWidths(new Map());
    const { user } = renderGridWithOrderPlugin(
      [
        { id: 'name', label: 'Name', width: 200 },
        { id: 'description', label: 'Description' },
      ],
      'flexible_floor_end_slot_grid',
    );

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    // The end slot is empty while nothing sorts the column: the label alone stands in the floor.
    expect(tableFloor(table)).toBe('298px');

    // Sorting the column mounts the order icon into the end-slot span. The clamped wrapper keeps
    // the column's width, so nothing the wrapper reports changes; the slot span's own box is what
    // grows, and the observer watches it from the mount, empty slot included.
    await user.click(sortLabel(descriptionHeader));
    const endSlot = getContentRow(descriptionHeader).lastElementChild as HTMLElement;
    expect(endSlot).not.toBe(getContentRow(descriptionHeader).firstElementChild);
    Object.defineProperty(endSlot, 'getBoundingClientRect', {
      value: () => ({ width: 16, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 }),
      configurable: true,
    });
    // Its layout width is the same 16: the slot renders unscaled.
    Object.defineProperty(endSlot, 'offsetWidth', { value: 16, configurable: true });

    fireResizeOn(endSlot, 0);
    // 200 of tracks plus the 98 label and the 16 slot the icon needs: the floor follows the slot.
    expect(tableFloor(table)).toBe('314px');
  });

  it('counts a plugin extra column with a px width in the floor under the fixed layout', async () => {
    // The shape the row-select plugin registers: a start extra column with a plain px width.
    const SelectExtraPlugin = createDataGridPlugin('floor_extra_select_plugin', (context) => {
      context.registerExtraColumn({ id: 'floor-extra-select', position: 'start', order: 5, width: '40px' });
      return {};
    });
    const widths = stubRangeWidths(new Map());

    render(
      <DataGrid
        name="flexible_floor_extra_column_grid"
        load={loadData}
        columns={[
          { id: 'name', label: 'Name', width: 200 },
          { id: 'description', label: 'Description' },
        ]}
        tableLayout="fixed"
      >
        <SelectExtraPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);

    // The extra column is a real column of the table: 40 of it beside the 200 of tracks and the
    // 98 measured label.
    expect(tableFloor(table)).toBe('338px');
  });

  it('leaves the floor unwritten for a widthless wrapping header, which it does not measure', async () => {
    installSelfReportingResizeObserver();
    const widths = stubRangeWidths(new Map());

    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'notes', label: 'Notes', headerOverflow: 'wrap' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_wrap_grid', 'fixed');

    const table = await screen.findByRole('table');
    const notesHeader = findHeader(table, 'Notes')!;
    widths.set(contentSpan(notesHeader), 98);
    fireResizeOn(getContentRow(notesHeader), 10);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    // A wrapping label lays out inside the width the column has, so nothing measures it and the
    // sum cannot account for the column: no floor is written, and the engine's own sizing, which
    // covers that column, stands.
    expect(tableFloor(table)).toBeNull();
  });

  it('measures each widthless column once per render pass, watching its wrapper, its label box and its end slot', async () => {
    const widths = stubRangeWidths(new Map());
    let measurements = 0;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private elements = new Set<Element>();

        constructor(private callback: ResizeCallback) {
          resizeObserverInstances.push({ callback: this.callback, elements: this.elements });
        }

        observe(el: Element) {
          this.elements.add(el);
          // The header's shared sticky observer watches the cells themselves; only the per-column
          // measurement observers watch the content rows and their end-slot spans, and only those
          // count here.
          if ((el as HTMLElement).tagName !== 'SPAN') return;
          measurements += 1;
          const entry = {
            target: el,
            contentRect: { width: 0, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 },
          } as unknown as ResizeObserverEntry;
          setTimeout(() => this.callback([entry]), 0);
        }

        unobserve(el: Element) {
          this.elements.delete(el);
        }

        disconnect() {
          this.elements.clear();
        }
      },
    );

    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
      { id: 'notes', label: 'Notes' },
    ];
    await renderGridWithColumns(columns, 'flexible_floor_loop_grid', 'fixed');

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    const notesHeader = findHeader(table, 'Notes')!;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    // The mount's own reports measured 0, and the floor holds the tracks alone.
    expect(tableFloor(table)).toBe('200px');

    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    widths.set(contentSpan(notesHeader), 46);
    fireResizeOn(getContentRow(notesHeader), 10);

    // Two widthless columns, three watched elements each -- the wrapper, the label box whose own
    // size is the label's laid-out width, and the end-slot span the measurement reads -- and one
    // measurement registration each; the definite column's header has no observer. A
    // re-observation on every store change would grow this count.
    expect(measurements).toBe(6);
    expect(tableFloor(table)).toBe('344px');
  });

  // A layout switch back to auto keeps no stale floor: the measured floor reads the layout and
  // returns null there, so the style the fixed layout wrote does not survive into an auto table.
  function LayoutSwitchingGrid({ layout }: { layout: 'fixed' | 'auto' }) {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    return (
      <DataGrid name="flexible_floor_switch_grid" load={loadData} columns={columns} tableLayout={layout} />
    );
  }

  it('drops the floor when the grid switches to tableLayout="auto"', async () => {
    const widths = stubRangeWidths(new Map());
    const { user } = renderWithLayoutSwitch();

    const table = await screen.findByRole('table');
    const descriptionHeader = findHeader(table, 'Description')!;
    widths.set(contentSpan(descriptionHeader), 98);
    fireResizeOn(getContentRow(descriptionHeader), 10);
    expect(tableFloor(table)).toBe('298px');

    await user.click(screen.getByRole('button', { name: 'Switch layout' }));
    expect(tableFloor(table)).toBeNull();
  });

  function renderWithLayoutSwitch() {
    function Switcher() {
      const [layout, setLayout] = useState<'fixed' | 'auto'>('fixed');
      return (
        <>
          <button type="button" onClick={() => setLayout((value) => (value === 'fixed' ? 'auto' : 'fixed'))}>
            Switch layout
          </button>
          <LayoutSwitchingGrid layout={layout} />
        </>
      );
    }
    return render(<Switcher />);
  }
});
describe('DataGridHeaderCell aria-sort', () => {
  // The order plugin persists its order per grid name, so a name from an earlier run of this
  // block would seed an order into a grid that declares none.
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('leaves every header without aria-sort on a grid with no order plugin', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    render(<DataGrid name="aria_sort_no_plugin_grid" load={loadData} columns={columns} />);

    const table = await screen.findByRole('table');
    for (const header of within(table).getAllByRole('columnheader')) {
      expect(header).not.toHaveAttribute('aria-sort');
    }
  });

  it('marks a column excluded from sorting without aria-sort and the rest with aria-sort="none"', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    render(
      <DataGrid name="aria_sort_excluded_grid" load={loadData} columns={columns}>
        <DataGridOrderPlugin excludedColumns={['email']} />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'none');
    expect(findHeader(table, 'Email Address')).not.toHaveAttribute('aria-sort');
  });

  it('follows the sort cycle: descending on the first press, ascending on the second, none on the third', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    const { user } = render(
      <DataGrid name="aria_sort_cycle_grid" load={loadData} columns={columns}>
        <DataGridOrderPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    const nameHeader = findHeader(table, 'Name')!;
    const emailHeader = findHeader(table, 'Email Address')!;
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(emailHeader).toHaveAttribute('aria-sort', 'none');

    // The header's sort control sorts descending first.
    await user.click(sortLabel(nameHeader));
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
    expect(emailHeader).toHaveAttribute('aria-sort', 'none');

    await user.click(sortLabel(nameHeader));
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
    expect(emailHeader).toHaveAttribute('aria-sort', 'none');

    // The third press clears the sort, so the header reads as unsorted again.
    await user.click(sortLabel(nameHeader));
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(emailHeader).toHaveAttribute('aria-sort', 'none');
  });

  it('keeps one sorted header at a time when another column takes the sort', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    const { user } = render(
      <DataGrid name="aria_sort_single_grid" load={loadData} columns={columns}>
        <DataGridOrderPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    const nameHeader = findHeader(table, 'Name')!;
    const emailHeader = findHeader(table, 'Email Address')!;

    await user.click(sortLabel(nameHeader));
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending');

    await user.click(sortLabel(emailHeader));

    expect(emailHeader).toHaveAttribute('aria-sort', 'descending');
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
  });

  it('carries the aria-sort of a default order into the sorted column', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    await renderGridWithOrderPlugin(columns, 'aria_sort_default_order_grid');

    const table = await screen.findByRole('table');
    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'ascending');
    expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'none');
  });

  it('starts announcing the sort when the order plugin mounts after the first render', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    function Grid({ sortable }: { sortable: boolean }) {
      return (
        <DataGrid name="aria_sort_late_plugin_grid" load={loadData} columns={columns}>
          {sortable ? <DataGridOrderPlugin /> : null}
        </DataGrid>
      );
    }
    const { rerender } = render(<Grid sortable={false} />);

    const table = await screen.findByRole('table');
    expect(findHeader(table, 'Name')).not.toHaveAttribute('aria-sort');

    rerender(<Grid sortable />);

    await waitFor(() =>
      expect(findHeader(screen.getByRole('table'), 'Name')).toHaveAttribute('aria-sort', 'none'),
    );
  });

  it('announces the sort of a column excluded from header sorting but sorted from the toolbar', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    render(
      <DataGrid name="aria_sort_toolbar_only_grid" load={loadData} columns={columns}>
        <DataGridOrderPlugin
          excludedColumns={['email']}
          options={[{ id: 'email', label: 'Email Address' }]}
          defaultOrder={{ id: 'email', direction: 'desc' }}
        />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    await waitFor(() =>
      expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'descending'),
    );
  });

  it('marks an unsorted column with its own headerComponent without aria-sort, since it has no sort control', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'select', label: 'Select', headerComponent: SelectAllHeader },
      { id: 'name', label: 'Name' },
    ];
    render(
      <DataGrid name="aria_sort_header_component_grid" load={loadData} columns={columns}>
        <DataGridOrderPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'none');
    const selectHeader = within(table)
      .getAllByRole('columnheader')
      .find((cell) => within(cell).queryByRole('checkbox', { name: 'Select all' }));
    expect(selectHeader).not.toHaveAttribute('aria-sort');
  });

  function createSortSource(
    initial: { columnId: string; direction: 'asc' | 'desc' },
    excludedColumns: readonly string[] = [],
  ) {
    const listeners = new Set<() => void>();
    const state = { order: initial };
    const source: ColumnSortSource = {
      subscribeColumnSort(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getColumnSortOrder: () => state.order,
      getSortExcludedColumns: () => excludedColumns,
    };
    return { source, listeners, state };
  }

  it("announces the sort of a consumer's own sort plugin that registers a column sort source", async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    const custom = createSortSource({ columnId: 'email', direction: 'asc' }, ['name']);
    const CustomSortPlugin = createDataGridPlugin<TestItem, 'customSort'>(
      'customSort',
      (context) => {
        context.registerColumnSortSource(custom.source);
        return {};
      },
    );
    render(
      <DataGrid name="aria_sort_custom_plugin_grid" load={loadData} columns={columns}>
        <CustomSortPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    await waitFor(() =>
      expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'ascending'),
    );
    expect(findHeader(table, 'Name')).not.toHaveAttribute('aria-sort');

    act(() => {
      custom.state.order = { columnId: 'email', direction: 'desc' };
      for (const listener of custom.listeners) listener();
    });
    expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'descending');
  });

  it('announces the sort of a column sort source registered after the table rendered, without a remount', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    let register: ((source: ColumnSortSource) => void) | undefined;
    const LateSortPlugin = createDataGridPlugin<TestItem, 'lateSort'>('lateSort', (context) => {
      register = context.registerColumnSortSource;
      return {};
    });
    render(
      <DataGrid name="aria_sort_late_source_grid" load={loadData} columns={columns}>
        <LateSortPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    const emailHeader = findHeader(table, 'Email Address');
    expect(emailHeader).not.toHaveAttribute('aria-sort');

    const { source } = createSortSource({ columnId: 'email', direction: 'desc' });
    act(() => register?.(source));

    expect(findHeader(table, 'Email Address')).toBe(emailHeader);
    expect(emailHeader).toHaveAttribute('aria-sort', 'descending');
    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'none');
  });

  it('follows a column sort source that replaces the one registered before, and leaves the old one', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    const first = createSortSource({ columnId: 'email', direction: 'asc' });
    const second = createSortSource({ columnId: 'name', direction: 'desc' });
    let register: ((source: ColumnSortSource) => void) | undefined;
    const SwappingSortPlugin = createDataGridPlugin<TestItem, 'swappingSort'>(
      'swappingSort',
      (context) => {
        register = context.registerColumnSortSource;
        context.registerColumnSortSource(first.source);
        return {};
      },
    );
    render(
      <DataGrid name="aria_sort_replaced_source_grid" load={loadData} columns={columns}>
        <SwappingSortPlugin />
      </DataGrid>,
    );

    const table = await screen.findByRole('table');
    await waitFor(() =>
      expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'ascending'),
    );
    expect(first.listeners.size).toBeGreaterThan(0);
    // Kept past the swap: a stale notification from the old source must not bring its sort back.
    const stale = [...first.listeners];

    act(() => register?.(second.source));

    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'descending');
    expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'none');
    expect(first.listeners.size).toBe(0);

    act(() => {
      first.state.order = { columnId: 'email', direction: 'desc' };
      for (const listener of stale) listener();
    });
    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'descending');
    expect(findHeader(table, 'Email Address')).toHaveAttribute('aria-sort', 'none');
  });

  it('keeps the column sortable after the order plugin unmounts, and reuses the same plugin when it mounts back', async () => {
    const columns: DataGridTableColumn<TestItem>[] = [
      { id: 'name', label: 'Name' },
      { id: 'email', label: 'Email Address' },
    ];
    let registerSpy: MockInstance | undefined;
    // Set up before the order plugin, so it watches every source the grid registers.
    const SpyPlugin = createDataGridPlugin<TestItem, 'sortSourceSpy'>('sortSourceSpy', (context) => {
      registerSpy = vi.spyOn(context, 'registerColumnSortSource');
      return {};
    });
    function Grid({ sortable }: { sortable: boolean }) {
      return (
        <DataGrid name="aria_sort_plugin_unmount_grid" load={loadData} columns={columns}>
          <SpyPlugin />
          {sortable ? <DataGridOrderPlugin /> : null}
        </DataGrid>
      );
    }
    const { user, rerender } = render(<Grid sortable />);

    const table = await screen.findByRole('table');
    await user.click(sortLabel(findHeader(table, 'Name')!));
    expect(findHeader(table, 'Name')).toHaveAttribute('aria-sort', 'descending');
    expect(registerSpy).toHaveBeenCalledTimes(1);

    // data-grid.md: a registered source stays for the grid's lifetime. The plugin's label component
    // and its order store stay as well, so with the plugin unmounted the column still sorts.
    rerender(<Grid sortable={false} />);
    expect(findHeader(screen.getByRole('table'), 'Name')).toHaveAttribute('aria-sort', 'descending');
    await user.click(sortLabel(findHeader(screen.getByRole('table'), 'Name')!));
    expect(findHeader(screen.getByRole('table'), 'Name')).toHaveAttribute('aria-sort', 'ascending');

    // Mounting back takes the plugin the grid already holds: setup does not run again, and the
    // sort goes on from the order the unmounted plugin left: ascending clears, then descending again.
    rerender(<Grid sortable />);
    await user.click(sortLabel(findHeader(screen.getByRole('table'), 'Name')!));
    expect(findHeader(screen.getByRole('table'), 'Name')).toHaveAttribute('aria-sort', 'none');
    await user.click(sortLabel(findHeader(screen.getByRole('table'), 'Name')!));
    expect(findHeader(screen.getByRole('table'), 'Name')).toHaveAttribute('aria-sort', 'descending');
    expect(registerSpy).toHaveBeenCalledTimes(1);
  });
});
