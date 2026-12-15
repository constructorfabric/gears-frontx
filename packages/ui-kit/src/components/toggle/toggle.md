# Toggle

A two-state button that can be on or off. Wraps the Base UI Toggle
primitive: renders a `<button>`, state via `data-pressed`, standalone or as
an item inside `ToggleGroup`.

## When to use

- A single, independent on/off control that looks and behaves like a
  button — formatting actions (bold, italic), a "favorite" star, a view
  toggle.

## When not to use

- A labelled settings switch that applies immediately — use `switch`.
- A set of related, usually mutually-exclusive options — use `toggle-group`.

## Props (kit level)

| Prop | Type | Default |
|------|------|---------|
| `pressed` / `defaultPressed` | controlled / uncontrolled pressed state | `false` |
| `onPressedChange` | `(pressed: boolean, eventDetails) => void` | — |
| `variant` | `default` \| `outline` \| `steel` - `steel` is a hairline in `--border` over nothing, filling with `--muted` on hover and wearing the `--primary` fill with `--primary-foreground` type while pressed, as all three variants do | `default` |
| `size` | `default` \| `sm` \| `lg` | `default` |
| `iconOnly` | `boolean` - the toggle holds a glyph and nothing else: it squares up to its own size step (32 at `sm`) and draws the glyph at 18 | `false` |
| `value` | identifies this toggle inside a `ToggleGroup` | — |
| `className` | `string` — merged after variant/size classes | — |

Other props follow Base UI Toggle (`disabled`, `render`, ...).

## Known limits

- A pressed toggle paints the `--primary` pair. On a dark `--secondary`
  surface that fill is 2.77:1 against the surface, below the 3:1 a state
  indicator is held to elsewhere.
- In forced colours the pressed fill flattens to the mode's own pair, so a
  pressed toggle draws a 2px `Highlight` inset outline to stay
  distinguishable; while it also holds keyboard focus the focus ring is the
  only outline drawn.

## Examples

```tsx
import { Toggle } from '@gears-frontx/ui-kit';

// Standalone, uncontrolled
<Toggle aria-label="Bold" defaultPressed>
  <BoldIcon />
</Toggle>

// Controlled
<Toggle pressed={starred} onPressedChange={setStarred} aria-label="Favorite">
  <StarIcon />
</Toggle>

// Outline variant, large size
<Toggle variant="outline" size="lg" aria-label="Italic">
  <ItalicIcon />
</Toggle>

// Icon-only: square at its size step, glyph at 18
<Toggle iconOnly variant="outline" size="sm" aria-label="Grid view">
  <GridIcon />
</Toggle>
```

## Anti-patterns

- Do not render one without a visible label or `aria-label` — an icon-only
  toggle carries no accessible name otherwise.
- Do not reach for `Toggle` when the options are mutually exclusive or form
  a related set — `toggle-group` manages that shared state; wiring several
  independent `Toggle`s by hand duplicates what the group already does.
