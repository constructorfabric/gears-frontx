# Attachment

A file or image attachment card — a faithful port of [shadcn/ui's base
Attachment](https://ui.shadcn.com/docs/components/base/attachment). No
primitive to lean on — the upload state machine is hand-written, plain
data-attribute-driven CSS. Use it for files and images in chat composers,
message threads, and upload lists.

## Utility dependencies

Attachment uses two utility classes shipped in this package's global
stylesheet: `import '@gears-frontx/ui-kit/utilities.css';` once at the app
entry, alongside `theme.css`.

- **`shimmer`** — `AttachmentTitle` adds it automatically while the
  ancestor `Attachment`'s `state` is `'uploading'` or `'processing'`. This
  is read from React context, not a prop: unlike upstream's pure-CSS
  ancestor selector, attaching an unrelated *global* class conditionally
  needs JavaScript, so `Attachment` provides its `state` via context and
  `AttachmentTitle` consumes it internally — the consumer never re-passes
  `state` to `AttachmentTitle` itself, matching upstream's prop-free API
  exactly.
- **`scroll-fade-x`** and **`no-scrollbar`** — applied directly by
  `AttachmentGroup` to its own scroll track, for the edge fade and hidden
  scrollbar on its horizontally scrolling row.

Both utilities are inert if `utilities.css` isn't imported — import it
once alongside `theme.css` for these effects to render.

## When to use

- A file or image attachment in a chat composer, message thread, or upload
  list, with optional actions and upload state.

## When not to use

- The visible bubble/surface of a text message — use [`Bubble`](bubble.md).
- A generic card — use `Card` (no upload-state axis, no media/actions
  parts).

## Composition

```text
Attachment
├── AttachmentMedia
├── AttachmentContent
│   ├── AttachmentTitle
│   └── AttachmentDescription
├── AttachmentActions
│   └── AttachmentAction
└── AttachmentTrigger
```

```text
AttachmentGroup
├── Attachment
└── Attachment
```

## Variants

### Attachment

| `state`       | Description                                                         |
| ------------- | --------------------------------------------------------------------- |
| `idle`        | Not yet started — dashed border, awaiting a drop or selection.      |
| `uploading`   | In progress — `AttachmentTitle` shimmers.                           |
| `processing`  | Post-upload processing — `AttachmentTitle` shimmers.                |
| `error`       | Failed — destructive-tinted border, media, and description.         |
| `done`        | Complete (default) — the plain resting state.                       |

| `size`      | Description                                    |
| ----------- | ------------------------------------------------ |
| `default`   | The standard attachment size.                  |
| `sm`        | A smaller, denser attachment.                  |
| `xs`        | The smallest attachment, tighter radius/icons. |

| `orientation`  | Description                            |
| -------------- | ----------------------------------------- |
| `horizontal`   | Media beside the content (default).    |
| `vertical`     | Media above the content, image-card style. |

### AttachmentMedia

| `variant` | Description                              |
| --------- | ------------------------------------------- |
| `icon`    | Holds a decorative file-type icon (default). |
| `image`   | Holds an `<img>` preview.                  |

## Props

### Attachment

| Prop          | Type                                                          | Default        | Description                                       |
| ------------- | -------------------------------------------------------------- | -------------- | ---------------------------------------------------- |
| `state`       | `'idle' \| 'uploading' \| 'processing' \| 'error' \| 'done'`  | `'done'`       | The upload state. Drives styling and the shimmer. |
| `size`        | `'default' \| 'sm' \| 'xs'`                                   | `'default'`    | The attachment size.                              |
| `orientation` | `'horizontal' \| 'vertical'`                                  | `'horizontal'` | Lay the media beside or above the content.        |
| `className`   | `string`                                                       | -              | Merged after the variant classes.                 |

All other props are native `<div>` props and are forwarded as-is.

### AttachmentMedia

| Prop        | Type                | Default  | Description                          |
| ----------- | ------------------- | -------- | --------------------------------------- |
| `variant`   | `'icon' \| 'image'` | `'icon'` | Whether the media holds an icon or an `<img>`. |
| `className` | `string`            | -        | Merged after the variant class.      |

### AttachmentTitle / AttachmentDescription / AttachmentContent / AttachmentActions

Each accepts only `className` (merged after its base class) plus native
props for its element (`<span>` for Title/Description, `<div>` for
Content/Actions) — no `state` prop of their own; see "Utility
dependencies" above for how `AttachmentTitle` still reacts to the
ancestor's upload state.

### AttachmentAction

| Prop       | Type                                   | Default  | Description                             |
| ---------- | --------------------------------------- | -------- | ------------------------------------------ |
| `size`     | Kit `Button`'s `size` (`'default' \| 'sm' \| 'lg'`) | `'sm'`   | The button size — see the drift note below. |
| `icon`     | Kit `Button`'s `icon` slot (`ReactNode`) | -        | The leading glyph; the slot sizes it. With no children and no `end` the button also turns square (`data-icon-only`). Pass the glyph here, not as children. |
| `...props` | `ComponentProps<typeof Button>`        | -        | Props spread to the underlying kit `Button`. |

**Drift from upstream:** shadcn's `AttachmentAction` defaults to
`size="icon-xs"` - a dedicated micro icon-only step this kit's `Button`
does not have.
`size="sm"` is the smallest step available; passing the glyph through the
`icon` slot is what squares the button and sizes the glyph (Button sets
its `data-icon-only` attribute and sizes the svg for its `icon` prop
alone - a glyph passed as children renders as the label and the button
stays a wide pill), so the visual result is a slightly larger action
button (32px) than upstream's (24px), not a broken one.

### AttachmentTrigger

| Prop       | Type                              | Default | Description                                    |
| ---------- | ---------------------------------- | ------- | ------------------------------------------------- |
| `render`   | `ReactElement` - replaces the root `button` | -       | Render as a different element, such as a link. |
| `...props` | native `<button>` props            | -       | Forwarded as-is.                                |

### AttachmentGroup

| Prop    | Type     | Default | Description |
| ------- | -------- | ------- | ----------- |
| `label` | `string` | -       | Accessible name for the row: `role="group"` plus `aria-label`. Without it the group has no role. |

Plus `className` (merged after the layout class, alongside the
`scroll-fade-x`/`no-scrollbar` utility classes) and native `<div>` props.
While its content overflows, the group is a tab stop (`tabIndex={0}`); a
row that fits has none. A `tabIndex` you pass always wins.

`attachmentVariants`/`attachmentMediaVariants` (the underlying `cva`
recipes) are also exported.

## Examples

```tsx
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from '@gears-frontx/ui-kit';

<Attachment>
  <AttachmentMedia>
    <FileTextIcon />
  </AttachmentMedia>
  <AttachmentContent>
    <AttachmentTitle>sales-dashboard.pdf</AttachmentTitle>
    <AttachmentDescription>PDF · 2.4 MB</AttachmentDescription>
  </AttachmentContent>
  <AttachmentActions>
    <AttachmentAction icon={<XIcon />} aria-label="Remove sales-dashboard.pdf" />
  </AttachmentActions>
</Attachment>;
```

### Image

```tsx
<Attachment orientation="vertical">
  <AttachmentMedia variant="image">
    <img src="/preview.png" alt="" />
  </AttachmentMedia>
  <AttachmentContent>
    <AttachmentTitle>workspace.png</AttachmentTitle>
    <AttachmentDescription>PNG · 1.1 MB</AttachmentDescription>
  </AttachmentContent>
</Attachment>
```

### Upload states

```tsx
<Attachment state="uploading">
  <AttachmentMedia>
    <FileIcon />
  </AttachmentMedia>
  <AttachmentContent>
    <AttachmentTitle>large-export.csv</AttachmentTitle>
    <AttachmentDescription>Uploading…</AttachmentDescription>
  </AttachmentContent>
</Attachment>
```

### Group

```tsx
<AttachmentGroup label="Attached files">
  <Attachment size="sm">{/* … */}</Attachment>
  <Attachment size="sm">{/* … */}</Attachment>
</AttachmentGroup>
```

### Trigger

```tsx
<Dialog>
  <Attachment>
    {/* media, content, actions */}
    <DialogTrigger render={<AttachmentTrigger aria-label="Preview research-summary.pdf" />} />
  </Attachment>
  <DialogContent>{/* … */}</DialogContent>
</Dialog>
```

## Accessibility

`AttachmentAction` renders a `Button`, and `AttachmentTrigger` renders a
real `<button>` (or your element via `render`).

- **Label icon-only actions.** `AttachmentAction` is usually icon-only —
  give each one an `aria-label` describing the action and its target.
- **Label the trigger.** `AttachmentTrigger` covers the card with no text
  of its own — give it an `aria-label` for what activating it does. It
  sits behind the actions in the stacking order, so an `AttachmentAction`
  and the `AttachmentTrigger` never trap each other — both remain
  separately focusable and clickable. The trigger's keyboard focus draws
  the ring on the card inside its bounds (the full `--ring` at
  `--border-width-focus`, the 2px band inside the border edge, because the
  group clips what lies outside its cards; the band is drawn by the card's
  own overlay above the media as an inset outline at the negative focus
  offset on the card's border box and radius, so a card made of
  `AttachmentMedia` alone, whose picture has no padding under it, keeps
  the whole ring, and a card with content keeps the rendering the card's
  own outline gives that band), so
  a mouse press draws nothing
  and a focused `AttachmentAction` shows only its own Button ring, marking
  the control that actually has focus. In a vertical card the actions sit
  over the media, so a focused action's ring reads against a 2px
  `--background` band drawn into the ring's own offset gap instead of
  against the picture; in a horizontal card the actions sit inside the
  card's padding and the ring reads against the card surface as every
  Button's does. The indicator over the media is the pair of the ring and
  the band, not either alone. The pair's own contrast - the ring against
  the band - is 4.83:1 in the light theme and 3.38:1 in the dark theme,
  and the same number is what each half reads against media painted in the
  other half's colour: the band against media of the ring's colour (where
  the ring's own outer edge has no contrast, 1:1) and the ring against
  media of the band's colour. Over a mid-tone image neither reaches 3:1:
  at the grey where the ring and the band read the same, each reads about
  2.2:1 in the light theme (measured 2.2:1 for both) and about 1.8:1 in
  the dark theme (measured 1.84:1 for the ring, 1.83:1 for the band) - the
  square root of the pair's own contrast. One step lighter recovers the
  ring in the light theme (3.16:1) and one step darker the band there
  (3.11:1); in the dark theme neither recovers within a step (2.32:1 for
  the band, at best). Measured in Chrome 159 and
  WebKit 27.2, equal in both. In forced-colors mode the card's ring is
  drawn in the system Highlight by the same overlay, so it is whole on a
  media-only card there too.
- **Keyboard scrolling.** `AttachmentGroup` scrolls horizontally with a
  hidden scrollbar. While its attachments overflow the row, the group puts
  itself in the tab order, so a keyboard user can focus it and scroll with
  the arrow keys, also for a row of presentational attachments with no
  trigger or actions; the focus ring shows on keyboard focus, in forced
  colors too. A row that fits gets no tab stop, so the usual one or two
  composer attachments add none. Tabbing to a card whose snap position the
  row cannot hold puts the card partly outside the row (the browser's own
  focus scrolling moves the least that fits it, and the mandatory snap
  re-snaps to the previous card's start), so on keyboard focus the row
  takes such a card to its own snap position and the card, ring included,
  sits whole inside the row; a card already whole inside the row (its box,
  ring included, inside the scrollport reduced by the scroll padding) does
  not move the row, so tabbing across cards that are already in view does
  not drag their neighbours away. The last cards, whose snap position lies
  past the row's end, stop at the row's end and stay whole. A card wider
  than the snapport (such as a horizontal card, at least `10rem` wide, in a
  narrower row) cannot sit whole, so the row follows the focused control
  instead: a control already inside the snapport does not move the row, and
  one partly outside moves it by the least distance that brings the control
  inside while the card still covers the whole snapport, a position the
  mandatory snap keeps, as far as the row can scroll; a control wider than
  the snapport, such as the trigger that covers the whole card, puts the
  card's start, counted in the row's direction, on the snapport's, also for
  a card with a `dir` of its own. A scroll padding the computed style gives in px or as a percentage of the
  scrollport's width is used; a computed value that is neither, such as a
  `calc()` mixing a percentage with a length, which stays unresolved, counts
  as 0.
  The check and the scroll distance are read in layout pixels, the unit the scroll offset
  itself counts: a transformed ancestor paints scaled rectangles, so the
  card's box is read as an offset from the row's own and divided by the
  scale the row's two sizes yield, and an unscaled row reads a factor of 1.
  When either size reads zero (a row with nothing rendered, or one under a
  `scaleX(0)` ancestor, which keeps its layout scrollport) the coordinate
  conversion is unavailable, and the row scrolls nothing. The row scrolls on
  a focus the browser shows as `:focus-visible`: an ordinary pointer focus
  is not one and scrolls nothing, and a browser set to show a focus ring on
  every focus scrolls the row on a pointer focus too. The jump is instant under
  `prefers-reduced-motion: reduce`, even when the group declares
  `scroll-behavior: smooth`; without that preference it follows the
  group's own computed scroll-behavior. Overflow is re-measured as the row
  or its
  attachments resize and as attachments come or go; a focused row keeps its
  stop until it loses focus. Pass `label` so the
  focused row announces what it holds (`role="group"`, not a landmark, so
  a thread with many rows does not flood landmark navigation). The row's
  edge fade eats its inline edges, and a focused edge card lies under the
  faded band, so the row drops its fade while anything inside has keyboard
  focus and the card's inset ring shows whole at the row's edges.
  Cards must be direct DOM children of the group to receive its `flex: none`, `scroll-snap-align: start` and keyboard focus scrolling; an unstyled intervening wrapper can shrink and make its card narrower, the wrapped card receives no snap alignment from the group, and focusing it triggers no kit scroll, although the browser's own focus scrolling can still move the row.
- **Meaning beyond color.** The `error` state uses a destructive color —
  keep the failure reason in `AttachmentDescription` so the state is not
  conveyed by color alone.

## Anti-patterns

- Do not rely on `error` styling alone to communicate failure — pair it
  with text in `AttachmentDescription`.
- Do not nest another full `Attachment` inside `AttachmentActions` — that
  slot is for action buttons, not attachments.
- Do not forget `utilities.css` — without it, `AttachmentTitle`'s shimmer
  and `AttachmentGroup`'s edge fade/hidden scrollbar silently do nothing.
