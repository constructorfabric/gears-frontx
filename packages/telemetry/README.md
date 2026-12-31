# @gears-frontx/telemetry

Browser telemetry SDK. Batches application events and sends them to an endpoint you control.
Session tracking, device and navigation context, DOM autocapture, and a plugin system for
everything else.

Standalone by design: nothing under `src/` imports another `@gears-frontx` package, and nothing
imports React. `bowser` is the only runtime dependency.

## Install

```sh
npm install @gears-frontx/telemetry
```

Inside this monorepo it is a workspace package - npm workspaces resolves `@gears-frontx/telemetry`
for anything in the repo, so there is nothing to install.

Built as CJS + ESM with type declarations, with two entries: `.` (the client) and `./reporter` (the microfrontend reporter). Requires a browser environment
(`window`, `document`, `localStorage`, `fetch`).

Importing the package on a server is safe - a client just collects nothing. When `window` is
undefined, `start()`, `plugin()`, `identify()`, `setConsent()`, `resetIdentity()`,
`receiveReport()`, `destroy()` and every record call, those of a flow tracker included, do nothing
and return what they always return: no user id or consent state is kept, no event is queued or
held, no timer is set, the consent source and the consent writer are not called and no connector or
configuration callback is called. `acceptsReports()` and `reportContext()` still answer. A microfrontend reporter does not check
for `window`: on a server it buffers records and hands them over once its accepts-reports source
answers `true`, so give it no such answer there.

## Usage

```ts
import { createTelemetry } from '@gears-frontx/telemetry';

const telemetry = createTelemetry({
  appName: 'my-app',
  appVersion: '1.4.2',
  url: 'https://telemetry.example.com/api/events',
});

telemetry.identify(user.id);
telemetry.start();

telemetry.logEvent('settings_saved', { theme: 'dark' });
```

`start()` registers the built-in plugins - session, device, navigation, app info and autocapture -
and installs their listeners. All but navigation are registered unconditionally; see
`navigationCapture` below. Out of the box that gives you a `session_start` event for a new session, a
`page_view` on every path change (`pushState`, `replaceState`, `popstate`), device, OS, client,
viewport and timezone fields on every record, and captured user interactions. No `page_view` is
recorded at `start()` itself: the first navigation after it records one, whatever it changed.

A page is a path unless the application says otherwise. A router that keeps the screen in the query
(`/?screen=orders`) changes no path when the screen changes, so give `pageKey`, which returns the
page key of a location:

```ts
createTelemetry({
  appName: 'my-app',
  appVersion: '1.4.2',
  pageKey: (location) => {
    const screen = new URLSearchParams(location.search).get('screen') ?? '';
    return `${location.pathname}?screen=${screen.split(';')[0]}`;
  },
});
```

A `page_view` is then recorded when the key changes: a change of the screen's name or of the path
makes one, a change of any other query parameter does not. The example keeps only the name at the
start of the `screen` value, because a router can keep a screen's own parameters in the same value
(`/?screen=orders;customer=42`), and the whole value would put those parameters into the key and
record a `page_view` each time one of them changes. **The key is recorded as the `url` of the
`page_view`**, so do not put personal data in it: pick the part that names the page rather than
returning a whole parameter or the whole query. A key over 1000 characters is truncated, like the
captured values. A `pageKey` that throws or returns something other than a string breaks no
navigation: the path is used for that check, and a development build says so once. An empty string
is a valid key.

An application that routes page views itself can turn page-view capture off with
`navigationCapture: false`. The navigation plugin is then never registered, which has four
consequences worth knowing:

- `window.history` is left alone. Nothing wraps `pushState` or `replaceState`.
- No `page_view` event is emitted.
- No record carries a `caused_by_id`, so autocapture events are no longer attributed to a page. A
  host that owns its page views can stamp the field itself from an `event` hook - see *Writing a
  plugin* - or register its own plugin under the `navigation` name, which is free once the built-in
  is off.
- A page change does not refresh the session. Scroll, keypress and click stay the only activity
  the session manager watches, so an application that moves users by timer or redirect can see one
  visit split across two sessions.

Events are queued in memory and flushed on a 5 second debounce, reset by each new event, plus an
immediate flush when the page goes to `visibilitychange` / hidden. The POST uses `keepalive`.

Log events after `start()`. The built-in plugins are only registered there, so anything logged
earlier goes out without session, device or app context.

Call `destroy()` on teardown. It runs the `destroy` hooks, sends whatever is still queued, asks
every connector to flush and then to shut down, and removes the listeners, the page listeners
included. The client is finished after that: an event logged to it is dropped, and
it cannot be started again.

`destroy()` also puts back the `window.history` methods the client wrapped. When another client or
tool has wrapped a method since, the method is left as it is and the destroyed client's wrapper
only passes calls through.

## Configuration

`createTelemetry(config: TelemetryConfig)`

| Option              | Type      | Default    | Description                                                                                                                                                     |
| ------------------- | --------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appName`           | `string`  | *required* | Sent as `context_source_app_name`, and the default for `context_service_name` and `context_app_name`.                                                             |
| `appVersion`        | `string`  | *required* | Application version, sent as `context_source_app_version` and mirrored into `context_app_version`.                                                                |
| `url`               | `string`  | see below  | Endpoint events are POSTed to. Defaults to the same-origin path `/api/events` when `apiVersion` is `1`, otherwise `/api/telemetry/v{apiVersion}/events`.           |
| `autocapture`       | `boolean` | `true`     | Automatically capture `click`, `change` and `submit` events from the page.                                                                                         |
| `navigationCapture` | `boolean` | `true`     | Record a `page_view` on every path change, or on every change of the key `pageKey` returns when it is given, and stamp later records with `caused_by_id`. When `false` the navigation plugin is not registered and `window.history` is left unwrapped. |
| `pageKey`           | `(location: Location) => string` | the path | Says what a page is. Called with `window.location` after each `pushState`, `replaceState` and `popstate`; a `page_view` is recorded when the returned key changes. The key is recorded as the `url` of the `page_view`, so put no personal data in it. Not called with `navigationCapture: false`. See *Usage*. |
| `enabled`           | `boolean` | `true`     | When `false`, events are still collected, enriched and drained from the queue - only the POST is skipped.                                                          |
| `verbose`           | `boolean` | `false`    | Log SDK activity to the console.                                                                                                                                  |
| `storagePrefix`     | `string`  | none       | Infix for the `localStorage` keys the SDK owns: `telemetry_{storagePrefix}_device_id` and `telemetry_{storagePrefix}_session`. Set it to keep two clients apart.   |
| `sessionDuration`   | `number`  | `1800000`  | Inactivity window in milliseconds before a new session id is minted. 30 minutes.                                                                                  |
| `connectors`        | `TelemetryConnector[]` | `[]` | Application connectors that receive every record. See *Connectors*. |
| `collector`         | `boolean` | `true` without connectors | Switches the shipped collector (queue and POST) on or off in a client without connectors. Ignored with connectors, where the collector is always off. |
| `consent`           | `{ consentSource?: () => TelemetryConsentSnapshot; consentWriter?: (snapshot: TelemetryConsentSnapshot) => void; unsetCountsAsGranted?: boolean; holdWhileUnknown?: boolean }` | `{ unsetCountsAsGranted: false, holdWhileUnknown: true }` | `consentSource` returns the consent answer the application stored and `consentWriter` stores it; both are required with connectors, and a client with connectors that lacks either, or runs in a browser without the Web Locks API, is locked to denied. The two flags set how the consent gate treats connectors while consent is unknown. See *Consent*. |
| `namespace`         | `string`  | none       | Required when a catalog is given; must equal the catalog's first name segment. See *Declared events*. |
| `catalogVersion`    | `string`  | none       | The catalog version: at most 32 characters, carried as `context_catalog_version` by every record made through `record()`. It is stamped as given, an empty string and control characters included, so agree on its form with your backend. A longer value is left off, and a development build says so. See *Declared events*. |
| `onIdentityCleared` | `({ reason }) => unknown` | none | Called after the client applied a denial (`'consent-revoked'`) or an identity reset (`'remote-reset'`) that another tab made. See *Other tabs*. |
| `onReportContextChange` | `(context: TelemetryReportContext) => void` | none | Called with the value `reportContext()` returns, once as the last step of `start()` and then whenever its `generation` or `page` differs from the value last given. See *Microfrontend reporting*. |
| `apiVersion`        | `number`  | `1`        | Event envelope version. `2` hoists fields shared by every record in a multi-record batch into `meta`, and drops `context_user_id` and `context_tenant_id`.         |

> **`url` defaults to the same-origin path `/api/events`, and a failed send loses the batch.**
> Always set it explicitly - see *Known gaps* below.

## API

`createTelemetry()` returns a `TelemetryService`:

| Method                 | Returns           | Description                                                                        |
| ---------------------- | ----------------- | ---------------------------------------------------------------------------------- |
| `start()`              | `TelemetryService`| Begin collecting. Registers the built-in plugins, installs listeners, starts the flush scheduler. |
| `identify(id)`         | `TelemetryService`| Attach a user id to subsequent events. `string \| number`. An id other than the one identified now is taken as `resetIdentity()` followed by `identify(id)`. |
| `logEvent(name, data?)`| `void`            | Record a custom event. Also accepts a full record: `logEvent({ name, data, ... })`. |
| `record(name, data)`   | `undefined`       | Record a declared event from the catalog. Never throws. See *Declared events*.      |
| `recordDialogOpened(dialogId)` / `recordDialogClosed(dialogId)` | `undefined` | Record `frontx.dialog_opened` / `frontx.dialog_closed` with `dialog_id`. Never throws. See *Dialogs, actions and errors*. |
| `recordAction(actionId, actionKind)` | `undefined` | Record `frontx.action_performed` with `action_id` and `action_kind` (`'primary'` or `'destructive'`, the exported `TelemetryActionKind` type). Never throws. |
| `reportError(kind)`    | `undefined`       | Record `frontx.error_occurred` with `error_kind` only. Never throws.                |
| `createFlowTracker(declaration)` | `TelemetryFlowTracker` | A tracker for one declared flow (`TelemetryFlowDeclaration`), recording the eight `frontx.flow_*` events. Never throws. See *Flows*. |
| `acceptsReports()`     | `boolean`         | Whether this client takes reports anywhere. Fixed at construction.                  |
| `receiveReport(payload)` | `void`          | Check a payload a microfrontend's reporter sent and record each accepted entry with the microfrontend's declared attribution. Never throws; a refused payload or entry is dropped and logged. See *Microfrontend reporting*. |
| `reportContext()`      | `TelemetryReportContext` | The current `{ generation, page }`, which a microfrontend's reporter stamps on each record it makes. `page` is `null` while there is no page view to refer to. See *Microfrontend reporting*. |
| `getRecords()`         | `TelemetryRecord[]` | The latest enriched records (up to 1000) in a development build; `[]` in production. |
| `buildKind`            | `'development' \| 'production'` | Which build of the package this is. A property, not a method. Assert it in a test to learn whether your toolchain resolves the `development` export condition. |
| `setConsent(state)`    | `void`            | Set the consent state: `'unknown'`, `'granted'` or `'denied'`. Governs what connectors receive and, in a client with connectors, where the device id and the session are kept. Never throws; an invalid value is ignored and logged. In a client with connectors the change is stored through the consent writer under a Web Lock and then announced to the other tabs. See *Consent*. |
| `resetIdentity()`      | `void`            | Clear the user id from later events and, after start, tell connectors the identity is cleared, whatever the consent state. With connectors, also replace the session and the device id, store a new reset marker through the consent writer and announce the reset to the other tabs. Never throws. |
| `plugin(...plugins)`   | `TelemetryService`| Register plugins. Falsy entries are ignored, so `cond && myPlugin()` is safe.       |
| `destroy()`            | `void`            | Run the `destroy` hooks, send the queue, then, if the client was started, call every connector's `onFlush` and `onShutdown`, remove listeners (page listeners included), stop collecting. Called from a connector handler it returns before `onFlush` and `onShutdown` run; see *Connectors*. |

All methods except `logEvent`, `record`, the dialog, action and error calls, `createFlowTracker`, `acceptsReports`, `receiveReport`, `reportContext`, `getRecords`, `setConsent`, `resetIdentity` and `destroy` are chainable.

`acceptsReports()` is `false` only in a production build whose client has no application
connector and the collector switched off; it is `true` in every other case: an application
connector, the collector on whatever `enabled` is (with `enabled: false` records are drained but
not posted), or any development build. It never changes during the client's life, so a caller
can check it once to decide whether to build an expensive report at all.

Register plugins before `start()`. `setup()` runs inside `start()`, so a plugin passed to
`plugin()` afterwards is stored and never set up.

A client is single-use. `start()` on a client that is already started, or has been destroyed, is
refused (and reported when `verbose`), a second `destroy()` does nothing, and an event logged after
`destroy()` is dropped. Build a new client instead.

## Connectors

A connector is an object the application writes for its own analytics backend. Pass a list as
`connectors`; the package only calls its handlers, and every handler is optional:

- `onRecord(record)` - each enriched record that passes the consent gate.
- `onMeasurement(measurement)` - reserved; nothing calls it yet.
- `onIdentityChange(id)` - when the identity is set, or cleared (`undefined`), as the consent gate
  passes it on.
- `onConsentChange(state)` - once at start with the effective consent state, and again on every
  change of the effective state, as the consent gate passes it on.
- `onFlush()` - when the page becomes hidden, on `pagehide`, after each microfrontend report received
  while the page is hidden, and at `destroy()`. It can run several times while the page is hidden.
- `onShutdown()` - at `destroy()`, after the flush.

A client that was never started calls neither at `destroy()`.

A connector that calls `destroy()` from one of its handlers gets control back before `onFlush` and
`onShutdown` run, so it must not close its transport on the line after `destroy()`; `onShutdown` is
the place for that.

A record made before `start()`, by the shell or by a microfrontend, never reaches a connector,
whatever the consent state.

This readme is the connection guide for connector authors. A connector has these duties, beyond
returning without waiting for its sending:

- On a change to `'denied'`, and on a cleared identity (`onIdentityChange(undefined)`), which every
  identity reset passes, it stops new sends, clears what it has not yet sent and removes its
  backend's association with the user. It need not cancel a request already in flight.
- A connector that cannot do this stays disabled, sending nothing, until it can. The other
  connectors go on.
- On a change to `'unknown'`, which a pause of the consent gate also passes, it starts no new send
  and keeps what it holds.
- It sends over HTTPS only, puts no secret in a URL, and authenticates to its backend as that
  backend requires.

The package cannot enforce these duties and does not check them; they are the connector's.

Two rules go with them:

- Supply a user identifier only through `identify`, and put none in event data. Event data
  reaches every connector, and a reset does not remove an identifier from it.
- Start a backend's own client switched off, and review what it collects by itself. The consent gate
  covers only what the package hands to a connector.

### Consent

The client keeps one consent state, `TelemetryConsentState`: `'unknown'` (the start value),
`'granted'` or `'denied'`. The application sets it with `setConsent(state)`, before or after
`start()`. Only the application shell decides consent; a microfrontend cannot change it. Consent
governs what connectors receive:

- **Granted**: records and identity changes reach connectors at once.
- **Unknown**: records are held, up to 1000 of the shell's own records and up to 500 microfrontend
  records (the hold counts records, not bytes); when a limit is full the oldest record under it is
  dropped (a development build says so once). The latest identity is held
  too. A grant passes the consent
  change, then the held identity, then the held records in order, at most 100 records in one
  browser task, each further portion in a later task. A portion runs only while consent is granted
  and the consent source can be read, and the client checks the consent source before each portion.
  With
  `consent.holdWhileUnknown: false` those records are dropped instead of held, also a microfrontend
  record that arrives after a later grant.
- **Denied**: nothing reaches connectors except the consent change itself, and whatever was held
  is dropped. The client replaces the session and the device id with new ones, as `resetIdentity()`
  does, ends the open flow attempts of the shell's and the microfrontends' trackers and clears the
  page view that later records name in `caused_by_id`, so none of these joins records from before the
  denial to records made after a later grant. After a denial, records passed to connectors lack the
  six `context_user_*` identity fields (`context_user_data` stays) until the application calls
  `identify` again while consent allows it and that identity has been passed to connectors. An
  `identify` made while consent is denied is dropped. A microfrontend record produced while consent was denied, or before a denial,
  is dropped when it arrives, also after a later grant (see *Microfrontend reporting*).

With the default options a client that supplies connectors passes them no records and no identity
until the application calls `setConsent('granted')` (or sets `consent.unsetCountsAsGranted: true`),
because records made while consent is unknown wait in the hold of at most 1000. The consent options
are strict: `unsetCountsAsGranted` is on only when it is exactly `true`, and `holdWhileUnknown` is
off only when it is exactly `false`. With
`unsetCountsAsGranted` on, an unknown state, never set or set to `'unknown'`, counts as granted,
so nothing is held.

#### The consent source

A client with connectors needs two functions in `consent`: `consentSource` returns the answer the
application stored, and `consentWriter` stores a new one. Both work on one snapshot,
`TelemetryConsentSnapshot`: the state (`'unknown'`, `'granted'` or `'denied'`) and two markers, each
a string. The client makes the markers, and it asks the writer to store the three values together,
so that the source returns them in every tab of the application from then on. Both functions are
synchronous, and the writer makes no network call. The writer must throw when it could not store the
snapshot, for example because storage is full: the client takes a return as stored. If the writer
catches the error itself, the check about a second after a denial reads the older stored answer, and
a stored `'granted'` replaces the denial. Before anything is stored the source returns
state `'unknown'` and an empty string for each marker. Keep the snapshot where every tab reads it,
such as one `localStorage` key.

```ts
const KEY = 'app_consent';

const telemetry = createTelemetry({
  appName: 'shell',
  appVersion: '1.0.0',
  connectors: [backendConnector],
  consent: {
    consentSource: () =>
      JSON.parse(localStorage.getItem(KEY) ?? '{"state":"unknown","revocation":"","reset":""}'),
    consentWriter: (snapshot) => localStorage.setItem(KEY, JSON.stringify(snapshot)),
  },
});

function onConsentAnswer(answer: 'granted' | 'denied') {
  telemetry.setConsent(answer);
}
```

The client makes two markers. The revocation marker changes when consent changes to denied from a
state that is not denied, and once when a tab denies over a stored denial it only started under, so a
grant another tab could not store yet is dropped; the reset marker changes at every `resetIdentity()`. Another tab that
finds a changed marker applies the denial or the reset it missed. A marker never appears in a
record, a connector call or a tab message.

- **A client stores every change it makes.** Every valid `setConsent` call after start and every
  `resetIdentity()` call is stored through the writer inside the exclusive Web Lock
  `telemetry_<storagePrefix>_consent` (`telemetry_consent` without a prefix), in call order. A
  later `setConsent` call replaces an earlier one whose write under the lock has not started or has
  failed, and a later `resetIdentity()` replaces an earlier reset in the same way: the replaced change
  is not written under the lock and not announced. A replaced denial or reset has usually been passed
  to the writer at its own call. It has not when the source could not be read at that call, when a
  denial found a stored denial there that this tab knew already, or when the source or the writer itself made the call. Unless
  the stored state was already denied, the change that replaces a denial is stored with that denial's
  revocation marker, or with a new one if none was stored, so the other tabs still find the denial.
  For example, `'granted'`, `'denied'` and `'unknown'` set in a row pass the writer the denial and
  then the unknown, both with the same revocation marker. No
  network call and no connector handler runs inside the lock. A `setConsent` call for the state that is
  stored already calls no writer and posts no message, so a store subscriber may call `setConsent`
  with the state it was told. A tab that already knows the stored denial makes no
  marker for a further one, because `setConsent` cannot tell a user's answer from a repeated one, and
  neither does a tab that has no baseline yet, because its read at `start()` failed: a
  grant another tab asked for after that denial and could not store is then stored later. The change
  takes effect in the tab at once and is announced to the other tabs only after the write has finished. A denial and a reset
  are also stored at the call, before the lock is asked for, so they survive a reload, a redirect or
  a closing tab right after the call; a grant made right before the page unloads can stay unstored. A
  reset stores a change to unknown or denied that still waits for its lock with it, so a store that
  tells a subscriber does not have it undone; a grant that waits is stored by its own write. A write that fails
  (the read inside the lock or the writer throws) is logged, shows a development notice, and is tried
  again at a later successful check, ahead of any later write. When the failed write schedules a
  release, the first check after it, normally the release's own, does not try the write again and
  the next successful check does, so a writer that keeps failing does not loop. A consent state set
  before `start()` is not stored; resets called before `start()` are stored once, after start.
- **At `start()`** the client reads the source once, after it opened its tab channel and before the
  connectors learn the state. It reads it also when `setConsent` was called before `start()`, and
  the source's answer wins: that earlier call is neither stored nor announced. The markers read
  become the baseline and nothing is replayed for them. When that read fails and the first read that
  succeeds finds `'denied'`, a `setConsent('granted')` or `setConsent('unknown')` made before that read
  is dropped, connectors learn `'denied'`, and a later grant is stored. A returning user whose stored answer is
  `'granted'` starts granted and keeps the stored device id and session. The backup check starts
  right after the start pass.
- **The consent check** reads the source and applies what it finds: first a reset another tab made,
  then a denial it made, then the state, and then it takes the markers as applied. The client runs
  it on every tab message, every second while the page runs (the backup check), when the page
  becomes visible or is shown again, before each release portion, before the page-hide pass and
  before an immediate record, an `identify` call or a `setConsent` call that is not a denial, when the
  last check is more than one second old. A grant or unknown whose check finds another tab's denial is
  dropped; call `setConsent` again for a later grant. A check waits while a
  write of this tab is outstanding, and an `identify` or a `setConsent` other than a denial then makes
  no check. So a tab that has not checked for more than one second can pass a new identity or a grant
  to connectors before it applies another tab's denial, until its own write has run. Records wait for
  that write, except in the page-hide pass and in `destroy()`, which read the stored answer first and
  then pass them. What a check applies is neither stored nor announced, and a
  message alone never changes consent. A denial made in one page therefore stops delivery in
  another page within one second, also when no tab message arrives.
- **A source that cannot be read pauses the gate.** A source that throws, or returns anything else
  than a snapshot, a promise included, pauses the gate, at start and at every later read, also with
  `unsetCountsAsGranted` on; the client never throws, and a development build
  shows a notice, at most once a minute while the reads fail. During the pause connectors are
  told `'unknown'` once, nothing is released or added, records are dropped, also a microfrontend
  record made during the pause that arrives after it, and stored identifiers stay as they are. A denial the application sets then takes effect at once; the pause ends at the
  first successful read. A failing source never ends in a grant.
- A `setConsent` call the source makes while it runs takes effect first, and the source's answer
  after it. While a denial is stored at its call, a grant or an unknown the source or the writer
  sets is dropped, so a store that sets its own state again does not undo the denial. While a reset is
  stored, a grant is dropped, and an unknown takes effect, for example to ask the next user again; it
  also cancels a grant that still waits for its lock. A denial set there is always kept. A `destroy()` it makes leaves the answer unapplied. An event it records while it runs
  at start reaches no connector, and an `identify`, `resetIdentity` or `setConsent` call it makes
  then is handled as one made before start.
- **A client with connectors is locked** when it has no `consentSource`, no `consentWriter`, runs in
  a browser without the Web Locks API, or reads a snapshot without both markers at start. Its
  effective consent state is denied whatever `setConsent` sets, so connectors get
  `onConsentChange('denied')` once at start and after that no record, no identity change and no
  consent change. It writes nothing, runs no consent check and posts nothing, and a development
  build says so once, naming the cause. The configuration type requires both functions with
  connectors, so the first two causes happen only when the type is bypassed.
- A client without connectors never reads a source, calls a writer or uses a Web Lock, and needs
  neither.

Whether records made before an answer may be kept and passed on after a grant is the application's
decision under its own privacy rules. Set `consent.holdWhileUnknown: false` to keep no
record from before the answer. An identity given with `identify` is still held then, and passed to
connectors on a grant.

Consent also decides where a client with connectors keeps the device id and the session. While the
effective state is granted they are in `localStorage`; while it is unknown or denied they live in
memory only and both keys are removed. A denial also replaces both; a change to unknown keeps them.
See *Identifiers the SDK stores*.

At `start()` every connector's `onConsentChange` gets the effective state once, followed by an
identity given before start if the state allows it. `onConsentChange` is called again only when
the effective state changes; setting the same state passes nothing.

`identify(id)` keeps stamping later records as before, and passes the identity to connectors as
consent allows. While a user is identified, `identify` with a different id (compared strictly, so
`1` and `'1'` differ) is taken as `resetIdentity()` followed by `identify(id)`, and a development
build says so: connectors get the cleared identity first, and no record made for the earlier user
reaches a connector after the call. `identify` after anonymous use, the first one after a page load
or a reset, and `identify` of the same id again are no reset. `resetIdentity()` clears the stamp
and, after start, passes a cleared identity (`undefined`) at once, whatever the consent state,
because it carries no identity. In a client with
connectors it also replaces the session and the device id with new ones, so the next user's records
share neither with the previous user's.

The user is compared in memory only, so a page load starts with no known user and an `identify` after
it is no reset. Call `resetIdentity()` before a sign-out that redirects or reloads the page:
otherwise the next user to sign in continues the previous user's session and device id.

A call to `setConsent`, `identify` or `resetIdentity` made from a connector handler waits until the
current gate step finishes, then runs in order. A change a connector handler asks for is stored but
not announced. A consent check a handler causes, by an event it dispatches, runs right after that
step too, before the calls that wait. When a handler hides the page, or the consent source does
while a consent check reads it, or the source or the writer does while a denial or a reset is stored
at its call, `onFlush` follows those calls, so every connector hears of a denial or a reset first.
After `destroy()` nothing reaches connectors. Called from a connector handler, `destroy()` returns
to the handler first; the last records, `onFlush` and `onShutdown` follow as soon as the current
gate step finishes. A consent change or a cleared identity being passed still reaches every
connector before that. A denial or a reset made in the same handler before `destroy()` is told and
stored first; one made after it is ignored, and the last records still leave. Calls made after
`destroy()` do nothing, with one exception, the same whoever called `destroy()`:
`setConsent('denied')` or `resetIdentity()` called from a connector handler while the last changes
and records are passed, so before `onFlush`, is told to every connector and stored. Asking the
connectors to flush is a gate step too, so all of this holds inside `onFlush`.

#### Other tabs

A client with connectors and a consent source tells the application's other open tabs about
`resetIdentity()` and `setConsent`, over a `BroadcastChannel` named `telemetry_tab_sync` (`telemetry_<storagePrefix>_tab_sync`
with a prefix). The message says only which of the two happened. It carries no consent state, no
marker, no user id, no device id and no session. A tab that gets a message of either kind runs the
consent check; the message itself changes nothing.

- **`resetIdentity()` reaches every open tab.** Each tab whose check finds a changed reset marker
  clears its user id, replaces its own session and device id, and passes the cleared identity to its
  connectors, once for each reset. Tabs under a grant end on one
  stored session; each keeps its own device id until its next page load. The other tabs stay
  anonymous until their own code calls `identify`.
- **`setConsent` reaches every open tab through the consent source.** Each tab reads its consent
  source and applies the answer it returns. A tab reads the answer as it is when it checks, and a
  changed revocation marker makes it apply a denial it missed, so a denial followed at once by a grant
  reaches it as a denial and then the grant.
- Another tab's `resetIdentity()`, or its `identify` of a different user, can displace a denial whose
  tab had already finished storing it, which can put a granted state back.
- A change made in a connector handler while a change from another tab is being applied takes
  effect in that tab only.
- When a tab applies a denial or a reset another tab made, it calls the application's
  `onIdentityCleared({ reason })` once, with `'consent-revoked'` for a denial (also when a reset came
  with it) or `'remote-reset'` for a reset, after its connectors were told and outside the consent
  gate's work, so the callback may call `identify`, `setConsent` or `destroy`. It is never called
  for a change this tab made itself, while the consent source cannot be read, or after `destroy()`.
  The client never identifies the earlier user again by itself. Its result is not awaited; a throw
  or a rejected promise is caught and shown as a development notice.
- **Identify the current user again on `'remote-reset'`** when your application identifies a different
  user in every open tab, for example because each tab handles a sign-in event. Each tab's `identify`
  of a different user makes a reset of its own. Each tab then applies the reset of another tab and
  clears the user it has just identified, so without that call every tab can end anonymous. Tabs that
  each call `resetIdentity()` and then `identify` can end anonymous the same way. The `identify` call
  in the callback makes no further reset.
- A message takes a moment to arrive, and a tab that is closed, frozen or in the back/forward cache
  gets none. A running tab finds the change on its next check, within one second; a suspended page
  finds it when the browser next runs the page. A record made in that gap carries the tab's earlier
  identity and identifiers.
- Any script on the origin can post on the channel. It cannot change consent or reset an identity
  that way, because a check changes a tab only when a stored marker changed.
- Without `BroadcastChannel`, or when the channel cannot be opened, no message crosses between
  tabs; a development build says so in the console; the client still starts, reads the source at
  start, stores its own changes, and the other tabs find them on their next check. A client without
  connectors, or a locked client, opens no channel.

The shipped collector does not read the consent state, so an application that uses only the
collector delivers as before. Gate it yourself by calling `start()` only once the user has agreed.

`collector` switches the shipped collector (the queue and its POST). It defaults to on without
connectors. A client with connectors does not use it: the switch is ignored there, and a
development build says so in the console.

Rules for connector code:

- A handler runs either inside the call that made the record or the change, on the caller's stack, or
  in a later task, as for records released after a grant. Rely on neither, and keep handlers cheap.
  Connectors are called one after the other, in the order they were given.
- Never record from a handler, including after an `await`. A record made synchronously inside a
  handler is dropped.
- Catch your own requests. A handler that throws or rejects is contained and does not stop other
  connectors, but its work is lost.
- The page-hide flush may be the last call a connector gets: no shutdown follows when the page
  closes. Requests sent then with `keepalive` or as a beacon share the browser's 64 KiB allowance
  with every other such request from the page.
- Each record is a deep-frozen copy, the same one every connector receives. Do not try to change it.
  The copy holds JSON-like data only: a date becomes its ISO string, a map a plain object with
  string keys, a set and byte data (typed arrays, `ArrayBuffer`, `DataView`) arrays, a number that
  is not finite becomes null, an undefined property is left out and an undefined array item becomes
  null. Data with no JSON form (a function, a symbol, a bigint or a cycle) never reaches a
  connector; the failure is logged.

With no connector and the collector off, a production build stays silent: `start()` registers no
plugin, installs no listener and writes nothing to storage, and recording calls return at once.

## Declared events

Give the client an event catalog as a type parameter. The catalog maps each event name to its data
shape. All names share one first segment, the namespace, and the `namespace` option must repeat it:

```ts
type ShellEvents = {
  'shell.menu_opened': { menu: string };
  'shell.search_used': { length: number };
};

const telemetry = createTelemetry<ShellEvents>({ appName: 'shell', appVersion: '1', namespace: 'shell' });
telemetry.start();
telemetry.record('shell.menu_opened', { menu: 'main' });
```

`record(name, data)` only accepts declared names and their data shapes; anything else fails to
compile. It returns nothing, never throws (a failing plugin hook is reported, once per hook function
in a development build), and the catalog leaves nothing in the built code. Names need at least two
segments, and the namespaces `frontx`, `page_view`, `session_start` and any starting with
`autocapture_` are reserved. A namespace is 1 to 64 characters: a lower-case letter, then
lower-case letters, digits, `_` or `-`. The catalog type does not check these characters; the
shell's receiver refuses a microfrontend payload whose namespace breaks the rule. A microfrontend
can check its own catalog with the exported `CatalogCheck<Catalog, 'namespace'>` type. Without a
catalog, the client's `record` cannot be called and the client needs no `namespace`; `logEvent` keeps
working as before. A microfrontend's reporter takes a `namespace` with or without a catalog.

Declared names are lower case: the catalog type refuses a name with an upper-case letter. The naming
convention for a declared name: after the namespace, name an object and then what happened to it,
in the past tense, as in `orders.order_created`. The convention is not checked when a record is made
(a lint rule in the templates repository checks it), so a record whose name breaks it is still
delivered.

`catalogVersion` is one short string for every event the catalog declares in one build, so a
backend can tell apart the data shapes of two builds that are live at once. Each record made through
`record()` carries it as `context_catalog_version`; other records do not. A microfrontend's reporter
takes its own `catalogVersion`, and the shell stamps it on that microfrontend's declared events.

The data of a record made through `record()`, the dialog, action and error calls, a flow tracker or a
microfrontend report may take at most 2048 bytes as JSON in UTF-8; a larger one is dropped before it
reaches a connector, and a development build says so. `logEvent` and automatic capture are not capped.

## Dialogs, actions and errors

```ts
telemetry.recordDialogOpened('delete_user');
telemetry.recordAction('delete_user.confirm', 'destructive');
telemetry.recordDialogClosed('delete_user');
telemetry.reportError('save_failed');
```

Identities and error kinds are names you assign: 1 to 64 characters, a lower-case letter first,
then `a-z`, `0-9`, `_`, `.` or `-`. There is no label parameter, so a visible label never becomes an
identity. A value that is not such a name, or an action kind other than `'primary'` and
`'destructive'`, is refused and logged (with `verbose`) without the value; nothing is recorded.

In a client with connectors, `start()` adds window `error` and `unhandledrejection` listeners and
`destroy()` removes them last. They record `frontx.error_occurred` with `error_kind`
`uncaught_error` or `unhandled_rejection`, read nothing from the event and do not cancel it. A
client without connectors adds neither. An error event never carries a message or a stack. At most
10 error events of one kind and 30 in total are recorded in any 60 seconds; the rest are dropped
silently. Error entries from microfrontends have a separate allowance with the same numbers, shared
by all microfrontends. Catch your connector's own request failures: an unhandled one shares the
`unhandled_rejection` allowance with the application's.

## Flows

```ts
const checkout = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
checkout.start();
checkout.stepViewed('address');
checkout.validationFailed('email', 'format');
checkout.stepCompleted();
checkout.stepViewed('payment');
checkout.stepCompleted();
checkout.complete();
```

Declare each flow once: a flow identity and its ordered step identities, 1 to 50, each a name as
for dialogs and actions, none twice. A form is a flow of one step. A declaration that is not valid
is logged (with `verbose`) and gives a tracker that records nothing. The tracker only observes; the
application shows the steps and tells the tracker.

| Call | Records |
| ---- | ------- |
| `start()` | `frontx.flow_started`, on the first step. A start during an open attempt ends it with no record. |
| `stepViewed(stepId)` | `frontx.flow_step_viewed`; the step becomes the current step. |
| `validationFailed(fieldId, failureKind)` | `frontx.flow_step_validation_failed` with `field_id` and `failure_kind`, never the entered value or the message. |
| `stepFailed()` | `frontx.flow_step_failed`. |
| `stepCompleted()` | `frontx.flow_step_completed` with `duration_ms` since the step was viewed, or since start. |
| `stepWentBack()` | `frontx.flow_step_went_back`, naming the step left; call `stepViewed` for the step shown next. |
| `complete()` | `frontx.flow_completed` with `duration_ms` since start; closes the attempt. |
| `cancel()` | `frontx.flow_discarded`; closes the attempt. Call it only on the user's explicit cancel. |

Every record carries `flow_id`, `step_id`, `step_position`, `step_count`, `attempt_id` (a new
`crypto.randomUUID()` for each `start()`) and `sequence_number` (1 for flow started, one higher for
each later call of the attempt). Durations come from `performance.now()`, rounded to whole
milliseconds. A call before `start()`, after `complete()` or `cancel()`, or a `stepViewed` of an
undeclared step is refused and logged, records nothing and takes no number; a `validationFailed`
with a value that is not a valid name is refused and logged but takes its number. No call throws.

There is no abandonment event: the tracker installs no listener, so a user who closes or leaves the
page leaves an attempt with no closing record, which a backend reads as incomplete. The attempt
lives in memory, so a reload starts over with a new attempt.

`resetIdentity()`, in this tab or another, ends every open attempt of the shell's trackers with no
record, so one attempt never spans two users: call `start()` again for the next user. In a client with
connectors a denial does the same: call `start()` again after a grant. A tracker in a microfrontend
reads the shell's generation through its reporter's report context, so a reset or
an applied denial in the shell ends its open attempt the same way.

## Two builds

The main entry is built twice. `dist/` is the production build. `dist/development/` is the
development build, resolved through the `development` export condition (Vite uses it in dev mode).
Only the development build carries the inspector: each enriched record is shown as one grouped
console entry, the latest 1000 are kept for `getRecords()`, and notices explain the setup (for
example that no connector is configured). The inspector shows every record the application makes,
before the consent rules, so it also lists records the gate holds or drops; it is not a log of what
connectors received. In production `getRecords()` returns `[]`.

## Changes in 0.4.0 to 0.6.0

An application that uses 0.5.0 changes the following for 0.6.0:

- Remove code that stores the denied state itself, with a revocation marker of its own, before
  `setConsent('denied')` and a reload. `setConsent('denied')` stores the denial before it returns. With
  that code left in, the client takes the application's marker for another tab's denial: the denial
  stands, but a `setConsent('granted')` made right after it is refused and `onIdentityCleared` is called.
- `setConsent('denied')`, `resetIdentity()` and an `identify` of a different user call the consent
  source and the consent writer before they return, on the caller's stack. Keep both cheap and
  synchronous. The write under the Web Lock still follows.
- A microfrontend built with the 0.4.0 or 0.5.0 reporter must be rebuilt with this version. That
  reporter writes `protocol_version: 1`, which this receiver refuses, so its records are lost until
  then.
- `createTelemetryReporter` requires `reportContext`, a function that returns the shell client's
  `reportContext()`. A reporter without it drops every record silently.
- The catalog type refuses a declared name with an upper-case letter, so a catalog with such a name
  fails to compile.
- A declared event whose data takes more than 2048 bytes as JSON is dropped.
- `identify` with an id other than the one identified is taken as `resetIdentity()` followed by
  `identify(id)`, so pending records are dropped. A call to `resetIdentity()` before it is not needed.
- An application that identifies a different user in every open tab must call `identify` with the
  current user again when `onIdentityCleared` reports `'remote-reset'`. Without that call every tab
  can end anonymous. See *Other tabs*.

An application that uses 0.4.0 changes the same, has no such code to remove, and also changes the
following:

- `consent.source`, which returns a state, is replaced by `consent.consentSource`, which returns a
  snapshot `{ state, revocation, reset }`.
- `consent.consentWriter` is required beside the source, and the browser needs the Web Locks API.
- A configuration that still has `consent.source` fails to compile. Passed without type checking, it
  leaves the client locked to denied, so connectors receive nothing; a development build shows a
  notice and a production build shows none. See *Consent*.

0.4.0 to 0.6.0 change the following:

- Consent: connectors receive records and identity changes only as consent allows. New
  `setConsent(state)` and `resetIdentity()` client methods, a `consent` option
  (`unsetCountsAsGranted`, default `false`; `holdWhileUnknown`, default `true`), and the
  `TelemetryConsentState` type. With the defaults, connectors get no records and no identity until
  consent is granted; records made before that are held, up to 1000 of the shell's own records and up
  to 500 microfrontend records. The shipped collector is unchanged.
- Microfrontend reporter: the entry `@gears-frontx/telemetry/reporter` exports
  `createTelemetryReporter(options)`, which lets a microfrontend hand declared events to the shell
  through the host's channel. It stays silent and prints nothing when the shell does not accept
  reports. A size check keeps its minified and gzipped build at most 1400 bytes. The reporter entry has
  no development build.
- Payload schema: `telemetryReportPayloadSchema` and the `TelemetryReportPayload` type describe
  what a reporter sends. A payload states `protocol_version: 2`; the receiver refuses any other version.
- Receiver: the client's `receiveReport(payload)` checks a payload and records each accepted entry
  with declared attribution, adding `context_mfe_namespace`, `context_mfe_produced_time` and
  `context_mfe_attribution: 'declared'` to the record.
- Report context: the client's `reportContext()` returns `{ generation, page }` (the
  `TelemetryReportContext` type), which a reporter stamps on each record when it makes it. The
  receiver drops an entry made before a reset or an applied denial.
- Report context callback: the `onReportContextChange` option is called with the report context as
  the last step of `start()` and at every change of it, so a shell can keep a shared value current.
- Page key: the `pageKey` option returns what counts as a page for a location, so a router that keeps
  the screen in the query gets a `page_view` for each screen. Without it a page is a path.
- Consent hold: records from microfrontends have their own limit of 500 in the hold, separate from
  the 1000 for the shell's own records.
- Late microfrontend records: the receiver drops a record made at a time when the shell dropped its
  own: before `start()`, while consent was denied or before a denial, while it was unknown with
  `holdWhileUnknown: false`, or during a pause. 0.4.0 and 0.5.0 drop only the ones made while consent was
  denied or before a denial.
- Cleared identity callback: the `onIdentityCleared` option is called after the client applied a
  denial or a reset of another tab, so the application can identify its user again. See *Other tabs*.
- Catalog version: the `catalogVersion` option of the client and of the reporter puts the version of
  the event catalog on declared events, as `context_catalog_version`. See *Declared events*.
- Identifier storage: a client with connectors keeps the device id and the session in
  `localStorage` only while consent is granted, and in memory otherwise. `resetIdentity()` and a
  denial replace both in such a client. A client without connectors stores them as before.
- Consent source and writer: `consent.consentSource`, a synchronous function that returns the stored
  consent snapshot (the state and two markers), `consent.consentWriter`, which stores one, and the
  `TelemetryConsentSnapshot`, `TelemetryConsentSource` and `TelemetryConsentWriter` types. Both
  are required with connectors. The client makes a revocation marker and a reset marker, and stores
  every change it makes through the writer inside a Web Lock. It stores a denial and a reset also
  inside the call that makes them, before it asks for the lock, so they survive a page that unloads
  right after the call. A client with connectors and no
  source, no writer or no Web Locks API is locked to denied. See *Consent*.
- Consent check: the client reads the source on every tab message, every second, when the page
  becomes visible or is shown, before each release portion, before the page-hide pass and before a
  stale immediate record. A changed marker applies a missed denial or reset, so a denial in one page
  stops delivery in another within one second without a tab message. A source that cannot be read
  pauses the consent gate instead of denying.
- Release in portions: a grant releases the held records at most 100 in one task, in arrival order.
- Tab sync: a client with connectors tells the application's other open tabs about
  `resetIdentity()` and `setConsent` over a `BroadcastChannel`, after the write has stored the change.
  A message makes the receiving tab run its consent check, and a tab applies a reset once when the
  reset marker changed. See *Other tabs*.
- Autocapture reads less: the text of an anchor, button or label leaves out what a `textarea`,
  `select`, `input` or editable region inside it holds. Such a control (an `input` of type `button`,
  `checkbox`, `submit` or `reset` excepted), and every element inside an editable region, gives only `name`, `id` and `aria-label`: no text, `href`, `class`, `title` or
  `$external_click_url`. See *PII*.
- Autocapture values: `$el_attr_href`, `$external_click_url` and `$el_attr_class` are truncated at
  1000 characters, like the other captured values.
- History methods: `destroy()` puts back `pushState` and `replaceState` only while the client's own
  wrapper is the current one. A wrapper another client or tool added after `start()` stays and keeps
  working, and the destroyed client's wrapper under it records and stores nothing.
- Server: without a `window`, `identify()` and `logEvent()` do nothing, as `start()`, `plugin()` and
  `destroy()` do, and so do the recording, consent and report methods 0.4.0 to 0.6.0 add. An event logged on
  a server is not sent.

- `destroy()` called from a connector handler returns before `onFlush` and `onShutdown` run. In 0.4.0
  they run inside the call. See *Connectors*.
- `destroy()`: when no teardown hook threw, an error from the final send is thrown after the
  connectors are flushed and shut down, not at once.
- The plugin context's `logEvent` returns `TelemetryRecord | undefined`. It is `undefined` only
  in a production build with no connector and the collector off, where plugins are never set up.
- `TelemetryConfig` is an intersection that holds a union, which ties `connectors` to
  `consent.consentSource` and `consent.consentWriter`. An interface cannot extend it, and
  `Omit<TelemetryConfig, ...>` passed back to `createTelemetry` fails to compile. Extend or pick from `TelemetryConfigCommon`, which has
  every option but `connectors`, `consent` and `namespace`.

## Microfrontend reporting

A microfrontend creates a reporter typed by its catalog of declared events and records them; the
`namespace` option is the catalog's shared first segment, so every event name starts with it. A
microfrontend that declares no events creates the reporter with no type argument and still gives its
namespace: the shell refuses a payload without one. The shell
receives the payloads with `receiveReport`. Inside unmount, the wiring calls `flush()` and then
`dispose()`, so records still pending reach the shell before the microfrontend leaves. That needs the
shell's answer to the accepts-reports question: with no answer yet, `flush()` sends nothing and
`dispose()` drops the records.

The reporter keeps the `data` object you pass until it hands the record over, up to 1 second later or
longer while the shell has not answered. It makes no copy, so a change you make to the object
meanwhile is sent: pass an object you do not change afterwards.

```ts
import { createTelemetryReporter } from '@gears-frontx/telemetry/reporter';
import type { TelemetryReportContext, TelemetryReportPayload } from '@gears-frontx/telemetry';

// Written by your application over its own transport; it is not part of this package or of the
// microfrontend bridge.
interface TelemetryAdapter {
  /** Hands a payload to the shell, whose handler calls `client.receiveReport(payload)`. */
  sendReport(payload: TelemetryReportPayload): void | Promise<void>;
  /** Calls the listener with the shell client's `acceptsReports()`; returns the unsubscribe. */
  onAcceptsReports(listener: (accepts: boolean) => void): () => void;
  /** The shell client's current `reportContext()`. */
  currentReportContext(): TelemetryReportContext;
}
declare const telemetryAdapter: TelemetryAdapter;

type BillingEvents = {
  'billing.invoice_opened': { id: number };
};

const reporter = createTelemetryReporter<BillingEvents>({
  namespace: 'billing',
  entryId: 'billing-entry',
  send: (payload) => telemetryAdapter.sendReport(payload),
  acceptsReportsSource: (listener) => telemetryAdapter.onAcceptsReports(listener),
  // The shell client's report context, read for each record the reporter makes.
  reportContext: () => telemetryAdapter.currentReportContext(),
  // Optional: put on every payload as `catalog_version`.
  catalogVersion: '2025.06',
});
reporter.record('billing.invoice_opened', { id: 42 });

// inside unmount
reporter.flush();
reporter.dispose();
```

With `catalogVersion` every payload carries it as `catalog_version`. The shell keeps a version of at
most 32 characters, as given (an empty string and control characters included), and stamps it as `context_catalog_version` on the payload's declared events, not
on its dialog, action, error or flow events; a longer one is left off, the events are kept, and a
development build says so once for the namespace. The version is declared by the microfrontend and
not verified.

The reporter also offers `recordDialogOpened`, `recordDialogClosed`, `recordAction` and
`reportError`, with the client's parameters; `@gears-frontx/telemetry/reporter` also exports the
`TelemetryActionKind` type of `recordAction`'s kind. It sends the values as given and installs no error
listener; the shell's receiver checks each value, drops an entry that fails on its own and keeps
only the fields of its kind.

The reporter also offers `createFlowTracker(declaration)`, with the client's tracker; the entry also
exports the `TelemetryFlowDeclaration` and `TelemetryFlowTracker` types. Its tracker refuses calls
out of order as the client's does, silently, and sends identities as given: the shell's receiver
checks each flow entry's values and drops one that fails on its own. For a declaration the client
accepts, the shell and the microfrontend number the same calls the same way. The reporter's tracker
records nothing when the declaration's step list is missing, empty or not a list.

Every record is stamped, when it is made, with the shell's report context: `reportContext` returns
the shell client's `reportContext()`, `{ generation, page }`, the consent gate's generation and the
record identifier of the current page view (`null` with navigation capture off, before the first
page view, and after a reset or a denial until the next page view). A record the reporter cannot stamp, because the function is missing, throws or returns no
numeric `generation`, is dropped silently, so in a shell whose client has no `reportContext()` every
record is dropped. Each payload states `protocol_version: 2`; upgrade the shell and its
microfrontends' reporters together, as *Changes in 0.4.0 to 0.6.0* describes.

When the shell shares the report context with microfrontends as a pushed value, give the client an
`onReportContextChange` callback and store its argument in the shared value:

```ts
const client = createTelemetry({
  // ...the shell's other options
  onReportContextChange: (context) => shared.set('telemetryReportContext', context),
});
```

The client calls it once as the last step of `start()`, when records already carry the session, the
device and the application, so no separate first read is needed. It is called also when a start step
throws, before `start()` throws. After that the client calls it for every
change: after `resetIdentity()`, an `identify` of a different user, an applied denial and a page
view, each before the call that caused the change returns, and after a consent check or a consent
write that applied a denial or a reset of another tab, before `onIdentityCleared`. It never gets the
same value twice in a row. A call the callback makes on the client runs at once, and the change it
causes is told after the callback returns; a callback that causes a change every time is stopped
after 100 calls. A throw or a rejected promise is caught and shown as a development notice. Every
client calls it, also one whose `acceptsReports()` is `false`, but nothing is called without a
`window` or after `destroy()`.

On the shell side, the handler passes each payload to `client.receiveReport(payload)`. The receiver
refuses the whole payload whose `protocol_version` is missing, not a positive integer or not 2 (with a
development notice, once per version, for another version), before it reads anything else. It drops,
each on its own, an entry whose `generation` is not the shell's current one, so a record made before
a reset or an applied denial never reaches a connector after it, and logs the count once per
payload; and an entry whose `page` is present and not a record identifier. An accepted record's
`caused_by_id` is the page its entry states. Both values are declared by the microfrontend and not
verified. The receiver also refuses the whole payload for the shell's own namespace, a second entry identity for a namespace
that is already held, more than 64 namespaces, a namespace that breaks the namespace rule (see
*Declared events*) or is reserved, and an entry identity over 256 characters. An entry whose event
name is over 128 characters or whose data is over 2 KB is dropped on its own while the rest of the
payload goes on. A development build shows a notice for the shell's namespace, a second entry
identity, the 64-namespace limit, a namespace or entry identity that is too long, an event name that
is too long and data that is too large; the other refusals are only logged. In a client with
connectors, the receiver also drops an entry whose `time_produced` falls at a time when the shell
dropped its own records: before the client's start, while consent was denied or before a denial,
while consent was unknown with `holdWhileUnknown: false` or before that, or during a pause. Such a
record never reaches a connector, however late it arrives; one made in the same millisecond as the
end of such a time is dropped too. The drop is logged once per payload
with its count. The times are read from the page's monotonic clock, as milliseconds since the
epoch (`performance.timeOrigin + performance.now()`, rounded to a whole millisecond), so a change
of the system clock does not move them; a payload built by hand can still state a later
production time.

These per-entry drops are the receiver's. A transport that validates a payload against
`telemetryReportPayloadSchema` before it calls the handler refuses the whole payload, up to 100
entries, when one entry fails the schema: an entry without `kind`, `name` or `time_produced`, or
with a field of the wrong type, such as a `generation` that is a string or a `page` that is a
number. The receiver never sees such a payload. The schema checks types only, so an entry with a
wrong value or length passes the schema and is dropped on its own by the receiver.

The template wiring (transport, schema registration, shell handler and the accepts-reports signal)
lives in the templates repository; this package has no framework-plugin entry.

## Framework integration

There is no app-wiring entry point in this package. The FrontX framework lives in template
territory, published from a repository of its own, and no ecosystem package may import template
territory at the source level - see
`packages/ai-tooling/guidelines/ecosystem-boundaries.md`. Binding this SDK to an app's
lifecycle or event bus is therefore template-side work, and this package exposes no API for it.
Create the client with `createTelemetry`, `start()` it where the app boots, `destroy()` it on
teardown.

## Locale plugin

Injects the current locale into every event record, normalized to BCP 47.

```ts
import { createTelemetry, telemetryLocalePlugin } from '@gears-frontx/telemetry';
import i18next from 'i18next';

createTelemetry({ appName: 'my-app', appVersion: '1.4.2' })
  .plugin(telemetryLocalePlugin(i18next))
  .start();
```

The plugin takes any `LocaleSource` - an object with a `language: string` property, read fresh on
every event. An `i18next` instance satisfies it directly; anything else needs a one-line adapter:

```ts
telemetryLocalePlugin({ get language() { return intl.locale; } });
```

Without it, `context_language` falls back to `navigator.language`, unnormalized.

## Writing a plugin

A plugin is `{ name, setup }`. `setup` receives a context with the normalized config, a `logEvent`,
session accessors, a logger, and `addHook`:

```ts
telemetry.plugin({
  name: 'tenant',
  setup: (context) => {
    context.addHook('event', (record) => {
      record.context_tenant_id = tenantId;
    });
  },
});
```

`context` and `record` are typed contextually, so there is nothing to import.

The `event` hook runs on every record before it is queued, so it can enrich or overwrite fields.
`start` and `destroy` hooks are also available. Plugins are keyed by `name`, so registering the
same name twice keeps the last one. `plugin()` ignores falsy arguments and is chainable.

## Autocapture

When `autocapture` is on, the SDK listens for `click`, `change` and `submit` on `document` (capture
phase, passive). A captured event is named `autocapture_{type}` and carries the element's tag name
(`$el_tag_name`), its text for anchors, buttons and labels (`$el_text`), and a safe
subset of its attributes (`$el_attr_*`). Anchor clicks also get `$el_attr_href`, plus
`$external_click_url` when the host differs from the current page. Each value is truncated at 1000
characters. Text the user typed or chose is left out; see *PII*.

### Opting out

Add `data-telemetry-no-capture` to an element to suppress capture for its subtree. Only presence
matters - the value is never read, so the bare attribute, `="true"` and anything else all opt out.
Remove the attribute to opt back in.

> Earlier builds suppressed only on the literal `="false"` and ignored everything else, so markup
> written against that reading keeps working - but drop the value, it means nothing now.

### Element hooks

Any element can register a hook that governs how autocapture treats events from its subtree:

```ts
import { telemetryElementHookKey } from '@gears-frontx/telemetry';

el[telemetryElementHookKey] = () => ({
  context: {
    context_service_name: 'settings-panel',
    context_service_version: '1.0.0',
    context_call_chain: ['settings-panel'],
  },
  data: { section: 'appearance' },
});
```

The key is a `Symbol.for` registry symbol, so hooks work across multiple copies of the SDK loaded
on the same page. On each captured event, autocapture walks from the target element up through its
ancestors (crossing shadow-root hosts) and invokes every hook it finds:

- returning `{ capture: false }` from **any** ancestor hook suppresses the whole event;
- the closest hook returning a contribution wins its entire field set - `context` and `data` are
  never mixed across hooks, so a partial return means "this hook contributed nothing";
- `data` merges *underneath* autocapture's own keys, which always win. Keys starting with `$` are
  reserved for the SDK and are stripped from a hook's `data`;
- a hook that throws does not drop the event; that element degrades to no contribution and the
  error is rethrown after the event is emitted, so it reaches `window.onerror`.

Only `context_service_name`, `context_service_version` and `context_call_chain` may be set through
a hook - anything else is dropped, and most other record fields are overwritten by built-in plugins
before send anyway.

Set `context_call_chain` whenever you set `context_service_name`: the built-in `appInfo` plugin
prepends the app name and warns if the resulting chain does not contain the service. The value must
be the registering element's complete chain below the app - the SDK never stitches chains together
across hooks.

The hook is a cross-package, cross-deployment contract: reader and writers can be on different
versions at once. Evolve it additively only. A semantic change to a field, or to the suppression or
merge behavior, needs a new `telemetryElementHookKey` registry string, not a new meaning for the
existing one.

## PII

Autocapture applies redaction before recording element values. A `password` or `hidden` input, or an
element whose `name` or `id` looks sensitive (`cvv`, `ssn`, `cardnum`, `pwd`, `routing`, and
similar), anywhere on the walked path drops the whole event, not just that element's fields. On
`select`, `textarea`, any `input` whose type is not `button`, `checkbox`, `submit` or `reset`, and
an editable region (`contenteditable`) with every element inside it, only `name`, `id` and
`aria-label` are read. So a link inside an editor is recorded without its text and `href`, and the
text of a label leaves out whatever a control or an editable region inside the label holds. Values
matching credit-card or US-SSN patterns are dropped. This is a safety net, **not** a compliance
guarantee. Audit what your own markup exposes, and use the opt-out attribute or an element hook on
any subtree that renders personal data.

### Identifiers the SDK stores

Two keys in `localStorage`, both owned by the SDK, and a third beside them in a client with
connectors. `storagePrefix` is inserted into each when set, so a second client on the same origin
can keep its own. A client with connectors keeps them there only while consent is granted; the
rules follow the table.

| key | holds | lifetime |
| --- | --- | --- |
| `telemetry_device_id` | a UUID sent as `context_device_id` on **every** record | persists until the key is removed; with connectors, also removed whenever consent is not granted and replaced by a denial and by `resetIdentity()` |
| `telemetry_session` | the current session id, start time and last activity | replaced when `sessionDuration` elapses without activity; with connectors, also removed whenever consent is not granted and replaced by a denial and by `resetIdentity()` |
| `telemetry_identifier_markers` | with connectors only: the two consent markers the stored pair was written with | written after the pair and removed with it |

`context_device_id` is a persistent pseudonymous identifier: it is not derived from anything the
user typed, and `identify()` does not affect it, except that in a client with connectors an
`identify` of a different user replaces it, as `resetIdentity()` does. It does correlate every event
from this browser across sessions, reloads and signed-out visits. Treat it as personal data in your
own privacy assessment, and disclose it wherever you disclose cookies.

A client with connectors writes the two keys only while consent is granted:

- **Granted** (set before or after `start()`, or unknown with `consent.unsetCountsAsGranted: true`):
  both keys are in `localStorage`, recorded with the consent markers they belong to. A stored device
  id and a stored session that is still active are taken over only when their markers are the
  current ones, so a returning user keeps them and no tab takes up a pair from before a denial or a
  reset. Have the consent source return `'granted'` for that; its answer at start replaces a
  `setConsent` call made before `start()`, and a client that starts without the grant removes the
  stored keys. A pair an earlier version stored, with no markers beside it, is taken over once, at
  a start under a stored grant whose markers are both empty.
- A grant set with `setConsent` is written once the consent writer has stored it; until a tab's own
  consent change or reset is stored, that tab takes up and writes no stored pair.
- **Unknown or denied**: the keys are removed, and removed again each time the consent source is read
  with such a state; a change from granted removes them at once. A denial also gives a new device
  id and session. Records still carry a device id and a session. They live in memory and end with
  the page.
- `resetIdentity()` replaces both and removes the stored ones at once. Under a grant the new pair is
  written once the reset is stored; otherwise it stays in memory.
- When `localStorage` throws, records keep their identifiers from memory.
- Every client on one origin and storage prefix must use the same `consent.unsetCountsAsGranted`;
  with different settings they keep removing each other's stored pair while the answer is unknown.

A client without connectors, which sends through the collector only, writes both keys from
`start()` whatever the consent state, and `resetIdentity()` leaves them as they are. For that
client, `enabled: false` does not stop either key from being written - it only skips the POST (see
`enabled` above) - so gate `start()` itself on consent if the device id must not be written before
then.

To forget a device, remove the key, then build a new client and `start()` it — a client is
single-use, so the id is minted by the next client's `start()`:

```ts
localStorage.removeItem('telemetry_device_id'); // or `telemetry_${storagePrefix}_device_id`
```

## Browser support

Modern evergreen browsers. Requires `fetch`, `localStorage`, `crypto.randomUUID` and `Intl.Locale`.
No polyfills are bundled.

## Known gaps

The SDK is being extracted from an internal codebase. These are tracked and will change:

- `url` defaults to same-origin `/api/events` - set `url` explicitly.
- The queue is cleared before the POST and a rejected `fetch` only reaches `console.error`, so a
  failed send drops that batch. There is no retry.
- The request body uses a Kafka REST Proxy envelope and stringifies each nested object field, so
  `data: { a: 'b' }` arrives as `data: { a: '"b"' }`. A pluggable transport will replace it.
- `Content-Type` is not configurable.
- Several `context_*` record fields are declared but never populated (tenant, user profile,
  screen size, touch support, DOM element id and value).

## Development

Node >=24.14.0, npm workspaces.

```sh
npm run build --workspace=@gears-frontx/telemetry            # both builds, then their checks
npm run type-check --workspace=@gears-frontx/telemetry
npm run type-check:test --workspace=@gears-frontx/telemetry
npm run test:unit --workspace=@gears-frontx/telemetry        # vitest, happy-dom
node scripts/run-monorepo-unit-tests.mjs --run --project=telemetry
npm run test:e2e --workspace=@gears-frontx/telemetry         # Playwright on src/, not run in CI
npm run demo:telemetry                                      # browser example on port 5273
```

`npm run build` makes three bundles, each as cjs and esm: `index` and `reporter` in `dist/`, with
declarations, and the development build of `index` in `dist/development/`. It then runs
`scripts/check-builds.mjs`, which fails when a production bundle holds inspector code, and
`scripts/check-reporter-size.mjs`, which fails when the reporter is over its size limit.

Unit tests live in `src/__tests__/`, one or more files per area. A `*.types.test.ts` file holds
compile-time assertions, which `type-check:test` checks. Shared stand-ins are in
`src/__tests__/helpers/`, and the tests of the build scripts are beside them in `scripts/`. The browser
tests in `e2e/` cover consent changes and resets between tabs, page close and error capture. The test
of a microfrontend's reports through the real runtime is `scripts/telemetry-mfe-forwarding.test.ts` at
the repository root.
`vitest` is pinned to an exact version, guarded repo-wide by
`scripts/check-test-dependency-versions.mjs`. The vitest `globalSetup` pins `TZ=UTC`, so timezone
assertions do not depend on the machine.

The test script must stay named `test:unit`: `scripts/test-runner/discovery.mjs` skips any workspace
that does not have it.

The browser example is `demo/`, served on port 5273 with a dev-server collector that echoes received
batches to the terminal. It never ships: `files[]` is a whitelist and the tsup entries are
`src/index.ts` and `src/reporter/index.ts`.

Boundaries are enforced in root config, not by convention: the `packages/telemetry/src` block in
`eslint.config.js` bans intra-ecosystem `@gears-frontx` imports, React, and deep
`@gears-frontx/*/src/**` imports,
and `.dependency-cruiser.cjs` adds `frontx-telemetry-1-no-template-content` and
`frontx-single-intra-ecosystem-edge-telemetry-standalone`.

## License

Apache-2.0. `LICENSE` and `NOTICE` ship inside the package - Apache-2.0 section 4(d) expects the
NOTICE to travel with the distribution.
