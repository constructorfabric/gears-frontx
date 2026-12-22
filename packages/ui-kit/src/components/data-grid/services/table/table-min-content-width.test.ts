import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';
import { renderHook } from '@testing-library/react';
import { computeTableMinInlineSize, isRenderedScaled, measureFlexibleHeaderWidth, measureMinContentWidth, prepareTableMinContentWidth } from './table-min-content-width';
import type { ExtraColumn, TableStore } from './table-types';

function createTestStore(overrides: Partial<TableStore> = {}) {
  return create<TableStore>(() => ({
    columns: [],
    flatColumns: [],
    columnVisibility: new Map(),
    columnSticky: new Map(),
    groupSticky: new Map(),
    columnWidths: new Map(),
    minContentWidths: new Map(),
    extraColumnsStart: [],
    extraColumnsEnd: [],
    slots: new Map(),
    components: new Map(),
    columnSortSource: undefined,
    tableLayout: 'auto',
    stickyHeader: false,
    ...overrides,
  }));
}

describe('prepareTableMinContentWidth', () => {
  describe('setMinContentWidth', () => {
    it('stores the measured width for a column', () => {
      const useStore = createTestStore();
      const { setMinContentWidth } = prepareTableMinContentWidth(useStore);

      setMinContentWidth('status', 84);

      expect(useStore.getState().minContentWidths.get('status')).toBe(84);
    });

    it('tracks widths independently per column', () => {
      const useStore = createTestStore();
      const { setMinContentWidth } = prepareTableMinContentWidth(useStore);

      setMinContentWidth('status', 84);
      setMinContentWidth('role', 60);

      expect(useStore.getState().minContentWidths.get('status')).toBe(84);
      expect(useStore.getState().minContentWidths.get('role')).toBe(60);
    });

    it('skips the store write when the measured width is unchanged (loop guard)', () => {
      const useStore = createTestStore();
      const { setMinContentWidth } = prepareTableMinContentWidth(useStore);
      setMinContentWidth('status', 84);
      const mapAfterFirstWrite = useStore.getState().minContentWidths;

      setMinContentWidth('status', 84);

      // Same Map reference -- no setState call happened, so no re-render would be triggered.
      expect(useStore.getState().minContentWidths).toBe(mapAfterFirstWrite);
    });

    it('writes again when the measured width actually changes', () => {
      const useStore = createTestStore();
      const { setMinContentWidth } = prepareTableMinContentWidth(useStore);
      setMinContentWidth('status', 84);
      const mapAfterFirstWrite = useStore.getState().minContentWidths;

      setMinContentWidth('status', 90);

      expect(useStore.getState().minContentWidths).not.toBe(mapAfterFirstWrite);
      expect(useStore.getState().minContentWidths.get('status')).toBe(90);
    });

    it('drops a stored measurement and skips the store write when there is none', () => {
      const useStore = createTestStore();
      const { clearMinContentWidth, setMinContentWidth } = prepareTableMinContentWidth(useStore);
      setMinContentWidth('status', 84);

      clearMinContentWidth('status');

      expect(useStore.getState().minContentWidths.has('status')).toBe(false);

      // Dropping a measurement the store does not hold writes nothing: the map reference stays,
      // so no re-render would be triggered.
      const emptyMap = useStore.getState().minContentWidths;
      clearMinContentWidth('status');
      expect(useStore.getState().minContentWidths).toBe(emptyMap);
    });
  });

  describe('useMinContentWidth', () => {

    it('returns undefined for a column that has not been measured yet', () => {
      const useStore = createTestStore();
      const { useMinContentWidth } = prepareTableMinContentWidth(useStore);

      const { result } = renderHook(() => useMinContentWidth('status'));

      expect(result.current).toBeUndefined();
    });

    it('returns the stored measured width for a column', () => {
      const useStore = createTestStore({ minContentWidths: new Map([['status', 84]]) });
      const { useMinContentWidth } = prepareTableMinContentWidth(useStore);

      const { result } = renderHook(() => useMinContentWidth('status'));

      expect(result.current).toBe(84);
    });
  });
});

describe('measureMinContentWidth', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function makeEntry(width: number): ResizeObserverEntry {
    return {
      contentRect: { width, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 },
    } as unknown as ResizeObserverEntry;
  }

  it('rounds the content-box width up when there is no cell to read padding/border from', () => {
    expect(measureMinContentWidth(makeEntry(42.3), null)).toBe(43);
  });

  it('adds the cell padding and border (inline start + end) to the content-box width', () => {
    vi.stubGlobal(
      'getComputedStyle',
      vi.fn().mockReturnValue({
        paddingInlineStart: '12px',
        paddingInlineEnd: '12px',
        borderInlineStartWidth: '1px',
        borderInlineEndWidth: '1px',
      }),
    );
    const cell = document.createElement('th');

    // 50 content + 24 padding + 2 border = 76
    expect(measureMinContentWidth(makeEntry(50), cell)).toBe(76);
  });

  it('treats missing padding/border computed values as 0', () => {
    vi.stubGlobal('getComputedStyle', vi.fn().mockReturnValue({}));
    const cell = document.createElement('th');

    expect(measureMinContentWidth(makeEntry(50), cell)).toBe(50);
  });
});

describe('isRenderedScaled', () => {
  function box(offsetWidth: number, renderedWidth: number): HTMLElement {
    const element = document.createElement('span');
    Object.defineProperty(element, 'offsetWidth', { value: offsetWidth, configurable: true });
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
      width: renderedWidth,
      height: 0,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
    } as DOMRect);
    return element;
  }

  it('reads a box rendered at half its layout width as scaled', () => {
    // The scale(.5) shape: the ancestor halves what the rectangle paints while
    // the layout width keeps the box's own.
    expect(isRenderedScaled(box(98, 49.1171875))).toBe(true);
  });

  it('reads a box rendered at twice its layout width as scaled', () => {
    expect(isRenderedScaled(box(98, 196.46875))).toBe(true);
  });

  it('reads a box whose rendered width carries the sub-pixel fraction of an unscaled layout as unscaled', () => {
    // A label laid out at 98.234375 px reports an `offsetWidth` of 98: a
    // difference below a pixel is the engine's own sub-pixel layout, not a
    // scale, so the measurement is written.
    expect(isRenderedScaled(box(98, 98.234375))).toBe(false);
  });

  it('reads a scale whose effect on the box stays under a pixel as unscaled', () => {
    // scale(.998) on a 98 px box paints 97.804 px: the check does not detect
    // it, and a read of that box carries the scale.
    expect(isRenderedScaled(box(98, 97.804))).toBe(false);
  });

  it('reads a zero-width box as unscaled', () => {
    // A box nothing renders reports 0 for both widths, so a measurement taken
    // in a DOM without layout (jsdom among them) is written.
    expect(isRenderedScaled(box(0, 0))).toBe(false);
  });

  it('reads a box with no layout width as unscaled whatever its rectangle reports', () => {
    // A test environment that has no layout reports 0 for `offsetWidth` beside a
    // stubbed rectangle: without the layout-width read first, such a box reads as
    // scaled and the measurement is dropped.
    expect(isRenderedScaled(box(0, 98))).toBe(false);
  });
});

describe('measureFlexibleHeaderWidth', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function makeContentRow(
    labelWidth: number,
    endSlotWidth = 0,
    endSlotMargin = 0,
    cellStyle: Record<string, string> = {},
  ): HTMLElement {
    const row = document.createElement('span');
    const content = document.createElement('span');
    row.appendChild(content);
    const endSlot = document.createElement('span');
    Object.defineProperty(endSlot, 'getBoundingClientRect', {
      value: () => ({ width: endSlotWidth, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 }),
      configurable: true,
    });
    row.appendChild(endSlot);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      if (element === endSlot) {
        return { marginInlineStart: `${endSlotMargin}px` } as unknown as CSSStyleDeclaration;
      }
      return cellStyle as unknown as CSSStyleDeclaration;
    });
    // The label's width reaches the measure through a range over the content's laid-out text, the
    // read that survives the wrapper's clip and keeps the fraction `scrollWidth` rounds away.
    vi.spyOn(document, 'createRange').mockImplementation(
      () =>
        ({
          selectNodeContents: () => {},
          getBoundingClientRect: () => ({
            width: labelWidth,
            height: 0,
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            bottom: 0,
            right: 0,
          }),
        }) as unknown as Range,
    );
    return row;
  }

  it('adds the label, the end slot and the cell padding, rounded up to the layout grid', () => {
    const cell = document.createElement('th');

    // 74.23 label + 16 slot + 4 slot margin + 24 padding + 2 border = 120.23, one step below the
    // 1/64 px grid point 120.234375 the floor is laid out at.
    const row = makeContentRow(74.23, 16, 4, {
      paddingInlineStart: '12px',
      paddingInlineEnd: '12px',
      borderInlineStartWidth: '1px',
      borderInlineEndWidth: '1px',
    });
    expect(measureFlexibleHeaderWidth(row, cell)).toBe(120.234375);
  });

  it('rounds the measured width up to the next 1/64 px, a value already on the grid unchanged', () => {
    const cell = document.createElement('th');

    // The one-widthless-column measurement WebKit reports: a label of 67.998046875 px off the
    // grid, plus the cell's 32 px of padding. Rounded up the measurement is 100 px exactly, the
    // value the floor needs to hold the label whole.
    const offGrid = makeContentRow(67.998046875, 0, 0, {
      paddingInlineStart: '16px',
      paddingInlineEnd: '16px',
    });
    expect(measureFlexibleHeaderWidth(offGrid, cell)).toBe(100);

    // Chrome's label of the same grid lays out on the grid already (66.234375 px), and its
    // measurement with the same padding is 98.234375 px: rounding up keeps it as it is.
    const onGrid = makeContentRow(66.234375, 0, 0, {
      paddingInlineStart: '16px',
      paddingInlineEnd: '16px',
    });
    expect(measureFlexibleHeaderWidth(onGrid, cell)).toBe(98.234375);
  });

  it('reads the laid-out label, which the clamped wrapper does not clip', () => {
    const row = document.createElement('span');
    const content = document.createElement('span');
    // The wrapper the observer watches is clamped to the column; the label's own laid-out width is
    // the full one-line width.
    Object.defineProperty(row, 'scrollWidth', { value: 20 });
    row.appendChild(content);
    row.appendChild(document.createElement('span'));
    vi.spyOn(document, 'createRange').mockImplementation(
      () =>
        ({
          selectNodeContents: () => {},
          getBoundingClientRect: () => ({ width: 98, height: 0, x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0 }),
        }) as unknown as Range,
    );

    expect(measureFlexibleHeaderWidth(row, null)).toBe(98);
  });

  it('falls back to the content span\'s own scrollWidth where the range carries no geometry', () => {
    // jsdom implements no `Range#getBoundingClientRect`, and a consumer's test DOM need not
    // implement it either: there the element's own `scrollWidth` is the read, so a measurement
    // observer callback reads a width instead of throwing on a missing method.
    const row = document.createElement('span');
    const content = document.createElement('span');
    Object.defineProperty(content, 'scrollWidth', { value: 74, configurable: true });
    row.appendChild(content);

    // The environment's own range, no stub: this DOM has no range geometry.
    expect(measureFlexibleHeaderWidth(row, null)).toBe(74);
  });
});

describe('computeTableMinInlineSize', () => {
  it('sums the literal pixel widths into the floor', () => {
    expect(
      computeTableMinInlineSize(
        [
          { id: 'name', label: 'Name', width: 200 },
          { id: 'status', label: 'Status', width: '120' },
          { id: 'role', label: 'Role', width: '80px' },
        ],
        [],
        new Map(),
      ),
    ).toBe(400);
  });

  it('counts a number string with whitespace around it as its px track', () => {
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: ' 80 ' }], [], new Map()),
    ).toBe(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: '80' }], [], new Map()),
    );
  });

  it('counts a bare number string and an Npx string, which the style resolver emits valid CSS for', () => {
    // The predicate accepts exactly what `resolveColumnStyle` turns into a valid px declaration:
    // a bare number string becomes `200px` there, trimmed (`' 200 '` becomes `200px` too; see
    // resolve-column-style.test.ts's string pixel width case) and an `Npx` string passes
    // through, so the track the sum substitutes is the track the engine sizes the column at.
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: '200' }], [], new Map()),
    ).toBe(200);
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: '80px' }], [], new Map()),
    ).toBe(80);
  });

  it('leaves the floor unwritten for a width whose px form carries whitespace', () => {
    // `'80 px'` and `' 80px '`: whitespace inside the value or around the `px` form is part of
    // neither form. Neither is a form the sum reads, so it counts no track for them and the floor
    // stays unwritten.
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: ' 80px ' }], [], new Map()),
    ).toBeNull();
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: '80 px' }], [], new Map()),
    ).toBeNull();
  });

  it('leaves the floor unwritten for a px-like width outside the exact px form', () => {
    // `80PX` and `1e2px` are outside the `Npx` form. The resolver passes both through and an
    // engine reads both as px lengths (a unit is case-insensitive, and `1e2px` is 100 px), but
    // the sum cannot compute them; an uncovered grid keeps the engine's own floor, which never
    // sits below a sum that counted them.
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: '80PX' }], [], new Map()),
    ).toBeNull();
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: '1e2px' }], [], new Map()),
    ).toBeNull();
  });

  it('counts a measured min-content column as a track', () => {
    expect(
      computeTableMinInlineSize(
        [
          { id: 'name', label: 'Name', width: 200 },
          { id: 'status', label: 'Status', width: 'min-content' },
        ],
        [],
        new Map([['status', 69]]),
      ),
    ).toBe(269);
  });

  it('counts a lone minWidth and a lone maxWidth as tracks', () => {
    expect(
      computeTableMinInlineSize(
        [
          { id: 'role', label: 'Role', minWidth: 140 },
          { id: 'cap', label: 'Cap', maxWidth: 60 },
        ],
        [],
        new Map(),
      ),
    ).toBe(200);
  });

  it('falls an unmeasured min-content column back to its minWidth alias, as its track does', () => {
    // Before the measurement lands the column's track is the lone alias (see `resolveFixedStyle`),
    // so the floor counts the alias and not 0 for it.
    expect(
      computeTableMinInlineSize([{ id: 'status', label: 'Status', width: 'min-content', minWidth: 140 }], [], new Map()),
    ).toBe(140);
  });

  it('leaves the floor unwritten while a min-content column without an alias is unmeasured', () => {
    // The column is trackless until its measurement lands, and the engine's own floor accounts
    // for its header, so the sum covers nothing and no floor is written.
    expect(computeTableMinInlineSize([{ id: 'status', label: 'Status', width: 'min-content' }], [], new Map())).toBeNull();
  });

  it('leaves the floor unwritten while a widthless column\'s label is unmeasured', () => {
    // The column has no track and no measurement yet, so the sum accounts for nothing and the
    // engine's own floor, which covers the label, stands.
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', width: 200 }, { id: 'description', label: 'Description' }], [], new Map()),
    ).toBeNull();
  });

  it('adds the measured labels of the trackless columns to the tracks', () => {
    expect(
      computeTableMinInlineSize(
        [
          { id: 'name', label: 'Name', width: 200 },
          { id: 'description', label: 'Description' },
          { id: 'notes', label: 'Notes' },
        ],
        [],
        new Map([
          ['description', 98.23],
          ['notes', 46],
        ]),
      ),
    ).toBeCloseTo(344.23, 5);
  });

  it('sums the rounded measurement into the tracks of the one-widthless-column scenario', () => {
    // 440 px of tracks beside the widthless column, whose cell adds 32 px of padding to its
    // label's laid-out width. The label WebKit lays out at 67.998046875 px is measured off the
    // 1/64 px grid, so the measurement lands at 100 px and the floor is 540 px exactly.
    const columns = [
      { id: 'name', label: 'Name', width: 440 },
      { id: 'description', label: 'Description' },
    ] as const;
    expect(
      computeTableMinInlineSize([...columns], [], new Map([['description', 100]])),
    ).toBe(540);
    // The same grid in Chrome: the label lays out on the grid (66.234375 px), the measurement is
    // 98.234375 px, and the floor keeps that exact value.
    expect(
      computeTableMinInlineSize([...columns], [], new Map([['description', 98.234375]])),
    ).toBe(538.234375);
  });

  it('leaves the floor unwritten for a percent column, whatever stale measurements the store keeps', () => {
    // A percent track's pixel size is the container's to decide, so the grid is uncovered and no
    // floor is written: a stale measurement left in the store by an earlier widthless state of the
    // column counts nothing.
    expect(
      computeTableMinInlineSize(
        [
          { id: 'name', label: 'Name', width: '30%' },
          { id: 'flex', label: 'Flex' },
        ],
        [],
        new Map([
          ['flex', 98],
          ['name', 50],
        ]),
      ),
    ).toBeNull();
  });

  it('leaves the floor unwritten for a percent alias, whatever stale measurements the store keeps', () => {
    // The lone `minWidth` alias is the column's track until the measurement lands (see
    // `resolveFixedStyle`), and a share of the container is not a track the sum can read: the
    // grid is uncovered and no floor is written, whatever the store holds. Visited on its own, so
    // the percent column above cannot answer for it.
    expect(
      computeTableMinInlineSize(
        [{ id: 'floor', label: 'Floor', minWidth: '20%' as unknown as number }],
        [],
        new Map([['floor', 50]]),
      ),
    ).toBeNull();
  });

  it('leaves the floor unwritten for a track the sum cannot read in px', () => {
    // A definite CSS track (`10rem` and the like) is a real size, but not one the sum can compute
    // without the engine, so the grid is uncovered and the engine's own floor stands.
    expect(computeTableMinInlineSize([{ id: 'name', label: 'Name', width: '10rem' }], [], new Map())).toBeNull();
  });

  it('does not count the stale measurement of a column whose label the floor does not measure', () => {
    // The column carries a wrapping header: `measuresHeaderLabel` excludes it, so the
    // measurement a widthless state of it left in the store stays out of the floor and the grid
    // is uncovered.
    expect(
      computeTableMinInlineSize(
        [{ id: 'name', label: 'Name', width: 200 }, { id: 'notes', label: 'Notes', headerOverflow: 'wrap' }],
        [],
        new Map([['notes', 50]]),
      ),
    ).toBeNull();
  });

  it('leaves the floor unwritten for a grid whose registered label renderer the range read does not measure', () => {
    // A `header-cell-label` component the kit does not register can lay the label out in a box of
    // its own whose leading margin the range read does not follow, so no widthless column is
    // measured while one is in place: the grid is uncovered and the engine's own floor stands.
    // The kit's own renderers (the default label, the order plugin's) measure and stay covered.
    expect(
      computeTableMinInlineSize(
        [{ id: 'name', label: 'Name', width: 200 }, { id: 'description', label: 'Description' }],
        [],
        new Map([['description', 98.23]]),
        false,
        false,
      ),
    ).toBeNull();
    // The kit's own renderer keeps the sum the measurement feeds.
    expect(
      computeTableMinInlineSize(
        [{ id: 'name', label: 'Name', width: 200 }, { id: 'description', label: 'Description' }],
        [],
        new Map([['description', 98.23]]),
        false,
        true,
      ),
    ).toBeCloseTo(298.23, 5);
  });

  it('leaves the floor unwritten for a grid whose registered label renderer the kit does not ship, even when every column has a definite track', () => {
    // The renderer guard runs before the sum, not inside the widthless branch: a registration of
    // another renderer uncovers the grid as a whole, so a grid of definite tracks -- a literal
    // width beside a measured `min-content` column -- writes no floor either. The `min-content`
    // track sizing itself is untouched: the column's own measured track still sizes it.
    const columns = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'status', label: 'Status', width: 'min-content' as const },
    ];
    const measurements = new Map([['status', 74]]);
    expect(computeTableMinInlineSize(columns, [], measurements, false, true)).toBe(274);
    expect(computeTableMinInlineSize(columns, [], measurements, false, false)).toBeNull();
  });

  it('leaves the floor unwritten for a pixel width whose parsed number is not finite, in either accepted string form', () => {
    // A decimal string whose digits `Number` reads past the finite range passes both accepted
    // forms' shape, and no engine lays a track out at `Infinity`: either form is one the sum
    // cannot account for, so the grid is uncovered instead of flooring the table at Infinitypx.
    const nineDigits = '9'.repeat(309);
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', width: nineDigits }], [], new Map()),
    ).toBeNull();
    expect(
      computeTableMinInlineSize(
        [{ id: 'name', label: 'Name', width: `${nineDigits}px` }],
        [],
        new Map(),
      ),
    ).toBeNull();
    // A finite value of the same shapes keeps counting, so the guard answers for the range alone.
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', width: '9'.repeat(308) }], [], new Map()),
    ).toBe(Number('9'.repeat(308)));
  });

  it('leaves the floor unwritten when finite pixel widths add up past the finite range', () => {
    // Each track passes the finite check on its own, and their sum does not: no engine lays a
    // table out at `Infinity`, so the grid is uncovered instead of flooring the table at
    // Infinitypx. A finite pair still sums.
    const nearMax = '9'.repeat(308);
    expect(
      computeTableMinInlineSize(
        [
          { id: 'name', label: 'Name', width: nearMax },
          { id: 'status', label: 'Status', width: `${nearMax}px` },
        ],
        [],
        new Map(),
      ),
    ).toBeNull();
    expect(
      computeTableMinInlineSize(
        [
          { id: 'name', label: 'Name', width: 200 },
          { id: 'status', label: 'Status', width: '74px' },
        ],
        [],
        new Map(),
      ),
    ).toBe(274);
  });

  it('leaves the floor unwritten for a grid with a column group, though every leaf column is covered', () => {
    // The group's own header label is part of the engine's floor and not of the sum, which reads
    // the leaf columns alone: a group label wider than its child columns' tracks would make the
    // written floor lower the table's minimum, so any group uncovers the grid.
    const columns = [
      { id: 'name', label: 'Name', width: 200 },
      { id: 'description', label: 'Description' },
    ];
    const measurements = new Map([['description', 98]]);

    expect(computeTableMinInlineSize(columns, [], measurements, false)).toBe(298);
    expect(computeTableMinInlineSize(columns, [], measurements, true)).toBeNull();
  });

  it('leaves the floor unwritten for a negative width or a negative alias, which the sum cannot account for', () => {
    // A negative length would lower the sum and with it the table's minimum, so it is not a
    // definite pixel track: the grid is uncovered and the engine's own sizing stands.
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', width: -100 }], [], new Map()),
    ).toBeNull();
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', width: '-100px' }], [], new Map()),
    ).toBeNull();
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', width: '-5px' }], [], new Map()),
    ).toBeNull();
    expect(
      computeTableMinInlineSize([{ id: 'name', label: 'Name', minWidth: -20 }], [], new Map()),
    ).toBeNull();
    // A negative extra column's width uncovers the grid the same way.
    const negative = { id: 'select', width: -40 } as unknown as ExtraColumn;
    expect(computeTableMinInlineSize([], [negative], new Map())).toBeNull();
  });

  it('counts extra columns with plain px widths, and leaves the floor unwritten for a widthless or percent one', () => {
    const select = { id: 'select', width: '40px' } as ExtraColumn;
    const measured = { id: 'actions', width: '37.5px' } as ExtraColumn;

    expect(
      computeTableMinInlineSize(
        [{ id: 'description', label: 'Description' }],
        [select, measured],
        new Map([['description', 98]]),
      ),
    ).toBeCloseTo(175.5, 5);

    // An extra column the sum cannot read a px width for is a real column of the table the
    // engine's own floor accounts for, so one of them leaves the whole grid uncovered.
    const percent = { id: 'wide', width: '20%' } as ExtraColumn;
    const widthless = { id: 'bare' } as ExtraColumn;
    expect(
      computeTableMinInlineSize([{ id: 'description', label: 'Description' }], [select, percent], new Map([['description', 98]])),
    ).toBeNull();
    expect(
      computeTableMinInlineSize([{ id: 'description', label: 'Description' }], [widthless], new Map([['description', 98]])),
    ).toBeNull();
  });

  it('counts an extra column\'s number string with whitespace around it', () => {
    const spaced = { id: 'select', width: ' 80 ' } as ExtraColumn;
    const plain = { id: 'select', width: '80' } as ExtraColumn;

    expect(computeTableMinInlineSize([], [spaced], new Map())).toBe(
      computeTableMinInlineSize([], [plain], new Map()),
    );
  });

  it('sums a grid of flexible columns only at its labels', () => {
    expect(
      computeTableMinInlineSize(
        [
          { id: 'first', label: 'First' },
          { id: 'second', label: 'Second' },
        ],
        [],
        new Map([
          ['first', 84],
          ['second', 84],
        ]),
      ),
    ).toBe(168);
  });
});
