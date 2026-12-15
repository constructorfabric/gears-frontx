# Changelog

> **TARGET AUDIENCE:** Humans
> **PURPOSE:** History of changes and version tracking

All notable changes to FrontX UI-Core will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Added `@gears-frontx/locale`, an ESM library for locale information and locale-aware formatting and parsing.
- `provideManifest` handler option: the handler obtains a manifest for an entry from the host, registers it through the registry's type system, and requires that it serve the entry. A call that does not settle within the loader `timeout` fails, and a later load calls the provider again.
- `TypeSystemPlugin.register(entity, { replace: false })`: an optional second argument. An entity whose id is held with the same content is a no-op, and one held with different content is refused by an error naming the id, leaving the stored entity unchanged; omitted or `replace: true` replaces as before. The GTS plugin implements it, and the handler registers a provided manifest this way, so a provided manifest never replaces a registered one.
- `TypeSystemPlugin.query(pattern)`: matches registered type ids against a pattern. The runtime sends a type id followed by `*` (prefix match), which every provider must support; the GTS plugin delegates to the GTS store.
- `ErrorsHandlingStrategy` and `TransientRetryErrorsHandlingStrategy`, exported from `@gears-frontx/mfes`: the strategy runs a whole load operation and decides whether a failure is retried; `TransientRetryErrorsHandlingStrategy` is the default and owns the retry count. The load failures are typed, each extending `MfeLoadError`: `HttpStatusLoadError`, `NetworkLoadError`, `LoadTimeoutError`, `InvalidResponseLoadError`, `ManifestDataLoadError`, `ManifestProvisionLoadError`, `EvaluationLoadError` and `StylesheetLoadError` (carries the stylesheet URLs concerned). A request failure (`HttpStatusLoadError`, `NetworkLoadError`, `InvalidResponseLoadError`) names the entry of the load that surfaces it, carries the file URL in `url` and the request's own error as `cause`.
- `fetch_ext` basic action and `FetchExtPayload`: a host asks for an extension's files to be downloaded without evaluating them or mounting it. The action runs through `execute`; a failed fetch fails the action, so the chain's `fallback` applies, and a handler with nothing to prefetch succeeds. The action succeeds at once for an extension that is loaded or mounted, or whose load is still running as a mount's preparation (which runs ahead of the queue), whatever that load's outcome; a fetch dispatched while a `load_ext` action is pending waits for it on the queue, and after a failed load it issues its requests.
- `MfeHandler.fetch`: a no-op by default. `MfeHandlerMF` downloads the first round of a load's files, runs through the errors handling strategy, and also adds stylesheet preload hints; a failure rejects with the typed load error. (`MountManager.preloadExtension` is renamed `prepareExtension`; it is not exported.)
- **`@gears-frontx/ui-kit`: `SidebarProvider` takes `isolated`.** An isolated provider reads and writes no `sidebar_state` cookie and does not answer Cmd/Ctrl+B, with its layout untouched, so a second provider on a page does not move with the app sidebar. `contained` implies it; `defaultOpen` is only the starting state and keeps writing the cookie and answering the shortcut.
- **`@gears-frontx/ui-kit`: `useSidebar()` publishes `panelId`.** Each `Sidebar` carries one panel id at every render: a consumer's `id` where given, otherwise that Sidebar's own generated id, so a panel's id never depends on the other Sidebars of its provider and never changes while it stays mounted and the supplied `id` stays the same; a changed `id` is a changed panel id, on the panel and in the trigger's reference alike. The id names the element that carries the panel in the mode in use: the desktop panel in every collapsible mode (`collapsible="none"` included), or the mobile sheet's popup while it is mounted. Every mounted `Sidebar` registers with its provider for as long as it is mounted, and the registration carries the panel id, whether the panel can collapse, and whether the element that carries the id is mounted. `SidebarTrigger` sets `aria-controls` only while exactly one Sidebar is registered and that element is mounted, and the reference clears when the element unmounts. The desktop panel and the `collapsible="none"` panel are not popups and stay mounted with their Sidebar, so the trigger of a lone one references it for that whole time; only the mobile sheet has a popup, and the attribute is absent for a closed sheet once its exit transition has taken the popup off the document (during the transition it keeps naming the popup) and for an open sheet waiting for a portal target. A server render leaves it absent, and so do several Sidebars under one provider, whose panels can all be mounted while the trigger names none of them. A consumer ref on the `Sidebar` reaches the same element in every mode, and the cleanup a callback ref returns runs when that element unmounts or the ref changes. It omits `aria-expanded` only while exactly one Sidebar is registered and that panel cannot collapse (`collapsible="none"`); otherwise the attribute is present, server markup included, with the mode's own value: the provider's open state on a desktop viewport, and on mobile `true` only while the sheet is open and a collapsible Sidebar's popup is in the document (the value reads every registration's popup presence, so it holds with several Sidebars under one provider), `false` while the sheet is closed, an open sheet waits for a portal target, or a closing popup is still mounted. The markup the server sends already carries that value, so hydration reports no mismatch, and the effects then take the attribute off a lone `collapsible="none"` panel. Explicit `aria-expanded`, `aria-controls` and `id` props keep winning.

### Changed

- **Breaking — manifest references entries (#716).** A manifest now names the entries it serves in `exposes[K].entries`, and the MFE loader finds the one registered manifest serving an entry by querying the registered manifests on every load. An entry no longer carries a manifest reference or any build output: `entry_mf.v1` holds no `exposeAssets`, `exposedModule` or manifest field, and `mf_manifest.v1` is closed to `shared`, a top-level `name`, `remoteEntry` and the other retired build-output fields.
- **Breaking — `MfeHandlerMF` takes the manifest type.** The constructor is now `new MfeHandlerMF(entryBaseTypeId, manifestTypeId, config)`; the handler queries `${manifestTypeId}*` (a manifest type id ends with `~`). Every host that constructs the handler must pass the manifest type id.
- **Breaking — older producers must upgrade.** The whole-package loading path is removed; manifests and entries built by producers that emit the retired shapes are refused and must be rebuilt with an upgraded producer. A manifest list that omits one of the exposed module's own chunks now fails the load.
- **Breaking — every lazy target needs a fetch list.** A producer now writes a fetch list for each file a statically bounded pattern import in the microfrontend's own code matches, keyed by the key the runtime computes for that file (`inst-lai-find-target-list`) and named in the calling list's `patterns`, as it already did for literal lazy targets and for pattern imports inside shared units; the list's `ownChunks` names the file's own static imports. A `__frontx_lazy` call whose target matches no lazy or pattern list now fails that lazy import with an `MfeLoadError` naming the target and the entry, from the microfrontend's own code as from a shared unit; it no longer warns and loads. Microfrontends built by a producer that emits no own pattern lists must be rebuilt.
- **Breaking — `lists` keys are canonical and matched exactly.** Every `lists` key and every entry of a list's `lazy` and `patterns` arrays is a canonical key by contract, and every `exposes` key begins with `./`. The `mf_manifest.v1` type enforces the key forms at registration and refuses a manifest holding a non-canonical key; the runtime matches the key a lazy call computes to a list by exact string equality and never normalizes a key. Producers that emit other key forms must be upgraded and their microfrontends rebuilt.
- **Breaking — `MfeHandlerMF` requires `errorsHandlingStrategy`.** The handler's config argument is now required and must carry `errorsHandlingStrategy`; `retries` is removed from the loader config and moved to `TransientRetryErrorsHandlingStrategy`. `timeout` stays in the loader config.
- **Behaviour change — an HTTP status other than 408, 429 and 5xx fails at once.** On the entry or a chunk, a non-success status other than 408, 429 and 5xx (4xx, and 3xx too) fails the load with an `HttpStatusLoadError` and is not retried; 408, 429 and 5xx are retried.
- **Behaviour change — a transient lazy-import failure is retried.** A lazy import made after its load has completed, and that fails with a network failure, a timeout or a retryable HTTP status, goes through the strategy again. A lazy import made while its load attempt is running is part of that attempt: its failure fails the attempt, and the strategy repeats the attempt as a whole.
- **Behaviour change — a module evaluation failure is an `EvaluationLoadError`.** It carries the original error as its cause and is not retried; a failed request of a lazy import the evaluation awaits fails the load with the typed error of that request instead.
- **Behaviour change — a `provideManifest` failure or timeout is a `ManifestProvisionLoadError`.** It carries the original error as its cause and is not retried.
- **Between package copies, a load only fails with the error of a request it issued itself.** When a load joins a shared in-flight fetch that fails, it waits on a replacement and, if that fails too, issues its own request.
- **The stylesheet wait at mount runs through `executeOptional`.** Failed or timed-out stylesheets are one `StylesheetLoadError` carrying every URL concerned, the failed ones followed by the still pending ones, which the strategy handles; the screen is revealed when the wait resolves, so with the default strategy it is shown without the stylesheet, and if the strategy's `executeOptional` rejects, the screen is not revealed until the container's next mount or unmount.
- **Breaking — `TypeSystemPlugin` gains `resolveFetchExtActionId()`.** The method is required; every implementer of the port must add it.
- **`@gears-frontx/ui-kit`: `SelectTrigger` and the select-style Combobox trigger are 40 px tall by default.** Both move from 32 to 40 px, the height of the fields beside them. `SelectTrigger`'s `sm` moves from 28 to 32 px, and its `filter` variant keeps 36 px and the trigger's corner whatever size is set.
- **`@gears-frontx/ui-kit`: a nested theme scope decides its own component colours.** What differs between a component's light and dark form (tint strengths, the shimmer highlight, the Avatar ring blend, the Slider track and Bubble hover fills) comes from recipe terms each theme block of `theme.css` declares, not from selectors on a themed ancestor, so the nearest `data-theme` scope decides it, inside a shadow root too.
- **`@gears-frontx/ui-kit`: `Table`'s scroll wrapper takes the table's `dir`, and a resizable table sits at its own start.** A `dir` of `ltr` or `rtl` on `Table` is given to its scroll wrapper as well as to the `<table>`, so `:dir()` rules inside the table and on the wrapper follow that `dir`; where `containerStyle` has a `direction` (any value) the wrapper gets no `dir`, else it takes the `ltr` or `rtl` of a `direction` in the table's own `style` before the table's `dir`; another `style` value gives no `dir`, an empty `direction`, which React does not write, counts as not given, and a `dir="auto"`, in any case, stays on the table, so a `dir="auto"` table that resolves against the direction around it and is wider than the wrapper is anchored and scrolled from the wrapper's side; give it `ltr` or `rtl` to turn both. That `dir` is part of the rendered markup, the server markup included, and `Table` writes no other direction on the wrapper or the table. The wrapper's `dir` belongs to `Table`: set the wrapper's direction through `dir` or through `direction` in `containerStyle`, since a `dir` written on the wrapper through `containerRef` is replaced whenever the `dir` `Table` renders on the wrapper changes. In short: `<Table dir="rtl">` on a left-to-right page opens scrolled to its start, its right, with `scrollLeft` 0 there and negative toward the end, may show its vertical scrollbar on the left, mirrors an inline scroll fade on the wrapper with it, and a resize of its last column moves that column's trailing edge with the pointer instead of pushing the other columns away from it (except while a wider table's wrapper is scrolled to its end, where the browser's scroll clamp moves the other columns). This holds for every `Table` whose wrapper takes its `dir` (no `direction` in `containerStyle`): such a `Table` narrower than its wrapper, by a resize or by a width of the consumer's, sits at its own inline start, so `<Table dir="rtl" style={{ width: 400 }}>` on a left-to-right page sits at the wrapper's right. As a `dir` attribute it gives a table with no `dir` of its own its `:dir()`, and an ancestor with `dir="auto"` does not read the wrapper's text. A `Table` whose direction comes from a class or a stylesheet rule, not from its props, keeps its scroll wrapper in the direction its props give, or the surrounding one, so a table wider than the wrapper is anchored and scrolled from the wrapper's side; give the table `dir` to turn both. A class against the table's own `dir` leaves the wrapper on that `dir` in the same way. Such a table sits at the wrapper's start, which is the table's end: a resize of its last column keeps the handle's edge in place and moves the other columns, and the kit's margin below does not apply. A table with a resizable heading whose `dir` markup is opposite to its container's, such as a native `<table>` with a `dir` of its own or a `Table` whose `dir` is against the `dir` around its wrapper, whatever `direction` `containerStyle` gives the wrapper, takes an `auto` inline-end margin from its computed direction, so once it is narrower than its container it sits at its own inline start (a native `<table>`, which shrinks to its content, usually from its first paint, before any resize; in a flex container the margin takes the free space); the margin rule needs `:has()` and `:dir()` and has no specificity, so where the consumer gives the table a margin outside cascade layers, the consumer's margin applies, and a native `<table>` turned by a CSS `direction` alone keeps the container's anchoring.
- **`@gears-frontx/ui-kit`: a pressed `Toggle` paints the primary pair.** All three variants fill with `--primary` and write the label in `--primary-foreground` while pressed, the outline and steel borders follow, and the focus ring reads `--primary-ring`; a `ToggleGroup`'s selected item follows.

### Fixed

- **A screen's stylesheets apply before its first paint.** A microfrontend mounted into a shadow root is not painted until every stylesheet its entry declares has settled or a bound of 10 s passes and the wait, run through the strategy, resolves, and its stylesheets are preloaded as soon as its manifest is known. The hiding is visual only: the content stays focusable (a focus set during mount is kept), reachable by Tab and available to assistive technology while it is in place.
- **A provided manifest's first load reaches its file requests sooner.** The provider is called as soon as a load needs a manifest, and its answer is accepted at once. A timed-out provider call still fails the load, a later load calls the provider again, a late answer is never registered, and a registration never replaces.
- **`GtsPlugin.getSchema` reads cost less.** It returns the GTS library's own per-read copy of the content instead of copying it again. The caller still gets an object whose change never reaches the stored entity.
- **`@gears-frontx/ui-kit`: a pressed segment of a zero-spacing `ToggleGroup` has one edge colour.** The item before a pressed `outline` or `steel` segment paints the half of the shared boundary it draws in the pressed border colour, so the pressed segment reads as one uniformly edged control in both reading directions and both orientations; the `default` variant, drawing no edge, keeps none. The recolour reaches only a `ToggleGroup`'s own items: it keys on a marker the group stamps for the segmented mode, not on any element that carries `data-spacing="0"`.
- **`@gears-frontx/ui-kit`: a pressed `Toggle` is distinguishable in forced colors.** The pressed state draws a 2px `Highlight` inset outline there, as the kit's selected Item and Calendar states do; while the toggle also holds keyboard focus, the focus ring stays the only outline.
- **`@gears-frontx/ui-kit`: the scroll fades and the shimmer follow the element's own reading direction.** The single-edge fades (`scroll-fade-s`, `scroll-fade-e`) and the shimmer mirror keyed on any ancestor's `dir` attribute, so an element inside a `dir="ltr"` island on a right-to-left page took the mirrored form; they key on `:dir(rtl)` like `scroll-fade-x`, and an island keeps its own direction. Inside a shadow root whose host inherits a right-to-left direction the fades and the shimmer take the RTL form there too, as the kit's own tokens do.
- **`@gears-frontx/ui-kit`: a hovered unpressed pin on a highlighted DataGrid row shows its boundary.** The kit hover fill sits within 1.49:1 of the highlight in the dark theme, so the pin gains the same `--accent-foreground` ring the checked switch of the row wears; a pressed pin keeps its inverted pair under the pointer, as the kit Toggle holds a pressed control's paint on hover.
- **`@gears-frontx/ui-kit`: a Sidebar in a right-to-left page reserves its space on the panel's side.** The desktop panel anchors to the physical edge `side` names while its reserved spacer followed the reading direction, so in RTL the panel covered the first strip of SidebarInset and an equal strip stayed empty on the far side, on both `side` values and across the collapsible modes and variants; the spacer's flex order keys on `:dir(rtl)` and puts it on the panel's edge. The rule reorders visually only, so DOM sibling selectors, the tab order, LTR pages and the mobile sheet take no part in it.
- **`@gears-frontx/ui-kit`: the Table column resize follows the table's reading direction.** In a right-to-left table ArrowLeft and a leftward drag widen a column and ArrowRight and a rightward drag narrow it, instead of the reverse, which moved the column's trailing boundary against the input; the handle sits on the boundary a resize moves, the column's left edge in a right-to-left table and its right edge in a left-to-right one, also for a heading, a row or a row group with its own `dir`, whose handle sat on the column's leading boundary, which a resize does not move. Direction is given with `dir`; the stylesheet places the handle from the `dir` markup through `:dir()`. In a table whose CSS direction is against its `dir` markup (a class, or a `dir` against the `direction` in its `style`), a heading that takes its direction from the table keeps to the table's trailing edge from the stylesheet alone, and the handle of a heading with a `dir` or a CSS `direction` of its own reads the table after each of its renders, at a press, at each drag move and at each arrow key, and carries `data-fx-table-direction-mismatch="true"` while the two directions differ, which puts it on the table's trailing edge too, except a heading whose `dir` is against the table's markup and which its own CSS `direction` turns back; the stylesheet matches that one value and the handle removes only the value it set. In a browser without `:dir()` the handle sets no attribute and sits on the heading's own inline end. In a table whose CSS direction agrees with its `dir` markup, a heading turned by a CSS `direction` of its own has its handle on its own computed inline end. Server markup carries no attribute, so before hydration such a handle shows the side the markup gives, and when a render of `Table` changes the table's direction (its `dir` or `style.direction`) and React reuses the header with no render of the handle, the handle keeps its side until its next render, press or key. Each arrow key and each pointer move of a drag reads the nearest table's computed direction, so a nested table and a native `<table>` follow their own, and a move puts the boundary where that direction takes the pointer's travel since the press, so a change of the table's direction during an active drag moves the boundary to the position the new direction gives for the press.
- **`@gears-frontx/ui-kit`: a keyboard-focused attachment card stays whole inside its row.** In an `AttachmentGroup` the browser's own focus scrolling plus the mandatory snap leave every second focused card sticking up to 26 px past the row's edge with that side of its focus ring cut off; the row takes such a card to its own snap position, so the card and its ring sit whole inside the row, a card already whole inside the row does not move it, the last cards stop at the row's end, a pointer-initiated focus scrolls nothing, and the jump is instant under `prefers-reduced-motion: reduce` even when the group itself declares `scroll-behavior: smooth` (without that preference it follows the group's computed scroll-behavior). The whole-card check and the scroll distance are read in layout pixels, the unit the scroll offset counts, so a transformed ancestor's scaled rectangles do not make the row read a card standing whole inside it where its layout box sticks out. When the row's painted width or its layout width reads zero (nothing rendered, a `scaleX(0)` ancestor) the coordinate conversion is unavailable, and the row scrolls nothing.
- **`@gears-frontx/ui-kit`: a focused `AttachmentAction` reads against a backing band over media.** In a vertical card the actions sit over the image, where the sides of the Button ring that sit over the picture have no outer contrast over an image of the ring's own colour (1:1 at the ring's outer edge); the ring reads against a 2px `--background` band drawn into its own offset gap, in both themes, and the system Highlight ring under forced colors stays as it is. The indicator is the pair of the ring and the band: over a mid-tone image neither of the two alone reaches 3:1 (the component doc states the measured limit).
- **`@gears-frontx/ui-kit`: a media-only attachment card keeps its whole focus ring.** The card's focus ring is drawn by the card's own overlay above the media as an inset outline in the full `--ring`, so a card made of `AttachmentMedia` alone, whose picture has no padding under it, keeps the whole 2px band where its picture would cover the inner row, a card with content keeps the outline rendering the card's own geometry gives it, and the forced-colors `Highlight` indicator, drawn by the same overlay, is whole on a media-only card too; the card box, the hit areas and the mouse behaviour stay as they are.
- **`@gears-frontx/ui-kit`: the `DataGrid` drag preview is not handed to the browser when its portal container is not rendered.** A container inside a closed native `<dialog>`, a `display: none` subtree or a `visibility: hidden` one leaves the open preview node without a painted box, which an engine still takes for the drag image, so the drag shows nothing; the preview node is removed instead and the browser keeps its own drag image, the same path a cancelled opening takes, and the drop still runs; a container whose box the open or the capture cannot read gets a development warning that names the portal container or an ancestor above it as not rendered or hidden.
- **`@gears-frontx/ui-kit`: `Skeleton` shows on the page and on a card.** It fills with `--border-strong` instead of `--muted`, which equals the page in light and the card in dark. At full opacity the fill measures 1.36:1 on the light page, 1.48:1 on the light card and 1.72:1 on the dark page and card; at the low point of its pulse (opacity 0.5) 1.16:1, 1.21:1 and 1.27:1.
- **`@gears-frontx/ui-kit`: a pressed pin in the DataGrid table configuration stays visible on a highlighted row.** It paints the row's colours inverted, since the highlight equals the pressed fill in light.
- **`@gears-frontx/ui-kit`: the `Sidebar` mobile sheet closes when the viewport leaves the mobile range.** A sheet left open no longer comes back open when the viewport returns to the mobile range.
- **`@gears-frontx/ui-kit`: two functional `SidebarProvider` updates in one batch are two changes.** Each functional update reads the value the previous one applied instead of the value the last render rendered, so a batch of two applies in sequence instead of collapsing into one change. `setOpen` also keeps one identity across renders as long as `onOpenChange` and the provider's isolation props (`isolated`, `contained`) do not change, so a consumer that holds it in an effect's dependency list is not re-run on every toggle.
- **`@gears-frontx/ui-kit`: the `DataGrid` drag preview takes the grid's styles and theme.** It is built where the grid's popups go (`portalContainer`, else the kit overlay order) instead of always in the body; inside a kit Dialog or Sheet it stays in the body unless the grid has `portalContainer` or a `PortalContainerProvider` sits between the popup and the grid (one outside the popup does not reach it), and `portalContainer={null}` keeps the browser's own drag image. With the Popover API the preview is lifted into the top layer from its container, so an ancestor of it with a transform, a filter or paint containment (the popup of a kit Dialog among them) neither moves it nor cuts it with its clip; in 0.7.5 such an ancestor became the containing block of the fixed preview, which displaced it and let the ancestor's clip cut it. The preview's backdrop is not rendered, so an unscoped `::backdrop` rule of the application does not darken the page while a row is picked up, with the exceptions `data-grid.md` lists under known limitations. Without the Popover API it is built in the body and takes the document's theme, so a scoped theme, which reached the preview in 0.7.5, does not reach it there. Dragging a row inside a shadow root does not start; `data-grid.md` lists it under known limitations.
- **`@gears-frontx/ui-kit`: the `DataGrid` pager stays inside the grid.** Its page list no longer hangs below the grid's bottom edge, which made the grid scroll and overlapped the block after it.
- **`@gears-frontx/ui-kit`: a fixed-layout `DataGrid` table stays finite in Firefox.** There the fixed table floors at `min-content` instead of growing without bound; other engines render as before.
- **`@gears-frontx/ui-kit`: an attachment card shows a full focus ring.** The trigger's keyboard focus draws the full `--ring` inside the card, in `Highlight` under forced colors, and a mouse press or a focused action does not light it.
- **`@gears-frontx/ui-kit`: the scroll fade and shimmer utilities work inside a shadow root.** Each utility resets the non-inherited properties it reads, so a nested fade draws its own mask; where the document has not loaded the kit stylesheet the fade steps instead of easing (README states the limit).
- **`@gears-frontx/ui-kit`: a link drawn with `navigationMenuTriggerStyle()` looks like the trigger beside it.** It takes the trigger's type, padding, row layout, hover fill, unfilled focus and focus ring, and an icon in it centres on the row as in the trigger; a current-page link keeps its `--secondary` fill under the pointer.
- **`@gears-frontx/ui-kit`: an icon in a `NavigationMenuLink` sits beside its label.** A leading icon (the link's first element child) sits on the label's first line; a description or a trailing icon stacks under the label, aligned with it.
- **`@gears-frontx/ui-kit`: the `Resizable` doc writes panel sizes as percentages.** Its examples no longer render a 30 px panel where a 30% one was meant.
- **`@gears-frontx/ui-kit`: a table that fits no longer scrolls sideways for its last column's resize handle.** The last handle sits wholly inside its cell.
- **`@gears-frontx/ui-kit`: the warning dot of `StatusDot` and `Badge` is drawn in `--warning-foreground`.** `--warning` is below the 3:1 a graphical mark needs on the light surfaces; dark does not change.
- **`@gears-frontx/ui-kit`: `Popover` content taller than the room scrolls inside the panel.** The panel is capped at the available height; the DataGrid table configuration keeps its header and scrolls its list, and a `DatePicker` calendar scrolls in the panel too. Wider content scrolls sideways inside the panel the same way.

### Notes

- Closes #716; part of #717. CSS that lazily imported chunks need (#788) is out of scope.

## [0.1.0] - 2025-10-21

### Added

#### Project Setup
- Initial project structure with TypeScript, React, Vite, and Tailwind CSS
- Package.json with all required dependencies
- TypeScript configuration with strict mode enabled
- Vite configuration with path aliases
- Tailwind CSS configuration with custom theme tokens
- ESLint configuration for code quality
- Git ignore file

#### Core Architecture
- Redux store with Flux pattern implementation
- Core slice for global state (user, tenant, loading, error)
- Layout slice for UI layout state management
- Typed Redux hooks (useAppDispatch, useAppSelector)
- Type definitions for User, Tenant, UILayoutState, PopupState

#### Layout Components (UIKit)
- **Header**: Top navigation bar with logo and actions
- **Footer**: Bottom bar with copyright and links
- **Menu**: Collapsible navigation menu with nested items support
- **Sidebar**: Contextual side panels (left/right positioning)
- **Popup**: Modal/dialog system with backdrop and focus management
- **Overlay**: Backdrop overlay for popups and loading states

#### Core Layout Manager
- CoreLayout component orchestrating all layout elements
- Integration with Redux for state management
- Support for configurable header, footer, menu, and sidebars
- Popup stack management with z-index handling
- Overlay visibility control

#### Styles and Theming
- Global CSS with Tailwind directives
- Default theme configuration with light/dark mode support
- CSS custom properties for theme tokens
- Utility functions for class name merging (cn)

#### Documentation
- Comprehensive README with project overview
- MANIFEST.md defining core philosophy and principles
- MODEL.md describing layout elements
- GUIDELINES.md with development standards
- QUICK_START.md with practical examples
- CONTRIBUTING.md for contribution guidelines
- CHANGELOG.md for version tracking
- .cursorrules for AI-assisted development

#### Demo and Examples
- Demo screen showcasing the layout system
- Sample App.tsx with full layout configuration
- Example menu items with icons
- Main entry point with Redux Provider

#### Development Tools
- Path aliases configuration (@/uikit, @/core, @/screensets, @/styles)
- Type-checking scripts
- Linting configuration
- Development server setup

### Project Philosophy

This initial release establishes the foundation for FrontX's mission:
- **Human-driven UI-Core**: Well-structured, polished base framework
- **AI-driven screens**: Built on top of the UI-Core foundation
- **Modular architecture**: Screensets as vertical slices
- **Layout safety**: All screens fit into defined panel layout
- **Component consistency**: Standardized UI components and styles
- **Microfrontend ready**: Plugin ecosystem support

### Technical Stack

- React 18.3.1
- TypeScript 5.4.2 (strict mode)
- Redux Toolkit 2.2.1
- React Redux 9.1.0
- Vite 5.1.4
- Tailwind CSS 3.4.1
- Lucide React 0.344.0 (icons)

### Next Steps

Future releases will add:
- More UIKit components (Button, Input, Card, Table, etc.)
- API layer with typed contracts
- Authentication and RBAC
- Theme builder and customization tools
- Microfrontend plugin system
- Internationalization (i18n)
- Testing framework
- CLI tools for scaffolding

[0.1.0]: https://github.com/your-org/FrontX/releases/tag/v0.1.0
