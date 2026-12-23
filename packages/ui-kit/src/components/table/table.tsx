'use client';

import { cva, cx, type VariantProps } from 'class-variance-authority';
import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import styles from './table.module.css';

/*
 * Resize behaviour constants. These are not style values: they decide how
 * the drag RESPONDS, not how anything looks, so they live here rather than
 * as unexplained numbers in the stylesheet. All three are the design spec's
 * own. (The handle's grab width is drawn geometry instead and lives in
 * table.module.css's .columnResizer, which also keeps the last column's
 * handle inside the cell - see the rule there.)
 */
/** How far one arrow-key press moves the boundary. */
const KEYBOARD_STEP = 12;
/** A column carrying text needs room for a word. */
const MIN_WIDTH_WITH_TEXT = 72;
/** One carrying only a control (a checkbox, a row action) does not. */
const MIN_WIDTH_WITHOUT_TEXT = 32;

/*
 * The columns a resize works with: the row's headings that have a box, and
 * always the heading asked about. A hidden one (`display: none`) takes no
 * space, so it is no neighbour to trade with and its width is neither
 * counted nor written. Read from `display` and not from a zero width, which
 * a visible column can have.
 */
function headerCellsOf(cell: HTMLTableCellElement): HTMLTableCellElement[] {
  return Array.from(cell.parentElement?.children ?? []).filter(
    (child): child is HTMLTableCellElement =>
      child instanceof HTMLTableCellElement && (child === cell || getComputedStyle(child).display !== 'none'),
  );
}

function minWidthOf(cell: HTMLTableCellElement, override: number | undefined): number {
  if (override !== undefined) {
    return override;
  }
  return cell.textContent?.trim() ? MIN_WIDTH_WITH_TEXT : MIN_WIDTH_WITHOUT_TEXT;
}

/*
 * The width a column or the table renders at, in the unit and for the box
 * an inline `width` is written in. A bounding rect is exact but in screen
 * pixels and always the border box; the used value of `width` is in CSS
 * pixels and names the box the element's `box-sizing` names, but an engine
 * may serialise it to fewer digits than it lays out with. So the rect is
 * taken wherever the two agree, and the used value where an ancestor's
 * `zoom` or transform, or a content-box cell, sets them apart: a rect
 * written back there would move the column. An empty rect reads as no
 * width, whatever the computed `width` says: an element with no box
 * (`display: none`, a detached table) has no used width, only a declared
 * one or none, and one scaled to nothing is read as it renders.
 */
const SAME_WIDTH_TOLERANCE = 0.01;

function renderedWidthOf(element: HTMLElement): number {
  const rect = element.getBoundingClientRect().width;
  if (rect === 0) {
    return rect;
  }
  const used = Number.parseFloat(getComputedStyle(element).width);
  return Number.isFinite(used) && Math.abs(used - rect) > SAME_WIDTH_TOLERANCE ? used : rect;
}

/*
 * How many screen pixels the table renders one of its CSS pixels at, under
 * an ancestor's `zoom` or transform: a pointer moves in the former, a width
 * is written in the latter. Both reads are the border box whatever the
 * `box-sizing`, borders and padding. `offsetWidth` is rounded to a whole
 * pixel, so a difference of less than one is that rounding and not a scale,
 * and the table is read rather than a column because the rounding weighs
 * less on a wider box. A table with no width gives no scale to read.
 */
function screenScaleOf(table: HTMLElement | null): number {
  const rect = table?.getBoundingClientRect().width ?? 0;
  const width = table?.offsetWidth ?? 0;
  if (Math.abs(rect - width) < 1) {
    return 1;
  }
  const scale = rect / width;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** Tables the kit has frozen; a fixed layout of the consumer's own is not one. */
const frozenTables = new WeakSet<HTMLTableElement>();
/** Below this a column renders at no width: `zoom` can leave one a fraction of a pixel. */
const LEAST_COLUMN_WIDTH = 1;

/*
 * A `%` column shown in a frozen table renders at no width, or at a share of
 * a table pinned to the widths of the others: not a width to keep.
 */
function rendersAtUnwrittenWidth(column: HTMLTableCellElement): boolean {
  return !/(px|%)$/.test(column.style.width) && renderedWidthOf(column) >= LEAST_COLUMN_WIDTH;
}

/*
 * The first resize freezes every column at the width it currently renders,
 * fractional part included, and switches the table to a fixed layout.
 * Without that the browser keeps re-deriving every column from its content,
 * so widening one column silently reflows the rest and the drag does not
 * hold. While a column is hidden every resize freezes the others again: a
 * fixed layout shares the width of a column hidden after a resize among
 * them, so their written widths are not the ones they render at. A resize of
 * a table the kit froze also freezes it again when a column renders at a
 * width that is not written in `px`: one that was hidden at the freeze and
 * has a class or `rem` width, which the sum of the written widths misreads.
 * A column that renders at no width is left unwritten, since an engine can
 * render a written `0px` at the cell's padding.
 */
function freezeColumns(cell: HTMLTableCellElement): HTMLTableCellElement[] {
  const cells = headerCellsOf(cell);
  const table = cell.closest('table');
  const someHidden = cells.length < (cell.parentElement?.children.length ?? 0);
  const someUnwritten = table !== null && frozenTables.has(table) && cells.some(rendersAtUnwrittenWidth);
  if (table && (table.style.tableLayout !== 'fixed' || someHidden || someUnwritten)) {
    frozenTables.add(table);
    // Every width is read before any is written: a width written in the
    // automatic layout reflows the columns still to be read.
    const widths = cells.map(renderedWidthOf);
    cells.forEach((column, position) => {
      const width = widths[position] ?? 0;
      if (width >= LEAST_COLUMN_WIDTH) {
        column.style.width = `${width}px`;
      }
    });
    table.style.tableLayout = 'fixed';
    pinTableWidth(cells);
  }
  return cells;
}

function frozenWidthOf(cell: HTMLTableCellElement): number {
  return Number.parseFloat(cell.style.width) || 0;
}

/** Marks a handle whose table's computed direction differs from its `:dir()`. */
const DIRECTION_MISMATCH = 'data-fx-table-direction-mismatch';
/** The one value the kit writes on DIRECTION_MISMATCH. */
const DIRECTION_MISMATCH_VALUE = 'true';

/** Whether the engine matches `:dir()`; a server render has no `CSS`. */
const DIR_SELECTOR_SUPPORTED =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('selector(:dir(rtl))');

/*
 * The side a column grows toward: its trailing neighbour sits where the
 * table's direction puts it, so a resize moves the column's right edge in a
 * left-to-right table and its left edge in a right-to-left one, and the
 * input's physical delta is multiplied by this. Read from the nearest
 * table's computed direction after each render of the handle, at a press,
 * at each pointer move of a drag on it and at each arrow key, so a `dir` or
 * a CSS `direction` on the table or an ancestor counts, and a change of
 * either counts from the next of those on.
 *
 * The same read keeps the handle's side in line: the stylesheet keys a
 * heading with a `dir` of its own on the table's `:dir()`, which reads the
 * `dir` markup and not a CSS `direction` that turns the table against it.
 * Only while the two differ, and only for a heading whose direction is set
 * on itself, its row or its row group, or turned by a CSS `direction` on
 * the heading, does the handle carry
 * DIRECTION_MISMATCH, which tells the stylesheet to read the table's
 * direction as the opposite of its `:dir()`. The marked rules key on a
 * heading whose `:dir()` is the table's, so a heading whose `dir` is against
 * the table's markup and which its own CSS `direction` turns back carries
 * the attribute, matches no rule and keeps its handle on its own inline
 * end. A heading that takes its
 * direction from the table has the table's markup and computed direction
 * both, and the stylesheet's logical rule follows the table at once, so its
 * handle never carries it. Where the table's two directions agree, or the
 * engine has no `:dir()`, there is no attribute, so server markup holds the
 * stylesheet's own placement there; in a table whose two directions differ,
 * a heading with a direction of its own takes its side when its handle
 * first runs on the client. An engine without `:dir()` throws on it, so no
 * `:dir()` selector is matched there. The kit's Table and a native
 * `<table>` take the same path. The kit writes one value on the attribute
 * and removes only that value, so a value other code writes there stays.
 * It also syncs that attribute, which is why the layout effect and a press drop its result.
 */
function growthSignOf(handle: Element): 1 | -1 {
  const table = handle.closest('table');
  const heading = handle.parentElement;
  const rtl = table !== null && getComputedStyle(table).direction === 'rtl';
  const markupRtl = DIR_SELECTOR_SUPPORTED && table !== null && table.matches(':dir(rtl)');
  const mismatch =
    DIR_SELECTOR_SUPPORTED &&
    table !== null &&
    heading !== null &&
    rtl !== markupRtl &&
    (heading.matches(':dir(rtl)') !== markupRtl || (getComputedStyle(heading).direction === 'rtl') !== rtl);
  const marked = handle.getAttribute(DIRECTION_MISMATCH);
  if (mismatch && marked === null) {
    handle.setAttribute(DIRECTION_MISMATCH, DIRECTION_MISMATCH_VALUE);
  } else if (!mismatch && marked === DIRECTION_MISMATCH_VALUE) {
    handle.removeAttribute(DIRECTION_MISMATCH);
  }
  return rtl ? -1 : 1;
}

/*
 * A fixed layout still stretches its columns to the table's own width, and
 * `.table` is `width: 100%`: left alone, whatever a column gives up is handed
 * straight back to the others, which is why the last column could never be
 * narrowed. Pinning the table to the sum of its frozen columns makes the
 * columns the only thing deciding its width, so it can end up narrower than
 * its container or wider than it (the wrapper then scrolls).
 */
function pinTableWidth(cells: HTMLTableCellElement[]): void {
  const table = cells[0]?.closest('table');
  if (table) {
    table.style.width = `${cells.reduce((sum, column) => sum + frozenWidthOf(column), 0)}px`;
  }
}

/*
 * The floor a dragged column resizes against. Only the last visible column
 * can change the table's width, so only that one also has to respect a
 * `min-width` on the table (the collection view's 960px): below that the
 * browser would widen the table back and spread the difference over every
 * column, and the column would no longer render at the width the resize
 * wrote. A column that renders below its own floor when the operation
 * starts keeps that width as its floor, so a resize lets it grow and never
 * narrows it further.
 */
function minSelfOf(
  cells: HTMLTableCellElement[],
  self: HTMLTableCellElement,
  neighbour: HTMLTableCellElement | null,
  override: number | undefined,
  widthOf: (cell: HTMLTableCellElement) => number = frozenWidthOf,
  start: number = Number.POSITIVE_INFINITY,
): number {
  const own = Math.min(minWidthOf(self, override), start);
  const table = self.closest('table');
  if (neighbour || !table) {
    return own;
  }
  const tableFloor = Number.parseFloat(getComputedStyle(table).minWidth);
  if (!Number.isFinite(tableFloor)) {
    return own;
  }
  const others = cells.reduce((sum, column) => (column === self ? sum : sum + widthOf(column)), 0);
  return Math.max(own, tableFloor - others);
}

/** The next column that has a box; none for the last visible one. */
function neighbourOf(cells: HTMLTableCellElement[], self: HTMLTableCellElement): HTMLTableCellElement | null {
  return cells[cells.indexOf(self) + 1] ?? null;
}

/** What one resize - a drag, or one arrow key - fixes when it starts. */
interface Resize {
  cells: HTMLTableCellElement[];
  self: HTMLTableCellElement;
  neighbour: HTMLTableCellElement | null;
  selfStart: number;
  neighbourStart: number;
  minSelf: number;
  minNeighbour: number;
}

function startResize(self: HTMLTableCellElement, minWidth: number | undefined): Resize {
  const cells = freezeColumns(self);
  const neighbour = neighbourOf(cells, self);
  const selfStart = renderedWidthOf(self);
  const neighbourStart = neighbour ? renderedWidthOf(neighbour) : 0;
  return {
    cells,
    self,
    neighbour,
    selfStart,
    neighbourStart,
    minSelf: minSelfOf(cells, self, neighbour, minWidth, frozenWidthOf, selfStart),
    minNeighbour: neighbour ? Math.min(minWidthOf(neighbour, undefined), neighbourStart) : 0,
  };
}

/*
 * A column resizes against its TRAILING neighbour, the next visible column:
 * the pair's combined width is what stays constant, so dragging an inner
 * boundary never changes the table's own width. The last visible column has
 * no neighbour to trade with, and there the table's pinned width (see
 * pinTableWidth) follows it in both directions.
 */
function applyWidths(resize: Resize, delta: number): number {
  const { cells, self, neighbour, selfStart, neighbourStart, minSelf, minNeighbour } = resize;
  const ceiling = neighbour ? selfStart + neighbourStart - minNeighbour : Number.POSITIVE_INFINITY;
  // A step moves the boundary by a whole number of pixels from where the
  // operation started, and the clamp is applied after that rounding: a
  // fractional starting width, floor or ceiling is kept as it is, so the
  // rounding carries neither column across its limit nor moves the
  // boundary against the input.
  const next = Math.min(Math.max(selfStart + Math.round(delta), minSelf), ceiling);
  self.style.width = `${next}px`;
  if (neighbour) {
    neighbour.style.width = `${selfStart + neighbourStart - next}px`;
  }
  pinTableWidth(cells);
  return Math.round(next);
}

interface DragState {
  pointerId: number;
  startX: number;
  /** Screen pixels per CSS pixel at the press, see screenScaleOf. */
  scale: number;
  resize: Resize;
}

interface TableColumnResizerProps {
  minWidth?: number;
}

/*
 * The cursor and the text selection are locked for the DURATION of a drag,
 * not for the pointer's position: without it, dragging past the handle turns
 * the pointer back into a caret and starts selecting the header labels it
 * crosses. The lock is the page's, so it is counted across every handle: the
 * first drag saves each declaration's value and priority and reads back what
 * it wrote, and the last drag to end restores a declaration only while it
 * still reads as written, so a value the page set, cleared or re-prioritised
 * during the drag stands.
 */
const LOCKED = { cursor: 'col-resize', 'user-select': 'none' } as const;
type LockedProperty = keyof typeof LOCKED;
const LOCKED_PROPERTIES = Object.keys(LOCKED) as LockedProperty[];

interface InlineDeclaration {
  value: string;
  priority: string;
}

function declarationOf(style: CSSStyleDeclaration, property: LockedProperty): InlineDeclaration {
  return { value: style.getPropertyValue(property), priority: style.getPropertyPriority(property) };
}

const NO_DECLARATION: InlineDeclaration = { value: '', priority: '' };

const pageLock: {
  count: number;
  saved: Record<LockedProperty, InlineDeclaration>;
  written: Record<LockedProperty, InlineDeclaration>;
} = {
  count: 0,
  saved: { cursor: NO_DECLARATION, 'user-select': NO_DECLARATION },
  written: { cursor: NO_DECLARATION, 'user-select': NO_DECLARATION },
};

function lockPage(locked: boolean): void {
  const { style } = document.body;
  if (locked) {
    if (pageLock.count === 0) {
      for (const property of LOCKED_PROPERTIES) {
        pageLock.saved[property] = declarationOf(style, property);
        style.setProperty(property, LOCKED[property]);
        pageLock.written[property] = declarationOf(style, property);
      }
    }
    pageLock.count += 1;
    return;
  }
  pageLock.count -= 1;
  if (pageLock.count !== 0) {
    return;
  }
  for (const property of LOCKED_PROPERTIES) {
    const current = declarationOf(style, property);
    const written = pageLock.written[property];
    if (current.value === written.value && current.priority === written.priority) {
      const saved = pageLock.saved[property];
      // An empty saved value removes the declaration, which is the restore
      // of "nothing was set".
      style.setProperty(property, saved.value, saved.priority);
    }
  }
}

/*
 * The trailing-edge resize handle. Rendered inside its own <th>, which is
 * what it measures and resizes; the geometry (the grab width and the
 * overhang, and the last column's fully-inside variant) is the
 * stylesheet's - .columnResizer in table.module.css, which keeps the width
 * there so the last header cell's handle can sit wholly inside the cell.
 */
function TableColumnResizer({ minWidth }: TableColumnResizerProps) {
  const handleRef = useRef<HTMLSpanElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [columnName, setColumnName] = useState('');
  const [width, setWidth] = useState<number | null>(null);
  // The column's width and its bounds as the handle reports them: a
  // focusable separator is a widget, and assistive technology reads its
  // value from aria-valuenow (axe `aria-required-attr` without it). Read at
  // mount and again whenever the handle takes focus, since dragging a
  // neighbour's handle changes this column too; `width` above takes over
  // while this handle resizes. The floor is the one the resize clamps to.
  const [bounds, setBounds] = useState<{ now: number; min: number; max: number } | null>(null);
  // The floor the open drag fixed at its press; null while no drag is on.
  const [dragMin, setDragMin] = useState<number | null>(null);

  const measure = useCallback(() => {
    const cell = handleRef.current?.closest('th');
    if (!(cell instanceof HTMLTableCellElement)) {
      return;
    }
    const cells = headerCellsOf(cell);
    const now = Math.round(renderedWidthOf(cell));
    // The floor reads each other column's rendered width, which is the one
    // the first resize freezes and a later one finds written: a declared
    // width a column does not render at is not what the resize clamps to.
    const table = cell.closest('table');
    setBounds({
      now,
      min: Math.round(minSelfOf(cells, cell, neighbourOf(cells, cell), minWidth, renderedWidthOf)),
      max: Math.round(table ? renderedWidthOf(table) : 0),
    });
    // A width already announced follows the column (a neighbour's drag may
    // have changed it); a focus that starts a drag keeps the drag's own.
    if (!dragRef.current) {
      setWidth((announced) => (announced === null ? null : now));
    }
  }, [minWidth]);

  useEffect(() => {
    setColumnName(handleRef.current?.closest('th')?.textContent?.trim() ?? '');
    measure();
  }, [measure]);

  useLayoutEffect(() => {
    if (handleRef.current) {
      growthSignOf(handleRef.current);
    }
  });

  // Kept inside [min, max]: a column the layout squeezed below its floor
  // reports its real width, and the minimum is lowered to it rather than
  // announced above the value. While a drag lasts the minimum is the floor
  // that drag fixed at its press.
  const valueNow = width ?? bounds?.now ?? 0;
  const valueMin = Math.min(dragMin ?? bounds?.min ?? 0, valueNow);
  const valueMax = Math.max(bounds?.max ?? 0, valueNow);

  /*
   * Pointer capture is what keeps the drag alive once the pointer leaves
   * the 8px handle, but it is not what the drag depends on: a pointer id
   * the platform does not consider active throws, and the drag still has to
   * work. Both calls are therefore best-effort, and the drag's own state is
   * the ref above.
   */
  const capturePointer = (handle: HTMLSpanElement, pointerId: number, capture: boolean) => {
    try {
      if (capture) {
        handle.setPointerCapture(pointerId);
      } else if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
    } catch {
      // No capture to take or give back; the drag is unaffected either way.
    }
  };

  /*
   * Only a drag this handle started may release the lock: the unmount
   * cleanup and a press that finds no open drag both land here, and
   * clearing the body styles unconditionally would wipe a cursor something
   * else on the page had set. A release can arrive as a pointerup followed
   * by the loss of the capture this call gives back, so the first one ends
   * the drag and the rest find none.
   */
  const endDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    setDragMin(null);
    lockPage(false);
    const handle = handleRef.current;
    if (handle) {
      capturePointer(handle, drag.pointerId, false);
    }
  }, []);

  // An ending event of a pointer other than the drag's own is not this
  // drag's: a second press ends the first drag and gives its capture back,
  // and the loss of that capture arrives after the second drag has started.
  const onPointerEnd = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      endDrag();
    }
  };

  // Releases the lock if the header unmounts mid-drag: the page would
  // otherwise keep the resize cursor and the suppressed selection forever.
  useEffect(() => endDrag, [endDrag]);

  const onPointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const cell = event.currentTarget.closest('th');
    if (!(cell instanceof HTMLTableCellElement) || event.button !== 0) {
      return;
    }
    // A press while this handle already holds an open drag ends that drag
    // first, so the page lock is not taken twice for one pointer.
    endDrag();
    // Brings the handle's side in line before the drag steps.
    growthSignOf(event.currentTarget);
    const resize = startResize(cell, minWidth);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      scale: screenScaleOf(cell.closest('table')),
      resize,
    };
    capturePointer(event.currentTarget, event.pointerId, true);
    lockPage(true);
    setWidth(Math.round(resize.selfStart));
    setDragMin(Math.round(resize.minSelf));
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    // A release the handle never received (outside the window): the pointer
    // comes back with no button down, which ends the drag where it stood.
    if (event.buttons === 0) {
      endDrag();
      return;
    }
    setWidth(
      applyWidths(
        drag.resize,
        (growthSignOf(event.currentTarget) * (event.clientX - drag.startX)) / drag.scale,
      ),
    );
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    const step =
      event.key === 'ArrowLeft' ? -KEYBOARD_STEP : event.key === 'ArrowRight' ? KEYBOARD_STEP : 0;
    if (step === 0) {
      return;
    }
    const cell = event.currentTarget.closest('th');
    if (!(cell instanceof HTMLTableCellElement)) {
      return;
    }
    event.preventDefault();
    setWidth(applyWidths(startResize(cell, minWidth), step * growthSignOf(event.currentTarget)));
  };

  return (
    <span
      ref={handleRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={`${columnName || 'Column'} width${width === null ? '' : `, ${width} pixels`}`}
      aria-valuenow={valueNow}
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      onFocus={measure}
      tabIndex={0}
      className={styles.columnResizer}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onKeyDown={onKeyDown}
    />
  );
}

/*
 * Table has no Base UI primitive (registry/base-vega ships plain native
 * elements with data-slot markers, this kit drops data-slot everywhere —
 * see card.tsx) — pure styling translation over native `<table>` markup,
 * per design-notes.md: a composite data-table (sorting, filtering,
 * pagination, virtualisation, column defs) is deliberately out of scope
 * here. This is styled markup, nothing more.
 *
 * Table renders two elements, matching the source exactly: its own
 * scroll wrapper div around the <table>, rather than asking every consumer
 * to remember to add one. That wrapper is also the one to cap the table's
 * height with (`containerClassName` / `containerStyle`), not a div of the
 * consumer's own around <Table>: a sticky header sticks to its NEAREST
 * scrolling ancestor, and since the wrapper already scrolls horizontally it
 * is that ancestor. An outer div would scroll while the wrapper, having no
 * height of its own, never did, and the sticky header would scroll away
 * with the rows. `containerRef` reaches the same element for a caller that
 * measures it or drives its scroll.
 *
 * That wrapper is `tabIndex={0}`, a deliberate addition over the source,
 * which has none. A horizontally-overflowing region with no scrollbar
 * dragging alternative is otherwise unreachable from the keyboard (WCAG
 * 2.1.1) — a mouse/touch user can drag or swipe it, a keyboard-only user
 * cannot Tab to it and press the arrow keys, since a plain `div` isn't in
 * the tab order by default. This is unconditional rather than toggled on
 * only when the table actually overflows: detecting that needs a
 * ResizeObserver, which is exactly the behavior layer this "primitive
 * markup" component intentionally does not have. The trade-off is a table
 * that never overflows still gets one extra, functionless tab stop — minor
 * next to the alternative of a table that does overflow being silently
 * unreachable.
 *
 * A focus stop should announce something: `label` names the wrapper
 * (`role="region"` + `aria-label` — a bare div's aria-label is ignored
 * without a role, which is also why wrapping the Table yourself and
 * labelling that wrapper doesn't work: the name lands on a non-focusable
 * element while the focusable one stays nameless). Without `label` the
 * wrapper stays roleless and nameless as before — prefer passing it
 * whenever the surrounding page doesn't already make the table's purpose
 * obvious the moment focus lands.
 */
const tableVariants = cva(styles.table, {
  variants: {
    /*
     * `collection` is the spec's own guide word for the dense arrangement:
     * a fixed layout with a sticky header and tall, wrapping rows. The
     * density axis below is orthogonal to it and still applies.
     */
    variant: {
      default: styles.variantDefault,
      collection: styles.variantCollection,
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

export interface TableProps extends ComponentProps<'table'>, VariantProps<typeof tableVariants> {
  /**
   * Accessible name for the focusable scroll wrapper around the table
   * (`role="region"` + `aria-label`). Announced when keyboard focus lands
   * on the wrapper; without it the stop announces nothing.
   */
  label?: string;
  /**
   * Cell metrics only — `compact` tightens row padding for operational
   * views (the mockups' Data Table density axis). Not a data-table
   * feature: no virtualization, no row model, purely the cells' padding.
   */
  density?: 'default' | 'compact';
  /**
   * className for the scroll wrapper around the table, merged after the
   * kit class. Give it a `max-height` to scroll the table vertically inside
   * the wrapper, which is what keeps a sticky header in place.
   */
  containerClassName?: string;
  /** Inline style for the same scroll wrapper, e.g. `{ maxHeight: 320 }`. */
  containerStyle?: CSSProperties;
  /**
   * Ref to the scroll wrapper `div`, for a caller that measures it or drives
   * its scroll position (`ref` itself lands on the `<table>`, as for every
   * other prop). Both a ref object and a callback ref work. The wrapper's
   * `dir` belongs to Table: set it through `dir` or `containerStyle`.
   */
  containerRef?: Ref<HTMLDivElement>;
  /**
   * Pins the header cells to the top of the scroll wrapper on an opaque
   * fill, so the rows scroll under them. Needs a bounded wrapper height
   * (`containerClassName` / `containerStyle`) to have anything to scroll
   * within. Independent of `variant`: it carries no layout, row height or
   * minimum width, only the pinning, and switches the table to separated
   * borders so the rule under the header stays with it.
   * @default false
   */
  stickyHeader?: boolean;
}

export function Table({
  className,
  label,
  density,
  variant,
  containerClassName,
  containerStyle,
  containerRef,
  stickyHeader,
  dir,
  ...props
}: TableProps) {
  /*
   * The wrapper holds the table at its own start, so it takes the table's
   * direction as a `dir`: a wider table opens scrolled to its start, a
   * resize of the last column moves that column's trailing edge, and a
   * table with no `dir` of its own takes its `:dir()` from the wrapper. A
   * `direction` in `containerStyle` is the consumer's and gives no `dir`;
   * else one in the table's `style` decides, its `ltr` or `rtl` and none for
   * another value; else the table's `dir`, when `ltr` or `rtl`. An empty
   * `direction`, which React does not write, counts as not given. A table
   * turned by a class keeps its wrapper (see table.md).
   */
  const named = (value: unknown) => {
    const lower = typeof value === 'string' ? value.toLowerCase() : undefined;
    return lower === 'ltr' || lower === 'rtl' ? lower : undefined;
  };
  const given = (value: unknown): value is string => typeof value === 'string' && value !== '';
  const styleDirection: unknown = props.style?.direction;
  const wrapperDir = given(containerStyle?.direction)
    ? undefined
    : given(styleDirection)
      ? named(styleDirection)
      : named(dir);
  return (
    <div
      ref={containerRef}
      dir={wrapperDir}
      className={cx(styles.tableContainer, containerClassName)}
      style={containerStyle}
      tabIndex={0}
      role={label === undefined ? undefined : 'region'}
      aria-label={label}
    >
      <table
        className={tableVariants({
          variant,
          className: cx(
            density === 'compact' && styles.densityCompact,
            stickyHeader && styles.stickyHeader,
            className,
          ),
        })}
        dir={dir}
        {...props}
      />
    </div>
  );
}

export type TableHeaderProps = ComponentProps<'thead'>;

export function TableHeader({ className, ...props }: TableHeaderProps) {
  return <thead className={cx(styles.tableHeader, className)} {...props} />;
}

export type TableBodyProps = ComponentProps<'tbody'>;

export function TableBody({ className, ...props }: TableBodyProps) {
  return <tbody className={cx(styles.tableBody, className)} {...props} />;
}

export type TableFooterProps = ComponentProps<'tfoot'>;

export function TableFooter({ className, ...props }: TableFooterProps) {
  return <tfoot className={cx(styles.tableFooter, className)} {...props} />;
}

export type TableRowProps = ComponentProps<'tr'>;

export function TableRow({ className, ...props }: TableRowProps) {
  return <tr className={cx(styles.tableRow, className)} {...props} />;
}

export interface TableHeadProps extends ComponentProps<'th'> {
  /**
   * Pins the cell to an inline edge so the other columns scroll under it. The offset is the
   * caller's: give `insetInlineStart` or `insetInlineEnd` in `style`. See `TableCellProps.pinned`.
   * @default false
   */
  pinned?: boolean;
  /**
   * Renders a draggable, keyboard-resizable handle on the column's trailing
   * edge. Off by default: the spec's own default is on, but turning it on
   * here would make every column of every shipped table draggable without
   * the caller asking for it.
   */
  resizable?: boolean;
  /**
   * Pixel floor for this column while resizing, overriding the 72 / 32
   * defaults (72 for a column carrying text, 32 for one that does not).
   */
  resizeMinWidth?: number;
}

export function TableHead({
  className,
  pinned,
  resizable,
  resizeMinWidth,
  children,
  ...props
}: TableHeadProps) {
  return (
    <th className={cx(styles.tableHead, pinned && styles.pinned, className)} {...props}>
      {children}
      {resizable ? <TableColumnResizer minWidth={resizeMinWidth} /> : null}
    </th>
  );
}

export interface TableCellProps extends ComponentProps<'td'> {
  /**
   * Pins the cell to an inline edge, for a column that stays in view while the rest of a table
   * wider than its wrapper scrolls under it. Table makes the cell sticky, stacks it above the
   * cells beneath and fills it with the row's own fill over an opaque base (`--table-pinned-fill`,
   * `--card` by default), so it follows hover, `data-state` and the rest of the row. The offset is
   * the caller's: a column pins at the sum of the widths pinned before it, which only the caller
   * knows, so give `insetInlineStart` or `insetInlineEnd` in `style`.
   * @default false
   */
  pinned?: boolean;
}

export function TableCell({ className, pinned, ...props }: TableCellProps) {
  return <td className={cx(styles.tableCell, pinned && styles.pinned, className)} {...props} />;
}

/**
 * A table's accessible name/description, kept as a real semantic caption
 * regardless of where it's drawn — `.table`'s `caption-side: bottom` (see
 * table.module.css) only moves it visually below the rows; a `<caption>`
 * contributes to the table's accessibility tree the same way at either
 * position.
 */
export type TableCaptionProps = ComponentProps<'caption'>;

export function TableCaption({ className, ...props }: TableCaptionProps) {
  return <caption className={cx(styles.tableCaption, className)} {...props} />;
}
