import type { StoreApi } from 'zustand';
import type { UseBoundStore } from 'zustand/react';
import type { DataGridItem } from '../../data-grid-types';
import type { DataGridTableColumn, ExtraColumn, TableStore } from './table-types';

/**
 * Store-backed home for the measured pixel width of columns whose `width` is `'min-content'`,
 * under either `tableLayout`. `DataGridHeaderCell` measures its header content's natural size
 * with a ResizeObserver and calls `setMinContentWidth`; `resolveColumnStyle` reads it back via
 * `useMinContentWidth` to size the column's track -- under `auto`, the literal CSS `min-content`
 * keyword isn't honored by the browser's algorithm as a hint to hold a column narrow against a
 * widthless sibling; under `fixed`, there is no content-driven sizing at all, so the keyword has
 * nothing to act on either way. A measured pixel value stands in for it in both modes.
 *
 * `setMinContentWidth` skips the store write when the measured value hasn't changed. This is the
 * loop guard: the measured value drives the column's own CSS width, so an unconditional write on
 * every ResizeObserver callback would risk apply-width -> relayout -> re-measure -> apply-width
 * spinning forever. (The measurement target itself is also chosen to be size-independent of the
 * column's own width -- see `DataGridHeaderCell` -- so in practice this dedup is a backstop, not
 * the only thing preventing a loop.)
 *
 * `clearMinContentWidth` drops a column's entry. One map holds two kinds of measurement -- the
 * `min-content` read and the flexible header-label read -- and they lay the header out
 * differently, so a value left by the mode the column has switched away from is not its track or
 * its floor contribution; `DataGridHeaderCell` clears the entry when its measuring mode changes
 * and the new mode's first measurement writes it back.
 */
export function prepareTableMinContentWidth<TItem extends DataGridItem = DataGridItem>(
  useTableStore: UseBoundStore<StoreApi<TableStore<TItem>>>,
) {
  return {
    setMinContentWidth,
    clearMinContentWidth,
    useMinContentWidth,
  };

  function setMinContentWidth(columnId: string, width: number) {
    const current = useTableStore.getState().minContentWidths;
    if (current.get(columnId) === width) return;

    const next = new Map(current);
    next.set(columnId, width);
    useTableStore.setState({ minContentWidths: next });
  }

  function clearMinContentWidth(columnId: string) {
    const current = useTableStore.getState().minContentWidths;
    if (!current.has(columnId)) return;

    const next = new Map(current);
    next.delete(columnId);
    useTableStore.setState({ minContentWidths: next });
  }

  function useMinContentWidth(columnId: string): number | undefined {
    return useTableStore((state) => state.minContentWidths.get(columnId));
  }
}

/**
 * Computes the pixel width to apply to a `width: 'min-content'` column's header `<th>` from a
 * ResizeObserver entry on its `.contentRow` wrapper (see `DataGridHeaderCell`'s measurement
 * effect) -- the wrapper's own `inline-size: min-content` CSS keeps its measured content-box size
 * independent of whatever width the `<th>` itself currently has, so this reads the column's true
 * natural content width regardless of where in the measure -> apply -> re-render cycle it's
 * called (see the loop-safety note on `setMinContentWidth` above). Adds the cell's own
 * padding/border (cells are `border-box`) so the applied width holds the full, unclipped content,
 * and rounds up to guard against sub-pixel drift across repeated measurements of the same content.
 */
export function measureMinContentWidth(entry: ResizeObserverEntry, cell: Element | null): number {
  const computedStyle = cell ? window.getComputedStyle(cell) : undefined;
  const paddings = computedStyle
    ? parseFloat(computedStyle.paddingInlineStart || '0') +
      parseFloat(computedStyle.paddingInlineEnd || '0')
    : 0;
  const borders = computedStyle
    ? parseFloat(computedStyle.borderInlineStartWidth || '0') +
      parseFloat(computedStyle.borderInlineEndWidth || '0')
    : 0;

  return Math.ceil(entry.contentRect.width + paddings + borders);
}

/** Reads a px length out of a computed style value, treating a missing or unreadable one as 0. */
function toPx(value: string | undefined | null): number {
  const parsed = parseFloat(value || '0');
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The table layout unit: a length between two 1/64 px grid points is laid out at the lower one, so a floor written off the grid lands one step below the value the code chose. */
const LAYOUT_GRID_PX = 1 / 64;

/**
 * Reads the unclipped one-line inline size of an element's contents: a range over the node's
 * contents reports the laid-out geometry of the text itself, which an ancestor's clipping does not
 * cut (an overflow clip cuts what is painted, not what is laid out), and it keeps the fractional
 * precision `scrollWidth` rounds away, which the round-up to `LAYOUT_GRID_PX` needs: a read already
 * truncated to whole pixels would round up a step past the label. A DOM with no layout engine
 * implements no range geometry
 * and no `getBoundingClientRect` on its ranges (jsdom among them, including a consumer's own test
 * suite that mounts the grid); the element's own `scrollWidth` stands in there, so a measurement
 * observer callback reads a width instead of throwing on a missing method.
 */
function contentsInlineSize(element: Element): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  if (typeof range.getBoundingClientRect !== 'function') {
    return (element as HTMLElement).scrollWidth;
  }
  return range.getBoundingClientRect().width;
}

/**
 * Measures one trackless (widthless) column's header under the fixed layout: the unclipped
 * one-line width of the cell's content, the end slot's own box plus its start margin, and the
 * cell's own inline padding and borders -- the box the column needs to show its header whole.
 * `contentRow` is the cell's `.contentRow` wrapper (the element the observer watches, see
 * `DataGridHeaderCell`); `DataGridCell` renders the content span as its first child and the
 * end-slot span after it. The clamps the nowrap CSS puts on the wrapper and the content span clip
 * what they paint, not what they lay out: a single-line label is laid out whole, so its range read
 * is the full label width no matter what width the column currently has -- the same
 * width-independence the min-content measurement above relies on, which is what keeps this read
 * out of a measure -> apply loop. The read keeps the fraction `scrollWidth` rounds away so the
 * round-up below is exact, and the sum is rounded up to `LAYOUT_GRID_PX`: the value stands in for
 * the engine's own max-content floor, which the engine lays out on that grid, and a floor written
 * between two grid points reaches the lower one, the fraction the label loses at the clip edge.
 * Rounded up the written floor is never below what the label needs, and a measurement already on
 * the grid rounds to itself.
 */
export function measureFlexibleHeaderWidth(contentRow: HTMLElement, cell: Element | null): number {
  const computedStyle = cell ? window.getComputedStyle(cell) : undefined;
  const paddings = computedStyle
    ? toPx(computedStyle.paddingInlineStart) + toPx(computedStyle.paddingInlineEnd)
    : 0;
  const borders = computedStyle
    ? toPx(computedStyle.borderInlineStartWidth) + toPx(computedStyle.borderInlineEndWidth)
    : 0;

  const content = contentRow.firstElementChild;
  const endSlot = contentRow.lastElementChild;
  let inlineSize = content ? contentsInlineSize(content) : 0;
  if (endSlot && endSlot !== content) {
    inlineSize +=
      endSlot.getBoundingClientRect().width + toPx(window.getComputedStyle(endSlot).marginInlineStart);
  }

  inlineSize += paddings + borders;
  return Math.ceil(inlineSize / LAYOUT_GRID_PX) * LAYOUT_GRID_PX;
}

/**
 * Reports whether an element's rendered box disagrees with its layout box by a pixel or more, which
 * is the signature of an ancestor rendered at a scale (`transform: scale()`, `scale`, `zoom`):
 * the rendered rectangle carries the ancestor's scale, the layout width does not, and the two
 * are equal on an unscaled element up to the sub-pixel fraction an engine's layout leaves between
 * grid points (a rendered 98.234375 px against a layout width of 98 is an unscaled box). A
 * measurement taken off such a box carries the scale in pixel values that name layout pixels, so
 * the caller does not keep it while this holds. A box whose layout width reads 0 reads as unscaled
 * whatever its rectangle reports: an engine reports 0 for both on a box nothing renders, and a
 * test environment that has no layout reports 0 for `offsetWidth` beside a stubbed rectangle. A
 * scale that leaves the rendered width less than 1 px off the rounded offsetWidth is not
 * detected, and a read of that box then carries the scale.
 */
export function isRenderedScaled(element: Element): boolean {
  const layoutWidth = (element as HTMLElement).offsetWidth;
  if (layoutWidth === 0) return false;
  return Math.abs(element.getBoundingClientRect().width - layoutWidth) >= 1;
}

/**
 * The one predicate that decides whether a column's width value is a pixel track the floor counts,
 * and reads its px value out of it: a finite non-negative number, or a string that is a
 * non-negative integer or decimal with optional whitespace around it (`'200'`, `'37.5'`,
 * `' 80 '`), or exactly such a number followed by `px`
 * with no whitespace anywhere (`'80px'`). These are the values `resolveColumnStyle` turns into
 * a valid px declaration -- a number is interpolated (`80` becomes `80px`), a bare number string
 * is, trimmed (`'200'` becomes `200px`, `' 80 '` becomes `80px`), and an `Npx` string passes
 * through -- so the track the sum
 * substitutes is the track the engine really sizes the column at. Everything else reads as null,
 * and one null column leaves the whole floor unwritten -- never a substituted track:
 *
 * - `'80 px'` and `' 80px '`: whitespace inside the value or around the `px` form is part of
 *   neither form. Neither is a form the sum reads, so it counts no track for them and the floor
 *   stays unwritten.
 * - `'80PX'` and `'1e2px'`: outside the `px` form. The resolver passes both through and an engine
 *   reads both as px lengths (a unit is case-insensitive, and `1e2px` is 100 px), but the sum
 *   cannot compute them; an uncovered grid keeps the engine's own floor, which never sits below
 *   a sum that counted them.
 * - `'-5px'` and `-5`: a negative width is not a definite track the sum can account for -- it
 *   would lower the sum and with it the table's minimum -- and it is invalid CSS as a width.
 * - a decimal string whose digits `Number` reads as a value past the finite range (`'9'` repeated
 *   309 times, in either accepted form): no engine lays a track out at `Infinity`, so a width
 *   whose parsed number is not finite is not a definite track the sum can account for.
 * - `'30%'` is a share of the container, `min-content` is the caller's measured case, and `10rem`,
 *   `calc()` and the keywords are sizes the sum cannot compute without the engine.
 */
function pxLength(value: number | string | undefined): number | null {
  if (value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (/^\d+(\.\d+)?px$/.test(value)) {
    const parsed = Number(value.slice(0, -2));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * The one eligibility rule both ends of the flexible floor read: whether a column's header is the
 * default single-line label whose laid-out width the floor can measure. `DataGridHeaderCell`
 * measures exactly the columns this returns true for, and `columnFloorPx` counts exactly those
 * columns' measurements, so what is measured and what the sum counts cannot drift apart -- a
 * column that gains a custom header component, a wrapping label or a width prop stops counting
 * the measurement it may carry in the store. A custom header, or a header that wraps, lays
 * its content out inside the width the column already has, so its read follows that width and
 * would feed the floor the column's own current width back.
 */
export function measuresHeaderLabel<TItem extends DataGridItem>(
  column: DataGridTableColumn<TItem>,
): boolean {
  return (
    column.width === undefined &&
    column.minWidth === undefined &&
    column.maxWidth === undefined &&
    !column.headerComponent &&
    (column.headerOverflow ?? 'nowrap') === 'nowrap'
  );
}

/**
 * One visible column's contribution to the fixed layout's measured floor, in px, or null when the
 * column is one the sum cannot account for. A definite pixel track (a literal `width`, a measured
 * `min-content` track, a lone `minWidth`/`maxWidth` alias) counts itself. A trackless column
 * counts its measurement when `measuresHeaderLabel` holds for it and the measurement has landed.
 * Everything else returns null: a percent track (its pixel size is the container's to decide), a
 * negative or otherwise non-px length the sum cannot account for (`10rem`, `calc()`), a column the
 * eligibility rule excludes,
 * and any column whose measurement has not landed -- a column without its measurement counts 0
 * for a track the engine lays out, so the sum would sit below the engine's own floor. The
 * caller treats one null as "the grid is not covered" and writes no floor at all.
 */
export function columnFloorPx<TItem extends DataGridItem>(
  column: DataGridTableColumn<TItem>,
  minContentWidths: Map<string, number>,
): number | null {
  const width = column.width;
  if (width === 'min-content') {
    const measured = minContentWidths.get(column.id);
    // Measured, the pixel value is the column's track (see `resolveFixedStyle`). Before the
    // measurement lands the track falls back to the lone `minWidth`/`maxWidth` alias, so the
    // floor counts the alias for exactly as long as the engine lays the column out at it.
    if (measured !== undefined) return measured;
    return pxLength(column.minWidth ?? column.maxWidth);
  }
  const px = pxLength(width);
  if (px !== null) return px;
  if (width !== undefined) return null; // a percent or non-px track: see the doc above
  // No width: a lone `minWidth`/`maxWidth` aliases into the track under the fixed layout (see
  // `resolveColumnStyle`). A px alias is the column's definite track; a percent or otherwise
  // non-px alias is a size the sum cannot read.
  const alias = column.minWidth ?? column.maxWidth;
  if (alias !== undefined) return pxLength(alias);
  if (!measuresHeaderLabel(column)) return null;
  return minContentWidths.get(column.id) ?? null;
}

/**
 * The inline size the fixed layout's measured floor holds the table at, in px, or null when the
 * sum does not account for every visible column: every column then contributes through
 * `columnFloorPx` (a definite pixel track, or a measured default header label), and one uncovered
 * case -- a percent, negative or otherwise non-px track on the column or on its lone
 * `minWidth`/`maxWidth` alias, a `min-content` column whose measurement has not landed and that
 * has no pixel alias, a widthless column with a custom header component, a widthless column with
 * a wrapping label, a widthless column whose label measurement has not landed, a plugin extra
 * column whose width is not a plain px length, a widthless column whose label or end slot has a
 * rendered width differing from its offsetWidth by at least 1 px (its measurement is cleared,
 * see `DataGridHeaderCell`), any column group --
 * makes the whole floor null. A grid whose every column has a definite pixel track measures no
 * label, and its floor is written under a scale as well, unless the registered label renderer is
 * not one the kit ships or the grid has a column group. The caller writes nothing then, and
 * the engine's own sizing stands: a sum
 * that misses a column can be narrower than that sizing, and a floor written below it would lower
 * the table's minimum instead of raising it. A sum that covers every column is never narrower
 * than the engine's own floor, so writing it only raises the minimum. Covered columns whose widths add up past the finite range make the floor null
 * as well, and the engine's own sizing stands there too. The value is never written for a percent
 * column: its pixel size is the container's to decide, and a floor that guessed it could
 * overshoot the container in both directions -- a documented limit. A column group's header label is one the engine's own floor
 * counts (a group label can be wider than the tracks of its child columns) and the sum, which
 * reads the leaf columns alone, does not, so any group leaves the grid uncovered too.
 * The renderer guard runs before the sum: `measuresRegisteredLabel` says whether the grid's
 * registered `header-cell-label` renderer is one the range read measures (the kit's own ones are;
 * see `kit-header-cell-labels`), and a grid running another renderer writes no floor at all --
 * a registration of another kind may lay every label out in a box of its own whose leading
 * margin the read does not follow, so the grid's own measurement assumptions do not hold and the
 * engine's own sizing stands whatever definite tracks its columns declare. The `min-content`
 * track sizing itself is untouched by the guard: `columnFloorPx`'s measured `min-content` track
 * and `resolveColumnStyle`'s read of the store keep working for such a grid's own columns.
 */
export function computeTableMinInlineSize<TItem extends DataGridItem = DataGridItem>(
  columns: DataGridTableColumn<TItem>[],
  extraColumns: ExtraColumn[],
  minContentWidths: Map<string, number>,
  hasColumnGroups = false,
  measuresRegisteredLabel = true,
): number | null {
  if (hasColumnGroups) return null;
  if (!measuresRegisteredLabel) return null;

  let inlineSize = 0;

  for (const column of columns) {
    const px = columnFloorPx(column, minContentWidths);
    if (px === null) return null;
    inlineSize += px;
  }

  // Extra columns are rendered by their own header cells, which measure nothing, so only a plain
  // px width covers one; a widthless or percent extra column leaves the grid uncovered.
  for (const extra of extraColumns) {
    const px = pxLength(extra.width);
    if (px === null) return null;
    inlineSize += px;
  }

  // Finite tracks can still add up past the finite range, and no engine lays a table out at
  // `Infinity`.
  return Number.isFinite(inlineSize) ? inlineSize : null;
}
