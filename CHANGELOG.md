# Changelog

> **TARGET AUDIENCE:** Humans
> **PURPOSE:** History of changes and version tracking

All notable changes to FrontX UI-Core will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `provideManifest` handler option: the handler obtains a manifest for an entry from the host, registers it through the registry's type system, and requires that it serve the entry. A call that does not settle within the loader `timeout` fails, and a later load calls the provider again.
- `TypeSystemPlugin.register(entity, { replace: false })`: an optional second argument. An entity whose id is held with the same content is a no-op, and one held with different content is refused by an error naming the id, leaving the stored entity unchanged; omitted or `replace: true` replaces as before. The GTS plugin implements it, and the handler registers a provided manifest this way, so a provided manifest never replaces a registered one.
- `TypeSystemPlugin.query(pattern)`: matches registered type ids against a pattern. The runtime sends a type id followed by `*` (prefix match), which every provider must support; the GTS plugin delegates to the GTS store.
- `ErrorsHandlingStrategy` and `TransientRetryErrorsHandlingStrategy`, exported from `@gears-frontx/mfes`: the strategy runs a whole load operation and decides whether a failure is retried; `TransientRetryErrorsHandlingStrategy` is the default and owns the retry count. The load failures are typed, each extending `MfeLoadError`: `HttpStatusLoadError`, `NetworkLoadError`, `LoadTimeoutError`, `InvalidResponseLoadError`, `ManifestDataLoadError`, `ManifestProvisionLoadError`, `EvaluationLoadError` and `StylesheetLoadError` (carries the stylesheet URLs concerned). A request failure (`HttpStatusLoadError`, `NetworkLoadError`, `InvalidResponseLoadError`) names the entry of the load that surfaces it, carries the file URL in `url` and the request's own error as `cause`.
- `fetch_ext` basic action and `FetchExtPayload`: a host asks for an extension's files to be downloaded without evaluating them or mounting it. The action runs through `execute`; a failed fetch fails the action, so the chain's `fallback` applies, and a handler with nothing to prefetch succeeds. The action succeeds at once for an extension that is loaded or mounted, or whose load is still running as a mount's preparation (which runs ahead of the queue), whatever that load's outcome; a fetch dispatched while a `load_ext` action is pending waits for it on the queue, and after a failed load it issues its requests.
- `MfeHandler.fetch`: a no-op by default. `MfeHandlerMF` downloads the first round of a load's files, runs through the errors handling strategy, and also adds stylesheet preload hints; a failure rejects with the typed load error. (`MountManager.preloadExtension` is renamed `prepareExtension`; it is not exported.)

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

### Fixed

- **Unregistering an extension whose mount is in progress no longer leaves the microfrontend rendered with no owner (#722).** `unregisterExtension` now waits for that mount to settle, then unmounts the extension if the mount succeeded and removes it. It waits only for the extension's own running mount, not for a queued request or for other extensions' work.
- **A screen's stylesheets apply before its first paint.** A microfrontend mounted into a shadow root is not painted until every stylesheet its entry declares has settled or a bound of 10 s passes and the wait, run through the strategy, resolves, and its stylesheets are preloaded as soon as its manifest is known. The hiding is visual only: the content stays focusable (a focus set during mount is kept), reachable by Tab and available to assistive technology while it is in place.
- **A provided manifest's first load reaches its file requests sooner.** The provider is called as soon as a load needs a manifest, and its answer is accepted at once. A timed-out provider call still fails the load, a later load calls the provider again, a late answer is never registered, and a registration never replaces.
- **`GtsPlugin.getSchema` reads cost less.** It returns the GTS library's own per-read copy of the content instead of copying it again. The caller still gets an object whose change never reaches the stored entity.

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
