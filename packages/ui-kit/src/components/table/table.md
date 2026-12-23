# Table

Styled markup for a native HTML table — `<table>`/`<thead>`/`<tbody>`/
`<tfoot>`/`<tr>`/`<th>`/`<td>`/`<caption>`, one part per element. Table has
no Base UI primitive: every part is a plain styled native element, no open
state, no keyboard behavior of its own beyond what the browser already
gives a table. This is deliberately just markup — sorting, filtering,
pagination, virtualisation, and column definitions are all out of scope; a
composite `data-table` is a separate, not-yet-built component.

Composition: `Table` (root) → optional `TableCaption` → `TableHeader` (→
`TableRow` → `TableHead`) → `TableBody` (→ `TableRow` → `TableCell`) →
optional `TableFooter` (→ `TableRow` → `TableCell`). Every part except
`Table` itself is a passthrough over the matching native element's props; the
only kit props below the root are on the two cell parts: `pinned` on both and
`resizable` on `TableHead` (see "Pinned columns" and "Props").

## When to use

- Real tabular data: rows that share the same columns, where a screen
  reader announcing "column 2 of 5, Status" on each cell is useful, and a
  sighted user scanning a column vertically is a real interaction.
- As the markup layer under your own sorting/filtering/pagination logic —
  Table gives you the styled elements; the behavior is yours to add.

## When not to use

- A single item's key/value details, or a summary card — use `Card`.
- Data you'd reach for a data grid library for (virtualised rows, resizable
  columns, drag-to-reorder) — this kit has no such component yet; Table is
  the markup you'd style underneath one if you build it yourself.

## The scroll wrapper

`Table` renders two elements: a wrapper `div` around the `<table>`, scrolling
horizontally when the table is wider than its container, and vertically
once you give it a height. This matches the
upstream source exactly, which takes the same view — a table that can
overflow needs *something* to scroll, and it's simpler for that to be
Table's own responsibility than to ask every consumer to remember to add a
wrapper.

That wrapper is also `tabIndex={0}`, which the source is not: a
horizontally-scrolling region with no keyboard-operable alternative to
dragging a scrollbar or swiping fails WCAG 2.1.1 (keyboard). With
`tabIndex={0}`, Tab reaches the region and the arrow keys scroll it, with a
focus ring around the whole table while it holds focus. This is
unconditional — every `Table` gets the tab stop, even one that never
actually overflows — rather than toggled on only once the content
overflows, which would need a `ResizeObserver` watching the container; that
kind of runtime behavior is exactly what this "primitive markup" component
intentionally does not have.

If you need a *vertical* scroll region too (capping a long table's height),
give the wrapper itself a `max-height` through `containerClassName` or
`containerStyle` (see Examples). Do not put a `div` of your own with
`overflow-y` around `<Table>` instead: a sticky header sticks to its nearest
scrolling ancestor, which is Table's own wrapper since it already scrolls
horizontally. Your outer div would scroll while the wrapper, with no height
of its own, never does, so a sticky header would scroll away with the rows.

To measure the wrapper or drive its scroll position (scroll a row into view,
read its `clientWidth`), pass `containerRef`: a ref object or a callback ref
to the wrapper `div`. `ref` itself still lands on the `<table>`, like every
other prop that is not a wrapper one. The wrapper takes no `dir` where
`containerStyle` has a non-empty `direction`; else, where the table's `style` has a
non-empty `direction`, its `ltr` or `rtl` and none for another value; else the `ltr`
or `rtl` of the `dir` of `Table` (see the `dir` row under "Props" below). The wrapper's `dir`
belongs to `Table`: set the wrapper's direction through `dir` or through
`direction` in `containerStyle`, since React writes the wrapper's `dir`
again whenever the `dir` `Table` renders on the wrapper changes. In a right-to-left wrapper
`scrollLeft` is 0 at the start and negative toward the end.

A focus stop should announce something: pass `label` to name the wrapper
(`role="region"` + `aria-label` — a bare `div`'s `aria-label` is ignored
by the accessible-name algorithm without a role, which is also why
labelling your own outer `div` doesn't work: the name lands on a
non-focusable element while the focusable wrapper stays nameless).
Without `label` the wrapper is roleless and nameless as before. Prefer
passing it whenever the surrounding page doesn't make the table's purpose
obvious the moment focus lands. Beyond `label`, the wrapper takes
`containerClassName` and `containerStyle`, merged after its kit class, and
`containerRef`; it isn't a separate export.

## Semantics and accessibility

Every part renders its literal matching native element — no `div` standing
in for a `tr`, no ARIA `role` patched onto anything — so the table keeps its
full implicit role structure (`table`/`rowgroup`/`row`/`columnheader`/`cell`)
for free, the same way a plain `<table>` you wrote by hand would. None of
the parts use `display: flex` or `display: grid` anywhere in their layout
(vertical centering is done with `vertical-align`, not a flex `align-items`)
— that matters because a `display` other than a table value on a
`tr`/`th`/`td` overrides its implicit role in most browsers, which would
silently turn a real table into an unlabeled pile of `div`-like boxes for
assistive tech.

`TableCaption` renders a real `<caption>`, which is the table's accessible
name/description regardless of where it's drawn on screen: `.table` sets
`caption-side: bottom`, so a `TableCaption` you place first in JSX (matching
the source's own convention) still paints below the rows, but it is exactly
as accessible there as `<caption>` always is — moving it visually doesn't
touch the accessibility tree.

The wrapper `div` around `<table>` carries no `role` of its own (see "The
scroll wrapper" above) — it does not stand between the table and its
implicit roles, since a plain ancestor `div` has no effect on a
descendant's own role.

## Metrics and type

Taken from the Studio Data Table frame:

| Part | Drawn | Shipped |
| --- | --- | --- |
| Header bar height | 36px | `--control-height-md` |
| Header label | JetBrains Mono 10/14, uppercase | the Mono role whole (`--font-mono`, `--text-mono-*`) + `text-transform: uppercase`, in `--subtle-foreground` |
| Cell block padding | 12px | `--space-3` |
| Cell inline padding | 16px | `--space-4` |
| Row height (one line of text) | 40px | falls out of the padding (16 + 12 + 12); `--control-height-lg` is also pinned as a floor on `.tableCell` so an empty or sub-line cell cannot collapse the row — `height` on a table cell is a floor, not a cap |
| Row height (row holding a 32px control) | 56px | falls out of the same padding (32 + 12 + 12) |
| Row rule | 1px | `--border-width` `--border`, drawn under each cell (see "Sticky header") |

The header is the one place the table leaves Inter: its column labels are
mono by design, and that carries through to a header rendered as a button
(`DataTableSortButton` inherits it rather than imposing Button's own type).

Re-measured 2026-08-20 against the frame's node geometry rather than against
its rendered rows. Two earlier readings took the artifacts-root /
artifacts-folder row (node 40001712:10911) at face value — 56px tall, one
line of text, therefore 56px is the single-line row height — and pinned a
56px floor on the cell to reproduce it. Walking that row's children shows
56 is not a type measurement: the row holds a 32px Row-actions button at
y=12 and a 28px readiness ring at y=14, so its height is
`--control-height-sm` plus 12px of air a side. The 16px text line is the
shortest thing in the box.

The frame states its real block padding in the variants whose rows are
type-driven, where no control sets the height, and every one lands on 8–12px:
projects (40001450:5771) draws a 58px row with its text block at y=10..46;
activity (40001454:5364) a 64px row at y=8..51; findings (40001453:6215) a
72px row at y=10..56. `--space-3` is that padding on the token scale, and it
reproduces the whole frame from one value instead of from a pinned number:
one Meta line gives 16 + 24 = 40px, a 32px control gives 32 + 24 = 56px
(artifacts-root exactly), two Meta lines give 32 + 24 = 56px against the
projects/activity rows' 58/64.

So the 56px row now falls out of the drawn control rather than being
asserted. That is also what fixes the case the pinned floor hid: at
`--space-4` the kit's own row-actions rows measured 65px against the frame's
56 (32 + 16 + 16, plus the rule), and because a floor only ever grows a row
it could not pull that overshoot back — the error stayed invisible while
text-only rows sat at a coincidentally correct 56. 40px is kept as a floor
because it is the type-driven height anyway, and it is `--control-height-lg`,
which is also the height the frame draws every column resize handle at across
all six variants (e.g. 40001452:6069, 40001450:5916) and the height of the
projects header band.

Cell type needs no reconciliation either: the frame sets every cell in
Studio/Type/UI Secondary, which is Inter 12/16 — `--text-meta-*` exactly. An
earlier note here recorded the drawn line as a hand-set 17 normalized up to
the ramp's 16; the design context reports 16 outright.

`density="compact"` drops the header to `--control-height-sm` and the cells'
block padding to `--space-2`, taking a type-driven row to 32px. `height`
resets to `auto` in the compact override — the default density's 40px floor
would otherwise hold every compact row at the default height, since a floor
only ever grows a row, never shrinks one. The frame draws no compact
specimen, so that step is proportional rather than measured.

## Column widths

There's no `width` prop — size a column the same way the upstream source's
own docs do, with a `className`/`style` width on `TableHead`/`TableCell`
(see Examples).

`TableHead`/`TableCell` declare `box-sizing: border-box` specifically so this
works: without it, the cell's own padding would add on top of the width you
set instead of being absorbed into it, and a `width: 100` cell would render
wider than 100.

## Row states

`TableRow` reads plain `data-*` attributes for its state, forwarded like any
other prop rather than driven by a kit-specific prop. Your own logic sets
the attribute; the kit only paints it.

A row is flat: transparent at rest, packed against its neighbours, with a
single full-bleed 1px `--border` rule under it (drawn by its cells, see
"Sticky header") and no corner radius, ring, or fill of its own. Every state below is expressed as a full-bleed tint on
that shape — the drawn state language of the Studio Data Table:

- `data-state="selected"` — a `--selection-subtle` tint, for a row the
  user has selected (e.g. via a leading checkbox column).
- `data-state="stale"` — a `--warning-soft` tint, for a row whose data
  needs attention (out-of-date sync, pending action).
- `data-state="restricted"` — a `--danger-soft` tint, for a row the
  viewer lacks access to.
- Hover, and any row containing a descendant that is *currently*
  `aria-expanded="true"` (e.g. a row-level disclosure toggle, only while
  open — a collapsed toggle does not match) — a `--card-hover` tint, the
  kit's hover step for a raised surface. It differs from both backdrops a
  table meets (`--surface` inside a card, `--background` bare on the page) in
  both themes; `--muted` would not, since the theme draws it equal to
  `--background` in light and to every surface in dark. A `data-state` tint
  outranks hover, so a selected row stays selected-colored under the
  pointer. The tint is the hook `--table-row-hover-fill`, read with
  `--card-hover` as its fallback and declared nowhere by the kit: set it on the
  table (through `className`) or on an ancestor to change the tint, or to
  `transparent` to turn it off while something else shows the user where they
  are, as a drag over the rows does. A pinned cell follows it, as it follows
  every fill a row has.

```css
.reordering { --table-row-hover-fill: transparent; }
```

Because rows carry no fill at rest, the surface behind the table shows
through them — put a `Table` on a `Card`, on `DataTable`'s own card, or on
the page, and it takes that surface without any per-row override.

The rule under the last row of the table is dropped: below it sits either
the container's own bottom border or a footer bar's top border, and a
second line there would double it. A `<tfoot>` after the body still gets
its separator, since the body is then no longer the last section.

## Sticky header

`stickyHeader` pins the header cells to the top of the scroll wrapper, so the
rows scroll beneath them on an opaque `--card` fill. It needs a bounded
wrapper height to have anything to scroll within (`containerClassName` or
`containerStyle`, as above). It is independent of `variant`: it brings none
of the collection view's fixed layout, minimum width or row height, only the
pinning, and works with `density` too.

It is built for ONE header row: every header cell takes `top: 0`, so a
second `TableRow` of `TableHead` cells would slide under the first rather than
stack beneath it.

In the default variant only the cells of `TableHeader` pin. A `TableHead` in a
body row (a row header, `scope="row"`) looks the same but scrolls away with its
row: pinned, it would sit over the column header. The collection variant is not
covered by this: its own rule still pins every `TableHead`, body-row headings
included, so avoid a `TableHead` in a body row under `variant="collection"` (a
known gap).

To change the fill, set `--table-header-fill` on the table (through
`className`) or on an ancestor. The kit reads it with `--card` as the
fallback and declares it nowhere itself, so a plain class is enough: no
selector has to outrank the kit's. It applies to `stickyHeader`; the
`collection` variant keeps its own header fill, also when both are set, so the
hook does not reach it.

```css
.invoices { --table-header-fill: var(--surface-elevated); }
```

It also switches the table from collapsed to separated borders (with no
spacing). In the collapsed model a border belongs to the table's grid, not
to the cell, so the rule under a pinned header would stay behind and scroll
away with the rows; in the separated model it travels with the cell. That is
why the 1px rule between rows is drawn under each header and body cell
rather than by the row: a row's own border is ignored once the borders are
separated, while under the collapsed model the cell rules merge into the
same single line a row border drew. The look is unchanged either way. A
border you put on a `TableRow` yourself is not the kit's rule, and is
ignored by a `stickyHeader` table.

## Pinned columns

`pinned` on `TableHead` and `TableCell` keeps a column in view while a table
wider than its wrapper scrolls sideways: the cell sticks to an inline edge and
the other columns slide under it.

Table makes the cell sticky and lifts it above the cells beneath, and leaves the
one thing it cannot know to you: the offset. A column pins at the sum of the
widths pinned before it, so set `insetInlineStart` (or `insetInlineEnd` for the
trailing edge) in `style`. Without one the cell sticks to no edge and scrolls
away with its row. Pin the heading and every body cell of the column.

```tsx
<TableHead pinned style={{ insetInlineStart: 0 }}>Name</TableHead>
<TableCell pinned style={{ insetInlineStart: 0 }}>Ada Lovelace</TableCell>
```

A pinned cell is opaque, or the cells scrolling under it would show through the
row's transparent fill. It is filled with the row's own fill, painted over an
opaque base, so it follows hover (and the open-disclosure hold), `data-state`
and every other state a row has, with nothing to repeat per state. At rest the
cell shows the base: `--card`, which is the surface of `DataTable`'s card and of
a `Card`. A table that sits on the page, on `--background`, sets the hook
`--table-pinned-fill` on the table (through `className`) or on an ancestor. The
kit reads it with `--card` as the fallback and declares it nowhere itself:

```css
.invoices { --table-pinned-fill: var(--background); }
```

The row's fill reaches a pinned cell as a gradient, which does not transition, so
on hover or selection a pinned cell changes at once while the rest of the row
fades over 150 ms. In the collection view a focused row's inset ring is drawn on
its pinned cells too, since their fill would cover it.

In a sticky header or the collection view a pinned heading is lifted one step
above the other headings, which sit at `z-index: 2`, and keeps the header's own
fill (`--table-header-fill`, `--card` in the collection view), which is opaque
already. In a plain header a pinned heading stacks above the resize handle of the
column after it, so a `resizable` neighbour's handle does not cover it or take its
pointer.

Resizing and pinning do not talk to each other. Table has no resize callback, so
resizing a pinned column does not move the offsets of the pinned columns after it:
those offsets are yours, and a table that lets a pinned column be resized has to
read the new width and set them again.

## Props (kit level)

`Table`:

| Prop | Type | Default |
|------|------|---------|
| `label` | `string` - names the focusable scroll wrapper with `role="region"` + `aria-label` (see above) | - |
| `density` | `'default'` \| `'compact'` - tightens cell padding for operational views; purely cell metrics, not a data-table feature | `'default'` |
| `variant` | `'default'` \| `'collection'` - collection is the fixed-layout view with a sticky 40 px header and 64 px rows | `'default'` |
| `containerClassName` | `string` - className for the scroll wrapper; give it a `max-height` to scroll the rows under a sticky header | - |
| `containerStyle` | `CSSProperties` - inline style for the same wrapper, e.g. `{ maxHeight: 320 }` | - |
| `containerRef` | `Ref<HTMLDivElement>` - ref to the scroll wrapper, not the `<table>` (`ref` still lands on the table) | - |
| `dir` | `'ltr'` \| `'rtl'` \| `'auto'` - lands on the `<table>`; an `ltr` or `rtl` also lands on the scroll wrapper, unless `containerStyle` or `style` has a non-empty `direction` (see the scroll wrapper paragraph under resizing below) | - |
| `stickyHeader` | `boolean` - pins the `TableHeader` cells (in the default variant; the collection variant pins every `TableHead`) to the top of the scroll wrapper on an opaque fill; needs a bounded wrapper height, and is independent of `variant` | `false` |

`TableHead`:

| Prop | Type | Default |
|------|------|---------|
| `pinned` | `boolean` - sticks the heading to an inline edge, above the cells scrolling under it; the offset is yours, in `style` (see "Pinned columns") | `false` |
| `resizable` | `boolean` - draggable and keyboard-resizable trailing edge | `false` |
| `resizeMinWidth` | `number` - px floor for this column, overriding the 72 / 32 defaults | - |

`TableCell`:

| Prop | Type | Default |
|------|------|---------|
| `pinned` | `boolean` - sticks the cell to an inline edge on the row's fill over an opaque base; the offset is yours, in `style` (see "Pinned columns") | `false` |

The two axes on `Table` are orthogonal: `collection` sets the layout, the
header and the row height, and `density` still tightens the cells inside
it.

A resizable column trades width with the next visible column, so the table's
own width never changes as an inner boundary moves; the first resize freezes
every visible column at the width it currently renders, unrounded and in CSS
pixels, so a press with no move leaves the columns where they are under an
ancestor's `zoom` or transform too, switches the table to a fixed
layout and pins the table's width to the sum of those columns. The last
visible column has no neighbour, so dragging it changes the table's width
instead:
the table can end up narrower than its container, or wider (the wrapper
then scrolls). It still stops at the table's own `min-width` (the collection
view's 960 px), so the column renders at the width the resize wrote. A
column whose heading is `display: none` is left alone: a resize neither
writes nor counts its width, and while one is hidden each resize writes the
widths the visible columns render at. That holds in a table whose own style
sets `tableLayout: fixed` too. A resize there writes only the columns it
moves and counts a heading with no inline width as zero, until a resize made
while a column is hidden; from then on the table is treated as one the kit
froze. Until then the table shrinks to the written widths only where the
other headings have no width of their own: a column with a class width keeps
rendering at it. A column hidden at the first resize
and shown after it keeps a `px` or `rem` width, inline or from a class, and
the next resize writes that width in `px`. With no width of its own or a `%`
one it comes back at no width while the other columns fill the table, and a
resize counts an inline `%` as that many pixels, so a press with no move can
widen the table by that number when another shown column starts a new freeze:
give a column you hide and show a `px` or `rem` width. A column shown after a
resize that ran while it was hidden adds its width to the table's, which can
make the table wider than its wrapper; a column hidden after a
resize comes back at the width that resize wrote. The stylesheet places
the last heading's handle inside its cell, hidden or not: with that heading
hidden, the handle of the last visible one straddles the table's edge, so in
a table that fills its wrapper its outer half is clipped and the wrapper
scrolls by 4 px. The
handle announces `aria-valuenow`, `aria-valuemin` and `aria-valuemax` in
the nearest whole CSS pixels, and the column itself can sit at a
fractional width. Where the wrapper is scrolled to its end and a resize
narrows the table, the browser clamps the scroll position, so the other
columns move and the grabbed edge does not stay under the pointer; this
holds for any
wrapper the table overflows, in a left-to-right and in a right-to-left
table. The handle is an 8 px grab area straddling the trailing edge, drawn
as a 1 px `--border` hairline that thickens to 2 px `--primary` while
hovered, focused or dragged. It is focusable, carries `role="separator"`,
and its accessible name reports the column's current width live, rounded
to a whole CSS pixel;
arrow keys move the boundary 12 CSS px per press. Under an ancestor's `zoom`
or transform scale a drag follows the pointer: its path is divided by the
scale the table renders at, read once at the press, and the column still
moves by whole CSS pixels, which can leave the edge half of one away from
the pointer. A drag under a rotated or skewed ancestor is not supported: the
edge does not follow the pointer there. A resize clamps each of the
two columns at the smaller of its floor (72 px with text, 32 px without,
or the column's own `resizeMinWidth` under its own handle) and its width
when the operation starts, fixed at the press for a drag and taken afresh
at each arrow key: a column already below its floor can grow but is not
narrowed further, and the table's `min-width` stop still applies. While a
drag lasts, `aria-valuemin` is the floor fixed at its press. A resize
writes the widths of the headings: a table whose columns are sized by
`col` elements is not supported, and its columns do not follow the handle.

The supported contract for direction is narrow. The table's direction is
set by `dir` on `Table` or an ancestor, or by the props of `Table`: `dir`,
`style.direction` and `containerStyle.direction`; the input is one pointer
or the keyboard. Everything else this page says about direction (a
direction from a class or a stylesheet rule, a change by script, a change
during a drag, server markup before hydration, a heading's own CSS
`direction`) describes what happens, with no guarantee.

The trailing edge is the table's: the boundary a resize moves is the one
with the next visible column, which the table's direction puts on the column's
right in a left-to-right table and on its left in a right-to-left one, and
the handle sits there whatever the `dir` of a heading, a row or a row group
of its own. Direction is given with `dir`, on the table or an ancestor and
on a row group, a row or a heading, for `Table` and for a `<table>` it did
not render. In a table whose CSS direction agrees with its `dir` markup, a
heading turned by a CSS `direction` of its own against its `dir` markup
has its handle on its own computed inline end: the edge a resize does not
move while that direction is against the table's, and the table's trailing
edge while it is the table's; the arrow keys and the drag still follow the
table's direction. In a table turned by a CSS `direction` against its own
`dir` markup such a handle sits on the table's trailing edge when the
heading's `dir` agrees with the table's `dir` markup, and on its own
computed inline end, the edge a resize does not move, when the heading's
`dir` is against it. The stylesheet places the handle from the `dir` markup
through `:dir()`, so it follows a change of `dir` at once. The handle's
insets and size belong to the kit; a consumer's rule on the handle is not
supported. Where a CSS `direction` turns the table against
its `dir` markup, its own or the surrounding one, a heading that takes its
direction from the table keeps to the table's trailing edge from the
stylesheet alone. For a heading with a `dir` of its own, on itself, its row
or its row group, or a CSS `direction` of its own, the handle reads the
table's computed direction after each of its renders, at a press, at each
pointer move of a drag on it and at each arrow key, and only while the table's computed direction differs
from its `dir` markup it carries `data-fx-table-direction-mismatch="true"`,
so it keeps to the table's trailing edge there as well (except a heading
whose `dir` is against the table's markup and which its own CSS
`direction` turns back, as above), in `Table` and in a `<table>` it did not
render alike. The stylesheet matches that one value,
and the handle removes only the value it set, so a value other code writes
there stays and changes nothing. In a browser without `:dir()` the handle
matches no `:dir()` selector and sets no attribute: it takes its sign from
the table's computed direction and sits on the heading's own inline end.
Server markup carries no such attribute, so before hydration such a handle
in a table whose CSS direction is against its `dir` markup shows the side
the markup gives, and takes the table's trailing edge once its handle runs
on the client. When a render of `Table` changes the table's direction
(its `dir` or `style.direction`) and React reuses the header with no
render of the handle, the handle's side is not refreshed until its next
render, press or key: while one of the side rules still matches the handle,
it keeps its old side, and where none does, the base rule puts it on the
heading's own inline end, so it can sit on the edge a resize does not move.
In a
right-to-left table ArrowLeft and a leftward drag widen the column and ArrowRight and a
rightward drag narrow it; in a left-to-right table ArrowRight and a
rightward drag widen it. Each arrow key and each pointer move of a drag
reads the table's computed direction then, and a move puts the boundary
where that direction takes the pointer's travel since the press. A change of the table's direction during an active drag moves the
boundary to the position the new direction gives for the press: a drag
from x 200 to x 240 in a left-to-right table of 200 px columns (240/160),
the table turned right to left and a 1 px move to x 239 give 161/239. A
drag ends once, on the first of a pointerup or pointercancel of its
own pointer that the handle receives (it holds that pointer's
capture for them), the loss of that capture, a move of that pointer
with no button down, or a new primary press on the handle; that
move's position is not applied, and every ending keeps the last width
applied. An ending event of another pointer leaves the drag on.
A drag locks body's inline `cursor` and `user-select`. When the last
active column drag ends, including through header unmounting, each of
body's inline `cursor` and `user-select` declarations is restored to its
value and priority saved before the first active drag only if its
current serialized value and priority still match those written by the
drag lock; otherwise that declaration is left unchanged.

A table with a resizable heading whose `dir` markup is opposite to its
container's (a native `<table>` with a `dir` of its own) takes an `auto`
inline-end margin, mapped on its own direction, so once it is narrower
than its container it sits at its own inline start and a resize of the
last column moves that column's trailing edge (except while a wider
table's wrapper is scrolled to its end, where the browser's scroll clamp
moves the other columns). A native `<table>` shrinks to its content, so
such a table usually sits at its own start from the first paint, before
any resize; in a flex container the margin takes the free space on the
table's end side. A table whose container has its `dir` takes no margin,
and a native `<table>` turned by a CSS `direction` alone keeps the
container's anchoring. The margin rule needs `:has()` and `:dir()`; an
engine without them keeps the container's anchoring. The margin has no
specificity: where the consumer gives the table a margin outside cascade
layers, the consumer's margin applies, and the handle reads none of them.
The margin rule lies outside cascade layers and sets only the table's
inline-end margin: a declaration of the consumer's for that margin inside a
cascade layer does not apply, whatever its specificity, while a margin the
consumer gives the table's other side applies, inside a layer or not.

The scroll wrapper gets its `dir` from the props alone: none where
`containerStyle` has a `direction` (any value), which is the consumer's
direction for the wrapper; else, where the table's `style` has a
`direction`, its `ltr` or `rtl`, and none for another value; else the `ltr`
or `rtl` of the `dir` of `Table`, in any case, and none for `dir="auto"`.
An empty `direction`, which React does not write, counts as not given. It is
a `dir` attribute, so a table with no `dir` of its own takes its `:dir()`
from the wrapper, and an ancestor with `dir="auto"` does not read the
wrapper's text when it resolves its own direction. A `dir="auto"` table
that resolves against the direction around it and is wider than the
wrapper is anchored and scrolled from the wrapper's side; give it `ltr` or
`rtl` to turn both. A `direction` set on the wrapper by `containerStyle` or
a class decides its scrolling but not its `:dir()`, so the wrapper's inline
scroll fade and the margin above key on the `dir` around it. The wrapper's
`dir` is part of the rendered markup, the server markup included, and the
kit writes no other direction on the wrapper or the table. So a `Table`
whose computed direction agrees with its wrapper's, with no consumer margin
overriding it, and which is wider than the wrapper overflows toward its own end and opens
scrolled to its start; with a non-empty `direction` in `containerStyle` the wrapper
scrolls in that direction, so a wider table opens at the wrapper's start; in a right-to-left
wrapper `scrollLeft` is 0 at the start and negative toward the end, the
vertical scrollbar may show on the left, and an inline scroll fade on the
wrapper follows the wrapper's `dir`. A `Table` whose `dir` is against the
`dir` around its wrapper takes the margin above, whatever `direction`
`containerStyle` gives the wrapper; one whose `dir` matches that `dir`
while `containerStyle` turns the wrapper the other way sits at the
wrapper's start, its end.

A `Table` whose direction comes from a class or a stylesheet rule, not from
its props, keeps its scroll wrapper in the direction its props give, or the
surrounding one, so a table wider than the wrapper is anchored and scrolled
from the wrapper's side; give the table `dir` to turn both. Such a table
sits at the wrapper's start, which is the table's end: a resize of its last
column keeps the handle's edge in place and moves the other columns, and
the kit's margin above does not apply. In a table whose CSS direction is
against its `dir` markup (a class, or a `dir` against the `direction` in
its `style`, where the wrapper follows the style and the table's `:dir()`
its `dir`), in an engine with `:dir()` every handle sits on the table's
trailing edge once it runs on the client, except that of a heading whose
`dir` is against the table's `dir` markup and which a CSS `direction` of
its own turns back, as the paragraph on resizing above says, and the arrow keys and
the drag follow the table's computed direction.

In the collection view a row carrying `data-pending` fills with `--muted`
and shows a progress cursor, and a row the caller makes focusable (a
`tabIndex`) takes a pointer cursor and a focus ring.

Every other prop is the matching native element's own (`ComponentProps<'table'>`,
`<'thead'>`, `<'tbody'>`, `<'tfoot'>`, `<'tr'>`, `<'th'>`, `<'td'>`,
`<'caption'>`), plus `className`, merged after the kit class on every
part.

## Examples

```tsx
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@gears-frontx/ui-kit';

<Table>
  <TableCaption>A list of recent invoices.</TableCaption>
  <TableHeader>
    <TableRow>
      <TableHead>Invoice</TableHead>
      <TableHead>Status</TableHead>
      <TableHead>Amount</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell>INV001</TableCell>
      <TableCell>Paid</TableCell>
      <TableCell>$250.00</TableCell>
    </TableRow>
    <TableRow data-state="selected">
      <TableCell>INV002</TableCell>
      <TableCell>Pending</TableCell>
      <TableCell>$150.00</TableCell>
    </TableRow>
  </TableBody>
  <TableFooter>
    <TableRow>
      <TableCell>Total</TableCell>
      <TableCell />
      <TableCell>$400.00</TableCell>
    </TableRow>
  </TableFooter>
</Table>;
```

Sized columns, via `style`/`className` width on `TableHead`/`TableCell`
(see "Column widths" above for why `box-sizing: border-box` makes this
render at the width you set):

```tsx
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gears-frontx/ui-kit';

<Table>
  <TableHeader>
    <TableRow>
      <TableHead style={{ width: 100 }}>Invoice</TableHead>
      <TableHead>Status</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell style={{ width: 100 }}>INV001</TableCell>
      <TableCell>Paid</TableCell>
    </TableRow>
  </TableBody>
</Table>;
```

A vertical scroll region on `Table`'s own wrapper, with the collection
view's header staying in place over the rows (see "The scroll wrapper"
above):

```tsx
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gears-frontx/ui-kit';

<Table variant="collection" containerStyle={{ maxHeight: '20rem' }}>
  <TableHeader>
    <TableRow>
      <TableHead>Name</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell>Row 1</TableCell>
    </TableRow>
  </TableBody>
</Table>;
```

A pinned header that works without the collection view, with the scroll
wrapper reachable through a ref:

```tsx
import { useRef } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gears-frontx/ui-kit';

function Invoices({ rows }: { rows: string[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <button type="button" onClick={() => containerRef.current?.scrollTo({ top: 0 })}>
        Back to top
      </button>
      <Table stickyHeader containerRef={containerRef} containerStyle={{ maxHeight: '20rem' }}>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((id) => (
            <TableRow key={id}>
              <TableCell>{id}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
```

A row with a leading checkbox column, sized flush against the cell edge by
the source's own `:has([role=checkbox])` rule (built into `.tableHead`/
`.tableCell`, no extra class needed):

```tsx
import { Checkbox, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gears-frontx/ui-kit';

<Table>
  <TableHeader>
    <TableRow>
      <TableHead>
        <Checkbox aria-label="Select all" />
      </TableHead>
      <TableHead>Name</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell>
        <Checkbox aria-label="Select row" />
      </TableCell>
      <TableCell>Acme Inc.</TableCell>
    </TableRow>
  </TableBody>
</Table>;
```

## Anti-patterns

- Do not reach for `Table` for a single record's key/value pairs or a
  summary — that's `Card`, not a one-row table.
- Do not expect sorting, filtering, pagination, row selection state, or
  column definitions — none of that is here; this is markup only. Wire
  your own logic and drive `data-state`/`aria-*` attributes yourself.
- Do not assume the scroll wrapper's `tabIndex={0}` announces anything to
  screen readers on its own — it restores keyboard *operability* of the
  scroll, not a spoken label; the table inside still carries its own
  accessible name via `TableCaption` (or `aria-label`/`aria-labelledby` on
  `Table` itself) exactly as it would without the wrapper.
- Do not add `display: flex`/`display: grid` to a `TableRow`/`TableHead`/
  `TableCell` via `className` — that overrides the element's implicit
  table role in most browsers, turning it into an unlabeled box for
  assistive tech even though it still looks like a table row visually.
- Do not override `TableHead`/`TableCell`'s `box-sizing: border-box` back
  to `content-box` via `className` — that's what makes a `width` set on
  either one behave as documented in "Column widths" above; undoing it
  reopens the same padding-inflates-past-width bug the source relies on
  Tailwind's global preflight to avoid.
