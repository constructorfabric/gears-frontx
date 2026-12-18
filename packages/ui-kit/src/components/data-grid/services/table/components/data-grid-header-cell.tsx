import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { cx } from 'class-variance-authority';
import type { DataGridItem } from '../../../data-grid-types';
import { resolveColumnStyle } from '../resolve-column-style';
import { useColumnAriaSort } from '../column-sort-state';
import { useTableService } from '../table-context';
import { resolveLabel } from '../table-helpers';
import { measureFlexibleHeaderWidth, measureMinContentWidth, measuresHeaderLabel, isRenderedScaled } from '../table-min-content-width';
import { isKitHeaderCellLabel } from './kit-header-cell-labels';
import type { DataGridTableColumn, TableSlot } from '../table-types';
import { DataGridCell } from './data-grid-cell';
import styles from './data-grid-header-cell.module.css';

interface DataGridHeaderCellProps<TItem extends DataGridItem> {
  column: DataGridTableColumn<TItem>;
  rowspan?: number;
  headerCellEndSlots: TableSlot[];
  className?: string;
}

export function DataGridHeaderCell<TItem extends DataGridItem>({
  column,
  rowspan,
  headerCellEndSlots,
  className,
}: DataGridHeaderCellProps<TItem>) {
  const tableService = useTableService<TItem>();
  const contentRowRef = useRef<HTMLSpanElement>(null);
  // The grid's own sorting, as the assistive tech reads it: the sorted column announces its
  // direction, the other sortable ones announce that they are not sorted, and a column with no
  // sort control announces nothing. A `headerComponent` replaces the order plugin's sort label,
  // so such a column has no control and only announces a sort it carries.
  const columnAriaSort = useColumnAriaSort(column.id);
  const ariaSort = column.headerComponent && columnAriaSort === 'none' ? undefined : columnAriaSort;

  const LabelComponent = tableService.useComponent<{ column: DataGridTableColumn<TItem> }>('header-cell-label');
  // A component registered as the grid's `header-cell-label` that is not one of the kit's own (see
  // `kit-header-cell-labels`) may lay its content out in a box of its own that the measure box and
  // the range read do not follow, so no column of such a grid is measured (see `isFlexibleColumn`
  // below); every measured column's label is one the measure box follows, so its own reports cover
  // a font swap and no other re-measure signal is needed.
  const labelIsCustom = !isKitHeaderCellLabel(
    LabelComponent as ComponentType<never> | undefined,
  );
  const tableLayout = tableService.useTableLayout();
  const minContentWidth = tableService.useMinContentWidth(column.id);

  // A widthless column under the fixed layout has no track at all (see `resolveColumnStyle`): when
  // the container is narrower than the definite tracks, the fixed algorithm leaves it nothing, and
  // the engines that do not count header labels in a fixed table's own floor render it at 0 px.
  // Its measured header-label width feeds the table's floor instead (see `DataGridTable`), so the
  // observer below measures this column too. What is measured here is the one rule
  // `measuresHeaderLabel` states plus the kit's own label renderer, which the floor's sum counts
  // by as well, so the two ends cannot drift apart: a custom header, a header that wraps, or a
  // label renderer the kit does not ship lays its content out where the range read does not
  // necessarily follow it, and such a read would feed the floor a width the label does not
  // contribute to the engine's own floor; such a column is outside the floor, which stays
  // unwritten and the engine's own sizing stands. The default single-line label's read is
  // width-independent (see `measureFlexibleHeaderWidth`).
  const isFlexibleColumn =
    tableLayout === 'fixed' && measuresHeaderLabel(column) && !labelIsCustom;

  const content = column.headerComponent ? (
    <column.headerComponent column={column} />
  ) : (
    // eslint-disable-next-line react-hooks/static-components -- LabelComponent comes from the grid's component registry (a store lookup), so it is the same component on every render; the rule cannot see through the lookup.
    <LabelComponent column={column} />
  );
  // The label's text, not its prop identity: a changed label lays out differently, and the clamped
  // wrapper the observer watches may keep its old size, so the label itself re-runs the
  // measurement. Only a flexible column's measure box reads it, so another header, a custom
  // header component's included, calls no label function for it.
  const labelText = isFlexibleColumn ? resolveLabel(column.label) : undefined;
  // The visible label stays the content span's own inline content, so the span's `text-overflow`
  // ellipsis keeps cutting it when the column is narrower than the label, exactly as it cuts any
  // inline text -- wrapping it in an atomic inline box would take the whole label out of the flow
  // the clamp truncates and hide it whole at the clip edge instead of ellipsizing it.
  // The measure box carries the label as an attribute value and renders it as generated content
  // (`content: attr(...)` in the stylesheet), so it lays out at the label's width with no text
  // node under the cell: the cell's DOM text stays the visible label's once, and a text query
  // over the document finds the label once.
  const measureBox = isFlexibleColumn ? (
    <span className={styles.labelMeasure} aria-hidden="true">
      <span
        className={styles.labelMeasureBox}
        data-grid-header-label-measure={labelText}
      />
    </span>
  ) : undefined;

  const configuredHeaderOverflow = column.headerOverflow ?? 'nowrap';
  // Measured under both `tableLayout` modes -- `resolveColumnStyle` applies the result as this
  // column's `auto` size or its `fixed` track respectively (see its own doc for the branch).
  const isMinContentColumn = column.width === 'min-content';
  // One measuring mode at a time: a `min-content` column reads its wrapper's content-box size and
  // a flexible column reads its label's laid-out width, and the two reads differ by the body
  // content the min-content wrapper holds. A measurement belongs to the mode that took it, so the
  // effect below drops the stored entry when the mode changes -- a value the other mode wrote
  // counts neither as this column's track nor as its floor contribution -- and the new mode's
  // first measurement writes the entry back.
  const measureMode: 'flexible' | 'min-content' | undefined = isFlexibleColumn
    ? 'flexible'
    : isMinContentColumn
      ? 'min-content'
      : undefined;
  const measureModeRef = useRef<'flexible' | 'min-content' | undefined>(undefined);
  // A min-content column is, by definition, exactly as wide as its content needs -- there's
  // nothing to truncate. Disabling the ellipsis/nowrap overflow here also keeps `.contentRow`
  // unconstrained by the `max-inline-size: 100%` the nowrap CSS would otherwise apply (see
  // data-grid-cell.module.css), so the measurement effect below reads its true natural width
  // instead of one clamped to whatever width the column happens to have before the first
  // measurement lands. `title` still follows the column's actual configured overflow (below),
  // independent of this internal measurement-mode override.
  const cellOverflow = isMinContentColumn ? undefined : configuredHeaderOverflow;
  const { headerStyle, contentVars, isCapped } = resolveColumnStyle(
    column,
    tableLayout,
    minContentWidth,
  );
  // A custom headerComponent can render anything -- the kit can't stringify it for a title
  // fallback, so the consumer is responsible for their own (documented on DataGridTableColumn).
  // `nowrap` is the clipping mode (single line, ellipsis on overflow) -- `wrap` never clips.
  const title =
    !column.headerComponent && configuredHeaderOverflow === 'nowrap'
      ? resolveLabel(column.label)
      : undefined;
  // A custom headerComponent (e.g. a select-all checkbox) needs to fill/center like a body cell,
  // not shrink-wrap to its own min-content width the way a default text label does -- see
  // `fillContent`'s doc on `DataGridCell`. `headerCellEndSlots` is table-wide (non-empty for every
  // column once a plugin like order registers a slot, even though `DataGridOrderIcon` only
  // renders for the one actively-sorted column), so it's the wrong signal for this: gating on it
  // would leave a custom header shrink-wrapped on any grid where such a plugin is registered.
  // `column.headerComponent` doesn't depend on which plugins are registered, so it handles both
  // the no-plugin and the with-plugin cases the same way. Excluded for min-content columns, whose
  // `.contentRow` must keep shrink-wrapping to stay an accurate ResizeObserver measurement target.
  // Edge case: a custom header on the actively-sorted column still gets a real end slot (the sort
  // arrow), which then sits at the filled row's far end instead of snug against the label --
  // accepted as a minor cosmetic tradeoff.
  const fillContent = Boolean(column.headerComponent) && !isMinContentColumn;

  // Measures `.contentRow`'s own natural (`inline-size: min-content`) width whenever it changes
  // and stores it as this column's resolved width (`resolveColumnStyle` reads it back above --
  // under `auto` as the column's size, under `fixed` as its shared track, and for a flexible
  // column as the table floor's label measure). This does not loop: `.contentRow` renders at its
  // own min-content size regardless of the `<th>`'s allocated width -- under `auto` because a
  // browser's auto table-layout algorithm doesn't stretch or shrink an ordinary
  // `inline-size: min-content` child to match its ancestor cell, and under `fixed` because the
  // `<th>`'s box (sized by the fixed track algorithm from the *header row*, before any of this
  // observer's writes land) never forces an ordinary content child to match it either -- a `<th>`
  // wider than its content just leaves the child at its own size. So applying the measured width
  // to the `<th>` never changes what this observer sees on a later fire, in either mode;
  // `setMinContentWidth` also skips the store write (and the re-render that would otherwise
  // trigger another observer callback) when the measured value hasn't changed. A genuine
  // ResizeObserver (not a one-off measurement at mount) also means this re-measures correctly if
  // CSS lands after mount (e.g. a consumer's prod bundle injecting a stylesheet `<link>`
  // post-mount), since that changes `.contentRow`'s rendered size and
  // re-fires the observer.

  // A layout effect, not a passive one: the first measurement of a flexible column runs right
  // here, in the commit that put the label on the page, and the store write it causes is rendered
  // before the browser paints that commit -- so the table's floor is already right in the frame a
  // new or changed label first shows up in, with no frame that paints the new label at the old
  // floor. A change only the observers below can see (a font swap, the order icon mounting into
  // the end slot) lands one frame after their report: the report happens in the frame's own
  // rendering steps, and the style write needs the render that follows it.
  useLayoutEffect(() => {
    if (measureModeRef.current !== measureMode) {
      if (measureMode) tableService.clearMinContentWidth(column.id);
      measureModeRef.current = measureMode;
    }
    if (!measureMode) return;

    const contentRow = contentRowRef.current;
    if (!contentRow) return;

    const cell = contentRow.closest('th, td');
    // The end slot sits after the content and the label's measure box (see `DataGridCell`).
    const endSlot =
      contentRow.lastElementChild !== contentRow.firstElementChild ? contentRow.lastElementChild : null;
    // The label's measure box (see `measureBox` above): its size is the label's full laid-out width.
    const labelMeasure = contentRow.querySelector<HTMLElement>('[data-grid-header-label-measure]');

    // The floor is a sum of layout pixels, and the label and end-slot reads report what an
    // ancestor's scale paints. The scale is read off the two boxes those reads take, the label's
    // measure box and the end slot: a box whose rendered width disagrees with its layout width by
    // a pixel or more is rendered inside a scaled ancestor. Both boxes are sized by their own
    // content alone (the measure box at the label's max-content width out of flow, the end slot
    // unshrinkable), so neither the column's width nor the table's floor changes this verdict.
    // While it holds, the column's stored width is cleared and the column counts as unmeasured,
    // which leaves the floor unwritten and the engine's own sizing standing, so a label or end
    // slot that changes under the scale cannot leave the floor at an earlier measurement; a later
    // measurement taken while the boxes render unscaled writes it. Every report reaches the same
    // verdict for the same label, slot content and scale, and both outcomes are idempotent store
    // updates (a clear of an absent entry and a write of an equal value change nothing), so the
    // floor's own write or clear never makes a later report reach the other outcome.
    const isScaled = () =>
      (labelMeasure !== null && isRenderedScaled(labelMeasure)) ||
      (endSlot !== null && isRenderedScaled(endSlot));

    const measureFlexible = () => {
      if (isScaled()) {
        tableService.clearMinContentWidth(column.id);
        return;
      }
      tableService.setMinContentWidth(column.id, measureFlexibleHeaderWidth(contentRow, cell));
    };
    const observer = new ResizeObserver((entries) => {
      if (isFlexibleColumn) measureFlexible();
      else tableService.setMinContentWidth(column.id, measureMinContentWidth(entries[entries.length - 1], cell));
    });
    observer.observe(contentRow);
    if (isFlexibleColumn) {
      // The end slot is part of the measured width (see `measureFlexibleHeaderWidth`), and its
      // content mounts and unmounts without resizing the wrapper that the nowrap clamp holds at the
      // column's width -- the order plugin's icon mounts into the sorted column's slot exactly like
      // that. The slot span's own box is what changes, so the observer watches it too and the same
      // measurement re-runs from its report.
      if (endSlot) observer.observe(endSlot);
      // The label's measure box (see `measureBox` above) is the one watched element whose size is
      // the label's full laid-out width: the nowrap clamp holds the wrapper and the content span at
      // the column's width, so a swap that lays the text out wider reports there and nowhere else.
      // The observed box and the read stay independent of the column's width, so this re-measure
      // does not feed the column's own size back into the floor.
      if (labelMeasure) observer.observe(labelMeasure);
      // The first measurement of this label, taken in the commit that rendered it (see the effect
      // comment above); from here on the observers re-run it.
      measureFlexible();
    }

    return () => {
      observer.disconnect();
    };
  }, [measureMode, isMinContentColumn, isFlexibleColumn, column.id, labelText, tableService]);

  return (
    <DataGridCell
      header
      columnId={column.id}
      className={cx(styles.headerCell, className)}
      style={{ ...headerStyle, ...contentVars }}
      rowspan={rowspan}
      overflow={cellOverflow}
      ariaSort={ariaSort}
      // Same measurement rationale as `cellOverflow` above: `[data-capped] .contentRow` also
      // clamps to `max-inline-size: 100%`, which would re-clamp the measurement target to the
      // `<th>`'s current (possibly stale/narrow) width -- suppressing it here keeps the
      // ResizeObserver reading the column's true natural width. Body cells are unaffected: they
      // resolve their own `capped` independently via `resolveBodyCellProps`.
      capped={isMinContentColumn ? undefined : isCapped}
      title={title}
      contentRowRef={isMinContentColumn || isFlexibleColumn ? contentRowRef : undefined}
      measureBox={measureBox}
      fillContent={fillContent}
      endSlot={headerCellEndSlots.map((slot) => {
        const SlotComponent = slot.component;
        return <SlotComponent key={slot.id} column={column} />;
      })}
    >
      {content}
    </DataGridCell>
  );
}
