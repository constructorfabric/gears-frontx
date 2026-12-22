# Sidebar

A composable application-shell sidebar: an expand/collapse state machine
(`SidebarProvider` + `useSidebar`) plus ~20 layout parts composed under it.
Persists its desktop open state in a cookie, toggles on Cmd/Ctrl+B, and
switches to a slide-in `Sheet` on mobile automatically (the sheet closes
when the viewport leaves the mobile range). Built entirely from
other kit parts — `Sheet`, `Button`, `Input`, `Separator`, `Skeleton`,
`Tooltip` — plus an internal `useIsMobile` hook (not exported; if a
consumer needs the same breakpoint elsewhere, write their own).

## When to use

- A persistent app-shell navigation panel: sections, nav links, a search
  field, a user menu in the footer — the layout shadcn's own dashboard
  blocks are built around.

## When not to use

- A transient, dismiss-on-action panel (filters, a form, item details) —
  use `Sheet` or `Drawer` directly; Sidebar's whole design is a
  persistent, cookie-remembered part of the shell, not a one-off overlay.
- A dropdown-style nav menu — use `NavigationMenu` or `DropdownMenu`.

## Setup

Wrap the whole shell in `SidebarProvider`, with `Sidebar` and
`SidebarInset` as siblings inside it — NOT `Sidebar` wrapping
`SidebarInset`:

```tsx
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@gears-frontx/ui-kit';

function AppShell() {
  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader>Acme Inc</SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive>
                    <HomeIcon />
                    <span>Home</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>v1.0</SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <SidebarTrigger />
        {/* page content */}
      </SidebarInset>
    </SidebarProvider>
  );
}
```

`SidebarMenuButton`/`SidebarMenuSubButton` expect children shaped as
`<Icon /><span>Label</span>` — the trailing `<span>` is what truncates
with an ellipsis. An icon-only button (no label span) works too; a bare
text node does not truncate.

Collapsed to the icon rail the row becomes a 32px square with room for
exactly one 16px icon, so **every child after the first is hidden**. That
covers the richer shape upstream uses for header/footer rows — leading
mark, a text block, a trailing chevron — not just `<Icon /><span>`. Two
consequences worth knowing:

- Put the icon **first**. A row whose first child is the label keeps the
  label in the rail and drops the icon.
- Do not set `display` in an **inline style** on a direct child of
  `SidebarMenuButton`. Inline styles outrank the rule that hides it, so
  the child stays in the 32px square and pushes the icon out of the box.
  Style a nested wrapper instead, or use a class.

### Layout: the panel is `position: fixed`

The desktop panel is fixed (upstream's own choice) so it stays pinned
while `SidebarInset` scrolls the page. That resolves against the
**viewport**, so a Sidebar placed inside a bounded box — a preview frame,
a split pane, a dashboard card — escapes that box unless an ancestor
establishes a containing block for fixed descendants:

```tsx
<div style={{ contain: 'layout paint', height: '30rem' }}>
  <SidebarProvider style={{ minHeight: '100%' }}>…</SidebarProvider>
</div>
```

`transform` or `filter` on the ancestor work equally well. Nothing is
needed for the normal case, where the shell IS the page.

## Props

### SidebarProvider

| Prop | Type | Default |
|------|------|---------|
| `defaultOpen` | `boolean` - starting state for the first render (the server-read cookie's answer is handed down here) | persisted cookie, else `true` |
| `open` | `boolean` — controlled desktop open state | — |
| `onOpenChange` | `(open: boolean) => void` | — |
| `contained` | `boolean` - lay the sidebar out inside a bounded container instead of against the viewport (see "Inside a container"); implies `isolated` | `false` |
| `isolated` | `boolean` - cut the provider off from the shared cookie and the Cmd/Ctrl+B shortcut; layout untouched | `false` |

Omit `defaultOpen` and the provider restores whatever was last persisted
(`sidebar_state`, 7 days). Pass it and it decides the first render, cookie
ignored - but the provider keeps writing the cookie and keeps answering
Cmd/Ctrl+B, because the server-read model in "Not reproduced from
upstream" depends
on exactly that: an app that reads the cookie on the server and hands it
down as `defaultOpen` needs its toggles written back for the next visit,
and the shell needs its shortcut. A second provider on a page that must
not move with the first is `isolated` instead - the cookie is a single
key for the whole document, and an isolated provider neither reads nor
writes it and does not answer the shortcut.

| Prop | Reads the cookie | Writes the cookie | Answers Cmd/Ctrl+B | Changes layout |
|------|------------------|-------------------|--------------------|----------------|
| none | yes | yes | yes | - |
| `defaultOpen` | no | yes | yes | - |
| `isolated` | no | no | no | - |
| `contained` | no | no | no | yes |

`SidebarProvider` also wraps its subtree in a `TooltipProvider` with
`delay={0}` (upstream does the same). Collapsed to the icon rail the
tooltip IS the row's only label, so a hover delay would leave the nav
unreadable for its duration. Nesting inside your own `TooltipProvider` is
fine — Base UI scopes them.

### Sidebar

| Prop | Type | Default |
|------|------|---------|
| `side` | `left` \| `right` | `left` |
| `variant` | `sidebar` \| `floating` \| `inset` | `sidebar` |
| `collapsible` | `offcanvas` \| `icon` \| `none` | `offcanvas` |

`variant="inset"` also affects `SidebarInset`'s own rendering (it grows a
margin/radius/shadow to read as a floating card) — see `useSidebar`'s
`state` for driving conditional UI elsewhere in the shell.

### SidebarTrigger

| Prop | Type | Default |
|------|------|---------|
| `label` | `string` — accessible name for the icon-only button | `'Toggle Sidebar'` |

All other props are `Button` props (this IS a `Button`, `variant="ghost"
size="sm"`, with a fixed icon slot).

The trigger reports the state of the element it controls and names it, and both
generated attributes come from the provider's panel registrations.
`aria-controls` names the published `panelId` (see `useSidebar().panelId`), so
it is set only while exactly one Sidebar is registered and the element that
carries its panel id is mounted, and the reference clears when that element
unmounts. Which element that is depends on the mode in use. The desktop panel
in every collapsible mode and the `collapsible="none"` panel on every viewport
are not popups: such a panel is mounted for as long as its Sidebar is, so the
trigger of a lone one references it for that whole time. Only the mobile sheet
has a popup, and the reference names it while it is mounted: the attribute is
absent for a closed sheet once its exit transition has taken the popup off the
document (during the transition it keeps naming the popup), and for an open
sheet whose portal has no target to mount the popup into. With more than one
Sidebar under the provider their panels can all be mounted, and the trigger
names none of them (see "Two Sidebars under one provider" below). The presence
the registration reads is the panel element's mount and unmount, so a portal
host removed from the document while the sheet stays mounted keeps the
trigger's reference and state. `aria-expanded` is present
unless the
single registered panel cannot collapse: a `collapsible="none"` panel takes no
part in the open state (the click moves nothing there), so the attribute says
nothing rather than describing a state the click can never make true. Its value
is the mode's own: on a desktop viewport the provider's open state, on mobile
`true` only while the sheet is open and a collapsible Sidebar's popup is
mounted, `false` otherwise -- a closed sheet, an open sheet waiting for a
portal target, and the
frames in which a closing popup is still mounted all report `false`. The mobile
value reads the popup presence of every registration, so it holds with several
Sidebars under the provider too: one closed sheet beside an open one does not
report `false` for the provider. Markup produced without running effects (a server render
included) carries the attribute with the mode's value already, so the first
client render equals it and hydration reports no mismatch; the effects then
take it off a lone `collapsible="none"` panel. An explicit `aria-expanded`,
`aria-controls` or `id` prop wins over all of this.

### Two Sidebars under one provider

Nothing limits a provider to one `Sidebar`, and the ids stay per panel: each
`Sidebar` carries its own panel id in every mode - a consumer `id`, or that
Sidebar's own generated id - so a panel's id never depends on the other
Sidebars of the provider, and it never changes while its Sidebar stays mounted
and the supplied `id` stays the same; a changed `id` is a changed panel id, on
the panel and in the trigger's reference alike. Every mounted Sidebar
registers with the provider for as long as it is mounted -- the registration
carries the panel id, whether the panel can collapse, and whether the element
that carries the id is mounted -- and it is keyed on the
Sidebar's own generated id, so mounting or unmounting one Sidebar moves
neither another Sidebar's entry nor its id. The trigger's `aria-controls`
names a panel only while exactly one is registered and that panel's element is
mounted: with several Sidebars under one provider the trigger names
none of them, because one reference among several panels would name an
arbitrary one, and a consumer that needs a link to a specific panel passes
that panel's `id` to the `Sidebar` and its own `aria-controls` to the trigger.

### SidebarMenuButton

| Prop | Type | Default |
|------|------|---------|
| `variant` | `default` \| `outline` | `default` |
| `size` | `default` \| `sm` \| `lg` | `default` |
| `isActive` | `boolean` — accent fill, reflected as `data-active` | `false` |
| `tooltip` | `string \| TooltipContentProps` — see below | — |
| `render` | `ReactElement` — polymorphism, e.g. render as a link | — |

`tooltip` only ever shows while the sidebar is desktop-collapsed to its
icon rail (`useSidebar().state === 'collapsed'` and not mobile) — pass it
on every icon-only nav item so the label is still reachable when
collapsed; it is simply never mounted otherwise, expanded or on mobile,
where the label is already visible next to the icon.

### SidebarMenuSubButton

| Prop | Type | Default |
|------|------|---------|
| `size` | `sm` \| `md` | `md` |
| `isActive` | `boolean` | `false` |
| `render` | `ReactElement` | — |

### SidebarMenuAction

| Prop | Type | Default |
|------|------|---------|
| `showOnHover` | `boolean` — paint only on item hover/focus-within (or `aria-expanded`) instead of always-visible | `false` |

### SidebarMenuSkeleton

| Prop | Type | Default |
|------|------|---------|
| `showIcon` | `boolean` | `false` |

Every other exported part (`SidebarContent`, `SidebarGroup`,
`SidebarGroupContent`, `SidebarGroupAction`, `SidebarGroupLabel`,
`SidebarHeader`, `SidebarFooter`, `SidebarInput`, `SidebarInset`,
`SidebarMenu`, `SidebarMenuItem`, `SidebarMenuBadge`, `SidebarMenuSub`,
`SidebarMenuSubItem`, `SidebarRail`, `SidebarSeparator`) takes only its
native element's own props plus `className`; `SidebarGroupLabel` and
`SidebarGroupAction` additionally take `render` for polymorphism (same
`useRender`/`mergeProps` idiom as `Badge`).

## `useSidebar()`

```ts
const { state, open, setOpen, openMobile, setOpenMobile, isMobile, toggleSidebar, panelId } = useSidebar();
```

`state` is `'expanded' | 'collapsed'`, derived from `open`. `panelId` is
`string | undefined`: the id of the panel element the provider's single
registered Sidebar renders, while that element is mounted, and `undefined`
while the provider holds no Sidebar or more than one, and while the panel
element is not mounted (a closed mobile sheet mounts no popup once its exit
transition has ended, and a sheet whose portal has no target mounts none
either). The id is
the id of the element that carries that Sidebar's panel in the mode in use:
the desktop panel (a `collapsible="none"` panel included), or the mobile
sheet's popup while it is mounted. A consumer's own `id` on the `Sidebar` is
that Sidebar's panel id, so a trigger or a custom control that reads
`panelId` points at the element the consumer rendered. `panelId` is
`undefined` unless exactly one Sidebar is registered and its element is
mounted, so a custom control that uses it reads `undefined` as no reference,
the same rule `SidebarTrigger` applies to `aria-controls`, and handles
nothing more. The rest of the
registration - whether the panel can collapse, and whether its element is
mounted - stays internal to the kit, and `useSidebar()` does not publish
it: `state`, `openMobile` and `isMobile` alone are not the trigger's report.
A custom trigger that must match the built-in one attribute for attribute
reads the collapse mode from the `Sidebar` it controls (a `collapsible="none"`
panel takes no part in the open state, and the trigger omits the attribute
for it), and its mobile `openMobile` value is not the popup's presence: an
open sheet waiting for a portal target keeps `openMobile` `true` with no
popup mounted, and a closing sheet's popup stays mounted after `openMobile`
has turned `false`. A ref the consumer puts on that `Sidebar` hands it the element the
mode in use carries - the desktop panel, or the sheet's popup while it is
mounted - which is the element whose presence the built-in report reads. A
callback ref that returns a cleanup has that cleanup run when the element
unmounts or the ref changes. When the element unmounts, the built-in report
stops counting it at the same moment. When only the ref changes while the
panel stays mounted, the replacing ref takes the element in the same commit,
so the report keeps counting it and the trigger keeps naming the panel.
Throws outside
a `SidebarProvider` — there is no sensible default a bare consumer of the
hook could fall back to.

## Custom width

Override `--sidebar-width` / `--sidebar-width-icon` via `style` on
`SidebarProvider` — every desktop/mobile size below reads from these two,
inherited down to `Sidebar`/`SidebarInset` the same way `Card` shares
`--card-spacing` with its own parts:

```tsx
<SidebarProvider style={{ '--sidebar-width': '20rem' }}>
```

## Inside a container

A sidebar that belongs to a panel or a page section (a file list beside a
viewer, a settings section) rather than to the app shell: pass
`contained` to `SidebarProvider`, use `collapsible="none"` on `Sidebar`,
and render `SidebarInset` as a `div` so the page keeps its own main. The
wrapper then fills its parent instead of the screen height, the sidebar
sticks to the top of the container with a `--sidebar-border` line toward
the content, the content scrolls inside the container, and on a narrow
screen the sidebar stacks above the content with its list capped at 190px
and scrolling. A contained provider keeps its own state: it reads and
writes no `sidebar_state` cookie and does not answer Cmd/Ctrl+B, so it
never moves with the page's app sidebar - `contained` implies `isolated`
(the layout difference stays keyed on `contained` alone). Set the width
through `--sidebar-width` as above (the drawn explorer uses `14rem`).

```tsx
<Card variant="panel">
  <SidebarProvider contained style={{ '--sidebar-width': '14rem' } as CSSProperties}>
    <Sidebar collapsible="none">
      <SidebarContent>{/* file list */}</SidebarContent>
    </Sidebar>
    <SidebarInset render={<div />}>{/* the file */}</SidebarInset>
  </SidebarProvider>
</Card>
```

## Not reproduced from upstream

Row geometry is upstream's, not invented: the metrics come from
`apps/v4/registry/new-york-v4/ui/sidebar.tsx`, which carries the real
Tailwind utility strings, re-expressed on the kit's token scales
(`p-2` → `--space-2`, `h-8` → `--control-height-sm`, `w-5` → `--space-5`,
`size-4` → `--icon-size-sm`). Rows are 28/32/48px for `sm`/`default`/`lg`,
sub-rows 28px at both sizes, badges and actions 20px squares centred on
their row. The type ramp is the kit's — since the Studio blue rebrand its
body role is 14/20, which happens to coincide with upstream's `text-sm`.

- **Cookie read happens after mount, not during render.** Upstream's own
  model reads the `sidebar_state` cookie in a Next.js Server Component and
  hands the result down as `defaultOpen`, so the very first HTML byte
  already reflects the persisted state. This kit owns no server-rendering
  step of its own, so `SidebarProvider` reads `document.cookie` itself —
  in an effect, not in the state initializer, so the first render is
  identical on both sides of hydration (a server render has no cookie to
  read and would always emit the expanded default). The cost is one frame
  of expanded sidebar before a persisted collapsed state applies; an app
  that owns a server render buys that frame back by reading the cookie
  there and passing `defaultOpen`, which is upstream's model exactly. The
  write path (toggling persists a 7-day cookie) is unchanged.
- **Skeleton row widths come from `useId`, not `Math.random()`.**
  Upstream rolls each `SidebarMenuSkeleton` row's width randomly in a lazy
  state initializer, which renders a different number on the server than
  on the client. The rows still vary — the width is hashed from the row's
  own `useId`, which React keeps stable across hydration and distinct
  between siblings.
- **`SidebarMenuButton`'s tooltip mounts conditionally instead of using a
  `hidden` attribute.** Upstream always mounts `TooltipContent` and flips
  a `hidden` attribute on it depending on collapse state — correct only if
  something declares `[hidden] { display: none }` for that popup, and this
  kit's own `tooltip.module.css` (an existing component directory this
  port must not edit) declares no such rule, so the popup's own
  `display: inline-flex` would out-cascade the UA's `[hidden]` default.
  This port instead only renders the `<Tooltip>` wrapper at all when the
  sidebar is desktop-collapsed — same visible result, no reliance on a
  rule that doesn't exist.
- **`SidebarInput` is hidden in the icon rail.** Upstream leaves it
  alone, and its own dashboard blocks sidestep the result by hiding the
  whole search group at the composition level — something a kit part
  cannot ask of every consumer. There is nothing useful a text field can
  do at 48px minus padding, so it goes when the labels go.
- **Every child after the first is hidden in the icon rail**, and the row
  centers what remains. Upstream sets no `justify-content` and relies on
  `overflow: hidden` clipping whatever does not fit, which is correct only
  when the leading child happens to fill the 32px square exactly — with a
  16px icon its `size="lg"` rows sit visibly left of centre, and with
  centring added the un-hidden siblings push the icon out of the box
  entirely. See the shape note under **Setup**.
- **The trailing 32px of a row with a badge or action is reserved.**
  Upstream reserves it for an action only
  (`group-has-data-[sidebar=menu-action]:pr-8`); a badge gets the same
  footprint here, since a long label sliding under a count reads exactly
  as badly as one sliding under a menu button.
- **RTL keeps `side` physical.** In a right-to-left page the panel anchors
  to the physical edge `side` names, and the reserved spacer moves
  with it: the root's flex order keys on `:dir(rtl)` and puts the spacer on
  the panel's own edge, so the panel never covers SidebarInset and no
  strip on the far side is left empty. The order follows the `dir`
  attribute through `:dir()`, not the CSS `direction` property, so set the
  direction with `dir`: a CSS `direction` that differs from the direction
  the `dir` attribute gives leaves the spacer off the panel's edge, and one
  that agrees with it changes nothing. The order reorders visually only -
  DOM sibling selectors (the inset card's `~` rules) and the tab order read
  the DOM, so they are untouched; LTR rows never match and keep the
  documented DOM order. The tab order that does not move is readable in
  RTL: with `side="left"` the panel is first in the provider's row, so
  focus reaches the panel first although the panel sits at the row's
  inline end there, and a navigation panel that should come first in
  reading order takes `side="right"` on a right-to-left page; a direct
  child of the provider's row placed before a `side="right"` sidebar (a
  header, for one) then reads between the panel and the content, because
  the sidebar's own order moves it visually ahead of that child while the
  DOM keeps the child first.
- **No RTL icon flip on `SidebarTrigger`.** Upstream mirrors its trigger
  icon horizontally under a dir="rtl" ancestor. This kit has no bundled
  RTL-detection utility that a self-contained Sidebar could depend on
  without adding a new cross-component coupling (a separate `direction`
  component exists in the kit, but wiring it in is a decision for that
  component's own consumers, not implicit here) — left unflipped.
- **`useIsMobile` starts `false`, not upstream's tri-state
  `undefined`.** See `use-mobile.ts`'s own comment: collapsing the "not
  measured yet" state into "assume desktop" removes a null-check every
  caller of the hook would otherwise carry, at the cost of the same
  one-frame flash-of-desktop-layout upstream's own `hidden md:block` CSS
  already exists to paper over (kept here too, on `.root`).

## Anti-patterns

- Do not nest `SidebarInset` inside `Sidebar` — they are siblings under
  `SidebarProvider`; `SidebarInset` is the MAIN content area, not part of
  the sidebar panel.
- Do not read/write the `sidebar_state` cookie directly — go through
  `SidebarProvider`'s `open`/`onOpenChange` if external state needs to
  observe or drive it; the cookie write is an implementation detail of
  `setOpen`, not a public contract.
- Do not put a bare text node in `SidebarMenuButton` — wrap it in `<span>`
  so it gets truncation.
- Do not put the label before the icon, and do not set `display` inline on
  a direct child — both break the icon rail (see **Setup**).
- Do not place a Sidebar inside a bounded box without giving that box
  `contain: layout paint` (or a `transform`) — the fixed panel will escape
  it and pin itself to the viewport.
- Do not call `useSidebar()` outside a `SidebarProvider` — it throws by
  design; there is no sensible default state.
