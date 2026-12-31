---
type: DESIGN
system: frontx-telemetry
status: draft
description: Technical design of the telemetry SDK, a closure-based composition of client facade, managers and plugins where all context enrichment goes through one hook and delivery is separated from collection.
---

# Technical Design — Telemetry SDK

- [ ] `p3` - **ID**: `cpt-frontx-telemetry-design-telemetry-sdk`

<!-- toc -->

- [1. Architecture Overview](#1-architecture-overview)
  - [1.1 Architectural Vision](#11-architectural-vision)
  - [1.2 Architecture Drivers](#12-architecture-drivers)
  - [1.3 Architecture Layers](#13-architecture-layers)
- [2. Principles & Constraints](#2-principles--constraints)
  - [2.1 Design Principles](#21-design-principles)
  - [2.2 Constraints](#22-constraints)
- [3. Technical Architecture](#3-technical-architecture)
  - [3.1 Domain Model](#31-domain-model)
  - [3.2 Component Model](#32-component-model)
  - [3.3 API Contracts](#33-api-contracts)
  - [3.4 Internal Dependencies](#34-internal-dependencies)
  - [3.5 External Dependencies](#35-external-dependencies)
  - [3.6 Interactions & Sequences](#36-interactions--sequences)
  - [3.7 Database schemas & tables](#37-database-schemas--tables)
- [4. Additional context](#4-additional-context)
- [5. Traceability](#5-traceability)

<!-- /toc -->

## 1. Architecture Overview

### 1.1 Architectural Vision

The SDK is a closure-based composition rather than a class hierarchy. `createTelemetry` builds a context — normalized configuration, a hook registry and a logger — and hands the same context to four managers: events, session, user info and plugins. The client it returns is a small facade whose methods delegate to those managers. The main entry point exports the factory, the plugin helpers, the element-hook key, the recording surfaces for flows, dialogs, actions and errors, the report-payload schema, and the types, the connector contract among them. A second entry point exports the reporter factory and the types the reporter's calls use. Nothing beyond those is exported, so the internal arrangement stays free to change.

The central decision is that **all context enrichment goes through one hook**. Session, device, navigation, application info, locale and autocapture are plugins, registered by the client's own start path using the same registration surface a consumer uses. The events manager knows nothing about any of them: it calls the `event` hook on every record before queueing it and lets whoever registered contribute. This keeps the enrichment surface honest — the SDK cannot give itself a capability it withholds from consumers, because it is a consumer of its own extension point.

Delivery is deliberately separated from collection. Records accumulate in an in-memory queue and a scheduler decides when to drain it, so the collection path is synchronous and cheap while the delivery path owns all the policy — batching, envelope construction, and the request. The two are joined only by the queue, which is what makes the collection guarantees hold even when delivery is suppressed or fails.

The design adds a second delivery path and leaves the collector's as it is. A client delivers one way: without application connectors, an enriched record goes to the collector queue, as shipped; with them, it goes to a consent gate. The gate passes records to connector dispatch while the user has granted consent, which calls every connector the application supplied. A record that cannot pass at once waits in one pending list, which the gate releases in portions in later browser tasks. The application stores its consent answer with two markers, and every tab compares them with the ones it last applied, so no tab goes on under a denial or a reset it missed. Every record carries the generation it was made in, and a reset or a denial starts a new generation, so no record crosses from one user to the next. A connector is an object the application writes for its own analytics backend; the package calls it and knows nothing about what is behind it. Capture becomes declared: the application declares its events in a typed catalog, and flows, dialogs, key actions and errors are recorded through package-defined recorders rather than inferred from the page. Microfrontends report through a small reporter that hands batches to a receiver on the shell's client, and their records are then delivered through the shell's connectors, under the shell's consent and identity state. Connectors, consent and identity therefore exist in one place, the shell's client. The shipped behaviour that the decision record ([ADR/0001](./ADR/0001-declared-capture-connector-delivery.md)) retires stays in place, unchanged, until the change that retires it.

### 1.2 Architecture Drivers

Requirements that significantly influence architecture decisions.

**ADRs**: [ADR/0001-declared-capture-connector-delivery.md](./ADR/0001-declared-capture-connector-delivery.md), [ADR/0002-scheduled-release-of-pending-records.md](./ADR/0002-scheduled-release-of-pending-records.md), [ADR/0003-cross-tab-consent-markers.md](./ADR/0003-cross-tab-consent-markers.md), [ADR/0004-record-generations.md](./ADR/0004-record-generations.md), [ADR/0005-unreadable-consent-answer-pauses.md](./ADR/0005-unreadable-consent-answer-pauses.md), [ADR/0007-action-dispatch-and-chaining.md](../../../architecture/ADR/0007-action-dispatch-and-chaining.md) (root)

#### Functional Drivers

| Requirement | Design Response |
|-------------|------------------|
| `cpt-frontx-telemetry-fr-client-creation` | `cpt-frontx-telemetry-component-client` normalizes configuration once at construction, and without `window` every client method does nothing, except the calls that only read a value, so a server import yields a functioning object that collects nothing. |
| `cpt-frontx-telemetry-fr-client-lifecycle` | The client keeps one lifecycle state (created, started or destroyed), so a second start, or a start after teardown, is refused rather than silently duplicating hooks, and a second teardown does nothing; teardown orders session detach, plugin teardown hooks, then events-manager teardown so a parting event still reaches the queue before the final delivery, after which the events manager accepts no more records. The parts this design adds tear down after these steps, in the order `cpt-frontx-telemetry-component-client` gives. |
| `cpt-frontx-telemetry-fr-custom-events` | `cpt-frontx-telemetry-component-events-manager` builds each record with caller fields first and SDK identity last, so identity cannot be overridden, then invokes the enrichment hook before queueing. |
| `cpt-frontx-telemetry-fr-batched-delivery` | A scheduler owned by the events manager debounces the drain and is reset by each new record; a document visibility listener and the teardown path both force an immediate drain, and the request carries `keepalive`. |
| `cpt-frontx-telemetry-fr-collector-endpoint` | The events manager resolves the endpoint from normalized configuration only, and selects between two envelope builders on the configured envelope version. |
| `cpt-frontx-telemetry-fr-delivery-disable` | The drain builds the envelope and empties the queue before consulting the delivery flag, so suppressing delivery changes exactly one step and leaves collection behaviour identical. |
| `cpt-frontx-telemetry-fr-session-continuity` | `cpt-frontx-telemetry-component-session-manager` stores the session in browser storage and derives its continuation from observed activity on scroll, key press (`keydown`) and click, debounced so that activity bursts cost one write. In a client with application connectors it reads and writes the session through `cpt-frontx-telemetry-component-identifier-store`, which keeps it in memory until consent is granted. |
| `cpt-frontx-telemetry-fr-device-identity` | Storage keys are derived from the configured storage prefix, and the device identifier is read or minted under a key built by the same helper as the session's key, then contributed by a built-in plugin like any other field. The reads and writes of both keys belong to `cpt-frontx-telemetry-component-identifier-store`. In a client without application connectors the device plugin takes the identifier from it once, at setup, as shipped. In a client with application connectors the store keeps the device identifier in memory until consent is granted, and the device plugin takes the store's current value on every record, so a later change is picked up. There the store records the two consent markers beside the stored pair and takes up only a pair recorded with the current ones. It takes over a pair an earlier version stored without markers only at a start under a stored grant whose two markers are both empty, while no own change of the tab is unsaved; both markers stay empty until a denial or a reset has been stored, so a returning user keeps their device identifier across the upgrade. After a denial or a reset it applies, it makes a new pair, so a pair kept before either is never taken up again, in any tab, apart from a pair a tab that has not yet applied the change writes between another tab's two writes, which is taken up at most until the next write of either tab. An earlier version had no consent gate and no reset, because the application gated it by when it started the system, so it applied neither and its pair carries no marker; the take-over also takes up a pair that version kept while the user signed out or withdrew consent, which the PRD records as a risk. |
| `cpt-frontx-telemetry-fr-builtin-context` | `cpt-frontx-telemetry-component-builtin-plugins` supplies session, device, navigation and application-info plugins, registered by the client at start through the ordinary plugin surface. |
| `cpt-frontx-telemetry-fr-locale-source` | The locale plugin holds a reference to the application's source and reads it inside the enrichment hook, so the value is resolved per record rather than captured at setup. |
| `cpt-frontx-telemetry-fr-plugin-registration` | `cpt-frontx-telemetry-component-plugins-manager` keys plugins by name, filters falsy entries at registration, and runs every setup during the client's start. |
| `cpt-frontx-telemetry-fr-element-attribution` | `cpt-frontx-telemetry-component-autocapture` reads a hook from each element on the ancestor walk through a cross-realm registry symbol, and merges contributions under a closest-hook-wins rule. |
| `cpt-frontx-telemetry-fr-dom-autocapture` | The autocapture plugin installs passive capture-phase document listeners for the three interaction types and builds a record from the ancestor walk. |
| `cpt-frontx-telemetry-fr-capture-opt-out` | The walk tests for presence of the opt-out attribute on every ancestor and abandons the event on the first one found, without reading the attribute's value. |
| `cpt-frontx-telemetry-fr-redaction` | The walk consults element-sensitivity and value-safety predicates before recording anything: a password or hidden input, or a sensitive name or identifier, abandons the whole event; a free-text or selection control, an editable region and every element inside an editable region give only name, identifier and accessible label; a value-safety rejection suppresses only the offending field and lets the rest of the event proceed. |
| `cpt-frontx-telemetry-fr-independent-publication` | The package declares its own version, a single entry point built to both module formats, and a published-file allowlist that admits the distribution, readme, license and notice while excluding the demo. The microfrontend reporter adds a second entry point, also built to both module formats. The main entry is also built twice: a `development` export condition resolves to a build with the dev inspector and the development notices, and the default condition resolves to a build without them. |
| `cpt-frontx-telemetry-fr-connectors` | `cpt-frontx-telemetry-component-connector-dispatch` holds the connectors supplied at client construction and calls each of them for every record the consent gate passes. The gate passes a record at once, in the caller's stack, when nothing is pending and consent is granted; otherwise the record waits in the pending list and goes out in a release portion in a later browser task, as [ADR/0002](./ADR/0002-scheduled-release-of-pending-records.md) decides. A connector cannot rely on either. Every record carries the time it was produced, so a backend can order records whatever order they arrive in. A shell record's trigger time is set when the record is made. A microfrontend record carries the time the reporter assigned, as the reported time beside the trigger time set on receipt. As the design's own choice, and not as a requirement, dispatch hands records over in the order they arrive at the consent gate, pending records included. A microfrontend's records stay in their own order within and across its payloads. What happens after the call returns is the connector's business, which is what makes delivery best effort. Verified by a unit test that every record a test connector receives, from the shell and from a microfrontend, carries its production time. |
| `cpt-frontx-telemetry-fr-connector-mapping` | The connector contract, `cpt-frontx-telemetry-interface-connector`, is a set of optional handlers: one for a record, a measurement, an identity change (set or cleared), a consent change, a flush request and a shutdown request. Nothing calls the measurement handler until performance measurement, a p2 requirement, is designed. The package hands over its own typed records and never shapes them for a backend, so mapping, batching and transport all live in the connector, as `cpt-frontx-telemetry-constraint-no-backend-knowledge` requires. |
| `cpt-frontx-telemetry-fr-telemetry-states` | `cpt-frontx-telemetry-component-client` fixes the state at construction. The collector counts as a configured connector unless it is switched off. A new, additive configuration option switches it on or off. By default it is on only when the application supplies no connector, so shipped clients, which supply none, keep it on. When the application supplies connectors, the collector is off and the option cannot turn it on, because a client delivers one way (`cpt-frontx-telemetry-fr-connectors`); a development notice says the option is ignored. With the collector off, a record is not queued, drained or posted, whether or not connectors exist. The state comes from three exclusive cases. With no application connector and the collector off, the client is in the state without a connector. With the collector as the only connector and the delivery flag off, the client is outside the three states, in the shipped delivery-suppression mode. In every other case it is in the state with a connector. No telemetry means the shell creates no client, which is template wiring. In the state without a connector, a production build's start registers no plugins, installs no listeners and writes nothing to storage, so nothing is captured or stored, and recording calls return at once. The client exposes one value for microfrontends, accepts reports, by one rule: true in the state with a connector, in the delivery-suppression mode, and in development builds, and false otherwise. The shell sets the accepts-reports signal from that value, and a shell with no client sets it to false. The collector counts as a configured connector for these three states and for nothing else. The shipped delivery flag stays outside them. In the delivery-suppression mode the client behaves as shipped, so plugins register, records are enriched and the queue drains, but nothing is posted, and the development no-connector notice is not shown. Accepts reports is true in that mode too, because collection continues. With connectors the application supplies, the flag has nothing to silence, and the client is in the state with a connector. The mode is verified by a unit test with the collector as the only connector and the flag off, asserting that records are enriched and drained, nothing is posted, accepts reports is true and no notice is shown. |
| `cpt-frontx-telemetry-fr-dev-visibility` | `cpt-frontx-telemetry-component-dev-inspector` shows each enriched record in the browser console, one grouped entry per record, keeps a bounded in-memory list that tests read through the record-list method, and in the state without a connector shows a notice that none is configured. The main entry is built twice. A `development` export condition resolves to a build with the dev inspector and the development notices, and the default condition resolves to a build without them. Bundlers that resolve the `development` condition in development get the first build: Vite does, so Vitest test runs count as development, and webpack 5 does too. Node and other resolvers get the production build. The client exposes which build it is as a read-only value, `development` or `production`. A project whose toolchain does not resolve the `development` condition sees no notices and an empty record list while it develops, and one assertion on that value in its tests tells it why. In the production build the record-list method still exists and returns an empty list, so the typed surface is the same in both builds. Verification: a production bundle of a sample consumer contains no inspector code, and a development build of that consumer shows the no-connector notice. |
| `cpt-frontx-telemetry-fr-declared-events` | The client takes the application's event catalog as a type parameter. Its typed record call accepts only declared names and their data shapes, so a wrong name or shape fails type-checking before the application runs. A record made through a declared call carries at most 2 KB of data, and the consent gate drops a larger one with a development notice. The shipped untyped `logEvent` keeps working unchanged and is outside that cap. The client and the reporter can each be created with a catalog version, one value for every event a namespace declares in one build. Each declared-event record carries it, so a backend can tell apart the data shapes of two builds that are live at once. A declared name is lower case, which the catalog type checks. After the namespace, a declared name, like a package-defined one, names an object and then what happened to it, in the past tense, as in `orders.order_created`; that order is a convention the connection guide states and the templates check where code is written. |
| `cpt-frontx-telemetry-fr-event-namespace` | An event name is a list of segments separated by a dot. Events the package defines use the reserved first segment `frontx`, which the catalog type refuses for declared names. Until the decision record retires them, the catalog type also refuses, as declared names, the names the shipped package records itself: `page_view`, `session_start`, and any name starting with `autocapture_`. A microfrontend's catalog type requires every name to start with that microfrontend's namespace. The shell's client is created with a namespace for the shell's own declared events, and the shell's catalog type requires its names to start with it. A namespace, the shell's or a microfrontend's, follows the name rule of `cpt-frontx-telemetry-component-interaction-recorders` without the `.`, so it has a single segment of at most 64 characters. The receiver checks a microfrontend's namespace on every payload; the client does not check the shell's own namespace at run time. The report payload marks each entry as a package-defined record or a declared event, and `cpt-frontx-telemetry-component-mfe-receiver` checks these rules again at runtime: it accepts `frontx` names only for package-defined records and only from the fixed list of package-defined events in section 3.1, refuses a declared event whose name is in `frontx`, is a shipped record name or is outside the payload's namespace, and refuses a payload whose namespace breaks the namespace rule or equals the shell's. It keeps one entry identity per namespace, so a second microfrontend claiming a taken namespace is refused, while a remount with the same entry identity is accepted. |
| `cpt-frontx-telemetry-fr-flow-declaration` | `cpt-frontx-telemetry-component-flow-tracker` is created from a declaration: a stable flow identity and an ordered list of steps, with a form declared as a one-step flow, under the declaration rule that component gives. The tracker only observes; presenting steps and moving between them stay with the application. |
| `cpt-frontx-telemetry-fr-flow-events` | The flow tracker assigns the attempt identity when the flow starts, times each step and the whole attempt on a monotonic clock, and records the eight flow events with flow, step, step position, step count and attempt identity. It also numbers the calls of an attempt from 1, by the rule that component gives, so a backend can put an attempt's records in order whatever their times and whatever order they arrive in. The number orders an attempt's records and does not count them, so a gap does not mean a lost record; that component names the causes of a gap. The tracker takes its sink's generation at `start` and ends the attempt, with no record, when the generation changes, so one attempt identity never carries two users. Step validation failed takes a field identity and a failure kind only; it has no parameter for the entered value or the message shown. |
| `cpt-frontx-telemetry-fr-no-abandonment-event` | The flow tracker installs no page lifecycle listener, so a hidden or unloaded page records nothing. Flow discarded is recorded only from the application's explicit cancel call, and no abandonment event exists. |
| `cpt-frontx-telemetry-fr-uniform-flow-events` | Flow events carry package-defined names in the reserved `frontx` segment, and the same tracker writes them in the shell and inside a microfrontend. The microfrontend's namespace travels as attribution on the record, never in the event name. |
| `cpt-frontx-telemetry-fr-dialog-events` | `cpt-frontx-telemetry-component-interaction-recorders` records dialog opened and dialog closed under a dialog identity the developer assigns. |
| `cpt-frontx-telemetry-fr-action-events` | The interaction recorders record a primary or destructive action under an action identity the developer assigns. There is no label parameter, so the visible label cannot become the identity. |
| `cpt-frontx-telemetry-fr-error-events` | `cpt-frontx-telemetry-component-error-capture` installs the window `error` and `unhandledrejection` listeners in the shell's client only, and only when at least one application connector is supplied. A client with only the collector behaves as shipped, and its collector receives no new automatic error records. Error capture also offers a call for an error the application caught, recorded either way. An error event carries the kind of error only. The package sets two kinds: `uncaught_error` for the window `error` event and `unhandled_rejection` for `unhandledrejection`. The reporting call takes the kind from the caller, under the name rule of `cpt-frontx-telemetry-component-interaction-recorders`. Error capture keeps two allowances, one for the shell's own error events and one for the error entries microfrontends report, each at most 10 error events of one kind and 30 of all kinds per 60 seconds, and drops further ones in that window. This stops a loop in which a connector's unhandled request rejection becomes an error event, which goes to the connector, which fails again. The microfrontend reporter installs no error listeners and forwards only errors its code reports, because the shell's listeners already see a microfrontend's unhandled errors in the shared window; its only listeners are for the page becoming hidden and for pagehide. Verified by a unit test with a connector whose request always rejects without being returned, asserting that error events of that kind stop at 10 in the window, by a unit test that reports many kinds and asserts the total stops at 30, and by a unit test that microfrontend error entries leave the shell allowance untouched, and the reverse. |
| `cpt-frontx-telemetry-fr-mfe-reporting` | `cpt-frontx-telemetry-component-mfe-reporter` lives in a second entry point and hands batches to `cpt-frontx-telemetry-component-mfe-receiver` on the shell's client. Its records are delivered through the shell's connectors, under the shell's consent and identity state, and a microfrontend holds no connector or backend client. The template wiring binds the reporter's send function to a transport the telemetry template registers for the payload, so the package never imports the runtime. The wiring also gives the reporter a function that returns the shell's report context, the current generation and page reference, and the reporter stamps both on each record when it makes it. |
| `cpt-frontx-telemetry-fr-mfe-report-scope` | The reporter offers flow, dialog, action and error recording and the microfrontend's declared events, and has no identify, reset or consent operation. The receiver drops any record outside that scope, so a hand-built payload cannot produce one either. |
| `cpt-frontx-telemetry-fr-mfe-declared-attribution` | The receiver stamps the payload's namespace on every record it accepts, as declared attribution marked as not verified. |
| `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal` | The reporter hands over what it holds synchronously when the template wiring calls its flush inside the microfrontend's unmount, before its dispose, when the page becomes hidden, and on pagehide. The runtime spike showed that a hand-over made synchronously inside unmount arrives, while one scheduled on a timer during unmount is dropped. A payload the shell handles while the page is hidden is followed by another page-hide pass of the consent gate, which passes the pending records and ends with a connector flush, and by the collector's forced drain, so records handed over after the shell's own page-hide pass and drain still get one and don't wait for a release portion or the debounce. The page-close hand-over is best effort, and passing a record to a connector is not delivery. Records the reporter still holds because the shell has not answered are dropped at dispose, as the reporter's scope states; this happens only when a microfrontend unmounts before the shell sets the accepts-reports signal. Unit tests verify that the reporter hands over when the page becomes hidden, and that a payload handled while the page is hidden is followed by the page-hide pass, a flush request to every connector and a forced collector drain. Unit tests cannot show browser timing, so the package's browser end-to-end test measures the page-close hand-over. |
| `cpt-frontx-telemetry-fr-consent-gate` | `cpt-frontx-telemetry-component-consent-gate` sits between enrichment and connector dispatch. It keeps the one consent state the application sets, unknown, granted or denied, which applies to every record kind alike, error events included. It works from the effective state: when the application configures that an unset state counts as granted, an unknown state is effectively granted, so the gate has no unknown state and keeps nothing waiting for an answer. It passes a record to dispatch at once while consent is effectively granted, nothing is pending and no consent write of its tab is outstanding. A record that cannot pass at once waits in one pending list, in arrival order, within two separate limits: the shell limit, at most 1000 of the shell's own records, and the microfrontend limit, at most 500 records the receiver marked as microfrontend records. These two numbers are the limit `cpt-frontx-telemetry-fr-consent-gate` asks this design to fix for records produced while consent is unknown. A full limit drops its own oldest record, also while a release is running, so the shell's own records and microfrontend records never displace each other. A grant does not pass the pending records inside the consent call. It schedules a release, which passes them in portions of at most 100, each in a later browser task, with a consent check before each portion, as [ADR/0002](./ADR/0002-scheduled-release-of-pending-records.md) decides. The portion size of 100 is the limit this requirement asks this design to fix for passing held records. A denial empties the list. The application can switch holding off, so nothing produced before an answer is kept. The gate passes every change of the effective state to connectors at once. At start, it passes every connector the effective consent state once, so connectors learn it even when it never changes. Neither the reporter nor the receiver can change consent or identity. In a client with application connectors, the receiver drops a reported record produced at a time when the consent gate dropped the records offered to the gate: before the client's start, while consent was denied or before a denial, while consent was unknown with holding off, or during a pause. So a record a microfrontend made at such a time does not reach a connector after a later grant. A record made before a denial carries an older generation and is dropped for that, as [ADR/0004](./ADR/0004-record-generations.md) decides. Verified by a unit test that, with that configuration and no consent set, a test connector receives records and the identity at once and nothing is held. In a client with application connectors the gate also sets where the session and device identifiers are kept: `cpt-frontx-telemetry-component-identifier-store` keeps them in browser storage while consent is effectively granted, and in memory, with the stored ones removed, while it is unknown or denied; a change a tab makes itself reaches storage once it is stored. An application that supplies connectors supplies a consent source and a consent writer, and the configuration type requires both. The source is a synchronous function that returns the stored answer and its two markers as one snapshot; the writer stores such a snapshot. The client makes the markers itself and stores every change made through it, by `setConsent`, a reset or a different-user `identify`, through the writer, under a Web Lock, and stores a denial or a reset of its tab made after start, in a client whose gate is not locked, also at the call, before it asks for the lock, or right after the running gate operation for a call from a connector handler, so the change survives a page that unloads right after the call; the package keeps no consent store of its own, and a change of the stored answer made around it is outside these rules. The client reads the source at start, so an application with a stored grant starts granted and a returning user keeps their identifiers; a pair an earlier version stored without markers is taken over only at a start under a stored grant whose two markers are both empty, because that version applied no denial and no reset. Every tab compares the markers it reads with the ones it last applied: on a tab message, on a backup check every second, before each release portion, and when a suspended page runs again. So a denial or a reset made in another tab takes effect without a reload, also when a message is lost, as [ADR/0003](./ADR/0003-cross-tab-consent-markers.md) decides. The cross-tab rule of the requirement is met through the markers; `BroadcastChannel` messages make it faster and are not relied on. A client with application connectors has a locked gate when it has no source or no writer, when the read at start returns a valid state without both markers, or in a browser without Web Locks: its effective consent state is denied whatever the application sets, so connectors receive the denied state once and after that no record, no identity change and no consent change, and one development notice says why. A source that throws, any other result that is not a snapshot, and every bad result of a consent check after start pause the gate instead of denying, as [ADR/0005](./ADR/0005-unreadable-consent-answer-pauses.md) decides, and a failing source never ends in a grant. The telemetry template supplies the source and the writer where it creates the client. Verified by unit tests that browser storage holds neither identifier while consent is unknown or denied, that stored identifiers stay when the source returns granted at start, that a consent change in one client reaches a second client on the same storage prefix, and that it still does when no message arrives, through the backup check. |
| `cpt-frontx-telemetry-fr-identity-consent` | The consent gate follows the effective consent state: it holds an identity the application supplies while consent is unknown, passes it to connectors as an identity change on grant, and drops it on denial. With an unset state configured to count as granted, it passes the identity at once. On the client's identity reset the gate passes the cleared identity change to connectors at once, whatever the consent state, because it carries no identity, and drops any held identity. From a denial on, the gate removes the user fields from every record that reaches it, a record pending while consent is then unknown included, until the application supplies an identity again and the gate has passed it, because the shipped user-info path may still stamp the earlier identifier. Identifying a different user than the one the client knows counts as a reset followed by the identify, with a development notice; identifying after anonymous use, or the same user again, is not a reset. A reset and an applied denial each start a new generation, and a record or a flow attempt of an older generation is dropped wherever it is, so it never reaches a connector with the next user's identity or without one, as [ADR/0004](./ADR/0004-record-generations.md) decides. An identity reset made in one tab changes the reset marker the client stores. Every other open tab sees the changed marker on a tab message from `cpt-frontx-telemetry-component-tab-sync` or on its backup check, applies the reset once and clears its identity. In a client with application connectors a reset also replaces the session and the device identifier in `cpt-frontx-telemetry-component-identifier-store`, so the next user's records share neither with the previous user's. Each tab the reset reaches makes its own new pair. Tabs whose identifiers are in browser storage then share the new session, and share the new device identifier from the next page load. The gate's rules apply to connectors the application supplies. The collector delivery the requirement leaves unchanged is a client without application connectors. A client with application connectors does not use the collector. |

#### NFR Allocation

| NFR ID | NFR Summary | Allocated To | Design Response | Verification Approach |
|--------|-------------|--------------|-----------------|----------------------|
| `cpt-frontx-telemetry-nfr-standalone` | No ecosystem, UI-framework or template-territory imports | The whole published source tree | No component imports outside the package except the user-agent parser; no framework binding exists in the package at all, so there is nothing for a framework import to attach to | Enforced in root configuration rather than by convention: a lint boundary for the source tree, plus dependency rules asserting the absence of a template-territory edge and confirming the package holds no intra-ecosystem edge. Type-only imports are included in the analysis. |
| `cpt-frontx-telemetry-nfr-dependency-minimalism` | At most one runtime dependency | Package manifest | One runtime dependency, the user-agent parser used by the device plugin; every other capability is built on browser APIs | Manifest inspection at review; the count is small enough that any addition is visible in the diff |
| `cpt-frontx-telemetry-nfr-hook-compatibility` | Element-hook contract evolves additively only | `cpt-frontx-telemetry-component-autocapture` | The contract is keyed by a registry symbol whose string is part of the contract, so a semantic change takes a new key rather than a new meaning; permitted attribution fields are allowlisted and reserved-prefix keys are stripped, so the honoured surface is explicit | Inspection at review. No test can observe a future version reinterpreting a current field, which is why this is a review obligation rather than a gate. |
| `cpt-frontx-telemetry-nfr-server-import-safety` | No throw without `window` | `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager` | Start, plugin registration, `identify`, `setConsent`, `resetIdentity`, `receiveReport` and teardown each return early when `window` is undefined, before any effect, and the events manager's record path returns before building a record, so nothing is recorded, held, stored, announced or sent. `acceptsReports()`, `reportContext()` and `getRecords()` only read values and still answer. | Unit tests call every client method in the absence of `window`, with and without an application connector |
| `cpt-frontx-telemetry-nfr-connector-isolation` | A connector that fails, or whose sending stalls or is blocked, affects neither the application nor other connectors | `cpt-frontx-telemetry-component-connector-dispatch` | Each handler call is isolated: a thrown error is caught, and a returned promise gets a rejection handler and is never awaited. Dispatch moves on to the next connector as soon as the previous handler returns, whatever it returned or threw, so a stalled request holds nothing up. The time a handler itself takes before it returns is outside this isolation, as is a handler that does not return; the connector contract requires a handler to return without waiting for its sending to finish. Every connector receives the same frozen deep copy of a record, so no connector can change what another connector receives. A record made while dispatch is synchronously running a connector handler is dropped, with a development notice, so a handler cannot start a loop through record, gate and dispatch | Unit tests with a connector that throws on every call and one that rejects on every call, asserting zero application errors and every record reaching the other connectors. The isolation test also has one connector try to change a record and asserts that the next connector receives it unchanged |
| `cpt-frontx-telemetry-nfr-non-blocking-emission` | Recording never throws, returns nothing to wait on, and holds a bounded number of records | `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-mfe-reporter` | Every recording surface returns nothing awaitable, under `cpt-frontx-telemetry-principle-recording-never-fails-caller`. On every recording surface this design adds (the typed record, the flow tracker, the interaction recorders, error capture and the microfrontend receiver), a plugin or hook that throws during enrichment does not stop the record: the events manager still passes it on, to the consent gate in a client with application connectors and to the collector queue in a client without them. The failure is reported once per hook, as a development notice in development builds, and is silent in production. In the receiver, one failing entry does not stop the rest of the payload. The pending list keeps at most 1000 of the shell's own records in the shell limit and, separately, at most 500 microfrontend records in the microfrontend limit; each limit drops its own oldest record by arrival, also while a release is running. These two numbers are the bound this requirement asks this design to fix. A typical record measures about 1.0 to 1.1 KB serialized, so the two limits typically hold about 1.65 MB together. A record made through a declared call, from the shell or from a microfrontend, carries at most 2 KB of data, and the consent gate drops a larger one with a development notice; 2 KB is the size limit this requirement asks this design to fix. With automatic capture off and without the shipped `logEvent`, the pending list is therefore bounded at about 4.5 MB: 1500 records of about 1 KB of context and 2 KB of data. Records from shipped automatic capture and the shipped `logEvent` are outside the cap until they are retired, so with either in use the figure is an estimate and not a bound. The reporter keeps at most 100 records. The package holds no record after handing it to connectors; a connector's own buffering is the application's. Two shipped behaviours are exceptions until they are retired under the decision record: the shipped recording call rethrows an error thrown by a plugin's event hook, and the shipped collector queue has no bound (with the collector switched off, nothing enters that queue). This design changes neither. Everything this design adds is held to the bound and to never throwing | Unit tests asserting that recording never throws with failing connectors, and that the reporter buffer stops at its limit and drops the oldest record first. Unit tests on the pending list assert that each limit drops its own oldest record by arrival, also during a release; that a microfrontend flood leaves every pending shell record in place; that shell volume leaves every pending microfrontend record in place; that a record the shell's own listeners make from a microfrontend's activity, for example through autocapture, counts against the shell limit; that a grant passes nothing inside the consent call and then releases the shell's own records and microfrontend records in arrival order, whatever the microfrontend records' reported times, at most 100 in each later task; that a record over the 2 KB data cap from a declared call is dropped; that a denial and a destroy each empty the list; that with holding switched off neither the shell's own records nor microfrontend records are kept; that every record accepted from a payload reaches the gate marked, whatever the payload carries; that the first drop from the full shell limit raises one development notice and later drops raise none; and that a microfrontend record dropped because the microfrontend limit is full raises a development notice at most once for each period in which consent is unknown. A unit test with a plugin that throws asserts that a typed record still reaches a test connector, and a second one without connectors asserts that it still reaches the collector queue; in both, nothing reaches the caller |
| `cpt-frontx-telemetry-nfr-unused-cost` | A shell without telemetry carries no capture code; the reporter is small and silent there | `cpt-frontx-telemetry-interface-reporter-entry`, `cpt-frontx-telemetry-component-mfe-reporter`, template wiring | A shell without telemetry creates no client and does not import the main entry, so its bundle has none of this code. The reporter's entry point imports nothing from the client. Its budget targets 2 kB minified and gzipped; the limit the size check enforces is 1400 bytes, the measured size of the entry rounded up to a multiple of 100 bytes, as this requirement asks. Under `cpt-frontx-telemetry-constraint-silent-without-telemetry`, the reporter sends and prints nothing unless the shell's accepts-reports value is true | A size check in the package build fails when the reporter entry exceeds 1400 bytes, minified and gzipped; unit tests assert zero send calls and zero console output when the accepts-reports value is false |

### 1.3 Architecture Layers

- [ ] `p3` - **ID**: `cpt-frontx-telemetry-tech-sdk-stack`

```mermaid
graph TD
    App[Application code] -->|createTelemetry, logEvent, plugin, identify| Client
    Client[Client facade] --> Plugins[Plugins manager]
    Client --> Events[Events manager]
    Client --> Session[Session manager]
    Client --> UserInfo[User info manager]
    Plugins -->|setup| Builtin[Built-in plugins]
    Plugins -->|setup| Autocapture[Autocapture]
    Plugins -->|setup| Consumer[Consumer plugins]
    Builtin -->|event hook| Hooks[Hook registry]
    Autocapture -->|event hook| Hooks
    Consumer -->|event hook| Hooks
    Events -->|invokes on every record| Hooks
    Session --> IdStore[Identifier store]
    Builtin -->|device identifier| IdStore
    IdStore --> Storage[(localStorage)]
    Gate -->|storage mode| IdStore
    Client --> TabSync[Tab sync]
    Client -->|consent changed, identity reset, after the write| TabSync
    TabSync -->|another tab's message| Client
    TabSync --> Channel[(BroadcastChannel)]
    Client -->|read snapshot; write under a Web Lock| Answer[(Application's stored consent answer and markers)]
    Autocapture -->|listeners| DOM[Document event system]
    Events -->|POST keepalive| Collector[Collector endpoint]
    App -->|typed record, consent, identity| Client
    App -->|flows, dialogs, actions, caught errors| Capture[Flow tracker, interaction recorders, error capture]
    Capture -->|record| Events
    Capture -->|error listeners| Window[Window error events]
    Events -->|enriched record| Gate[Consent gate]
    Events -.->|development builds only| Inspector[Dev inspector]
    Gate -->|granted records, identity, consent| Dispatch[Connector dispatch]
    Dispatch -->|isolated calls| Connectors[Application connectors]
    Connectors --> Backend[Analytics backend]
    MfeCode[Microfrontend code] --> Reporter[Microfrontend reporter]
    Reporter -->|payload over the template's transport| Receiver[Microfrontend receiver]
    Reporter -.->|report context, through template wiring| Client
    Receiver -->|record with its microfrontend mark| Client
```

| Layer | Responsibility | Technology |
|-------|---------------|------------|
| Public surface | Main entry: the factory, the plugin helpers, the element-hook key, the recording surfaces for flows, dialogs, actions and errors, the report-payload schema, and the types, the connector contract among them. Second entry: the reporter factory and the types its calls use | TypeScript, two entry points; the main entry is built twice, a development build behind the `development` export condition and a production build behind the default condition |
| Client facade | Lifecycle, guarding, the telemetry state, and delegation to managers | TypeScript closures |
| Managers | Queue and delivery, session continuity, user identity, plugin registry | TypeScript closures over a shared context |
| Enrichment | Every context field, contributed through the event hook | Plugin contract |
| Declared capture | Flows, dialogs, key actions and errors, recorded through package-defined recorders with no UI framework | TypeScript closures |
| Connector delivery | The consent gate with its pending list and connector dispatch, between enrichment and the application's connectors, with the identifier store and tab sync, which make the session and device identifiers and the other open tabs follow the consent state | TypeScript closures, application-supplied connectors, the application's consent source and writer |
| Microfrontend bridge | The reporter inside a microfrontend and the receiver on the shell's client, joined by a transport the telemetry template registers | TypeScript, a send function bound by template wiring |
| Development tooling | The dev inspector and the development notices, present in development builds only | The development build of the main entry, which the consumer's bundler selects through the `development` export condition |
| Browser adapters | Storage keys, DOM predicates, user-agent parsing, scheduling, the consent lock | Browser APIs, one third-party parser |

## 2. Principles & Constraints

### 2.1 Design Principles

#### Enrichment Only Through The Plugin Surface

- [x] `p2` - **ID**: `cpt-frontx-telemetry-principle-enrichment-via-plugins`

Every context field on a record is contributed by a plugin through the `event` hook, including all of the SDK's own. The events manager holds no knowledge of session, device, navigation, application or locale fields; it invokes the hook and queues whatever comes back.

This matters because the alternative — built-in fields written directly by the events manager, with plugins layered on top — produces two enrichment paths with different capabilities, and the consumer's is always the weaker one. Keeping the SDK on the same path means a gap in the plugin contract is a gap the SDK feels first.

#### Collection And Delivery Are Separable

- [x] `p2` - **ID**: `cpt-frontx-telemetry-principle-collection-delivery-separation`

Recording an event and delivering it are joined only by the queue. Collection is synchronous, cannot fail on the caller's behalf, and does not depend on the endpoint being reachable or delivery being enabled. Delivery owns batching policy, envelope construction and the request.

The consequence is deliberate and must be stated wherever the delivery flag is offered: suppressing delivery does not suppress collection. Enrichment still runs, the queue is still drained, and the identifiers the SDK stores are still written. This applies to the collector path in a client without application connectors, which keeps its shipped behaviour until the decision record retires it; that path's consent therefore stays on client start, not on the delivery flag. In a client with application connectors the identifiers are stored only while consent is granted, whichever delivery is on.

#### Untrusted Extension Code

- [x] `p2` - **ID**: `cpt-frontx-telemetry-principle-untrusted-extensions`

An element hook is written by code the SDK does not control and may fail or return anything. A failing hook degrades its own element's contribution to nothing and never aborts the event the rest of the walk is building. The failure is not swallowed: it is carried out of the walk and rethrown after the event has been emitted, so it reaches the page's error handling with a real stack.

Distinguishing a consumer's failure from the SDK's own is part of the principle. Processing a hook's *result* stays outside the failure boundary, so a defect in the SDK's own merge logic surfaces as an internal error rather than being misattributed to the consumer.

#### Identity Is Never Caller-Assignable

- [x] `p2` - **ID**: `cpt-frontx-telemetry-principle-sdk-owned-identity`

A record's identifier and trigger timestamp are applied after every caller-supplied field and after any hook contribution merged into them. Neither a caller nor a plugin can set or replace them.

Without this, de-duplication and ordering at the collector depend on the discipline of every call site and every plugin. Making it structural — a spread order, not a validation rule — means there is no path by which it can be violated.

#### Additive-Only Cross-Version Contracts

- [x] `p2` - **ID**: `cpt-frontx-telemetry-principle-additive-cross-version`

Where a contract is read by one copy of the SDK and written by independently deployed code, it evolves by addition only. Changing what an existing field means requires a new registry key, not a new version, because a version cannot coordinate writers that were deployed separately and are running concurrently on the same page.

#### The Shell Owns Application State

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-principle-shell-owns-application-state`

Connectors, consent and identity live only in the shell's client. A microfrontend reports what happens inside it and nothing more: the reporter has no identify, reset or consent operation, and the receiver drops anything outside what a microfrontend may report.

This matters because consent and identity belong to the user's visit to the whole application, not to one of its parts. If each microfrontend held its own, one part could send what the user refused in another. Keeping them in the shell gives one consent state, one identity and one set of connectors, however many microfrontends are on the page.

**ADRs**: [ADR/0001-declared-capture-connector-delivery.md](./ADR/0001-declared-capture-connector-delivery.md)

#### Recording Never Fails The Caller

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-principle-recording-never-fails-caller`

Recording never throws into the code that calls it, never makes it wait for delivery and never grows without bound. A connector handler runs either inside the recording call, when the record passes at once, or in a later task, when the record waits in the pending list; the package promises neither. When it runs inside the recording call, the time it takes is the caller's, so the connector contract requires handlers to return without waiting for their sending to finish. Every recording surface returns nothing the caller can wait on. Every call into a connector is isolated, so its failure stays inside the package. Every buffer this design adds has a fixed limit and drops its oldest record first when full; the pending list has two limits, the shell limit for the shell's own records and the microfrontend limit for microfrontend records, and neither displaces the other's records. On every recording surface this design adds, a plugin or hook that throws during enrichment does not stop the record, and the failure is reported once per hook as a development notice in development builds and is silent in production; in the receiver, one failing entry does not stop the rest of the payload. Two shipped behaviours are exceptions until they are retired under the decision record: the shipped recording call rethrows an error thrown by a plugin's event hook, and the shipped collector queue has no bound. Everything this design adds is held to the bound and to never throwing. The shipped autocapture rethrow of a failing element hook's error does not break this principle: it happens in a document listener after the record is emitted, not in a recording call, and where error capture listens, it records it as an error event.

Recording sits on clicks, submits and navigation. A telemetry failure that changed what the application does there would turn an observability tool into a source of product defects, and a blocked analytics host is common in end users' browsers.

### 2.2 Constraints

#### No Intra-Ecosystem Or Framework Coupling

- [x] `p2` - **ID**: `cpt-frontx-telemetry-constraint-standalone-boundary`

The published source **MUST NOT** import another ecosystem package, a UI framework, or template territory. This is the membership property the package claims in the published-libraries layer, and it is enforced in root configuration rather than by convention.

Its most visible consequence is the absence of an application-wiring entry point. The framework this SDK would bind to lives in template territory, and the boundary forbids the import, so binding a client to an application's lifecycle is template-side work and this package exposes no API for it.

#### Browser-Only Runtime With Safe Server Import

- [x] `p2` - **ID**: `cpt-frontx-telemetry-constraint-browser-runtime`

Collection **MUST** require a browser environment, and the package **MUST** remain importable without one. Without `window` every client method returns before any effect, and the calls that only read a value still answer. No polyfills are bundled, so the floor is browsers providing `fetch`, `localStorage`, `crypto.randomUUID`, `Intl.Locale` and, for a client with application connectors, the Web Locks API. Web Locks needs Firefox 96, one version above the floor that `crypto.randomUUID` sets, and is within it in the other engines. A client with application connectors in a browser without Web Locks has a locked gate, with one development notice.

#### Externally-Fixed Record Field Names

- [x] `p2` - **ID**: `cpt-frontx-telemetry-constraint-external-record-schema`

The record field names and the batch envelope **MUST** be treated as an external contract. The package is extracted from a codebase whose collectors and dashboards already consume them, so they cannot be renamed for internal tidiness. This is why several declared fields that nothing currently populates are retained rather than removed.

#### Reserved Built-In Plugin Names

- [x] `p2` - **ID**: `cpt-frontx-telemetry-constraint-reserved-plugin-names`

The names of the built-in plugins **MUST NOT** be used by consumer plugins. Because plugins are keyed by name and the client registers the built-ins after the caller's, a colliding consumer plugin is silently replaced rather than rejected. The registry's last-write-wins rule is what makes replacing a built-in possible at all, so the reservation is documented rather than enforced.

#### No Knowledge Of Any Analytics Backend

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-constraint-no-backend-knowledge`

The package **MUST NOT** contain knowledge of any specific analytics backend: no name, no client library, no mapping and no connector for one. The application writes its connectors from its backend's own documentation.

The impact on the design is that the connector contract carries only the package's own typed records and lifecycle signals. Batching, transport, retries and the shape a backend expects all sit inside the connector, outside the package.

**ADRs**: [ADR/0001-declared-capture-connector-delivery.md](./ADR/0001-declared-capture-connector-delivery.md)

#### Silent Without Shell Telemetry

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

A microfrontend's reporter **MUST** send nothing and print nothing while its shell has no telemetry. A microfrontend is built separately and cannot know at build time what its shell decided, so the reporter learns it at runtime from the shell's accepts-reports value, which the template wiring supplies. The shell's client exposes that one value: true in the state with a connector, in the delivery-suppression mode, and in development builds, and false otherwise. A shell with no client sets it to false.

The impact on the design is that the reporter holds what it records, within its own bounded buffer, while it has no answer. It sends while the value is true, and drops what it holds and stays silent while the value is false. A record it cannot stamp with the shell's report context is dropped at once; in a shell without telemetry no report context answers, so every record is dropped silently.

## 3. Technical Architecture

### 3.1 Domain Model

**Technology**: TypeScript type declarations

**Location**: [src/utils/eventTypes.ts](../src/utils/eventTypes.ts), [src/utils/types.ts](../src/utils/types.ts)

**Core Entities**:

| Entity | Description | Schema |
|--------|-------------|--------|
| Record | One event as sent: SDK-assigned identity and trigger time, caller-supplied name and data, and the context fields plugins contribute. The additions bring a flow record's attempt identity and its sequence number in the attempt, a declared-event record's catalog version, a microfrontend record's declared namespace attribution and its reported time. They are additive to the external record schema, which keeps every existing field. The generation a record was made in, and for a microfrontend record the page reference it was made on, travel beside it, outside its fields, as the microfrontend mark does | [eventTypes.ts](../src/utils/eventTypes.ts) |
| Batch envelope | The request body — a record set, and in the second version a batch-level block holding fields common to every record | [eventTypes.ts](../src/utils/eventTypes.ts) |
| Session | Session identifier, start time and last-activity time, kept in browser storage, or in memory while a client with application connectors has no grant | [types.ts](../src/utils/types.ts) |
| Normalized configuration | Every option resolved to a concrete value, except the page-key callback, which is absent unless the application supplies one; the only configuration any component sees | [types.ts](../src/utils/types.ts) |
| Plugin | A name and a setup function | [types.ts](../src/utils/types.ts) |
| Plugin context | What a plugin's setup receives: normalized configuration, an event logger, session accessors, a logger, and a hook registrar | [types.ts](../src/utils/types.ts) |
| Element-hook result | An optional capture veto, optional service attribution, and optional custom data | [elementHook.ts](../src/plugins/autocapture/elementHook.ts) |
| Event catalog | The application's declared event names and the shape of each one's data, given to the client or the reporter as a type parameter; it exists only at type level. Every name starts with the namespace of the shell or the microfrontend that declares it, and no name is in `frontx` or is a name the shipped package records itself. Names are lower case. The catalog version is apart from the type: a short string given where the client or the reporter is created, and carried on each declared-event record | [types.ts](../src/catalog/types.ts) |
| Connector | An application-written object with optional handlers for a record, a measurement, an identity change (set or cleared), a consent change, a flush request and a shutdown request | [types.ts](../src/connectors/types.ts) |
| Consent state | One value, unknown, granted or denied as the application set it, which applies to every part of the application alike, plus two options: whether an unset state counts as granted, and whether records are held while consent is unknown. The gate works from the effective state, the value after the first option is applied. The stored answer of an application that supplies connectors carries two markers, which the client makes. The revocation marker changes on every change into denied and on a denial over a stored denied state whose marker the denying tab does not know as a denial, is never reused and is not changed by a grant, unless the grant supersedes an unwritten denial of its tab and stores that denial's marker. The reset marker changes on every identity reset, explicit or implied, and survives the closing of every tab. Both are opaque strings, compared for equality only. A marker identifies no user, is never part of a record and never reaches a connector, so it is not a telemetry identifier of the user it is stored for. The application gives the means to read and to store them, and keeps them where it chooses: a consent source, a synchronous function that returns the three as they stood at one moment, as one consent snapshot, `{ state, revocation, reset }`, and a consent writer, a synchronous function that stores one snapshot so that the source returns it in every tab from then on. Before anything is stored, the source returns state unknown and an empty string for each marker. The client makes each marker it changes with `crypto.randomUUID()` where the browser has it, and otherwise as a version 4 UUID from `crypto.getRandomValues`, and stores every change made through it, by `setConsent`, a reset or a different-user `identify`, through the writer, under a Web Lock; a change made around it is outside these rules | [types.ts](../src/connectors/types.ts) |
| Identifier storage mode | Where a client keeps its session and device identifiers: browser storage or memory. A client without application connectors is always in browser storage, as shipped. A client with them is in browser storage while consent is effectively granted, and in memory otherwise. In browser storage it stores the pair with the two markers it belongs to. While the gate is paused it keeps its current values in memory and neither reads, writes nor removes stored ones, except that a denial or a reset the application asks for during the pause removes the stored pair and its markers at once | [identifierStore.ts](../src/managers/identifierStore.ts) |
| Tab message | What one tab's client tells the application's other tabs on the same storage prefix: that consent changed, or that the identity was reset. It carries its kind and nothing else: no consent state, no user, session or device identifier, and no identity of its own. A browser delivers each message once to each other tab, so it needs none, and a forged message could carry a fresh one anyway. Either kind only makes the receiving tab compare markers | [tabSync.ts](../src/sync/tabSync.ts) |
| Telemetry state | Whether the client has a connector, fixed at construction. The collector counts as a connector for the three states only, and is on by default only when the application supplies no connector. The delivery flag is outside the states: with the collector as the only connector and the flag off, the client is in the shipped delivery-suppression mode instead. From the state, that mode and the kind of build, the client derives the one value the shell sets as the accepts-reports signal for microfrontends, accepts reports. A shell without telemetry has no client at all | [state.ts](../src/services/state.ts) |
| Flow declaration | A stable flow identity and an ordered list of step identities; a form is a declaration with one step | [tracker.ts](../src/flow/tracker.ts) |
| Attempt | One run through a declared flow: an attempt identity assigned at flow start, the current step, the last sequence number taken, the generation its sink gave at `start`, and the monotonic start times of the step and of the attempt. It lives in memory inside its tracker only | [tracker.ts](../src/flow/tracker.ts) |
| Report payload | One batch a microfrontend hands to the shell: the protocol version, its namespace, its entry identity (the microfrontend's identifier as registered with the runtime, without a version or an instance number), optionally the catalog version of its declared events, and at most 100 records, each marked as a package-defined record or a declared event, with name, data, production time, the generation it was made in and its page reference | [payloadSchema.ts](../src/reporting/payloadSchema.ts), [payload.ts](../src/reporting/payload.ts) |
| Pending list | The consent gate's one ordered list of frozen record copies that wait to pass, in arrival order, within the shell limit of 1000 records and the microfrontend limit of 500. Records wait in it while consent is unknown, when holding is on, behind other pending records while a release runs, and while a consent write of the tab is outstanding. It lives in memory only | [consentGate.ts](../src/connectors/consentGate.ts) |
| Generation | An integer from 0 that no two clients of one page load share. Each reset the client applies, and each denial that changes the effective state to denied, takes the page's next, higher number. A record carries the generation it was made in, and a flow attempt the generation of its start | [consentGate.ts](../src/connectors/consentGate.ts), [pageGeneration.ts](../src/connectors/pageGeneration.ts) |
| Report context | What the shell's client tells a microfrontend's reporter when the reporter makes a record: the current generation, and the page reference, which is the record identifier of the current page view (the last page view record the record path and the consent gate did not drop on arrival, made in the current generation), or none when navigation capture is off, before the first page view, or after a reset or an applied denial until the next page view | [payload.ts](../src/reporting/payload.ts) |

**Relationships**:
- Client → Normalized configuration: built once at construction and shared, unmodified, with every manager and every plugin.
- Record → Session: the session plugin stamps the current session identifier onto each record; the record does not own the session.
- Batch envelope → Record: an envelope carries the records drained by one flush, and in the second version lifts their common fields out of them.
- Plugin → Record: a plugin never constructs a record; it mutates one inside the `event` hook.
- Element-hook result → Record: contributes attribution and data to an autocaptured record only, subject to an allowlist.
- Event catalog → Record: constrains, at type level, the name and data of a record made through the typed record call; it adds nothing at runtime.
- Telemetry state → Connector: the state is the state with a connector when an application connector is supplied, or the collector is on and the delivery flag is not off; the collector is on by default only when no application connector is supplied; with the collector as the only connector and the flag off, the client is outside the three states, in the shipped delivery-suppression mode.
- Consent state → Record: the consent state decides whether a connector receives a record, whether it waits in the pending list, or whether it is dropped.
- Consent state → Identifier storage mode: in a client with application connectors, the effective state sets the mode at start and at every change; granted means browser storage, unknown or denied means memory.
- Tab message → Consent state: either kind of message makes the receiving client read the consent snapshot and compare its markers with the ones it last applied; the message itself never sets the state and never resets the identity.
- Generation → Record: a record whose generation is not the current one is dropped wherever it is, on arrival at the gate, in the pending list, and in a payload the receiver handles.
- Generation → Attempt: an attempt ends, with no record, when its sink's generation differs from the one the attempt took at `start`.
- Report context → Report payload: the reporter stamps the generation and the page reference on each entry when the record is made; the receiver checks both and assigns neither.
- Flow declaration → Attempt: each start of a declared flow opens a new attempt; every flow record carries the attempt identity and its sequence number in that attempt.
- Report payload → Record: the receiver turns each accepted payload entry into a record of the shell's client, which assigns its identifier and trigger time and enriches it; the production time travels as a separate reported time.
- Microfrontend mark → Record: the receiver marks every record it accepts as a microfrontend record, and nothing in a payload can remove, change or avoid the mark, so every record that arrives through the receiver reaches the consent gate marked. The mark is not a record field. It travels beside the record from the receiver through the client and the events manager to the consent gate, which uses it to choose between the shell limit and the microfrontend limit in the pending list. Plugins, the collector and connectors never see it or change it.

**Package-defined events**: the package defines twelve events in the reserved `frontx` segment. Their names follow the naming convention of `cpt-frontx-telemetry-fr-declared-events`, with `frontx` as the namespace. They are the fixed list `cpt-frontx-telemetry-component-mfe-receiver` accepts on package-defined entries, and each carries these data fields only.

| Event names | Data fields |
|-------------|-------------|
| `frontx.dialog_opened`, `frontx.dialog_closed` | `dialog_id` |
| `frontx.action_performed` | `action_id`, `action_kind` |
| `frontx.error_occurred` | `error_kind` |
| `frontx.flow_started`, `frontx.flow_step_viewed`, `frontx.flow_step_failed`, `frontx.flow_step_went_back`, `frontx.flow_discarded` | `flow_id`, `step_id`, `step_position`, `step_count`, `attempt_id`, `sequence_number` |
| `frontx.flow_step_completed`, `frontx.flow_completed` | The six flow fields, and `duration_ms` |
| `frontx.flow_step_validation_failed` | The six flow fields, and `field_id` and `failure_kind` |

### 3.2 Component Model

```mermaid
graph LR
    Client[Client facade] --> Events[Events manager]
    Client --> Session[Session manager]
    Client --> UserInfo[User info manager]
    Client --> Plugins[Plugins manager]
    Plugins --> Builtin[Built-in plugins]
    Plugins --> Autocapture[Autocapture]
    Events -.->|event hook| Builtin
    Events -.->|event hook| Autocapture
    Autocapture -->|logEvent| Events
    Builtin -->|logEvent| Events
    Session -.->|session accessors| Plugins
    Client --> Gate[Consent gate]
    Client --> Dispatch[Connector dispatch]
    Client --> ErrCap[Error capture]
    Client --> Receiver[Microfrontend receiver]
    Client -.->|development builds| Inspector[Dev inspector]
    Events -->|enriched record, with any microfrontend mark| Gate
    Events -.->|every record| Inspector
    Gate -->|granted records, identity, consent| Dispatch
    Gate -.->|dev notices| Inspector
    Gate -->|storage mode| IdStore[Identifier store]
    Session -->|session record| IdStore
    Builtin -->|device identifier| IdStore
    Client --> TabSync[Tab sync]
    Client -->|consent changed, identity reset, after the write| TabSync
    TabSync -->|another tab's message| Client
    TabSync -.->|dev notices| Inspector
    Client -->|consent check before each portion, generation| Gate
    Client --> Flow[Flow tracker]
    Client --> Interact[Interaction recorders]
    Flow -->|record| Events
    Interact -->|record| Events
    ErrCap -->|record| Events
    Receiver -->|record with its microfrontend mark| Client
    Receiver -->|forced drain when hidden| Events
    Receiver -->|page-hide pass when hidden| Gate
    Receiver -.->|dev notices| Inspector
    Reporter[Microfrontend reporter] -->|payload, through template wiring| Receiver
    Reporter -.->|report context, through template wiring| Client
    Flow -->|record| Reporter
    Interact -->|record| Reporter
```

The flow tracker and the interaction recorders write to whichever sink created them: the client in the shell, or the reporter in a microfrontend. That is why the same code, and the same event names, serve both.

#### Client Facade

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-component-client`

##### Why this component exists

Gives the application one object to hold and one lifecycle to manage, and keeps the lifecycle rules and the environment guards in one place, except the check for `window` on the record path, which the events manager makes because every record call goes through that path.

##### Responsibility scope

- Normalizes raw configuration once and builds the shared context: configuration, hook registry, logger.
- Constructs the four managers and wires them to each other.
- Owns the lifecycle: start, teardown, and the single-use rule that refuses a second start and a start after teardown.
- Registers the built-in plugins as part of start, after any the caller registered, omitting navigation where configuration switches navigation capture off.
- Returns from every client method that has an effect before that effect when `window` is undefined; record calls return at the events manager's record path.
- Orders teardown. The shipped steps come first, in their shipped order: the client is marked destroyed, the session detaches, the destroy hooks run, and the events manager tears down last among them and delivers the queue; a record logged after that is dropped. After the shipped steps, tab sync closes its channel and the client stops its backup check. Then the consent gate runs one last pass over the pending list, as it does when the page is hidden. Then connector dispatch requests a flush and then a shutdown from every connector. Then the consent gate empties the pending list, cancels a scheduled release and drops any held identity. Then the listeners the new parts added are removed: the page-lifecycle listeners and error capture's window listeners. A consent write requested before destroy still runs and stores the change, and does nothing else: it applies no marker it reads, calls no callback, calls no connector and posts no message; when its read fails, it stores nothing. The other tabs learn the change from their own checks. A `destroy` that a connector handler calls during a gate operation, such as a release portion, ends that operation; the shipped steps run at once, and the steps from the last pass on run right after the operation, before the calls that wait and before control returns to whoever started it. The page-hide pass inside destroy is a gate operation like any other. Before that pass the client runs one consent check whose read does not wait for an outstanding write; from before that check until the pass has ended the client counts as closing, so a denial or a reset the check finds is applied; the calls that wait in the gate, at most 100 of them and then the last denial, reset and consent change behind those, run right after that check, before the pass, and one that throws does not stop the rest; a reset or a denial among them starts its generation and empties the pending list, so the pass passes nothing older, and only a denial or a reset a handler asks for stops the pass. While the client counts as closing, such a denial or reset is told to every connector before the flush and stored at its call and by the consent write, and a grant, an unknown or an `identify` a handler asks for is ignored. Teardown goes on when a destroy hook throws or the events manager's final delivery throws as it is started, so these steps run even then; the error is held and reaches the caller once they are done; when both threw, the hook's error reaches the caller and the delivery's is logged. Holding that thrown error until then is the one change to the shipped steps. A request that is rejected after it was sent still reaches the console only. After destroy, the receiver, the consent gate and dispatch drop everything they are given, silently.
- Fixes the telemetry state at construction from the connectors supplied and the collector option, leaves the shipped delivery flag outside that state, and exposes the accepts-reports value derived from it so the template can set the signal microfrontends read. The collector is on by default only when no application connector is supplied.
- Is created with a namespace for the shell's own declared events; the shell's catalog type requires every declared name to start with it.
- Builds the consent gate, connector dispatch, error capture and the microfrontend receiver, and in development builds the dev inspector.
- Passes the receiver's records to the events manager with the microfrontend mark beside each one, on an internal path that no public client method offers, so nothing outside the receiver can set or clear the mark.
- Offers the calls of `cpt-frontx-telemetry-component-interaction-recorders` and `cpt-frontx-telemetry-component-error-capture` directly, and creates flow trackers on the application's `createFlowTracker` call, with itself as their sink.
- Takes consent changes through `setConsent(state)` and the application-supplied identity, and passes them to the consent gate, alongside the shipped user-info path. A consent change is accepted before start; the state read from the consent source at start replaces it and it is not written, because another tab can have stored a newer answer.
- Builds the identifier store and, when an application connector is supplied, tab sync.
- At start, after tab sync has opened its channel and before the plugins are set up and the session is first read, reads the consent source and passes the result to the consent gate. This first successful read sets the baseline: the client takes its markers as the ones it applied and replays nothing. A client with application connectors has a locked gate instead when it has no consent source or no consent writer, when the browser has no Web Locks API, or when the read at start returns a valid state without both markers as strings: its effective consent state is denied whatever the application sets, so no tab runs on an answer another tab cannot read. Connectors receive the denied state once at start and nothing after it, one development notice says why, and the client reads, writes and announces nothing more. At start, a result with a valid state that lacks a revocation or a reset marker locks the gate; any other result that is not a snapshot, and every bad result of a consent check after start, is a pause. The client decides the missing source, writer and Web Locks causes when it is created, and the missing-marker cause at the read at start. A pause never ends in a grant, also when an unset state is configured to count as granted, as the consent gate describes. A client whose read at start fails starts paused: connectors receive unknown, nothing is held, nothing is passed, and the first successful read sets the baseline. Such a client gives the identifier store its first mode and shows the start notice only at that first successful read. At start the source runs after dispatch opens and before the consent start pass, when no connector has been told a state. A record the source makes while it runs then is kept from connectors and is not held, as a record made before start is, and a consent or identity call it makes then is handled as one made before start. So every connector learns the state once, from the start pass, and an identity only after it and only under a grant. A client with application connectors whose gate is not locked starts its backup check right after the consent gate's start pass and the check that the client was not destroyed in it, before the page-lifecycle listeners and the remaining start steps, so a start step that throws cannot leave a client that delivers records without it.
- Runs the consent check: it reads the consent source and compares the two markers with the ones it last applied. It runs the check on every message tab sync reports, whatever its kind; on its backup check, a `setInterval` of 1000 ms that runs while the page runs; before each release portion; and before the page-hide pass. It also runs it on a record that reaches the consent gate on the immediate path when the last check is more than one second old on the monotonic clock, before the record goes on, and on `visibilitychange` to visible and on `pageshow`, so a page the browser suspended checks as soon as it runs again. A check is one gate operation, and so are the steps of a consent write after its lock: a check, a page-hide pass or a destroy a connector handler asks for while a gate operation runs waits for it and runs once, so a check never finds another one halfway. The check runs right after that operation, before the calls that wait, and so does destroy; the pass and its flush run after those calls, so connectors hear of a change a handler asked for before they are asked to flush. A page hide the consent source causes while a check reads the source waits in the same way, so connectors also hear of what that read returns first, and so does one the source or the writer causes while a denial or a reset is stored at its call; one the source or the writer causes inside a write's lock, where no call waits, requests the flush at once. A failed read counts as a check for the one-second rule, and the read at start sets the time of the last check. It also runs it at the start of an `identify` call and of a `setConsent` call with a state other than denied, when the last check is more than one second old, unless the consent gate's start pass has not been reached, a gate operation is running, which includes any call from a connector handler, the gate is closed by destroy or paused, the consent source or the consent writer is running, or a consent write of this tab is outstanding. A check asked for while the consent source or the consent writer runs reads nothing, apart from the check destroy runs, so a source that calls the client does not start a check inside its own read. So a denial or a reset another tab stored is applied before the identity or the state reaches a connector. A grant or a change to unknown made in a call whose check finds another tab's denial counts as called before the tab learned of it: it is refused and discarded by the rule of the consent write, the tab takes the state the check read, nothing is stored for it, and neither the grant nor a held identity reaches a connector; a grant stands only from a new call made after the denial. A missed reset the check finds does not refuse the call. A reset and a denial are not checked, because they pass nothing a missed change would withdraw. So in a hidden page, whose timers the browser can throttle, nothing reaches a connector on a check older than one second, except a consent or identity change passed from a connector handler, from the consent source or the consent writer, or while a consent write of this tab is outstanding, and a paused gate passes no record, no identity and no grant, whether or not the message arrives, and a page the browser suspended checks before it releases anything after it runs again. A client without application connectors, and a client whose gate is locked, starts no backup check, and destroy stops it. While a consent write of this tab is outstanding, the check waits and runs once the write has finished, except the check before the page-hide pass and the one at destroy, which do not wait. The check applies what it reads in this order. A read that fails pauses the gate, as the consent gate describes, and changes nothing else. A changed reset marker means this tab missed a reset: the client applies it once, as a reset from another tab, and does not announce it. A changed revocation marker, while the effective state is not denied, means this tab missed a denial: the consent gate closes delivery, starts a new generation, which empties the pending list, drops the held and the kept identity and tells connectors denied, and the identifier store drops its in-memory pair and makes a new one for the page without removing the stored one. The identifier store does not remove the stored pair for this, because another tab can have stored a valid one after a later grant. Then the state read is applied through the consent change when it differs from the effective state, and connectors are told only when the effective state changes. Last, the client takes the markers read as the ones it applied. A message never sets the state or resets the identity by itself, so a forged message applies nothing the next backup check would not apply, and with the stored snapshot unchanged it changes no consent state, identity or device identifier. A change applied by the check is not announced again.
- Offers an identity reset, `resetIdentity()`. It clears the identifier the shipped user-info path stamps, and passes a cleared identity change to the consent gate, which starts a new generation, empties the pending list, drops any held identity, and passes the cleared identity on to connectors at once, whatever the consent state, because it carries no identity. With application connectors it also makes a new reset marker, has the identifier store replace the session and the device identifier, which the store records with that marker once the write under the lock has stored it, and stores the marker through the consent write, first at the call and then under the lock; the other tabs are told after the write under the lock. The client takes the marker as applied only once its write under the lock has stored it; until then the check compares the reset marker it reads with the one applied before this tab's reset. So a slow or failed write never makes this tab apply its own reset a second time or call `onIdentityCleared` for it, and a reset the check or a write applies from another tab in the meantime does not replace it: the unsaved reset is still written, so its marker reaches the other tabs, and only a later own reset supersedes it. The markers carry no order: a reset stored late, after a writer that kept failing works again, clears a user another tab identified in the meantime, and a reset or a denial whose store at the call failed and that is still unsaved when the client is destroyed is not written, so the other tabs keep their state and their identifier pair. A reset called before start clears the identity at once. The read at start sets the baseline, with the reset marker it reads; start then removes the stored pair and its markers without reading them, and the store applies the reset, holds the markers read at start and takes up and writes no stored pair until the reset's write under the lock has stored its marker; it then takes the new marker and writes its pair with the new markers. Several resets before start give one write, whose reset marker the client makes at the step right after the consent gate's start pass; that step stores the reset at once through the store at the call, before the lock is asked for, and the write under the lock and the message follow. When the marker cannot be made there, the write under the lock makes it.
- Takes an `identify` call with a user identifier other than the one it knows as a reset followed by the identify, with a development notice, so the next user's records never share a generation with the previous user's. Identifying after anonymous use, or identifying the same user again, is not a reset.
- Stores every consent change and every reset made in its tab, explicit or implied by identifying a different user, through the consent write, an internal function of the client that `setConsent`, `resetIdentity` and a different-user `identify` call. The package offers this locked update, so the application never takes the lock itself; it only supplies the source and the writer. A denial or a reset of this tab, made after start in a client whose gate is not locked, is first stored at the call: the client reads the snapshot through the consent source, builds the next snapshot as the write under the lock builds it, with a new revocation marker and the denied state for a denial and with a new reset marker for a reset, and stores it through the consent writer synchronously, before it asks for the lock. So the change survives a page that unloads right after the call, by a reload, a redirect or a closing tab. A grant is not stored at a call, a change to unknown only at the call of a later reset, as described below, and nothing after destroy, and a denial whose read finds a denied state stores nothing at the call unless it makes a new marker over that state, by the rule described below. A reset called before start is stored the same way at the step right after the consent gate's start pass. A call the consent source or the consent writer makes into the client while it runs is stored under the lock only, and a grant either asks for while a denial or a reset is stored at its call is dropped, and so is an unknown while a denial is; an unknown during a reset, which can ask the next user again, and a denial are kept. A call from a connector handler stores where its change takes effect, right after the gate operation that is running. Nothing is announced and no marker is applied at the call: the client and the identifier store take the new marker only when a write under the lock takes the stored markers as applied. Until then a read that returns the marker the store at the call stored counts as returning the marker it replaced, so neither the consent check, the page-hide pass nor the write under the lock applies this tab's own change again, and the state read beside an own denial stored at the call counts as the state of this tab's latest own consent change that is not stored yet, so a denial followed by a grant in this tab is not applied as a live denial; a grant or a change to unknown does not count that way when the same read finds another tab's denial, which discards that grant or unknown. The same change then goes through the write line and the lock as described next, with the same marker, so other tabs see one change. Inside the lock the write reads again: when the stored marker of the change's kind differs from the one the store at the call replaced, the change is stored, by this tab or by a later change of the same kind in another tab, and the write stores nothing more for it; when the replaced marker is back, another tab's write displaced the change, and the rules below apply to it with that same marker, a denial with the revocation marker the store at the call made, compared against the markers this tab applied before the change. A started write that a later own change of the same kind superseded stores nothing either while that later change's store at the call stands, and a started grant or unknown that a later own denial superseded stores nothing in any case, also when that denial found a denied state and stored nothing at the call. The stored state is not part of this test, so a grant another tab stored after it applied this tab's denial stands. When the read at the call fails, gives an incomplete snapshot or gives no result, or the writer throws or returns a promise, the call stores nothing, logs and shows nothing, and the change goes on to the write under the lock, which stores it or leaves it unsaved by the rules below. The write at the call runs outside the lock, so it can displace a change another tab is storing at that same moment; this costs less than a lost denial or reset. One case stays: a write of another tab that read the answer before the store at the call can land right after it, and when the page then unloads before its write under the lock, the denial or the reset is displaced and not stored again. While a denial is displaced that way and its page still runs, a tab that had applied it takes the displacing answer at its next check, so it can pass records under a grant until the write under the lock stores the denial again, and it then applies that denial a second time. A second case stays while the page runs: a store at the call for a reset, made from a read older than another tab's whole denial, its write under the lock included, puts the earlier answer back; the denying tab has taken its denial as stored, does not store it again and applies the stored grant at its next check. The consent write asks the Web Locks API for the exclusive lock whose name the storage key builder makes from the scope `consent` and the storage prefix: `telemetry_shop_consent` with the prefix `shop`, `telemetry_consent` with none, the same in every tab. Inside the lock it reads the snapshot through the consent source, builds the next snapshot and stores it through the consent writer; no network call and no connector handler run inside the lock. A consent change keeps the reset marker it read, sets the state, and makes a new revocation marker only when the state goes into denied from a stored state that is not denied, when it supersedes an unwritten denial, as described below, or when it is a denial over a stored denied state whose marker this tab has applied and does not know as a denial. A tab knows the revocation markers it made and those of other tabs it learned, not the one it took as its baseline, and a call the source or the writer makes while it runs makes no marker this way. So a denial in one tab discards a grant or unknown another tab asked for earlier and could not store, while a listener that repeats the stored denial makes no further marker. A reset keeps the state and the revocation marker it read and sets the reset marker this tab made at the reset call. When a change to unknown or denied of this tab is not stored yet, the reset stores that state with it, a denial with its revocation marker, unless another tab's denial wins over the change, so a subscriber that store tells does not undo a change asked for before the reset; a pending grant is stored by its own write only. After the lock is released, the client compares the markers it read inside the lock with the ones it has applied, and handles a difference as the consent check does, except that the state it applies last is the one this write stored. A missed denial it finds also discards every own consent change that is not a denial and is unsaved or waits on the write line, so none of them is stored after it and the tab goes on under the state applied last; an own denial that changed the tab's effective state gets a revocation marker stored, so when a discard drops the change that carried a superseded own denial's marker obligation and no marker for that denial stands, the client asks for a write of that denial in its place, and one case stays, where that marker stands at the drop and a write of another tab that read the answer earlier displaces it afterwards, which leaves the denial without a marker; a write of either kind that read a reset marker other than the one this tab applied applies that reset as the consent check does, with a new generation, an empty pending list, the held and the kept identity dropped and the cleared identity passed, and a reset write then keeps the marker it stored as the applied one. A write that reads a snapshot while no baseline is set takes its markers as the baseline and replays nothing. A tab without a baseline has seen no stored answer, so when its first successful read, in a write or in a consent check, finds a denial it did not store at its own call, the tab applies the denial and discards every own grant or unknown asked for before that read; a grant the application asks for afterwards is stored. A consent change to the state the stored answer holds already, which makes no revocation marker, calls no writer and is not announced, so a store or a source that sets the state each time it is written or read comes to rest. Then it takes the markers it stored as applied and has tab sync announce the change, unless a connector handler asked for it and it superseded no unwritten change the application asked for. Writes run in call order, and a later own change of the same kind supersedes an earlier one that is unsaved or has not started, so the earlier one is never written after it; a consent change that supersedes an unwritten denial makes that denial's revocation marker only when no store has met it yet: a store meets it at the call, in a write under the lock, or when the read at the call found a denied state and the denial had superseded no unwritten grant or unknown of its tab. When the stored marker is back to the one the store at the call replaced, the change stores that same marker again. So one own denial gets at most one marker, and another tab applies it once. A state that is not denied is never stored when the stored revocation marker differs from the one this tab applied, whatever state is stored, or when the tab learned another tab's revocation marker after the `setConsent` call that asked for it was made, however long that call waited in the gate's queue: that write stores nothing, and the tab applies the denial as one it missed and then the state read; a check or a write that applies a missed denial discards this tab's grants and unknowns called before the tab learned of it in the same way, and keeps a change a connector handler calls while the denial is applied. The write under the lock is asynchronous, because the browser grants a Web Lock in a later task; when no other tab holds the lock, it normally completes within a few milliseconds of the call. A grant or a change to unknown made right before the page unloads can therefore stay unstored; a denial or a reset is lost that way only when its store at the call failed, when it was stored under the lock only, as a call the consent source or the consent writer makes is, or in the first case above. Tab sync announces a change after the write under the lock, so when the page unloads before then, other tabs find the change on their own checks. The consent check and the release wait while a write is outstanding. The page-hide pass does not wait: it reads the snapshot, applies a changed revocation or reset marker, and otherwise goes by the state this tab set while a consent change of this tab is unsaved or outstanding; a reset write of this tab hides no state. A write whose read fails, whose writer throws or whose writer returns a promise, which counts as failed because the writer stores synchronously, leaves the change in this tab: the client logs it and raises a development notice at the first failure of a streak and then at most once a minute, and tries the write again at a later successful check, ahead of any write asked for later. Before that, a write whose writer throws or returns a promise after its read applies a changed reset or revocation marker it read as a stored write does, and takes the markers read as applied; a write whose read fails has read nothing. Such a write is finished, not outstanding, so a check that waited for it runs. When the failed write has the consent gate schedule a release, the first check after that, normally the check that release runs, does not put the unsaved change back on the write line, and the next successful check after it does, so a writer that keeps failing does not loop through releases, checks and writes. Until a write succeeds, a read whose markers are unchanged does not replace the state this tab set; a changed revocation marker is applied as usual and discards an unsaved grant or unknown, but not an unsaved denial. A changed reset marker alone leaves an unsaved unknown or denial in effect, since a reset says nothing about consent. Over an unsaved grant the check that finds such a marker applies the state read; the grant stays unsaved, a later check with unchanged markers writes it again, and the tab is granted again at the check that reads the stored grant. An own consent change that waits in the consent gate's queue when the answer is read counts as unsaved in the same way, so the state read is not applied after that change and over it. Nor is a state read, by a check or by a write, applied over an own consent change a connector handler calls while the tab applies what that read found; a denial another tab made is applied in every case. A change of the stored answer made around the client, other than through `setConsent`, a reset or `identify`, is outside these rules.
- Calls the application's optional `onIdentityCleared({ reason })` after it has applied a denial or a reset that did not come from a call in this tab, with the reason `consent-revoked` for a denial and `remote-reset` for a reset. It calls it once per check, with `consent-revoked` when the check applied both, and after the gate operation has ended, so a call the callback makes runs as an ordinary call. The application decides whether to identify again; the client never restores the earlier user. A callback that throws is caught and raises a development notice.
- Offers `reportContext()`, which returns the current generation and page reference, for the template wiring to give a microfrontend's reporter. The page reference is the record identifier of the current page view, which the navigation plugin keeps, or none when navigation capture is off, before the first page view, or after a reset or an applied denial until the next page view.
- Calls the application's optional `onReportContextChange(context)` with the current report context, first as the last step of `start()`, once the plugins, the session and the start hooks have run, so a record a microfrontend makes inside that call is enriched and follows the session-start event, and then whenever the generation or the page reference differs from the value it last gave. The template wiring uses the callback to keep the value it shares with microfrontends current. The client tells a change outside every gate operation: before the application's call that caused the change returns, or at the end of the consent check or the consent write that applied it, before `onIdentityCleared`. A change the callback itself causes is told after the callback returns, at most 100 calls in one run. A client whose `acceptsReports()` is false calls the callback too. A callback that throws is caught and raises a development notice, and nothing is called without a `window` or after destroy.

##### Responsibility boundaries

- Does NOT enrich records, own the queue, or construct envelopes.
- Does NOT read or write browser storage. It reads and stores the consent answer only through the application's consent source and consent writer.
- Does NOT re-enter a usable state after teardown; a destroyed client refuses start, ignores a second teardown, and sends no event logged afterwards.
- Does NOT bind to any application framework — no such entry point exists in this package.

##### Related components (by ID)

- `cpt-frontx-telemetry-component-events-manager` — delegates event logging to it, passes it the receiver's records with the microfrontend mark beside each one, and calls its teardown after the destroy hooks, last of the shipped teardown steps
- `cpt-frontx-telemetry-component-session-manager` — starts and refreshes it, and detaches it first on teardown
- `cpt-frontx-telemetry-component-user-info-manager` — delegates user identification to it
- `cpt-frontx-telemetry-component-plugins-manager` — delegates registration to it and triggers its setup pass during start
- `cpt-frontx-telemetry-component-builtin-plugins` — registers them itself during start
- `cpt-frontx-telemetry-component-consent-gate` — builds it, passes consent and identity changes to it, runs the consent check for it before each release portion and the page-hide pass, reads its generation, and has it drop what it holds on destroy
- `cpt-frontx-telemetry-component-identifier-store` — builds it; the session manager and the device plugin reach browser storage through it
- `cpt-frontx-telemetry-component-tab-sync` — builds it when an application connector is supplied, runs the consent check on each message it reports, has it announce a change after the consent write, and closes it on destroy
- `cpt-frontx-telemetry-component-connector-dispatch` — builds it with the supplied connectors and triggers its destroy-time flush and shutdown
- `cpt-frontx-telemetry-component-error-capture` — builds it, has it install its listeners at start when an application connector is supplied, and has it remove them on destroy
- `cpt-frontx-telemetry-component-mfe-receiver` — builds it, exposes it for the template's handler, and takes its records with the microfrontend mark beside each one on the internal path
- `cpt-frontx-telemetry-component-flow-tracker` — creates trackers that record through it
- `cpt-frontx-telemetry-component-interaction-recorders` — offers their calls, which record through it
- `cpt-frontx-telemetry-component-dev-inspector` — builds it in development builds only

#### Events Manager

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-component-events-manager`

##### Why this component exists — Events Manager

Holds everything about how a record becomes a request — identity, enrichment dispatch, the queue, the batching policy, the envelope and the transport — so that the collection path stays synchronous and the delivery policy has one owner.

##### Responsibility scope — Events Manager

- Constructs each record: caller fields first, then SDK-assigned identifier and trigger timestamp.
- Accepts either a name-and-data call or a whole record, normalizing the two forms.
- Invokes the `event` hook on every record before queueing.
- Owns the in-memory queue and the scheduler that debounces the drain.
- Forces a drain when the document becomes hidden, on its own teardown, and when the microfrontend receiver asks after a payload handled while the page is hidden.
- Builds the envelope for the configured version, including hoisting fields common to a multi-record batch.
- Issues the request with `keepalive`, and consults the delivery flag only after the queue has been drained.
- In a production build in the state without a connector, returns before building a record, so nothing is enriched or queued.
- After enrichment, hands each record to the consent gate in a client with application connectors and to its own queue in a client without them, and in development builds to the dev inspector. The queue path is unchanged.
- Carries the microfrontend mark the receiver sets on a record it records through the client. The mark stays beside the record, outside its fields, and reaches the consent gate with the enriched record. The `event` hook, the collector queue and connectors never see it, so no plugin can set or change it.
- With the collector switched off, queues, drains and posts nothing, whether or not connectors exist; records still reach the consent gate and, in development builds, the dev inspector. With the shipped delivery flag off, still queues and drains and posts nothing. With the collector as the only connector, that is the shipped delivery-suppression mode, outside the three telemetry states; with application connectors, the collector is off and the flag has nothing to silence.
- Carries `cpt-frontx-telemetry-nfr-non-blocking-emission` and `cpt-frontx-telemetry-principle-recording-never-fails-caller` for every recording surface this design adds: the typed record, the flow tracker, the interaction recorders, error capture and the microfrontend receiver. On those surfaces, a plugin or hook that throws during enrichment does not stop the record, which is still passed on, to the consent gate in a client with application connectors and to the collector queue in a client without them. The failure is reported once per hook, as a development notice in development builds, and is silent in production. The shipped `logEvent` keeps its shipped behaviour and still rethrows.
- Drops a record made while connector dispatch is synchronously running a connector handler, before enriching it, with a development notice.
- Sets beside each record, outside its fields, the generation it was made in: the consent gate's current generation for a shell record, read when the record is built, and the generation the reporter stamped for a microfrontend record. For a microfrontend record it also carries the page reference the reporter stamped beside the record, outside its fields. It sets no context field itself: the navigation plugin uses that page reference in place of the current page view, so a record handed over after a navigation still points at the page it was made on.
- Marks beside each record whether it comes from a declared call: the typed record call, the interaction recorders, a flow tracker, error capture or the receiver. The consent gate applies the 2 KB data cap to those records only; records from the shipped `logEvent` and from automatic capture carry no such mark.

##### Responsibility boundaries — Events Manager

- Does NOT know any context field by name; every one arrives through the hook.
- Does NOT retry, persist undelivered batches, or report delivery failure to the application — a rejected request reaches the console only. This is a known gap, not an oversight.
- Does NOT decide the endpoint; it reads the resolved value from normalized configuration.
- Does NOT own session or user identity.

##### Related components (by ID) — Events Manager

- `cpt-frontx-telemetry-component-client` — constructed and torn down by it
- `cpt-frontx-telemetry-component-builtin-plugins` — invokes their `event` hooks, and receives the events they log through it
- `cpt-frontx-telemetry-component-autocapture` — invokes its `event` hook and receives its captured events
- `cpt-frontx-telemetry-component-consent-gate` — hands it every enriched record with its generation, its declared-call mark, and the microfrontend mark for a microfrontend record
- `cpt-frontx-telemetry-component-dev-inspector` — hands it every enriched record and its development notices in development builds
- `cpt-frontx-telemetry-component-connector-dispatch` — drops a record made while it is running a connector handler
- `cpt-frontx-telemetry-component-flow-tracker`, `cpt-frontx-telemetry-component-interaction-recorders` — receives their records through the client in the shell
- `cpt-frontx-telemetry-component-error-capture` — receives its error events
- `cpt-frontx-telemetry-component-mfe-receiver` — receives its records, each with the microfrontend mark beside it, and a forced-drain request after a payload handled while the page is hidden

#### Session Manager

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-component-session-manager`

##### Why this component exists — Session Manager

Makes session a property of observed user activity rather than of page lifetime, so that a session spans navigation and is comparable between single-page and multi-page applications.

##### Responsibility scope — Session Manager

- Reads and writes the session record — identifier, start time, last activity — through the identifier store, which keeps it in browser storage or in memory.
- Continues an existing session or mints a new identifier, depending on whether the stored record is still within the inactivity window.
- Observes scroll, key press (`keydown`) and click as activity, debounced so an activity burst costs one write.
- Exposes session accessors for plugins, and detaches its listeners on teardown.

##### Responsibility boundaries — Session Manager

- Does NOT stamp the session onto records; the session plugin does that through the hook.
- Does NOT own the device identifier.
- Does NOT emit the session-start event; the session plugin does.

##### Related components (by ID) — Session Manager

- `cpt-frontx-telemetry-component-client` — started, refreshed and detached by it
- `cpt-frontx-telemetry-component-plugins-manager` — its session accessors reach plugins through the context it builds
- `cpt-frontx-telemetry-component-builtin-plugins` — read by the session plugin, which emits the session-start event
- `cpt-frontx-telemetry-component-identifier-store` — reads and writes the session record through it

#### User Info Manager

- [x] `p2` - **ID**: `cpt-frontx-telemetry-component-user-info-manager`

##### Why this component exists — User Info Manager

Holds the application-supplied user identity, which has a different lifetime from everything else the SDK knows: it is unknown at construction, may arrive at any point, and is not derived from the browser.

##### Responsibility scope — User Info Manager

- Records the user identifier the application supplies.
- Makes it available for enrichment of subsequent records.

##### Responsibility boundaries — User Info Manager

- Does NOT read or write the device identifier, which is pseudonymous and independent of whether a user is known. An identity reset in a client with application connectors replaces it through the identifier store, not through this manager.
- Does NOT persist the user identifier, and does NOT retroactively attach it to records already queued.

##### Related components (by ID) — User Info Manager

- `cpt-frontx-telemetry-component-client` — user identification is delegated to it

#### Plugins Manager

- [x] `p2` - **ID**: `cpt-frontx-telemetry-component-plugins-manager`

##### Why this component exists — Plugins Manager

Owns the registry and the single setup pass, which is what makes plugin ordering a stated rule with one enforcement point rather than an emergent property of call order.

##### Responsibility scope — Plugins Manager

- Keys plugins by name, so a later registration of a name replaces the earlier one.
- Filters falsy entries at registration, so conditional registration needs no branch at the call site.
- Builds the plugin context — normalized configuration, event logger, session accessors, logger, hook registrar.
- Runs every registered plugin's setup in one pass, triggered by client start.

##### Responsibility boundaries — Plugins Manager

- Does NOT set up a plugin registered after the setup pass; it is stored and never set up. This ordering requirement is documented rather than enforced.
- Does NOT reject a name that collides with a built-in; last write wins, which is what makes replacing a built-in possible and is why the built-in names are reserved by documentation.
- Does NOT invoke hooks; it only registers them.

##### Related components (by ID) — Plugins Manager

- `cpt-frontx-telemetry-component-client` — registration is delegated to it, and its setup pass is triggered by start
- `cpt-frontx-telemetry-component-session-manager` — places its accessors into the plugin context
- `cpt-frontx-telemetry-component-builtin-plugins` — registers them like any other plugin, and sets them up
- `cpt-frontx-telemetry-component-autocapture` — registers it like any other plugin, and sets it up

#### Built-In Plugins

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-component-builtin-plugins`

##### Why this component exists — Built-In Plugins

Supplies the context that makes an event stream answerable — session, device, navigation, application identity, locale — as ordinary plugins, so the SDK's enrichment and a consumer's use the same surface.

##### Responsibility scope — Built-In Plugins

- Session: stamps the current session onto records and emits an event when a session begins.
- Device: stamps the device identifier, which it takes from the identifier store, once at setup in a client without application connectors and as the store's current value on every record in a client with them, and derives browser, operating system and platform fields from the user agent, plus viewport and timezone.
- Navigation: emits an event on every change of the page key, including History API transitions and back-forward navigation, and refreshes the session as it does, so a page change counts as activity. The page key is the path, or, when the application supplies `pageKey`, what that callback returns for the current location, so an application whose router keeps the screen in the query can count each screen as a page. The event carries the page key. A `pageKey` that throws or returns no string is replaced by the path for that check, and nothing the callback does reaches the application's own history call. Registered only when configuration leaves navigation capture on, so switching it off costs the plugin nothing. On teardown the plugin restores each `history` method whose current value is still the plugin's own wrapper; a method another client or tool has wrapped since stays in place, and the plugin's wrapper there passes calls through with no effect. It keeps the record identifier of the current page view, sets it as `caused_by_id` on later records and the client gives it to microfrontends as the page reference: the last page view record the record path and the consent gate did not drop on arrival, read against the consent gate's generation, which the client gives it, so a reset or an applied denial clears it until the next page view and no record of the next user names a page view of the earlier one. For a microfrontend record it uses the page reference stamped beside the record in place of the current page view; it reads that value through the client's internal path, which the plugin contract does not offer to other plugins, so the hook contract does not change.
- Application info: stamps application name and version, and prepends the application to the service call chain, warning when a hook-supplied chain does not contain its own service.
- Locale: reads the application's locale source per record and normalizes it, falling back to the browser's reported language.

##### Responsibility boundaries — Built-In Plugins

- Does NOT construct records directly except where emitting its own event, which goes through the events manager like any other.
- Does NOT read configuration other than the normalized form in its context.
- Locale does NOT capture the source's value at setup; it reads it on every record so a mid-session change is visible.

##### Related components (by ID) — Built-In Plugins

- `cpt-frontx-telemetry-component-client` — registered by it during start
- `cpt-frontx-telemetry-component-plugins-manager` — registered and set up through it
- `cpt-frontx-telemetry-component-events-manager` — enriches records through its hook, and logs its own events through it
- `cpt-frontx-telemetry-component-session-manager` — the session plugin reads session state from it
- `cpt-frontx-telemetry-component-identifier-store` — the device plugin takes the device identifier from it

#### Autocapture

- [x] `p2` - **ID**: `cpt-frontx-telemetry-component-autocapture`

##### Why this component exists — Autocapture

Records interaction without per-element instrumentation, which is the part of an event stream that is least likely to be instrumented by hand and most likely to be requested. It is also where all the safety machinery lives, because it is the only component that records data nobody wrote for this purpose.

##### Responsibility scope — Autocapture

- Installs passive capture-phase document listeners for click, change and submit, and removes them on teardown using matching options.
- Walks from the interaction target up through its ancestors, crossing shadow-root hosts.
- Abandons the whole event on the first opt-out attribute found, testing presence only and never reading the value.
- Abandons the whole event when any element on the path is a password or hidden input or has a sensitive name or identifier.
- Invokes each ancestor's element hook: any hook may veto the event; the closest hook returning a contribution wins its entire field set, with attribution and data never mixed across hooks.
- Records the recordable element's tag, an allowlisted subset of attributes with sensitive values dropped, and text for elements whose text is their label, each value truncated to 1000 characters. The text leaves out what a text control, a selection list or an editable region inside the element holds. For a free-text or selection control, an editable region and every element inside an editable region, only name, identifier and accessible label are read.
- Adds the anchor target, truncated to 1000 characters, for an anchor outside every editable region, and marks it external when the host differs from the page.
- Merges hook-contributed data beneath its own keys, strips reserved-prefix keys from a hook's data, and allows only the three attribution fields.
- Carries a failing hook's error out of the walk and rethrows it after the event has been emitted.

##### Responsibility boundaries — Autocapture

- Does NOT swallow errors. A consumer hook's failure is rethrown after emission; an internal defect propagates directly out of the listener.
- Does NOT let a hook override its own captured fields; its keys are applied last.
- Does NOT stitch service call chains together across hooks; a hook must supply its own complete chain below the application.
- Does NOT guarantee that redaction is sufficient. It is a pattern-based safety net, and the authoritative controls are the subtree opt-out and hook veto.

##### Related components (by ID) — Autocapture

- `cpt-frontx-telemetry-component-plugins-manager` — registered and set up through it
- `cpt-frontx-telemetry-component-events-manager` — emits captured events through it, and enriches through its hook

#### Connector Dispatch

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-connector-dispatch`

##### Why this component exists — Connector Dispatch

Gives every connector every record it may receive, and keeps the failures of application-written code inside the package. One place calls connectors, so one place guarantees that a broken or blocked backend never reaches the application or the other connectors.

##### Responsibility scope — Connector Dispatch

- Holds the connectors supplied at client construction, in the order supplied.
- Calls each connector's record handler for every record the consent gate passes, in the order the gate passes them, one connector after another in the task that passes the record: the caller's, on the immediate path, or a release portion's. Every connector receives the same frozen copy the gate made, so no connector can change what another one receives.
- After each handler call returns, asks the consent gate whether delivery is still open for the record. A denial, unknown, a reset or a different user's identify that a handler asked for closes it at once, so the record goes to no further connector. One connector can then have received a record that the next one does not get, and nothing is replayed.
- Passes identity changes, set or cleared, consent changes, flush requests and shutdown requests to every connector that has the matching handler; a connector without that handler is skipped for that signal.
- Isolates each call: catches a thrown error, and attaches a rejection handler to a returned promise without awaiting it. This covers a connector whose sending fails, stalls or is blocked by the browser. It does not cover a handler that itself runs long or never returns: a handler runs synchronously in the task that passes the record, the caller's included, so it holds up that task and the connectors after it, as any synchronous code on the page does. The connector contract therefore requires a handler to return without waiting for its sending to finish.
- Marks while it is synchronously running a connector handler, so the events manager drops a record made then, with a development notice. This prevents loops through record, gate and dispatch.
- Requests a flush from every connector synchronously inside the handlers for the page becoming hidden and for pagehide, right after the consent gate's page-hide pass, so a connector can still start a request before the handler returns. No shutdown follows when the page closes, so that flush may be a connector's last call. When the receiver asks for another page-hide pass after handling a microfrontend payload while the page is hidden, it requests the flush again at its end.
- On destroy, after the events manager's teardown, requests a flush and then a shutdown from every connector, in the teardown order `cpt-frontx-telemetry-component-client` gives; its page-lifecycle listeners are removed later in that teardown.

##### Responsibility boundaries — Connector Dispatch

- Does NOT batch, retry, transform or transport records; each connector does that for its own backend.
- Does NOT decide what a connector may receive; the consent gate does.
- Does NOT hold a record after the calls for it return.
- Does NOT report a connector's failure to the application or to other connectors.

##### Related components (by ID) — Connector Dispatch

- `cpt-frontx-telemetry-component-consent-gate` — receives granted records, identity changes and consent changes from it
- `cpt-frontx-telemetry-component-client` — built by it, and told by it to flush and shut down on destroy
- `cpt-frontx-telemetry-component-events-manager` — has it drop a record made while a connector handler runs
- `cpt-frontx-telemetry-component-mfe-receiver` — flushes again at the end of the page-hide pass it asks for after a payload handled while the page is hidden

#### Consent Gate

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-consent-gate`

##### Why this component exists — Consent Gate

Applies the end user's consent choice at one point, between enrichment and every connector, so each connector honours the same choice and none can receive a record or an identity the user has not allowed.

##### Responsibility scope — Consent Gate

- Keeps one consent state as the application sets it, unknown, granted or denied, the same for every record kind, error events included, and works from the effective state. When the application configures that an unset state counts as granted, an unknown state is effectively granted, whether it was never set or was set to unknown, so nothing waits for an answer. Every rule below reads the effective state.
- Passes a record to connector dispatch at once, in the caller's stack, when it arrives while consent is effectively granted, the gate is not paused, nothing is pending, no gate operation is running and no consent write of this tab is outstanding. This is the immediate path. A record that arrives otherwise joins the pending list or is dropped, by the rules below. A record that arrives under a grant while a consent write of this tab is outstanding joins the pending list and is released after the write has finished and the consent check has run.
- Keeps the time at which it last began to take records after dropping them for good, which is the client's start, the end of a denial, or, with holding off, the change from unknown to granted, and the start and end of each later pause, at most 100. `cpt-frontx-telemetry-component-mfe-receiver` compares a reported record's production time with them.
- Keeps the generation, an integer from 0 that no two clients of one page load share, in every client, one without application connectors included. The gate takes the generation from one counter the page keeps for all its clients, when the client is created and for each new generation, so a stamp made under one client never matches another client's generation. In a client without application connectors a reset starts a generation and a denial starts none, because consent does not govern the collector. A reset the client applies, its own, another tab's found by the consent check or the consent write, or one implied by identifying a different user, and every denial that changes the effective state to denied, direct or missed, also during a pause, each start a new, higher generation and empty the pending list. A denial that leaves the effective state as it is, the state the read at start gives, a grant, unknown, a pause and its end start none. On a denial the gate starts the generation right after it sets the state, before it tells the identifier store, asks for the consent write or tells connectors. The gate's stage and the pending list take each record's generation beside the record and its microfrontend mark. A record whose generation is not the current one is dropped on arrival, and a release portion and the page-hide pass skip one they find, as [ADR/0004](./ADR/0004-record-generations.md) decides; a skipped record counts toward the portion's 100 records taken. Those two skips are a second guard, because every new generation empties the list. A record made before start never reaches the gate, so its generation is never compared. The events manager reads the generation for each record it builds, the client for `reportContext()`, and a flow tracker in the shell on every call.
- Keeps one pending list, in arrival order, for records that cannot pass at once: records that arrive while consent is unknown, when holding is on, records that arrive while other records are pending, and records that arrive under a grant while a consent write of this tab is outstanding. Within it the gate counts two separate limits. The shell limit holds up to 1000 of the shell's own records; when it is full, a new shell record drops the oldest pending shell record. The microfrontend limit holds up to 500 records that arrive with the receiver's microfrontend mark; when it is full, a new microfrontend record drops the oldest pending microfrontend record. Each limit drops its own oldest record also while a release is running. Neither limit ever displaces the other's records: a microfrontend flood costs only microfrontend records, and shell volume never costs microfrontend records. Records the shell's own listeners make from a microfrontend's activity, through autocapture, navigation or error capture, carry no mark; they are the shell's own records and count against the shell limit. In the pending list a microfrontend record's reported time never orders, drops or releases anything; the microfrontend receiver's check of the reported time against the gate's times, before a record reaches the list, is the only use of that time. The first time the shell limit is full and drops a record, the gate raises one development notice, and later drops raise none. A microfrontend record dropped because the microfrontend limit is full raises a development notice at most once for each period in which consent is unknown or a release runs. The application can switch holding off, so nothing produced before an answer is kept; records produced while consent is unknown are then dropped, and a change to unknown empties the list. The switch applies to both limits.
- On a grant, passes nothing inside the consent call: it schedules a release, as [ADR/0002](./ADR/0002-scheduled-release-of-pending-records.md) decides. A release passes the pending list in portions of at most 100 records, each portion in a later browser task; that portion size is the limit `cpt-frontx-telemetry-fr-consent-gate` asks this design to fix for passing held records. The gate schedules a portion by posting a message on a `MessageChannel` it opens at start and closes on destroy, not by a timer, because browsers clamp nested timers and throttle timers in hidden pages, and not by a microtask, which would run the whole list in the task that scheduled it. Where `MessageChannel` is missing it sets a timer of 0 ms instead, which still runs the portion in a later task. One release runs at a time: the gate schedules a portion only when none is scheduled or running, and at the end of a portion it schedules the next one while records are pending and the state allows a release. When a consent write of this tab finishes, or a consent check succeeds, it schedules a portion if records are pending, so records a portion left pending after a check that failed or threw are released once a check succeeds. A record that joins the list under a grant while a gate operation runs makes the gate schedule a portion when that operation ends, if records are pending, consent is effectively granted and no consent write of this tab is outstanding. Before each portion the client runs the consent check; the portion runs only when the check leaves consent effectively granted, the gate not paused and no consent write of this tab outstanding. A portion takes one record at a time off the front of the list, so a record leaves the list before it is passed and is never passed twice. It skips a record of an older generation and passes the others to dispatch. It ends after 100 records, when the list is empty, or at once when a call a handler made closes delivery, as the operation rule below says. On a denial the gate empties the list. On a change to unknown it stops the release and keeps the list, or empties it when holding is off. A record is copied and frozen when it reaches the gate, not when it is released, so the gate's own cost in a portion is one dispatch call per record and connector. Time beyond that is spent in the handlers, which `cpt-frontx-telemetry-interface-connector` requires to return without waiting for their sending.
- When the page becomes hidden and on pagehide, before dispatch requests the flush, runs one page-hide pass in that task. The client first runs the consent check; then, while consent is effectively granted and the gate is not paused, the pass passes every pending record, at most what the two limits hold, by the rules of a portion. With consent unknown, or while the gate is paused, it passes nothing. While a consent write of this tab is outstanding, the pass reads the snapshot and applies a changed revocation or reset marker, and otherwise goes by the state this tab set while a consent change of this tab is unsaved or outstanding; a reset write of this tab hides no state. When that read, or the check's read, fails or gives no snapshot, the pass passes nothing, the gate pauses by the usual rule, and the flush request still follows. Passing a record to a connector is not delivery, so delivery at page close stays best effort. In a hidden page a release goes on whenever the browser runs the page's tasks.
- Pauses when the read at start or a consent check's read of the consent source fails, the check before the page-hide pass and the page-hide pass's own read included, which is a consent check that does not wait for an outstanding write; a failed read at the call stores nothing and a failed read in the write under the lock is a failed write, and neither pauses: the source throws, or returns something that is not a consent snapshot, which after start includes a valid state without both markers. During the pause the pending list and the kept identity stay as they are, within the list's limits: nothing is released and nothing is added, and a record that arrives is dropped. The one exception is a denial or a reset the application asks for during the pause: it empties the list and drops the kept identity, and a reset passes the cleared identity change at once. Connectors are told the state is unknown once per pause, not once per failed read, and only when the effective state before the pause was granted or unknown; a pause that starts while it is denied tells them nothing. An `identify` during the pause is kept in memory and reaches no connector; when the pause ends it is handled as an identity kept under the state the pause ends in. The held identity, the client's identity and the identifiers stay in memory, and the identifier store neither reads, writes nor removes stored ones because of the failure; a denial or a reset the application asks for during the pause removes the stored pair and its markers at once. The pause ends at the first successful read, which the consent check applies as usual. With unchanged markers, granted resumes the release and is passed to connectors, and unknown keeps the list held, unless an unsaved own change of this tab stands, whose state then applies. A denial, or a changed revocation marker, empties the list. A failing source never ends in a grant. The first failed read of a pause raises a development notice, and further failures raise at most one a minute. A denial the application sets during the pause takes effect at once and in full, the identifier store included; a grant or unknown it sets takes effect when the pause ends. This is the choice [ADR/0005](./ADR/0005-unreadable-consent-answer-pauses.md) records.
- When the client locks it at start, keeps the effective state denied for the client's life: it holds nothing, tells connectors denied once and passes nothing after. After start a bad read is a pause, never a lock.
- Passes every change of the effective state to connectors at once. At client start, passes every connector the effective state once, so a connector learns it even when it never changes. Consent and identity changes reach connectors inside the call that makes them, after the consent check the client runs first for an `identify` or a `setConsent` that is not a denial when its last check is more than one second old, with three exceptions: a call from a connector handler waits until the running operation ends, a grant or unknown set during a pause takes effect when the pause ends, and a call made before start takes effect in the start pass. Only records wait in the pending list.
- In a client with application connectors, tells the identifier store the effective state at start, at every change, and every time a state that is not granted is set or read again, before it passes a change to connectors, so the session and device identifiers are in browser storage only while consent is granted. It tells the store whether a call is a denial, a change of the effective state to denied, so the store makes a new pair on every denial, direct or missed, and only then, and whether a call is this tab's own or a state read from the consent source, because an own change leaves the store unsettled and removes the stored pair only when it is a denial, a reset or a change from granted to a state that is not granted; it tells the store when a pause starts and ends, passing the answer and the markers read at the end.
- Leaves announcing to the client, which has tab sync announce a valid consent call or an identity reset made in this tab after its consent write has finished. A consent call that leaves the effective state the same and changes the stored answer is announced too, so a tab that disagrees reads the answer; one for the state stored already is neither written nor announced. A change the consent check applies is not announced, and a change a connector handler asks for is stored but not announced; other tabs find it on their backup check. A reset the application called before start is written and announced once, right after the gate's start pass, and neither when the start pass throws. A consent state set before start is replaced by the read at start and is neither written nor announced.
- Runs one operation at a time: a consent call, an identity call, the start pass, a change the consent check applies, passing one record at once, a release portion and the page-hide pass, the one inside destroy included. A call to change consent or identity that a connector handler makes during a gate operation waits and runs right after it, in arrival order. An operation that passes records ends at once, also between two connectors of one record, when such a call asks for denied or unknown, resets the identity or identifies a different user; the call then runs before anything more is passed. One operation runs at most 100 such waiting calls and drops the rest, so handlers that keep making them cannot keep the gate running. From the dropped calls, the gate still applies one denial and one reset, if there are any, then the last consent change, and then the last `identify`, unless a reset or a denial was asked after it or the consent state as of that call was denied; that identify runs after the reset, is held, as any identify is, while an unknown waits, and is dropped by a denial or another tab's reset that comes before it runs. A denial a handler asks for while these are applied is applied too, in place of an older grant, unknown or `identify`, and so is an unknown asked for under a grant; every other call made past the limit is dropped, every `identify` included, and the kept `identify` is dropped when the records carry its user no more. So a denial and a reset that wait when the limit is reached are never lost, and a denial asked for after that is not either; a reset a handler asks for while the kept calls are applied is dropped. The gate ends denied whenever a denial was the last consent change asked.
- Holds an application-supplied identity while consent is unknown, passes it as an identity change on grant, and drops it on denial. It passes a held, kept or supplied identity only while delivery is open, as for a record: while a handler's call to deny, set unknown, reset or identify a different user waits, the identity stays held for that call, and a set identity change stops before the next connector the same way.
- On the client's identity reset, starts a new generation, which empties the pending list, drops any held identity, and after start passes the cleared identity change to connectors at once, whatever the consent state and also during a pause, because it carries no identity. The cleared identity change is never stopped between two connectors; only a set identity change is. A reset before start starts a generation and passes nothing to connectors, at the call or at the start pass. A locked gate passes it nothing. A record made before the reset is therefore never passed, with the next user's identity or without one.
- From a denial on, removes the user fields from every record that reaches it, until the application supplies an identity again and the gate has passed it. This covers a record that arrives while consent is unknown after the denial and waits in the pending list, so a later grant does not pass it with the earlier user's fields.
- Passes each record to dispatch as one deep copy. When a record reaches the gate, the gate copies it once, measures the serialized size of its data when it comes from a declared call, removes the user fields where the rule above requires, and freezes it, whether the record is then passed at once or waits in the pending list. A record from a declared call whose data is over 2 KB is dropped there, with a development notice; 2 KB is the size limit `cpt-frontx-telemetry-nfr-non-blocking-emission` asks this design to fix. That is the cap the receiver applies to a microfrontend entry, applied here to every record from a declared call, the shell's own included; records from the shipped `logEvent` and from automatic capture are outside it until they are retired. Every connector receives that same frozen copy, so no connector can change what another connector receives.
- On destroy, runs one last page-hide pass before dispatch's flush and shutdown. After them it empties the pending list, cancels a scheduled portion, closes its `MessageChannel`, drops any held identity and drops any waiting call.

##### Responsibility boundaries — Consent Gate

- Does NOT decide, ask for or remember consent; the application does and tells the client.
- Does NOT read the consent source, write the answer or listen to other tabs; the client does all three, runs the consent check before each portion and the page-hide pass, and passes the gate the result.
- Does NOT gate the collector path, whose consent stays on client start; `cpt-frontx-telemetry-fr-consent-gate` limits the gate to connectors the application supplies.
- Does NOT accept consent or identity from a microfrontend; neither the reporter nor the receiver can change consent or identity.
- Does NOT hold a record after passing it to dispatch.

##### Related components (by ID) — Consent Gate

- `cpt-frontx-telemetry-component-events-manager` — receives every enriched record from it, with the microfrontend mark for a microfrontend record
- `cpt-frontx-telemetry-component-connector-dispatch` — passes granted records, identity changes and consent changes to it, and tells it after each handler call whether delivery is still open
- `cpt-frontx-telemetry-component-client` — built by it, receives consent changes and the application's identity through it, runs the consent check for it, and drops what it holds on its destroy
- `cpt-frontx-telemetry-component-error-capture` — its error events pass the gate like every other record
- `cpt-frontx-telemetry-component-mfe-receiver` — marks the microfrontend records, which the gate keeps within the microfrontend limit, reads the generation, and asks for a page-hide pass after a payload handled while the page is hidden
- `cpt-frontx-telemetry-component-identifier-store` — tells it the effective consent state, which sets where the identifiers are kept
- `cpt-frontx-telemetry-component-tab-sync` — its messages make the client run the consent check, which can change the gate's state
- `cpt-frontx-telemetry-component-flow-tracker` — gives it the generation in the shell
- `cpt-frontx-telemetry-component-dev-inspector` — shows the gate's development notices: one at client start, when a connector handles records and consent is not granted, that says whether records for connectors wait in the pending list or are dropped; one at the first drop from the full shell limit, with no notice for later drops; one the first time the gate drops calls to change consent or identity because connector handlers keep making them; for a microfrontend record dropped because the microfrontend limit is full, at most one for each period in which consent is unknown or a release runs; one for each record from a declared call over the 2 KB data cap; and, while paused, one at the first failed read and at most one a minute after it

#### Identifier Store

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-identifier-store`

##### Why this component exists — Identifier Store

Keeps the session and device identifiers out of browser storage until the end user has allowed them, without changing what the session manager and the device plugin do with them.

##### Responsibility scope — Identifier Store

- Is the only part that reads or writes the storage keys the package owns, all derived from the configured storage prefix: the session record, the device identifier and, in a client with application connectors, the identifier markers. The session manager and the device plugin go through it.
- Has two modes, browser storage and memory. In a client without application connectors it is always in browser storage and behaves as shipped: the device identifier is read once at setup, a session read that fails gives no session, and nothing below applies.
- In a client with application connectors, takes its mode from the consent gate: browser storage while the effective consent state is granted, memory while it is unknown or denied. It takes its first mode at start, after the client has read the consent source, and reads and writes nothing before that; a client that starts paused gives it its first mode at the first successful read. Until then a device or session request in such a client makes and holds a pair in memory, which the start can replace. After destroy it does nothing: a consent change made then leaves the keys as they are until a client next starts.
- Records beside the stored pair the two markers it belongs to, the current markers, which the client gives it and the store never reads from the consent source: both at the baseline, the reset or the revocation marker read when the client applies a reset or a denial found from another tab, once the store has made the new pair, and the revocation marker read while the effective state is already denied, before the state read is applied, both when the client takes the markers of its own stored write as applied, and both read at the end of a consent check. It accepts a stored pair only when its recorded markers equal these; a pair whose markers differ, cannot be parsed or cannot be read, or that has none, counts as absent, except at the take-over below, so a pair from before a reset or a denial a client with application connectors applied is never taken up, whichever tab wrote it, apart from a pair a tab that has not yet applied the change writes between another tab's two writes, which is taken up at most until the next write of either tab.
- Writes the identifier markers key only after every write of the pair it asked for, and any removal of a session stored beside a pair that counts as absent, has succeeded, and a failure of either counts as a failed write for every caller. When such a write or removal fails while that stale session is stored, it removes the pair and its markers and keeps its pair in memory, and when that removal fails too it logs it once and stays in memory mode for the page.
- Is unsettled from any own change of this tab, a `setConsent` call of any state after start or a reset, until no own change is outstanding or unsaved and the client has taken the markers of its last own stored write as applied; it also settles, under the markers the client then takes as applied, when its last own changes were discarded for another tab's denial. It settles only at a handover of both markers made after everything the read or the write found has been applied, never at a single marker handed over when a missed reset or denial is applied. While unsettled it accepts no stored pair and writes nothing, its removals going on as usual, and when it settles in browser-storage mode, outside a pause, it writes its pair under the markers just taken; an own reset is always written, so it settles by its own write, and a denial or a reset found from another tab does not unsettle it.
- Takes over a pair stored with no markers beside it, as an earlier version stored it, only at a start under a stored grant whose two markers are both empty, while it is not unsettled; both markers stay empty until a denial or a reset has been stored, and a grant only through an unset state counting as granted adopts nothing. It accepts that pair, as a returning user's, and stores the current markers beside it; until that markers write succeeds it keeps the pair, removes nothing for the failure, adopts it again on a read and writes the markers with its next write of the pair. At any other start such a pair counts as absent. An earlier version had no consent gate and no reset, because the application gated it by when it started the system, so it applied no denial and no reset, and its pair carries no marker. The take-over therefore also takes up a pair that version kept while the user signed out or withdrew consent in the application, which the PRD records as a risk. An application that needs otherwise resets the user before the first start of this version, since start then removes the pair and its markers without reading them and the store takes up no stored pair, or removes the earlier version's identifier keys before then.
- Starting in memory mode, removes the pair and its markers from browser storage without reading them, including ones an earlier run of the application wrote. The removal is limited to the client's storage scope, so a client without application connectors on the same page keeps its identifiers when the application configures a different storage prefix for it. It makes a new device identifier in memory for the page load. It holds no session until the session manager's first refresh makes one, so the session plugin records the session's start as it does on a first visit. The session's inactivity rule applies to the in-memory session as it does to a stored one.
- Starting in browser-storage mode, does what a switch to browser storage does.
- On a switch to browser storage, takes over a stored device identifier, and a stored session that is still valid, when the pair is accepted under the marker rule, and otherwise writes its own in-memory values with the current markers.
- On a switch to memory, which a read of the consent source, a denial or an own change from granted to unknown causes, removes the pair and its markers at once; an own change that leaves the effective state as it is removes nothing. Browser storage so follows the stored answer, except that an own change from granted and an own reset remove before they are stored, a locked gate removes at its start and its resets, and a granted tab can write before its next check finds another tab's change. On a change to unknown it keeps the current values in memory, so a later grant stores them. On every denial the client applies, direct or missed, which the consent gate tells it is a denial, it drops its in-memory pair and makes a new one for the page, while a denied state read again only removes and one this tab sets again removes nothing; a later grant stores only that pair, once the store is settled, or takes a pair another tab stored that the marker rule accepts. A session and device identifier kept before a denial are therefore never taken up again after it, in any tab, apart from a pair a tab that has not yet applied the change writes between another tab's two writes, which is taken up at most until the next write of either tab.
- In memory mode, removes the pair and its markers again every time a consent state that is not granted is read from the consent source, and on every identity reset, whether or not this tab ever had a grant; a state that is not granted which this tab sets again removes nothing. Identifiers that another tab stored and left behind when it closed therefore do not stay, and a later page load cannot read a pair from before the reset.
- On a denial the consent check finds this tab missed, drops its in-memory pair and makes a new one, as on every denial, but removes nothing from storage for that reason: the answer read sets the mode, as at any read. With an answer of granted the store stays in browser storage and accepts a pair another tab stored after that grant, because its markers equal the ones just applied; a pair stored before the denial carries the earlier revocation marker and counts as absent.
- While the consent gate is paused, keeps its current values in memory and neither reads, writes nor removes stored ones because of the failure. A denial or a reset the application asks for during the pause removes the stored pair and its markers at once, because the denial or the reset causes it, and makes a new pair in memory, and nothing is written until the pause has ended and the store has settled. When the pause ends the store takes the mode of the state in force: the state of this tab's own consent change that is not stored yet, when the consent check keeps that change, and otherwise the state the answer read gives.
- Holds the device identifier in memory in both modes and gives the device plugin that value. In browser-storage mode it reads the stored device identifier only at start and on a switch to browser storage, never per record, and it writes the identifier, with the current markers, when it makes one, when it switches to browser storage, and again after a write that failed.
- In browser-storage mode, serves the session as the shipped session manager uses it: the stored record is read on every record and every refresh, so tabs share one session and one tab's activity keeps it alive for the others, and a missing or expired record gives a new session. Where the stored record counts as absent under the marker rule, or a write has failed, a refresh continues the session the store holds in memory and does not make another.
- On the client's identity reset, makes a new session and a new device identifier, removes the stored pair and its markers, and in browser-storage mode writes the new pair with the reset's marker when it settles. After a reset only the new pair is stored: a pair recorded with the earlier reset marker counts as absent, so the previous user's pair is not picked up again. Tabs that apply the same reset apply the same marker, so they accept each other's new pair and end on one session. When the write fails it removes the pair and its markers, and it writes the device identifier again with the next session write, so storage does not keep the pair from before the reset for a later page load to read. For a reset applied after start, no session-start event is recorded for the new session, as for a session renewed after inactivity.
- On a reset the consent check applies from another tab, makes a new pair, takes the reset marker the check read once it has, and in browser-storage mode writes the pair with it at the end of that check, after the state read has been applied, and not at all when that state is not granted. It does not work out from the stored values what the other tab did. Each tab the reset reaches therefore leaves the previous user's pair. In browser-storage mode the last tab to write sets the stored session, which the other tabs take up on their next record, and the stored device identifier, which they take up at the next page load.
- Applies a reset the application called before start at start, before anything is read: start removes the stored pair and its markers without reading them, and the store is unsettled from then until the reset's write under the lock has stored its marker, so it takes up nothing stored and its new pair replaces the stored one when it settles. A reset applied at start makes no session itself, so the first refresh makes one and its start is recorded as on a first visit.
- Keeps working from its in-memory values when a storage read or write throws: a record still carries a session and a device identifier, and a failed write is logged.

##### Responsibility boundaries — Identifier Store

- Does NOT decide its mode; the consent gate does.
- Does NOT change records already made. A record pending while consent is unknown keeps the identifiers it was stamped with, also when the tab takes over another tab's identifiers on the grant.
- Does NOT store the user identifier, the consent answer or any record. The markers it records are the ones the client makes and stores with the consent answer through the application's writer.
- Does NOT replace the identifiers on an identity reset in a client without application connectors, which stays as shipped.
- Does NOT guarantee that every open tab has the same pair. Tabs whose identifiers are in memory each have their own. Tabs in browser-storage mode share the session, and share the device identifier when they start or are granted one after another. Tabs that start or are granted at the same moment with nothing stored, and tabs a reset has reached, can hold different device identifiers until the next page load, when every tab reads the stored one. No tab a reset has reached takes up a pair from before it, because that pair carries the earlier reset marker.
- Does NOT write the pair and its markers as one step. They are separate keys, written one after the other, so a tab that has not yet applied a change can write its pair between another tab's two writes. Such a pair is taken up at most until the next write of either tab.
- Does NOT tell a tab of another tab's reset; the consent check does, on a message or on the backup check. Between a reset in one tab and the other tab's next check, the other tab still stamps the earlier user and the earlier device identifier. The resetting tab writes no pair until its reset's write has stored the marker; from then until the other tab applies the reset, the two tabs can overwrite each other's stored pair, each treating the other's as absent. A tab that is closed before the reset reaches it can leave in storage the pair it wrote last; that pair carries the earlier reset marker, so the next page load does not take it up.
- Does NOT keep a granted tab from writing the session back between a denial in another tab and its own next check, or the device identifier too when a reset reaches it in that gap. The tab removes them when its check reads the denial. A tab that is closed in between leaves them with the earlier revocation marker, so a client that starts later under a grant does not take them up, and one that starts without a grant removes them.
- Requires every client that shares a storage scope and one stored answer to use the same `unsetCountsAsGranted` setting. With different settings, while the stored answer is unknown, a tab that counts unknown as granted has its stored pair removed by a tab that does not about once a second, so it gets a new session after each removal with no session-start event, keeps its device identifier in memory for the page and loses the stored one for the next load.
- Does NOT store anything while an own change stays unsaved: while the consent writer keeps failing the tab stays unsettled, so its session and device identifier last for the page only, a grant it could not store stores no pair, a change from granted it could not store has still removed the stored pair, and a reset still unsaved at destroy leaves the stored pair as the other rules left it.

##### Related components (by ID) — Identifier Store

- `cpt-frontx-telemetry-component-consent-gate` — takes its mode from it
- `cpt-frontx-telemetry-component-session-manager` — holds the session record for it
- `cpt-frontx-telemetry-component-builtin-plugins` — gives the device plugin the device identifier
- `cpt-frontx-telemetry-component-client` — built by it, and gives it the markers the client applied

#### Tab Sync

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-tab-sync`

##### Why this component exists — Tab Sync

Carries a consent change and an identity reset from the tab where the application made them to its other open tabs, so no tab keeps delivering under an answer the user has withdrawn or stamping a user who has signed out.

##### Responsibility scope — Tab Sync

- Exists only in a client with application connectors. At start it opens one `BroadcastChannel` named from the storage prefix, so two applications on one origin with different prefixes do not hear each other. The channel opens after dispatch opens and before the consent gate's start pass, so before the client reads the consent source and before the identifier store first reads browser storage. A change another tab makes around this tab's start is then either visible in what start reads or arrives as a message afterwards. `start()` is synchronous and a browser delivers a message in a later task, so no message arrives during this tab's start, its destroy or one of its gate operations. A message is applied when it is received, also while the page is hidden, or right after a consent write of this tab that is still outstanding. It closes the channel first among the steps destroy adds.
- Announces two kinds of message when the client asks, after its consent write has finished: consent changed, and identity reset. A message carries its kind and nothing else. A browser delivers each message once to each other tab, so a message needs no identity of its own. A change the consent check applies is not announced. A change a connector handler asks for is stored but not announced either, so messages cannot loop between tabs through connector handlers; the other tabs find it on their backup check.
- On a message of either kind from another tab, tells the client, which runs the consent check: it reads the snapshot once and compares the markers with the ones it last applied. The consent write has stored the answer and the markers under the lock before the message is posted, and a tab that reads no change on a message reads again on its next check. The identifiers then follow: after a grant this tab takes over the identifiers the first tab stored when the marker rule accepts them, and after a denial it removes them and makes a new pair for the page. A tab sees the answer as it is when it reads, so two changes made in quick succession reach it as one; a denial followed at once by a grant still shows as a changed revocation marker, so the tab applies the denial it missed before the grant. A tab whose page is visible applies a consent change or a reset within one second of the moment the consent write has stored it, which is the limit `cpt-frontx-telemetry-fr-consent-gate` and `cpt-frontx-telemetry-fr-identity-consent` ask this design to fix. A denial or a reset made after start in a client whose gate is not locked is stored before the call that makes it returns, or, from a connector handler, right after the gate operation that is running, unless the read or the store at the call fails; a reset called before start is stored at the step right after the start pass, and a call the consent source or the consent writer makes is stored under the lock only; a grant or a change to unknown is stored under the lock, normally within a few milliseconds of the call, except that a reset stores a change to unknown of this tab that still waits for its lock with it at the reset's call. The message usually brings the change sooner; the backup check brings it when no message arrives, and messages are never relied on. A browser can throttle the timers of a hidden page, so there the backup check can run later: when no message arrives, a hidden tab can start passing records after a grant, and tell its connectors of a change, later than the limit. Stopping holds there too, because nothing reaches a connector on a check older than one second, except a consent or identity change passed from a connector handler, from the consent source or the consent writer, or while a consent write of this tab is outstanding, and a paused gate passes no record, no identity and no grant, whether or not the message arrives. A tab whose page the browser has suspended applies the change when the browser next runs the page, before it releases anything. What this tab passes to connectors before then is outside those requirements. The package's browser end-to-end test measures the limit with two pages in one browser context that share one `localStorage`, with tab messages dropped.
- Ignores anything else on the channel: a value that is not an object, or whose kind is not one of the two. Fields other than the kind are ignored and never read, so tabs on different package versions keep hearing each other across a deployment.
- When the client's gate is locked, closes its channel or does not open one, so there is no consent change to announce or apply, and a reset is not announced either.
- In an environment without `BroadcastChannel`, or where creating the channel throws, does nothing and raises one development notice. Every browser that meets the floor in `cpt-frontx-telemetry-constraint-browser-runtime` has it, since it shipped no later than `crypto.randomUUID` in each engine, so this covers environments that remove it, not a supported browser. A consent change and an identity reset then reach the other tabs through their backup check only. A post or a close that throws is logged through the shipped logger.

##### Responsibility boundaries — Tab Sync

- Does NOT carry a consent state, a marker, a user identifier, a session or device identifier, or a record. The receiving tab reads the answer and the markers from the application's own store, so a message any script on the origin can forge only makes a tab run its consent check, which applies the stored snapshot as the tab's next backup check would. With the stored snapshot unchanged it calls no connector and changes no consent state, identity or device identifier. This holds for a reset message too, so a forged reset message clears nothing while the reset marker is unchanged. A microfrontend cannot change consent or reset the user through the channel. A script that can write the application's stored answer can change the markers as it can change the answer; that is outside what the package can prevent.
- Does NOT carry `identify`. After a reset the other tabs are anonymous until their own application code identifies the user, which `onIdentityCleared` tells it to consider.
- Does NOT reach another browser, another browser profile or another origin.
- Does NOT exist in a client without application connectors, which stays as shipped.

##### Related components (by ID) — Tab Sync

- `cpt-frontx-telemetry-component-client` — built by it, tells it of another tab's message, announces a consent change and an identity reset for it after the consent write, and is closed on its destroy
- `cpt-frontx-telemetry-component-consent-gate` — a message can change its state through the client's consent check
- `cpt-frontx-telemetry-component-dev-inspector` — has its development notices shown by it

#### Dev Inspector

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-dev-inspector`

##### Why this component exists — Dev Inspector

Makes instrumentation observable while it is being written and testable while it is being changed, without adding anything to a production bundle.

##### Responsibility scope — Dev Inspector

- Exists only in the development build of the main entry, which the `development` export condition resolves to. The default condition resolves to a build without it, so a production bundle carries none of its code. In the production build the record-list method still exists and returns an empty list, so the typed surface is the same in both builds.
- Shows each enriched record in the browser console, one grouped entry per record, in every mode, including the shipped delivery-suppression mode, and whatever the consent state, including a microfrontend's records, which a development build's client accepts in every mode.
- Keeps a bounded in-memory list of the records produced, at most 1000, dropping the oldest first, which tests read through the record-list method.
- In the state without a connector, shows a notice that no connector is configured. When the application supplies connectors and also switches the collector on, shows a notice that the collector stays off.
- Shows the development notices the events manager and the receiver raise: a hook that threw during enrichment, once per hook; a record made inside a connector handler; a refused namespace claim; an entry over its size cap; a namespace, entry identity or event name over its length limit; a catalog version over its length limit; a claim beyond the limit on claimed namespaces; and a payload with a protocol version the receiver does not support.
- Shows the client's development notices: the gate is locked because application connectors come without a consent source or a consent writer, because the read at start returns a valid state without the two markers, or because the browser has no Web Locks API; a consent change or reset that could not be stored; an `identify` with a different user, taken as a reset; an `onIdentityCleared` or `onReportContextChange` callback that threw; a `pageKey` callback that threw or returned no string; and an `onReportContextChange` callback that keeps changing the report context. Shows tab sync's notice when the channel cannot be opened, because the environment has no `BroadcastChannel` or creating it throws.
- Shows the consent gate's development notices: one at client start, when a connector handles records and consent is not granted, that says whether records for connectors wait in the pending list or are dropped; one at the first drop from the full shell limit, with no notice for later drops; one the first time the gate drops calls to change consent or identity because connector handlers keep making them; for a microfrontend record dropped because the microfrontend limit is full, at most one for each period in which consent is unknown or a release runs; one for each record from a declared call over the 2 KB data cap; and, while the gate is paused, one at the first failed read and at most one a minute after it.

##### Responsibility boundaries — Dev Inspector

- Does NOT send anything anywhere; what it shows stays in the page.
- Does NOT apply consent, because nothing it holds leaves the browser.
- Does NOT show what the other components log through the shipped logger, which prints only when the application turns on its `verbose` configuration option, in either build. Refusals of a value under the name rule, of a flow declaration and of a tracker call, an entry the receiver drops for its value, its shape or its name, and the receiver's counts of entries dropped for a production time whose records the consent gate drops and for an older generation are logged there, not raised as development notices.
- Does NOT exist in the production build, apart from the record-list method, which returns an empty list there.

##### Related components (by ID) — Dev Inspector

- `cpt-frontx-telemetry-component-events-manager` — receives every enriched record and its development notices from it
- `cpt-frontx-telemetry-component-client` — built by it in development builds only, and shows its development notices
- `cpt-frontx-telemetry-component-mfe-receiver` — shows its notices
- `cpt-frontx-telemetry-component-tab-sync` — shows its development notices
- `cpt-frontx-telemetry-component-consent-gate` — shows its development notices, as listed above

#### Flow Tracker

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-flow-tracker`

##### Why this component exists — Flow Tracker

Gives forms and multi-step flows one vocabulary, so every flow yields the same eight events and a funnel can be built without per-flow setup, wherever the flow runs.

##### Responsibility scope — Flow Tracker

- Is created by `createFlowTracker` from a flow declaration: a stable flow identity and an ordered list of at most 50 steps; a form is a one-step flow. The flow and step identities follow the name rule of `cpt-frontx-telemetry-component-interaction-recorders`, and no step is declared twice. The client refuses a declaration that breaks this, logs it once through the shipped logger, and returns a tracker that records nothing. The reporter's tracker checks only that the step list is a non-empty list, checks no value and prints nothing; the receiver checks what arrives. So with a declaration the client would refuse, a microfrontend's tracker still records, and the receiver drops the entries whose values fail.
- Offers the tracker calls `cpt-frontx-telemetry-interface-declared-capture-surface` lists.
- Refuses, on both sides, any call before `start` or after `complete` or `cancel`, a call after the generation changed, and a `stepViewed` for a step that is not in the declaration.
- Opens an attempt on `start`, with a new attempt identity, and makes the first declared step the current step. Only an accepted `stepViewed` changes the current step, and every flow event carries the current step. A `start` while an attempt is open opens another attempt with its own identity and numbers from 1; the earlier attempt gets no further record.
- Takes the generation from its sink at `start`: the consent gate's, through the client, in the shell, and the shell's report context, through the reporter, in a microfrontend. On every later call it reads the sink's generation again, before the call takes a number. When the two differ, the attempt ends with no record, neither a cancel nor a completion, and every call but `start` is refused until the next `start`. A reset and an applied denial each change the generation, so one attempt identity never carries two users, in the shell or inside a microfrontend. A sink that gives no generation counts as a value of its own, so an attempt started without one ends when one appears. A `start` a connector handler calls while a reset's or a denial's change is dispatched takes the generation that change started; its flow-started record is dropped as any record made inside a handler.
- Numbers the calls of an attempt from 1: every call that passes the guards above takes the next number, and the record it writes carries it. A call refused for its state or for an undeclared step takes no number. The number orders an attempt's records and does not count them, so a gap does not mean a lost record. A gap has two causes: a call the client refuses for its values, such as an invalid field identity, keeps its number and writes no record; and `cpt-frontx-telemetry-component-mfe-receiver` drops a microfrontend's entry by its checks, which include an entry whose name an older shell does not list. The number is the tracker's own count, so it is the same whether the sink is the client or the reporter, and it does not depend on the trigger time the shell assigns on receipt; a backend orders an attempt's records by it.
- Times each step and the whole attempt on a monotonic clock, so step completed and flow completed carry the time spent, rounded to whole milliseconds.
- Records the eight flow events of section 3.1, under package-defined names in the reserved `frontx` segment.
- Takes a field identity and a failure kind for step validation failed, and nothing else.
- Records flow discarded only when the application reports an explicit cancel.
- Writes to the sink that created it: the client in the shell, the reporter in a microfrontend. One tracker module serves the client and the reporter entry; only the sink and the client's value checks differ.

##### Responsibility boundaries — Flow Tracker

- Does NOT present steps, move between them or validate input; the application does and tells the tracker what happened.
- Does NOT listen to page visibility or unload, so it never records an abandonment.
- Does NOT accept an entered value or a message text.
- Does NOT follow a journey from one microfrontend into another; each records its own flow.
- Does NOT bind to a UI framework; a form binding lives outside this package, as section 4 describes.

##### Related components (by ID) — Flow Tracker

- `cpt-frontx-telemetry-component-client` — created by it in the shell, and records through it
- `cpt-frontx-telemetry-component-events-manager` — its records reach it through the client in the shell
- `cpt-frontx-telemetry-component-mfe-reporter` — records through it inside a microfrontend, and gives it the generation from the shell's report context
- `cpt-frontx-telemetry-component-consent-gate` — gives it the generation in the shell, through the client
- `cpt-frontx-telemetry-component-interaction-recorders` — shares the same sink arrangement

#### Interaction Recorders

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-interaction-recorders`

##### Why this component exists — Interaction Recorders

Records the deliberate user actions that sit outside flow progress, dialogs and key actions, under identities the developer assigns, so they stay comparable across copy changes and translations.

##### Responsibility scope — Interaction Recorders

- Records dialog opened and dialog closed through `recordDialogOpened` and `recordDialogClosed`, under a developer-assigned dialog identity.
- Records a key action, primary or destructive, through `recordAction`, under a developer-assigned action identity. `cpt-frontx-telemetry-interface-declared-capture-surface` gives the signatures.
- Holds the name rule: a value is 1 to 64 characters, the first a lower-case letter, the rest lower-case letters, digits, `_`, `.` or `-`. Dialog identities, action identities, error kinds, and flow, step and field identities and failure kinds follow it. The client refuses a value that does not match, and an action kind that is not one of the two, and logs the refusal through the shipped logger without any part of the value; `cpt-frontx-telemetry-component-mfe-receiver` checks the same rule on what a microfrontend reports.
- Uses package-defined names in the reserved `frontx` segment.
- Is offered directly by the client and by the reporter, with the same calls: the client's calls record through the events manager, and the reporter's go into its buffer unchecked.

##### Responsibility boundaries — Interaction Recorders

- Does NOT take a label parameter, so a visible label cannot serve as an identity.
- Does NOT observe the page; the application calls it.
- Does NOT record list or tab events; those are designed with their phase.

##### Related components (by ID) — Interaction Recorders

- `cpt-frontx-telemetry-component-client` — created by it in the shell, and records through it
- `cpt-frontx-telemetry-component-events-manager` — their records reach it through the client in the shell
- `cpt-frontx-telemetry-component-mfe-reporter` — records through it inside a microfrontend
- `cpt-frontx-telemetry-component-flow-tracker` — shares the same sink arrangement

#### Error Capture

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-error-capture`

##### Why this component exists — Error Capture

Records that an error happened, so a drop-off in a flow can be explained, without carrying content that could leak what the user typed or how the code is built.

##### Responsibility scope — Error Capture

- Installs the window `error` and `unhandledrejection` listeners at client start, only when at least one application connector is supplied, and removes them at the end of the client's teardown. A client with only the collector installs none and behaves as shipped, so its collector receives no new automatic error records.
- Offers `reportError`, through which application code reports an error it caught, recorded whether or not the listeners are installed. The reporter offers the same call and forwards what it reports to the receiver.
- Records an error event that carries the kind of error only. The package sets two kinds: `uncaught_error` for the window `error` event and `unhandled_rejection` for `unhandledrejection`. The reporting call takes the kind from the caller under the name rule of `cpt-frontx-telemetry-component-interaction-recorders`.
- Keeps two allowances, each at most 10 error events of one kind and 30 of all kinds per 60 seconds on a monotonic clock, and drops further ones in that window. This is the limit `cpt-frontx-telemetry-fr-error-events` asks this design to fix. The shell allowance counts the shell's own error events, from the reporting call and the listeners. The microfrontend allowance counts the error entries `cpt-frontx-telemetry-component-mfe-receiver` accepts, shared by all microfrontends. Neither counts the other's events: one microfrontend that reports many error entries can use up the microfrontend allowance and hide the error entries of every other microfrontend for the rest of the window, but it cannot affect the shell allowance. The error events a client records per minute are bounded whatever kinds are reported. A record the record path drops, after teardown or inside a connector handler, uses no allowance. An error event the consent gate drops does use one, because each allowance is checked before the gate: error events made while consent is denied count, and for up to 60 seconds after a grant further ones of a used-up kind are dropped. A connector's unhandled request rejection and an application's own unhandled rejection are the same kind, since the listener cannot tell them apart, and share that kind's count in the shell allowance: a failing connector can use it up and hide the application's rejections for the rest of the window. This stops the loop in which a connector's unhandled request rejection becomes an error event, which goes to the connector, which fails again. The connection guide tells connector authors to catch their own requests.

##### Responsibility boundaries — Error Capture

- Does NOT carry an error's message or stack trace.
- Does NOT exist in the microfrontend reporter. Microfrontends run in the shell's window, so the shell's listeners already see their unhandled errors; the reporter forwards only errors its code reports, and no error is counted twice.
- Does NOT group, trace or rate errors.
- Does NOT replace a UI framework's error boundary; that binding lives outside this package, as section 4 describes, and reports through the call above.

##### Related components (by ID) — Error Capture

- `cpt-frontx-telemetry-component-client` — built and started by it, and has its listeners removed by it on destroy
- `cpt-frontx-telemetry-component-events-manager` — records error events through it
- `cpt-frontx-telemetry-component-consent-gate` — its error events pass through it like every other record
- `cpt-frontx-telemetry-component-mfe-receiver` — passes microfrontend error entries through its microfrontend allowance

#### Microfrontend Reporter

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-mfe-reporter`

##### Why this component exists — Microfrontend Reporter

Lets a microfrontend report what happens inside it to the shell's telemetry, without a client, a connector or a channel of its own, and at a size small enough to carry whether or not the shell turns telemetry on.

##### Responsibility scope — Microfrontend Reporter

- Lives in the second entry point, which imports only what `cpt-frontx-telemetry-interface-reporter-entry` allows, so a microfrontend carries only the reporter and the shared flow tracker module.
- Is created by the template wiring with the microfrontend's namespace, its entry identity, a send function, a source for the shell's accepts-reports value and a report-context function beside it, and optionally with the catalog version of the microfrontend's declared events, which it puts on every payload. The report-context function returns the shell's current generation and page reference, which the shell's client gives through `reportContext()`. The entry identity is the microfrontend's identifier as registered with the runtime, without a version or an instance number.
- Offers the recording calls `cpt-frontx-telemetry-interface-reporter-entry` lists, the same as the client's, and the microfrontend's declared events, typed by a catalog whose names start with its namespace. It checks none of the values; the receiver does.
- Stamps each record, when it is made, with the time it was produced and with the generation and page reference the report-context function returns. A record it cannot stamp, because the function is missing, throws or returns no generation, is dropped at once and never buffered. In a shell without telemetry no report context answers, so the reporter drops every record, silently.
- Buffers at most 100 records and hands them over as one payload per batch: on a one-second timer, which is the reporting interval, when the buffer reaches 100, synchronously when its flush is called inside the microfrontend's unmount, when the page becomes hidden, and on pagehide. Every payload states the protocol version, 2.
- Holds the records it could stamp while the accepts-reports source has no answer, keeping at most 100 records and dropping the oldest first. It sends while the value is true, and drops what it holds and stays silent while the value is false.
- Offers a dispose operation, which the template wiring calls inside unmount, after flush. It removes the reporter's page-lifecycle listeners and its timer. Records still held because the shell has not answered are dropped at dispose: without an answer the reporter cannot know whether the shell would record them, and sending them could break `cpt-frontx-telemetry-constraint-silent-without-telemetry`. The shell's base domains carry the accepts-reports signal from the start, so this happens only when a microfrontend unmounts before the shell sets the signal.

##### Responsibility boundaries — Microfrontend Reporter

- Does NOT identify or reset the user, or change consent.
- Does NOT install window error listeners.
- Does NOT enrich records, apply consent or deliver to a backend; the shell's client does all three.
- Does NOT import the microfrontend runtime; the template wiring binds its send function.
- Does NOT print anything; development visibility comes from the shell's dev inspector.

##### Related components (by ID) — Microfrontend Reporter

- `cpt-frontx-telemetry-component-mfe-receiver` — hands payloads to it through the transport the template registers
- `cpt-frontx-telemetry-component-flow-tracker` — receives its flow records, and gives it the generation from the report context
- `cpt-frontx-telemetry-component-client` — reads the shell client's report context through the template wiring
- `cpt-frontx-telemetry-component-interaction-recorders` — offers their calls and receives their dialog and action records

#### Microfrontend Receiver

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-component-mfe-receiver`

##### Why this component exists — Microfrontend Receiver

Gives microfrontend records one way into the shell's client, where every check runs and every policy, enrichment, consent, the collector and connectors, applies as it does to the shell's own records, with one exception: the consent gate keeps pending microfrontend records within the microfrontend limit, apart from the shell's own records in the shell limit.

##### Responsibility scope — Microfrontend Receiver

- Is exposed on the shell's client; the template's handler calls it with each payload.
- Checks the payload against `cpt-frontx-telemetry-interface-mfe-report-payload`, including its limit of 100 records, and ignores fields it does not know, at the top level and in entries. It refuses a payload whose protocol version it does not support, with a development notice; this design supports version 2 and refuses version 1, the payload of a reporter whose entries carry no generation. It refuses a payload whose namespace breaks the namespace rule of `cpt-frontx-telemetry-fr-event-namespace` or whose entry identity is longer than 256 characters, drops a declared entry whose name is longer than 128 characters, and refuses a payload that would claim a namespace beyond 64 claimed namespaces. A namespace longer than 64 characters, an entry identity or name over its limit and a claim beyond the limit each raise a development notice.
- Drops entries outside what a microfrontend may report, each on its own.
- Accepts names in the reserved `frontx` segment only for entries the payload marks as package-defined records, and only from the fixed list of package-defined events in section 3.1. Drops an entry with an unknown package-defined name on its own, not the whole payload. Refuses a declared event whose name is in `frontx`, is outside the payload's namespace, or is a name the shipped package records itself: `page_view`, `session_start`, or any name starting with `autocapture_`.
- Rebuilds each package-defined entry, a flow, dialog, action or error event, from an allowlist of the fields that event kind has, and drops everything else. Checks the values it keeps: identities and kinds under the name rule of `cpt-frontx-telemetry-component-interaction-recorders`, and the action kind as one of the two; for flow entries also that the step count is an integer from 1 to 50, the step position an integer from 1 to the step count, the sequence number a positive integer and the time spent a non-negative integer, and that the attempt identity has the form `crypto.randomUUID` gives. Drops an entry with an invalid value on its own, and logs the field's name only, through the shipped logger. It keeps no state about attempts, so it does not check sequence numbers across entries.
- Passes each accepted error entry through the microfrontend allowance of `cpt-frontx-telemetry-component-error-capture`, and drops it, silently, when that allowance is used up.
- Caps the data of every accepted entry at 2 KB serialized, and drops a larger entry, with a development notice. The consent gate checks the same cap again on the record it copies.
- Checks each entry's generation and page reference, and assigns neither. It drops an entry whose generation is not the client's current one, before the entry uses any allowance, and logs the number it dropped for this reason once per payload, through the shipped logger. It drops an entry whose page reference is present and does not have the form `crypto.randomUUID` gives. A record it accepts keeps the generation and the page reference the reporter stamped when the record was made; both travel beside the record, and the navigation plugin uses that page reference in place of the current page view. The generation and the page reference are declared by the microfrontend, like the namespace, and are not verified: a payload built by hand can state the current generation. The check keeps an honest reporter's late records from before a reset or a denial away from connectors; it is not a control against a microfrontend that misstates what it declares.
- Refuses a payload whose namespace equals the shell's.
- Keeps one entry identity per namespace and refuses a payload from a different entry that claims a namespace already taken, with a development notice. A remount with the same entry identity is accepted.
- Stamps the namespace on each accepted record as declared attribution, marked as not verified.
- Stamps the payload's catalog version on each accepted declared event, as the microfrontend declared it, like the namespace. A payload without a version gives its records none. A version longer than 32 characters is left off, with a development notice, and the records are kept.
- Marks every accepted record as a microfrontend record, so the consent gate keeps it within the microfrontend limit and never lets it displace the shell's own pending records. Nothing in a payload can remove, change or avoid the mark, so every record that arrives through the receiver reaches the consent gate marked, and a microfrontend cannot make its records pass as the shell's. The mark is not a record field: it travels beside the record through the client and the events manager to the consent gate, and plugins, the collector and connectors never see it or change it.
- Records each accepted record through the client. The shell assigns the record identifier and the trigger time on receipt, as for any record, under `cpt-frontx-telemetry-principle-sdk-owned-identity`. The production time the reporter assigned travels beside them as a separate reported time, never in their place, marked as declared by the microfrontend, like the namespace. One entry that fails its checks or its enrichment does not stop the rest of the payload. A record meets the consent state and the identity the shell has when it arrives, not the ones it had when the record was made, with two exceptions. A record made before a reset or an applied denial carries an older generation and is dropped, as the generation check above says, so it never carries the identity set after a reset. And in a client with application connectors, the receiver drops an entry whose production time is at or before the time the consent gate last began to take records, or within a pause, both edges included, before the entry uses any allowance, and logs the number it dropped for this reason once per payload, through the shipped logger. A collector-only client drops nothing for this reason. A record made while the shell dropped its own records (before the client's start, while consent was denied or before a denial, while consent was unknown with holding off, or during a pause) therefore does not reach a connector later, although it can wait in a reporter's buffer until its timer hands it over. The reporter stamps the production time, and the consent gate takes its times, from the page's monotonic clock expressed as epoch milliseconds, `performance.timeOrigin` plus `performance.now`, so a change of the system clock does not affect the comparison. The production time is declared like the namespace, so a payload built by hand can state a later one. Beyond that drop the reported time decides nothing: the reported time orders no record and releases none.
- After recording a payload's accepted records while the page is hidden, asks the consent gate for another page-hide pass, which ends with a connector flush, and the events manager for the collector's forced drain, so microfrontend records that arrive after the shell's own page-hide pass and drain don't wait for a release portion or the debounce. A reporter's page-hide hand-over usually arrives after the shell's own page-hide flush, because the shell registers its listeners first. This page-close hand-over is best effort; the package's browser end-to-end test measures it, because unit tests cannot show browser timing.
- After the client is destroyed, drops every payload silently.

##### Responsibility boundaries — Microfrontend Receiver

- Does NOT verify which microfrontend sent a payload. The receiver gets a payload from the template's handler and nothing about who sent it, and microfrontends share one realm, so the namespace the payload states is the only attribution, presented as declared. When the transport is the runtime's actions, `cpt-frontx-adr-action-dispatch-and-chaining` states that a handler receives only the action type and payload, with "no authenticated sender identity".
- Does NOT change consent or identity.
- Does NOT deliver records; the client's ordinary path does.
- Does NOT limit how often a microfrontend sends; the microfrontend allowance limits only the error records made from its error entries. This is a trust boundary: payload size is capped, but a flooding microfrontend can push other microfrontend records out of the microfrontend limit in the pending list and grow the collector queue. Records that arrive through the receiver cannot push the shell's own records out of the pending list, because the gate keeps them within the microfrontend limit. Records the shell's own listeners make from a microfrontend's activity, through autocapture, navigation or error capture, are the shell's own records and count against the shell limit.
- Does NOT import the microfrontend runtime; the template's handler calls it.

##### Related components (by ID) — Microfrontend Receiver

- `cpt-frontx-telemetry-component-mfe-reporter` — receives its payloads
- `cpt-frontx-telemetry-component-events-manager` — records accepted records through it, each with the microfrontend mark beside it, and asks it for a forced drain after a payload handled while the page is hidden
- `cpt-frontx-telemetry-component-connector-dispatch` — its flush ends the page-hide pass the receiver asks for after a payload handled while the page is hidden
- `cpt-frontx-telemetry-component-dev-inspector` — has its development notices shown by it
- `cpt-frontx-telemetry-component-consent-gate` — marks each accepted record for it as a microfrontend record, with the mark carried beside the record through the client and the events manager, reads its generation, and asks it for another page-hide pass after a payload handled while the page is hidden
- `cpt-frontx-telemetry-component-client` — built by it and exposed on it
- `cpt-frontx-telemetry-component-error-capture` — uses its microfrontend allowance for error entries

### 3.3 API Contracts

- [x] `p2` - **ID**: `cpt-frontx-telemetry-interface-package-entry`

- **Contracts**: `cpt-frontx-telemetry-contract-batch-envelope`, `cpt-frontx-telemetry-contract-locale-source`
- **Technology**: TypeScript module, the main entry point, built to both module formats with declarations
- **Location**: [src/index.ts](../src/index.ts)

The main entry point exposes the three shipped public surfaces the PRD specifies, and the components realizing each:

| Public surface | Realized by | Notes |
|----------------|-------------|-------|
| `cpt-frontx-telemetry-interface-client` | `cpt-frontx-telemetry-component-client` | The factory and the client facade. The only way to obtain a client. |
| `cpt-frontx-telemetry-interface-plugin` | `cpt-frontx-telemetry-component-plugins-manager` | The plugin contract and the context its setup receives. The SDK's own built-in enrichment is written against it. |
| `cpt-frontx-telemetry-interface-element-hook` | `cpt-frontx-telemetry-component-autocapture` | The cross-realm registry symbol, the hook function type and its result type. |

**Endpoints Overview**:

| Method | Path | Description | Stability |
|--------|------|-------------|-----------|
| `createTelemetry` | `.` | Builds a client from configuration. The only way to obtain one. | unstable |
| `start` | client method | Begins collection: registers built-ins, sets plugins up, installs listeners. Chainable. Refused on a second call. | unstable |
| `identify` | client method | Attaches a user identifier to subsequent records. Chainable. | unstable |
| `logEvent` | client method | Records a named event with optional data, or a whole record. | unstable |
| `plugin` | client method | Registers plugins, ignoring falsy entries. Chainable. Must precede start. | unstable |
| `destroy` | client method | Runs teardown hooks, delivers what remains, detaches listeners. | unstable |
| `telemetryLocalePlugin` | `.` | Built-in plugin reading locale from an application source. | unstable |
| `telemetryElementHookKey` | `.` | Cross-realm registry symbol under which an element registers its hook. | stable |

The element-hook key is the one `stable` item on an otherwise `unstable` surface, and the difference is deliberate: its writers are independently deployed and cannot be coordinated by a version bump, so it is additive-only permanently while the rest of the API is still free to change.

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-interface-declared-capture-surface`

- **Contracts**: `cpt-frontx-telemetry-interface-mfe-report-payload`
- **Technology**: additions to the main entry point and the client, in the same TypeScript module; the main entry is built twice, a development build behind the `development` export condition and a production build behind the default condition
- **Location**: [src/index.ts](../src/index.ts), [src/services/telemetry.ts](../src/services/telemetry.ts)

Declared capture and connector delivery add one public surface the PRD specifies to the main entry point, and new options and operations to the client. All of them are `unstable`. The main entry is built twice: the `development` export condition resolves to a build with the dev inspector and the development notices, and the default condition resolves to a build without them. Both builds have the same typed surface.

| Public surface | Realized by | Notes |
|----------------|-------------|-------|
| `cpt-frontx-telemetry-interface-connector` | `cpt-frontx-telemetry-component-connector-dispatch`, `cpt-frontx-telemetry-component-consent-gate` | The connector type: optional handlers for a record, a measurement, an identity change, a consent change, a flush request and a shutdown request. The identity-change handler covers both an identity set and an identity cleared. At client start a connector gets the effective consent state once. Nothing calls the measurement handler until performance measurement is designed. Dispatch decides when each is called and the gate decides what reaches it. A record a connector receives is a frozen copy, the same one every connector gets. A handler runs inside the recording call when a record passes at once, and in a later task when the record was pending; the package promises neither, so connector authors keep handlers cheap, and a record made from inside a handler is dropped. The connection guide says both, and tells connector authors to catch their own requests, because an unhandled rejection becomes an error event. On a change to denied, and on a cleared identity, which a reset passes, a connector MUST stop new sends, clear what it has not yet sent, and remove its backend's association with the user; a request already in flight need not be cancelled. A connector that cannot do this MUST stay disabled, sending nothing, until it can; the other connectors go on. On a change to unknown, which is also what a pause passes, it stops new sends and keeps what it holds. The package cannot enforce these duties, and the connector contract and the connection guide say so. A flush request comes synchronously inside the handler for the page becoming hidden or for pagehide, and no shutdown follows when the page closes, so that flush may be a connector's last call. Anything a connector sends then with `keepalive` or as a beacon shares the browser's 64 KiB allowance for such requests in flight with every other one from the page, the collector's drain on page hide included. How to send at that moment is documented on the flush handler and in the connection guide. |

**Endpoints Overview**:

| Method | Path | Description | Stability |
|--------|------|-------------|-----------|
| Connectors | configuration option | The connectors the application supplies, fixed at construction. | unstable |
| Collector switch | configuration option | Switches the shipped collector on or off. Off means nothing is queued or drained; the delivery flag only stops the posting. By default it is on when the application supplies no connector, so a shipped client collects and delivers as before, and off when the application supplies connectors, where the option cannot turn it on; a development notice says when it is ignored. | unstable |
| Namespace | configuration option | The namespace for the shell's own declared events. The shell's catalog type requires every declared name to start with it, and the receiver refuses a microfrontend payload that claims it. | unstable |
| Catalog version | configuration option | The version of the shell's declared events, a string of at most 32 characters. Each record made through the typed record call carries it. Without it those records carry no version. A longer value is left off, with a development notice. | unstable |
| Page key | configuration option | `pageKey(location)`, optional. Returns the string that says which page a location is; a page view is recorded when the string changes and carries the string, truncated at 1000 characters. Without the option the page is the path. Not called when navigation capture is off, without a `window` or after destroy. A callback that throws or returns no string is replaced by the path and raises a development notice. | unstable |
| Consent options | configuration option | Whether an unset consent state counts as granted, which leaves the gate no unknown state, and whether records are held while consent is unknown. Also the consent source, `consentSource`: a synchronous function that returns the stored consent snapshot `{ state, revocation, reset }`, where `state` is `'unknown'`, `'granted'` or `'denied'` and the two markers are strings, empty before anything is stored; other fields are ignored. A valid state with a marker that is not a string is an incomplete snapshot. And the consent writer, `consentWriter`: a synchronous function that takes a snapshot and stores the three values together, so that the source returns it in every tab from then on; it makes no network call, and it throws when it could not store the snapshot, since the client takes a return as stored and the next consent check would replace a denial with the older stored answer. The client calls the writer only inside its consent write, under the exclusive Web Lock the storage key builder names from the scope `consent` and the storage prefix, and makes every marker it changes; the package offers this locked update, and the application never takes the lock itself. The client reads the source at start, on its consent check and inside the lock. Both functions are required with application connectors. Without either, in a browser without Web Locks, or when the read at start returns a valid state without both markers as strings, the gate is locked. Every other bad result, and every bad result of a consent check after start, is a pause. The design assumes that a write the writer makes is shown to every tab's next read of the source, as `localStorage` is within one browser process. | unstable |
| Identity cleared | configuration option | `onIdentityCleared({ reason })`, optional. Called after the client has applied a denial or a reset that did not come from a call in this tab, with `reason` `'consent-revoked'` or `'remote-reset'`. The application decides whether to identify again; the client never restores the earlier user. A callback that throws is caught and raises a development notice. | unstable |
| Typed record | client method | Records a declared event; accepts only names and data shapes in the application's catalog. | unstable |
| Flow tracker | client method | `createFlowTracker({ flowId, steps })` creates a flow tracker from a flow declaration. The tracker offers `start`, `stepViewed(stepId)`, `validationFailed(fieldId, failureKind)`, `stepFailed`, `stepCompleted`, `stepWentBack`, `complete` and `cancel`. | unstable |
| Dialog and action recording | client method | `recordDialogOpened(dialogId)`, `recordDialogClosed(dialogId)` and `recordAction(actionId, actionKind)`, with `actionKind` `'primary'` or `'destructive'`, record dialogs and key actions under developer-assigned identities. | unstable |
| Error report | client method | `reportError(kind)` records an error the application caught, by kind only. | unstable |
| Consent | client method | `setConsent(state)` sets the consent state to unknown, granted or denied, with effect at once in this tab; a call made from a connector handler takes effect right after the gate operation that is running. A call with a state other than denied first runs the consent check when the last check is more than one second old; a grant or unknown in a call whose check finds another tab's denial is refused and discarded, and the tab takes the state the check read. A grant passes the consent change and any held identity to connectors inside the call and schedules the release of pending records; no record is passed inside the call. A denial empties the pending list and starts a new generation. The client then stores the answer through the consent writer, under the Web Lock, with a new revocation marker on a change into denied; the call does not wait for the lock. A denial made after start is also stored inside the call, before the lock is asked for, so it survives a page that unloads right after the call. In a client whose gate is not locked, every valid call is written, also when it leaves the effective state the same, unless the stored answer holds the state already, a later own call supersedes it or another tab's denial refuses it, and is announced to the application's other open tabs after the write, in a browser that has `BroadcastChannel`; a call from a connector handler is written and not announced. The other tabs also find it on their consent check. Accepted before start; the state read from the consent source at start replaces it and it is not written, because another tab can have stored a newer answer. A change of the stored answer made around the client, other than through this call, a reset or `identify`, is outside these rules. | unstable |
| `identify`, addition | client method | Also passes the identity through the consent gate, after the consent check the client runs first when its last check is more than one second old, so a denial or a reset another tab stored is applied before the identity reaches a connector. A user identifier other than the one the client knows counts as an identity reset followed by the identify, with a development notice. | unstable |
| Identity reset | client method | `resetIdentity()` clears the identifier the shipped user-info path stamps, starts a new generation, which drops pending records and ends open flow attempts, drops any held identity, and passes the cleared identity change to connectors through the consent gate at once, whatever the consent state, because it carries no identity. With application connectors the reset also replaces the session and the device identifier, makes a new reset marker, and, when the gate is not locked, stores it through the consent writer before a call made after start returns, and again under the Web Lock when another tab's write displaced it. Every other open tab applies the reset once when it sees the changed marker, on the message announced after the write, in a browser that has `BroadcastChannel`, or on its own consent check, and each clears its identity and replaces its pair. The client takes the reset marker as applied only once the write has stored it. Accepted before start, and then applied to the stored pair at start, after the read that sets the baseline, and written and announced right after the consent gate's start pass. | unstable |
| `destroy`, addition | client method | Also tears down the parts this design adds, after the shipped steps and in the order the client component gives: tab sync closes its channel and the backup check stops, the consent gate runs a last pass over the pending list, every connector flushes and then shuts down, the consent gate drops what it holds, and the new listeners are removed. | unstable |
| Accepts reports | client method | Reads the one value fixed at construction that the shell sets as the accepts-reports signal for microfrontends: true in the state with a connector, in the delivery-suppression mode, and in development builds, and false otherwise. | unstable |
| Report receiver | client method | Accepts one microfrontend report payload; called by the template's handler. | unstable |
| Report context | client method | `reportContext()` returns `{ generation, page }`: the current generation, and the record identifier of the current page view, or `null` when navigation capture is off, before the first page view, or after a reset or an applied denial until the next page view. The template wiring gives each microfrontend's reporter a function that returns it. | unstable |
| Report context change | configuration option | `onReportContextChange(context)`, optional. Called with the value `reportContext()` returns, once as the last step of `start()` and then whenever the generation or the page reference differs from the value last given. The template wiring uses the callback to keep a shared value current for microfrontends. Nothing is called without a `window` or after destroy. A callback that throws is caught and raises a development notice. | unstable |
| Record list | client method | The records produced so far, at most 1000, for tests to read. In the production build it returns an empty list. | unstable |
| Build kind | client property | `development` or `production`: which build of the main entry the project's resolver chose. A project asserts it in a test to learn whether its toolchain resolves the `development` condition. | unstable |
| Report payload schema | `.` | The payload's JSON Schema as plain data, for the template to register in the runtime's type system. | unstable |
| Reporter factory | second entry point | Creates a microfrontend reporter; see `cpt-frontx-telemetry-interface-reporter-entry`. | unstable |

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-interface-reporter-entry`

- **Contracts**: `cpt-frontx-telemetry-interface-mfe-report-payload`
- **Technology**: TypeScript module, a second package entry point built to both module formats with declarations
- **Location**: [src/reporter/index.ts](../src/reporter/index.ts), [src/reporter/reporter.ts](../src/reporter/reporter.ts)

The second entry point exports the reporter factory, the reporter's own types and the types its calls use: the action kind, the flow declaration and the flow tracker. It is realized by `cpt-frontx-telemetry-component-mfe-reporter`, together with the flow tracker and the interaction recorders it records through. It imports nothing from the client, the events manager, the consent gate, connectors or the receiver; it shares type-only modules and the flow tracker module with the client, so a microfrontend bundles only this part. Its budget targets 2 kB minified and gzipped. A size check in the package build enforces the limit of 1400 bytes, minified and gzipped, which is the measured size of this entry rounded up to a multiple of 100 bytes, as `cpt-frontx-telemetry-nfr-unused-cost` asks.

The factory takes the microfrontend's namespace, its entry identity, the send function, the accepts-reports source, the report-context function and, optionally, the catalog version. The reporter's operations are: `recordDialogOpened`, `recordDialogClosed`, `recordAction`, `reportError` and `createFlowTracker`, the same calls the client offers; record the microfrontend's declared events; flush; and dispose, which the template wiring calls inside unmount after flush and which removes the reporter's page-lifecycle listeners and its timer. It has no identify, reset or consent operation. All of them are `unstable`.

**Microfrontend Report Payload**

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-interface-mfe-report-payload`

The payload one reporter hands to the shell per batch. It carries the protocol version, the microfrontend's namespace, under the namespace rule of `cpt-frontx-telemetry-fr-event-namespace`, its entry identity, and at most 100 records. It can also carry the catalog version of the microfrontend's declared events. That field is optional, so a payload without it is valid. The entry identity is the microfrontend's identifier as registered with the runtime, without a version or an instance number; the template wiring passes it, and a remount with the same identity is accepted. Each entry is marked as a package-defined record or a declared event, and carries its name, its data, the time it was produced, the generation it was made in, and its page reference, which is absent when the shell has no page view. An entry's data is at most 2 KB serialized. The payload carries no record identifier, no other enrichment and no consent or identity.

The reporter writes it and the receiver reads it, and the two can come from different versions of this package, because a microfrontend is built and deployed separately from its shell. The payload therefore evolves by addition only, under `cpt-frontx-telemetry-principle-additive-cross-version`. The protocol version is a major number, 2 for this design, and an addition does not change it. Version 2 is the version whose entries carry `generation`. A change that cannot be made by addition takes the next number, and a receiver refuses a payload whose number it does not support, with a development notice, instead of misreading it. A receiver of this design refuses version 1, the payload of a reporter whose entries carry no generation, with that notice. The schema requires the version as a positive integer and does not fix its value, so a payload with another number reaches the receiver and its notice. The package exports the payload's JSON Schema as plain data, and the template registers the payload's schema with whatever transport it uses. The schema allows additional properties at payload and entry level, so a newer reporter's payload passes an older shell's schema. The receiver ignores fields it does not know, and drops an entry with an unknown package-defined name on its own, not the whole payload. The data fields of package-defined events are in section 3.1; the exact field names of the payload and its entries belong in a FEATURE.

### 3.4 Internal Dependencies

None. The package imports no other package in this ecosystem, which is the property recorded in `cpt-frontx-telemetry-constraint-standalone-boundary` and enforced in root configuration.

Microfrontend reporting does not change this. The reporter reaches the microfrontend runtime only through a send function the template wiring supplies, and the receiver is called by a handler the template registers. The package never imports the runtime.

Other ecosystem members, such as the microfrontend runtime and routing, do not expose points for this package to read. In the decision record's target model, each declares an abstract telemetry contract of its own, calls it, and takes the implementation through one optional port. No member has such a contract, and none is added for these requirements. This package is shaped to meet those contracts structurally and imports no member, so the boundary above holds.

**Dependency Rules** (per project conventions):
- No circular dependencies
- No intra-ecosystem import from this package's source, including type-only imports
- No import of template territory
- No UI-framework import

### 3.5 External Dependencies

#### Collector Endpoint

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| Collector endpoint | `cpt-frontx-telemetry-contract-batch-envelope` over HTTP POST | Receives batches. Opaque to the SDK: no response handling beyond a console-logged rejection. |

#### Analytics Backends Through Connectors

The package reaches an analytics backend only through connectors the application writes. It names no backend, ships no connector for one and holds no expectation about any, as `cpt-frontx-telemetry-constraint-no-backend-knowledge` requires.

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| Application connectors | `cpt-frontx-telemetry-interface-connector` | Delivery to whichever backend the deployment chose. Mapping, batching and transport are the connector's; the package only calls its handlers. A flush on page hide may be the last call a connector gets, as the connector contract describes. |

#### Microfrontend Runtime Through Template Wiring

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| Payload transport | A send function bound by the template to a transport the telemetry template registers, and a handler in the shell that calls the receiver | Carries `cpt-frontx-telemetry-interface-mfe-report-payload` from a microfrontend to the shell. The telemetry template adds nothing to the shell template's base domains. When the transport is the runtime's actions, the runtime validates each hand-over at about 1 to 2 ms whatever the batch size, which is why the reporter batches up to 100 records per payload. |
| Accepts-reports signal | An answer the template wiring gives the reporter from one value the shell shares with its microfrontends: the shell client's report context, or none. The shell's base domains carry that value whether or not telemetry is present, and the telemetry template sets it from the client | Tells the reporter whether the shell would record its reports. The answer is yes while the shared value is a report context. In a shell without telemetry, and in a shell whose client's accepts-reports value is false, the shared value is none, so the reporter gets an answer and drops its buffer instead of holding forever. |
| Report context | A function the template wiring gives the reporter beside the accepts-reports source, which returns the shell client's `reportContext()`, or a shared value the wiring keeps equal to it through the client's `onReportContextChange` | Lets the reporter stamp the generation and page reference when a record is made. In a shell without telemetry it gives no answer, so the reporter drops its records. An answer that lags behind the shell only makes the receiver drop the record; it never lets a record pass under another user. |
| Payload schema registration | The payload's JSON Schema, registered by the template with its transport | Lets the transport accept the payload. |

#### Browser Runtime

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| Document event system | Capture-phase passive listeners; visibility state | Autocapture's interaction sources, and the hidden-page delivery trigger |
| `localStorage` | Keyed read, write and removal | Session record, device identifier and identifier markers persistence, through the identifier store |
| `BroadcastChannel` | One channel named from the storage prefix | Tab sync's consent-changed and identity-reset messages between the application's tabs. Optional: without it the other tabs learn a consent change and an identity reset from their backup check |
| Web Locks API | `navigator.locks.request`, one exclusive lock named `telemetry_<prefix>_consent`, or `telemetry_consent` with no prefix | The client's consent write, which reads, updates and stores the consent snapshot as one step across tabs. Required in a client with application connectors; without it the gate is locked |
| `MessageChannel` | One channel whose port the consent gate posts to | Scheduling each release portion in a later task. Messages are not clamped or throttled as timers are in hidden pages; where it is missing, a timer of 0 ms schedules the portion |
| Timers | `setInterval` | The client's backup check every second, and the reporter's one-second hand-over |
| `fetch` | POST with `keepalive` | Batch delivery that survives page teardown |
| `crypto.randomUUID` | Identifier generation | Record, session and device identifiers, the consent markers, and the flow attempt identity, which the reporter entry generates too. Where it is missing, the consent markers are version 4 UUIDs built from `crypto.getRandomValues` |
| `Intl.Locale` | Locale normalization | Normalizing the application's locale to a standard tag |
| History API events | `pushState`, `replaceState`, `popstate` | Navigation plugin's page-change detection |
| Window error events | `error`, `unhandledrejection` | Error capture in the shell's client, when an application connector is supplied |
| Page lifecycle events | `pagehide`, visibility state | The consent gate's page-hide pass and the connector flush requests after it, and the reporter's hand-overs when the page becomes hidden and on pagehide; removed on the client's destroy and on the reporter's dispose |
| Monotonic clock | `performance.now`, `performance.timeOrigin` | Step and attempt timing in the flow tracker, the windows of error capture's allowances, the age of the client's last consent check, and, as epoch milliseconds, the reporter's production time and the times the consent gate keeps for the periods in which the gate drops records |

#### User-Agent Parser

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| User-agent parser | Library call | Browser, operating system and platform fields for the device plugin. The only runtime dependency. |

**Dependency Rules** (per project conventions):
- Only the device plugin talks to the parser; no other component depends on it
- Browser APIs are reached through adapter helpers rather than inline, so the environment guard has one place to live
- Only connector dispatch calls application connectors
- Only the identifier store reads or writes browser storage
- Only the client's consent write takes the consent lock and calls the application's consent writer
- Only tab sync opens a broadcast channel
- Only the shell's client installs window error listeners
- The reporter talks to the runtime only through the send function the template wiring supplies

### 3.6 Interactions & Sequences

#### Record Enrichment And Batched Delivery

- [x] `p3` - **ID**: `cpt-frontx-telemetry-seq-record-delivery`

**Use cases**: `cpt-frontx-telemetry-usecase-instrument-application`

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-collector`

```mermaid
sequenceDiagram
    participant App as Application
    participant Ev as Events manager
    participant Hooks as Hook registry
    participant Pl as Plugins
    participant Sch as Scheduler
    participant Col as Collector
    App->>Ev: logEvent(name, data)
    Ev->>Ev: build record, apply SDK identity last
    Ev->>Hooks: call event hook
    Hooks->>Pl: each plugin enriches the record
    Pl-->>Hooks: mutated record
    Hooks-->>Ev: enriched
    Ev->>Ev: push to queue
    Ev->>Sch: schedule drain (resets debounce)
    Sch-->>Ev: drain due
    Ev->>Ev: build envelope, empty queue
    Ev->>Ev: check delivery flag
    Ev->>Col: POST batch, keepalive
```

**Description**: The path every record takes. Identity is applied after caller fields so it cannot be overridden; enrichment happens before queueing so a record is complete when queued; the queue is emptied before the delivery flag is consulted, which is what makes suppressing delivery leave collection behaviour identical.

#### Autocapture Ancestor Walk With Element Hooks

- [x] `p3` - **ID**: `cpt-frontx-telemetry-seq-autocapture-walk`

**Use cases**: `cpt-frontx-telemetry-usecase-attribute-component`

**Actors**: `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-application-developer`

```mermaid
sequenceDiagram
    participant User as End user
    participant Doc as Document
    participant Ac as Autocapture
    participant Hook as Element hook
    participant Ev as Events manager
    User->>Doc: click
    Doc->>Ac: captured event
    Ac->>Ac: resolve target, normalize text node
    loop each ancestor, target upward
        Ac->>Ac: opt-out attribute present? abandon
        Ac->>Ac: password, hidden or sensitive name? abandon
        Ac->>Hook: invoke hook
        Hook-->>Ac: veto, contribution, or nothing
        Ac->>Ac: hook threw? stash error, contribute nothing
        Ac->>Ac: collect tag, safe attributes, label text
    end
    Ac->>Ev: logEvent(autocapture_click, merged data + attribution)
    Ac->>Doc: rethrow stashed hook error
```

**Description**: One walk performs suppression, redaction, attribution and field collection together, because all four depend on the same ancestor chain. Suppression is checked before anything is read. A hook failure degrades only its own element and is rethrown *after* emission, so the event is not lost and the error still reaches the page's error handling.

#### Connector Delivery Under Consent

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-shell`, `cpt-frontx-telemetry-actor-analytics-backend`

```mermaid
sequenceDiagram
    participant App as Shell application
    participant Cl as Client
    participant Ev as Events manager
    participant Gate as Consent gate
    participant Disp as Connector dispatch
    participant Con as Connector
    participant Be as Analytics backend
    Cl->>App: read the consent snapshot at start, which sets the baseline markers
    Gate->>Gate: consent unknown, so the identifier store keeps the session and device identifiers in memory and removes stored ones
    Gate->>Disp: effective consent state, once at client start
    Disp->>Con: consent state, isolated
    App->>Ev: record a declared event
    Ev->>Ev: build and enrich record, with its generation beside it
    Ev->>Gate: enriched record
    Gate->>Gate: consent unknown, so the record joins the pending list within the shell limit (at most 1000, oldest by arrival dropped)
    App->>Gate: identify the user
    Cl->>App: when the last consent check is more than one second old, run the consent check first
    Gate->>Gate: consent unknown, so hold the identity
    App->>Cl: setConsent(granted)
    Cl->>App: when the last consent check is more than one second old, run the consent check first; a denial found there refuses the grant
    Cl->>Gate: grant
    Gate->>Gate: the identifier store moves the identifiers to browser storage
    Gate->>Disp: consent change
    Disp->>Con: consent change, isolated
    Gate->>Disp: identity change
    Disp->>Con: identity change, isolated
    Gate->>Gate: schedule a release, and the consent call returns
    Cl->>App: under the Web Lock, read the snapshot and store the granted answer through the writer
    Note over Cl: tab sync tells the application's other tabs that consent changed
    loop each portion, in a later task
        Cl->>App: consent check: read the snapshot and compare the markers
        Gate->>Disp: up to 100 pending records, in arrival order, each as one frozen copy
        loop each record, each connector
            Disp->>Con: the same frozen copy, isolated and not awaited
            Con--)Be: the connector's own batching and transport
        end
    end
    Note over Disp,Con: a throw or a rejection is caught in dispatch
    App->>Ev: record another declared event
    Ev->>Gate: enriched record
    Gate->>Disp: nothing pending, so the record passes at once, in the caller's stack
    App->>Cl: setConsent(denied)
    Cl->>Gate: denial
    Gate->>Gate: empty the pending list and start a new generation; the identifier store removes the stored identifiers and makes a new pair
    Gate->>Disp: consent change
    Disp->>Con: consent change, isolated
    Cl->>App: before the call returns, read the snapshot and store the denied answer with a new revocation marker
    Cl->>App: under the Web Lock, read the snapshot again; it holds that marker, so nothing more is written
    Note over Cl: tab sync tells the application's other tabs that consent changed
    Gate->>Gate: later records dropped
```

**Description**: The path a record takes to a connector. Enrichment follows `cpt-frontx-telemetry-seq-record-delivery`. The collector is off in a client with application connectors, so the gate is the one consumer of the enriched record. At start the client reads the consent snapshot, which sets the markers it compares later, and the gate passes every connector the effective consent state once. The sequence shows an application that has not configured an unset state to count as granted; with that configuration, consent is effectively granted from the start and nothing waits for an answer. While consent is unknown, records wait in the pending list and the user's identity waits in memory. Before an `identify` and a grant, the client runs the consent check first when its last check is more than one second old; a denial of another tab it finds there refuses the grant, and the tab takes the state the check read. A grant passes the consent change, then the identity, inside the consent call, and schedules a release. The release passes the pending records in portions of at most 100, each in a later task, in the order they arrived at the gate, after a consent check before each portion, as [ADR/0002](./ADR/0002-scheduled-release-of-pending-records.md) decides. A record that arrives while nothing is pending passes at once. A denial passes the consent change, empties the pending list and starts a new generation. Every connector receives the same frozen copy of a record, and every call into a connector is isolated, so a blocked backend or a failing connector reaches neither the application nor the other connectors. The identifiers follow the same state: they stay in memory while consent is unknown, move to browser storage on the grant, and are removed from it on the denial, where the tab also makes a new pair for the page. After the client has stored each change the application makes, under the Web Lock, tab sync tells the application's other tabs, and each compares the markers it reads with the ones it applied and goes through the same steps; `cpt-frontx-telemetry-seq-cross-tab-consent` shows how.

#### Cross-Tab Denial And Reset

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-seq-cross-tab-consent`

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

**Actors**: `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-shell`

```mermaid
sequenceDiagram
    participant A as Tab A client
    participant Lock as Web Lock
    participant Store as Application's stored answer
    participant B as Tab B client
    participant GateB as Tab B consent gate
    participant ConB as Tab B connectors
    participant AppB as Tab B application
    A->>A: setConsent(denied), applied at once in tab A
    A->>Store: before the call returns, read the snapshot, store denied with a new revocation marker
    A->>Lock: request the lock named from the storage prefix
    Lock-->>A: lock held
    A->>Store: read the snapshot again; it holds that marker, so nothing more is written
    A->>Lock: release
    alt the message reaches tab B
        A-)B: consent-changed message
    else the message is lost
        B->>B: backup check, at most a second later
    end
    B->>Store: consent check: read the snapshot
    B->>B: the revocation marker changed
    B->>GateB: close delivery, empty the pending list, clear the identity, start a new generation, make a new identifier pair
    GateB->>ConB: consent change to denied
    B->>AppB: onIdentityCleared({ reason: 'consent-revoked' })
    A->>A: resetIdentity(): new generation, new pair, new reset marker
    A->>Store: before the call returns, read the snapshot, store the new reset marker
    A->>Lock: request the lock
    A->>Store: read the snapshot again; it holds the new reset marker
    A-)B: identity-reset message
    B->>Store: consent check: read the snapshot
    B->>B: the reset marker changed, so apply the reset once, without announcing it
    B->>AppB: onIdentityCleared({ reason: 'remote-reset' })
    Note over B: a message, forged or not, with no changed marker does nothing
```

**Description**: How a denial and a reset made in one tab reach another, as [ADR/0003](./ADR/0003-cross-tab-consent-markers.md) decides. The tab that makes the change applies it at once and stores it with a new marker through the application's writer before the call returns; under the Web Lock it reads the answer again and stores the change once more, with the same marker, only when another tab's write displaced it; then it posts a message that carries only its kind. The other tab reads the snapshot and compares the markers with the ones it last applied. It does this on the message, on its backup check every second, before each release portion and when a suspended page runs again, so a lost message delays the change by about a second while the page is visible, and in any page nothing reaches a connector on a check older than one second, except a consent or identity change passed from a connector handler, from the consent source or the consent writer, or while a consent write of this tab is outstanding, and a paused gate passes no record, no identity and no grant. A changed revocation marker makes the tab apply the denial it missed, also when the answer it reads is already granted again: it closes delivery, empties the pending list, clears the identity, starts a new generation, tells connectors denied and then the current state, makes a new identifier pair for the page, and leaves the stored pair in place for the answer and the marker rule to decide. A changed reset marker makes it apply the reset once. In both cases the application hears of it through `onIdentityCleared` and decides whether to identify the user again. A message whose markers did not change has no effect, so a forged message clears nothing.

#### Microfrontend Report Forwarding

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Use cases**: `cpt-frontx-telemetry-usecase-measure-flow`

**Actors**: `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-shell`

```mermaid
sequenceDiagram
    participant Mfe as Microfrontend code
    participant Rep as Microfrontend reporter
    participant State as Accepts-reports source
    participant Rt as Template transport
    participant H as Template handler
    participant Rcv as Microfrontend receiver
    participant Cl as Shell client
    participant Ev as Shell client events manager
    participant Gate as Consent gate
    Mfe->>Rep: record a flow event
    Rep->>Cl: report context, through the template wiring
    alt no report context
        Rep->>Rep: drop the record
    else generation and page reference
        Rep->>Rep: stamp production time, generation and page reference, buffer (at most 100)
    end
    Rep->>State: does the shell accept reports
    opt no answer yet
        Rep->>Rep: hold at most 100 records, dropping the oldest
        State-->>Rep: the answer arrives
    end
    alt accepts reports is false
        Rep->>Rep: drop what it holds and stay silent
    else accepts reports is true
        Note over Rep: hand-over on timer, at 100 records, inside unmount, when the page becomes hidden, or on pagehide
        Rep->>Rt: send one payload
        Rt->>H: the payload
        H->>Rcv: payload
        Rcv->>Rcv: refuse a protocol version it does not support
        Rcv->>Rcv: check shape, size and namespace owner, ignore unknown fields
        Rcv->>Rcv: refuse the payload if its namespace is the shell's
        Rcv->>Rcv: drop out-of-scope entries one at a time
        Rcv->>Rcv: accept frontx names only on package-defined entries from the fixed list
        Rcv->>Rcv: rebuild package-defined entries from each kind's field allowlist, and check their values
        Rcv->>Rcv: refuse declared events named in frontx, with a shipped name or outside the namespace, and any entry over 2 KB
        Rcv->>Rcv: drop entries of another generation or with a malformed page reference
        Rcv->>Rcv: stamp namespace and reported time as declared, not verified
        Rcv->>Rcv: mark each accepted record as a microfrontend record, outside its fields
        loop each accepted record
            Rcv->>Cl: record, with its reported time as a separate field and its mark beside it
            Cl->>Ev: record and its mark, on the internal path no public method offers
            Ev->>Ev: assign identifier and trigger time, enrich; the navigation plugin uses the stamped page reference
            Ev->>Gate: enriched record with its mark and its generation
            opt consent is unknown, or records are pending
                Gate->>Gate: add it to the pending list within the microfrontend limit (at most 500, oldest by arrival dropped)
            end
        end
        opt the page is hidden
            Rcv->>Gate: ask for another page-hide pass, which ends with a connector flush
            Rcv->>Ev: request the collector's forced drain
        end
    end
```

**Description**: How a record produced inside a microfrontend reaches the shell's connectors. Until the shell's accepts-reports value arrives, the reporter holds at most 100 records, dropping the oldest, and then sends or drops them by the answer. The reporter batches because, when the transport is the runtime's actions, each hand-over costs about the same whatever its size. It hands over synchronously inside unmount, because the runtime spike showed that a hand-over scheduled on a timer during unmount is dropped. It also hands over when the page becomes hidden, the last page event a browser reliably delivers, especially on mobile, and again on pagehide. The shell usually handles both events before its microfrontends do, because it registers its listeners first, so a payload that arrives while the page is hidden is followed by another page-hide pass, which ends with a connector flush, and a forced collector drain. This hand-over at page close is best effort. When the microfrontend is removed, the template wiring calls the reporter's flush and then its dispose. A record carries the shell's generation and page reference from the moment it is made, so a record made before a reset or a denial is dropped on arrival, and a record handed over after a navigation still points at the page it was made on. A record the reporter cannot stamp is dropped at once. Once inside the shell, a reported record is checked, attributed as declared, marked as a microfrontend record, and then follows the same path as the shell's own records, so consent and connectors apply without a second implementation. The one exception is the pending list: the gate keeps a pending microfrontend record within the microfrontend limit, apart from the shell's own records in the shell limit.

#### Flow Attempt

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-seq-flow-attempt`

**Use cases**: `cpt-frontx-telemetry-usecase-measure-flow`

**Actors**: `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-product-analyst`

```mermaid
sequenceDiagram
    participant User as End user
    participant UI as Application flow UI
    participant Tr as Flow tracker
    participant Sink as Client or reporter
    UI->>Tr: create from declaration (flow identity, ordered steps)
    User->>UI: opens the flow
    UI->>Tr: start
    Tr->>Tr: assign attempt identity, take the sink's generation, start the attempt clock
    Tr->>Sink: flow started, sequence number 1
    UI->>Tr: step viewed
    Tr->>Sink: step viewed (flow, step, position, count, attempt, sequence number 2)
    User->>UI: submits with an invalid field
    UI->>Tr: validation failed (field identity, failure kind)
    Tr->>Sink: step validation failed, no value and no message
    User->>UI: submits again, and the server refuses
    UI->>Tr: step failed
    Tr->>Sink: step failed
    User->>UI: submits successfully
    UI->>Tr: step completed
    Tr->>Sink: step completed, with time spent
    User->>UI: goes back
    UI->>Tr: step went back
    Tr->>Sink: step went back
    alt user finishes
        UI->>Tr: complete
        Tr->>Sink: flow completed, with total time
    else user cancels explicitly
        UI->>Tr: cancel
        Tr->>Sink: flow discarded
    else user leaves or the page hides
        Note over Tr: nothing is recorded, there is no abandonment event
    else a reset or a denial changes the generation
        UI->>Tr: any call but start
        Tr->>Tr: the generation differs, so the attempt ends with no record and the call is refused
    end
```

**Description**: One attempt through a declared flow, from the tracker's point of view. The application owns the user interface and tells the tracker what happened; the tracker adds the attempt identity, positions, sequence numbers and timings, and writes the eight flow events to its sink. In the shell the sink is the client; inside a microfrontend it is the reporter, so the events carry the same names in both. An attempt ends with no record when the sink's generation changes after a reset or a denial, so one attempt identity never carries two users. An attempt that never completes and was never cancelled records nothing more, and the Product Analyst reads it as incomplete in the backend: the user may have left, may still be in the flow, or the completion record may not have been delivered.

### 3.7 Database schemas & tables

Not applicable. The package holds no database. Its only persistence is the browser-storage keys it owns: the session record, the device identifier and, in a client with application connectors, the identifier markers recorded beside them. They are documented as entities in section 3.1 and in the package readme, where their lifetime and privacy consequences are stated. A client with application connectors writes them only while consent is granted and its own changes are stored, and removes them when it reads an answer that is not granted, applies a denial or applies a reset. The consent answer and its two markers are the application's, stored by the application's writer. Nothing else the connector path adds is persisted: the pending list, the held identity, the generation and the reporter's buffer live in memory only.

## 4. Additional context

The package is extracted from an internal codebase that is already in production, which explains two things a fresh design would do differently. The record field names and batch envelope are an external contract because collectors already read them, so `cpt-frontx-telemetry-constraint-external-record-schema` freezes vocabulary this design would otherwise choose. And the transport is the weakest part of the architecture — no retry, an envelope that stringifies nested objects, a same-origin default endpoint — recorded as known gaps in the package readme and as risks in the PRD rather than presented as decisions. Connectors, through `cpt-frontx-telemetry-interface-connector`, are the replacement. The collector stays on by default only for a client with no connector, so a shipped client's delivery is unchanged, and an application that supplies connectors does not use the collector in that client. Connectors are joined to the same enrichment step the collector uses, so the collection-and-delivery separation in `cpt-frontx-telemetry-principle-collection-delivery-separation` keeps the two paths independent while both exist. The collector path is retired later, in its own change, under the decision record [ADR/0001](./ADR/0001-declared-capture-connector-delivery.md).

The design splits the work between this package and the templates repository:

- Built in this package: everything in sections 1 to 3, including the reporter's second entry point and the payload's JSON Schema.
- Built in the templates repository, in the telemetry template and the microfrontend template: creating the client and the place for connectors in the shell, with the collector switched off, so a project with an empty connector place makes no requests; supplying the consent source and the consent writer over the place where the application keeps its consent answer and the two markers; registering a transport of its own for the payload and a handler that calls the receiver; setting the accepts-reports signal the base domains carry; making the shell client's report context reachable from microfrontends; creating the reporter in a microfrontend, binding its send function to the transport the telemetry template registers, passing its entry identity and its report-context function, and calling its flush and then its dispose inside unmount; the shell's framework bindings, a form binding and an error boundary; and lint rules shipped to projects, among them the check that a declared event name is an object followed by a past-tense action, which the templates' AI instructions state too.
- Not settled here: where the framework bindings that microfrontend packages use are built. Those packages must build without the telemetry template, so they cannot import the shell's bindings. The bindings go either in a framework-level binding library in this repository, beside this package, or in code the microfrontend template carries itself. The templates repository's telemetry decision record makes that choice.
- No existing ecosystem member changes for these requirements; the binding library, if chosen, is a new one.

The context diagram shows who builds each piece and how the pieces meet.

```mermaid
graph LR
    subgraph Pkg["Telemetry package, built in this package"]
        Client["Shell client: microfrontend receiver, consent gate, connector dispatch"]
        Reporter["Microfrontend reporter, second entry point"]
    end
    ShellT["Shell telemetry template, built in the templates repository"]
    MfeT["Microfrontend template, built in the templates repository"]
    Runtime["Microfrontend runtime, an existing ecosystem member, unchanged; hosts the transport and signal the templates register"]
    Conn["Application connectors, written by the application"]
    ShellT -->|creates the client, supplies connectors| Client
    ShellT -->|sets the one shared telemetry value on the shell's base domains| Runtime
    MfeT -->|creates the reporter, binds its send function, calls flush then dispose in unmount| Reporter
    Runtime -->|accepts-reports signal, report context| Reporter
    Reporter -->|payload through the send function| Runtime
    Runtime -->|payload through the transport the telemetry template registers| ShellT
    ShellT -->|calls the receiver| Client
    Client -->|isolated calls| Conn
```

Three constraints sit on that template work. First, the telemetry template must be able to register the transport for the payload on its own, adding nothing to the shell template's base domains. Second, the shell's base domains must carry one shared value for telemetry whether or not telemetry is present: the shell client's report context, or none. The telemetry template sets the value from the client's `onReportContextChange` callback, so the value changes on a navigation, a reset and an applied denial, and sets the value to none when the client's accepts-reports value is false and after the client is destroyed. In a shell without telemetry the value is none. The template wiring gives the reporter both of the reporter's inputs from that one value: the accepts-reports answer, which is whether the value is a report context, and the report context. Third, the reporter's report-context function must return the shell client's current report context when a microfrontend makes a record. An answer that lags behind the shell only makes the receiver drop the record, and no answer makes the reporter drop it; neither lets a record pass under another user. The repository's forwarding test runs this arrangement against the microfrontend runtime and the type system: one shared property that only the callback writes and that a microfrontend's reporter reads through the microfrontend's bridge. Where the receiving domain, the shared property and the wiring live in the templates is the templates repository's decision. The package side does not depend on the outcome, because the reporter takes a send function, an accepts-reports source and a report-context function.

The bounds in this design come from measurement where one exists. One enriched record from the current client serializes to about 1.0 to 1.1 KB. Envelope version 1 carries full records; version 2 lifts common fields into the batch, so a record costs about 0.25 to 0.32 KB in the request, but a record is still held in full in memory. The pending list's two limits, the shell limit of 1000 records and the microfrontend limit of 500 records, therefore typically come to about 1.65 MB serialized together. Every record made through a declared call carries at most 2 KB of data, from the shell as from a microfrontend. Measured in Chromium on the implementation, the largest package-defined event carries 422 bytes of data, while a shipped automatic click record reached 4,265 bytes, because automatic capture trims each value to 1,000 characters and not the number of attributes. With automatic capture off and without the shipped `logEvent`, the pending list is therefore bounded at about 4.5 MB: 1500 records of about 1 KB of context and 2 KB of data. No separate byte counter is kept. Shipped automatic capture and the shipped `logEvent` stay outside the cap until they are retired. The microfrontend limit is half the shell limit because it is sized for flow, dialog and action events rather than autocapture volume. A release passes at most 100 records in one task, so a full pending list takes 15 tasks, and the work each task does is bounded by that number and by what the handlers take. The 100-record payload limit comes from the runtime spike's cost probe: the cost per record falls from about 1.75 ms with one record per hand-over to about 0.02 ms with 100. The reporter's 2 kB budget is a target. The limit `cpt-frontx-telemetry-nfr-unused-cost` asks this design to fix is 1400 bytes, set from the measured size of the reporter entry. These numbers follow from the PRD, the decision record on declared capture and the spike. How pending records are released, how another tab learns of a denial or a reset, what happens to records made before either, and what an unreadable consent answer does are each recorded in [ADR/0002](./ADR/0002-scheduled-release-of-pending-records.md), [ADR/0003](./ADR/0003-cross-tab-consent-markers.md), [ADR/0004](./ADR/0004-record-generations.md) and [ADR/0005](./ADR/0005-unreadable-consent-answer-pauses.md).

One catalog version covers every event a namespace declares, and events are not versioned one by one. The question a backend has to answer is which build's shapes a record has, and one value per build answers it with nothing to keep per event. The naming convention is checked where code is written, by the catalog type and the templates' lint rule, and not by the receiver: a badly named event is still data, and refusing it at runtime would lose it.

A tab message carries no consent state and no marker because every script on the origin can post to a broadcast channel, a microfrontend's included. The receiving tab reads the answer and the markers from the application's own store instead, which is also where the PRD says the answer is kept for every tab to read. Either kind of message only makes a tab run its consent check, so a forged consent or reset message applies nothing the tab's next backup check would not apply, and with the stored snapshot unchanged it changes no consent state, identity or device identifier. A script that can write the application's stored answer can change the markers too, as it can change the answer; the package cannot prevent that. A client with application connectors and no consent source or writer, with a source whose answer at start lacks the markers, or in a browser without Web Locks has a locked gate and passes no record to connectors, so tabs never disagree on a consent state that only one of them could read. `cpt-frontx-telemetry-fr-declared-events` requires that an application can state one version for its declared events and that declared names follow one naming rule fixed in this design; the event catalog term fixes both.

The design assumes that a write the application's consent writer makes is shown to every tab's next read of the consent source. That holds for `localStorage` within one browser process; across processes a browser may show it a moment later. The design accepts these risks:

| Risk | Impact | Mitigation |
|------|--------|------------|
| The application's store shows a write to another tab only a moment after the message about it arrives, as `localStorage` can across browser processes. | A tab that reads on the message misses the change for that read. | A tab that reads no change on a message reads again on its next check, and nothing reaches a connector on a check older than one second, except a consent or identity change passed from a connector handler, from the consent source or the consent writer, or while a consent write of this tab is outstanding, and a paused gate passes no record, no identity and no grant. The package's browser end-to-end test asserts the one-second limit with tab messages dropped. |
| A connector does not meet its duties on a denial, a reset or unknown. | It keeps sending, or keeps the user's association in its backend. | The connector contract and the connection guide state the duties; the package cannot enforce them. |
| Clients on one storage prefix use different `unsetCountsAsGranted` settings. | While the stored answer is unknown, a tab that does not count it as granted removes the stored pair of one that does about once a second, so that tab's session changes after each removal and its stored device identifier is lost for the next page load. | The identifier store requires every client on a storage scope to use the same setting. |
| A denial or a reset is stored at the call, outside the lock. | It can displace a grant, a change to unknown or a reset another tab is storing at that same moment, and another tab's write can displace it. A displaced denial or reset whose page unloads before its write under the lock is lost, and while it is displaced a tab that had applied it can pass records under the displacing answer. | The displacing write carries a new marker, so every tab applies the stored answer at its next check, and the tab whose denial or reset was displaced stores it again under the lock, when its page still runs and its write under the lock has not read yet. A displaced change costs less than a lost denial. |
| A store at the call for a reset, or for an `identify` of a different user, is made from a read older than another tab's finished denial. | The store puts the earlier answer back. The denying tab has taken its denial as stored, so it does not store it again: it applies the stored grant at its next check, and records reach its connectors again. | The other tab's call, lock and write must all land between one tab's read and its store, which takes two browser processes or a read that is stale across processes. A denial whose write under the lock has not read yet is stored again by that write. |
| The consent writer returns without storing, for example because it catches its own storage error. | The client takes a denial as stored, and its next check replaces the denial with the older stored answer, with no log and no notice. | The writer's contract requires a throw when it could not store; a write that throws leaves the change in effect in the tab and is tried again. |
| A denial over a stored denied state makes no revocation marker when the denying tab knows the stored marker as a denial already, or has no baseline yet. | A tab that learned that denial, then set a grant, or an unknown that counts as granted, and could not store it, keeps that unsaved change over a further denial in another tab. The change is stored once the writer works again, and the tab that denied applies it and passes records. | It needs a writer that fails in one tab after that tab learned the stored denial, and works again after the further denial. A denial over a stored state that is not denied, and one over a stored denial the tab only started under, make a marker. Closing this case needs the application to tell an explicit answer of the user from a call that only repeats the stored answer, and `setConsent` carries no such difference: a marker for every repeated denial would keep two tabs that repeat each other's stored answer writing without end. |
| The stored identifier pair and its markers are two storage keys, written one after the other. | A tab that has not yet applied a change can write its pair between another tab's two writes. | Such a pair is taken up at most until the next write of either tab. |

The p2 and p3 requirements, `cpt-frontx-telemetry-fr-event-inventory`, `cpt-frontx-telemetry-fr-list-tab-events`, `cpt-frontx-telemetry-fr-performance-opt-in`, `cpt-frontx-telemetry-fr-page-performance`, `cpt-frontx-telemetry-fr-part-timing`, `cpt-frontx-telemetry-fr-raw-measurements` and `cpt-frontx-telemetry-fr-measurement-sampling`, are not designed here; they are designed when their phase starts.

Several areas a server-side design covers do not apply to a client-side library. Server scaling does not apply, because the package runs inside each end user's browser and holds no shared service. Authentication does not apply, because the package sends nothing under its own identity; a connector authenticates to its backend as the application decides. Deployment does not apply, because the package ships as a versioned dependency that each application bundles and releases with its own code. Operations do not apply, because the package runs no process of its own to monitor. Recovery does not apply, because the package keeps nothing that must survive a failure beyond the browser-storage keys it owns, and a lost record is accepted under best-effort delivery.

This package is also the first member of the published-libraries layer to own its own artifact set, so its registration as a child system is the pilot for federated artifact ownership across the ecosystem.

## 5. Traceability

- **PRD**: [PRD.md](./PRD.md)
- **ADRs**: [ADR/](./ADR/), in particular [ADR/0001-declared-capture-connector-delivery.md](./ADR/0001-declared-capture-connector-delivery.md), [ADR/0002-scheduled-release-of-pending-records.md](./ADR/0002-scheduled-release-of-pending-records.md), [ADR/0003-cross-tab-consent-markers.md](./ADR/0003-cross-tab-consent-markers.md), [ADR/0004-record-generations.md](./ADR/0004-record-generations.md) and [ADR/0005-unreadable-consent-answer-pauses.md](./ADR/0005-unreadable-consent-answer-pauses.md); the root decision record [ADR/0007-action-dispatch-and-chaining.md](../../../architecture/ADR/0007-action-dispatch-and-chaining.md)
- **Features**: [features/](./features/)
- **Package guidance**: [../README.md](../README.md), [../CLAUDE.md](../CLAUDE.md)

This artifact set exists under the ecosystem layer-partition and artifact-federation decision, which is recorded as a root ADR. The decision identifier is deliberately not cited here: that ADR is still proposed on a separate branch, and citing its identifier would make this package's artifacts unresolvable until it lands. The link is added once it does.
