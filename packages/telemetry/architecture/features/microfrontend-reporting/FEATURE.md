---
description: "Feature specification of microfrontend reporting: the reporter in the second entry point, the report context the reporter stamps on every record, the report payload with the payload's protocol version and exported schema, the receiver on the shell's client with the generation check, the catalog version a payload carries, the microfrontend mark, and the consent gate's microfrontend limit."
---

# Feature: Microfrontend Reporting

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-microfrontend-reporting`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Microfrontend Reports Its Events](#microfrontend-reports-its-events)
  - [Shell Receives A Report](#shell-receives-a-report)
  - [Microfrontend Leaves The Page](#microfrontend-leaves-the-page)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Reporter Record](#reporter-record)
  - [Reporter Hand-Over](#reporter-hand-over)
  - [Accepts-Reports Answer](#accepts-reports-answer)
  - [Reporter Dispose](#reporter-dispose)
  - [Reporter Stamp](#reporter-stamp)
  - [Tracker Generation](#tracker-generation)
  - [Report Context](#report-context)
  - [Report Context Change](#report-context-change)
  - [Payload Check](#payload-check)
  - [Namespace Claim](#namespace-claim)
  - [Entry Check](#entry-check)
  - [Report Receipt](#report-receipt)
  - [Marked Record Path](#marked-record-path)
  - [Microfrontend Limit](#microfrontend-limit)
  - [Catalog Version Of A Payload](#catalog-version-of-a-payload)
- [4. States (CDSL)](#4-states-cdsl)
  - [Reporter State Machine](#reporter-state-machine)
  - [Microfrontend Limit Notice State Machine](#microfrontend-limit-notice-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Second Entry Point](#the-second-entry-point)
  - [The Reporter's Size](#the-reporters-size)
  - [Declared Events In A Microfrontend](#declared-events-in-a-microfrontend)
  - [Reporter Buffer And Hand-Over](#reporter-buffer-and-hand-over)
  - [Silent Without Shell Telemetry](#silent-without-shell-telemetry)
  - [The Shell's Report Context](#the-shells-report-context)
  - [The Report Context Callback](#the-report-context-callback)
  - [The Reporter Stamps Each Record](#the-reporter-stamps-each-record)
  - [What The Reporter Cannot Do](#what-the-reporter-cannot-do)
  - [Dispose Removes Listeners And Timer](#dispose-removes-listeners-and-timer)
  - [The Payload Schema](#the-payload-schema)
  - [The Payload Check](#the-payload-check)
  - [The Protocol Version](#the-protocol-version)
  - [Names A Microfrontend May Report](#names-a-microfrontend-may-report)
  - [The Declared Data Cap](#the-declared-data-cap)
  - [Namespace Ownership](#namespace-ownership)
  - [Declared Attribution](#declared-attribution)
  - [The Microfrontend Mark](#the-microfrontend-mark)
  - [One Entry Never Stops The Rest](#one-entry-never-stops-the-rest)
  - [A Report While The Page Is Hidden](#a-report-while-the-page-is-hidden)
  - [Reports After Destroy](#reports-after-destroy)
  - [A Record Made Before A Denial Ended](#a-record-made-before-a-denial-ended)
  - [Entries Of Another Generation Are Dropped](#entries-of-another-generation-are-dropped)
  - [The Page A Record Was Made On](#the-page-a-record-was-made-on)
  - [A Flow Attempt In A Microfrontend Never Spans Two Users](#a-flow-attempt-in-a-microfrontend-never-spans-two-users)
  - [The Microfrontend Limit](#the-microfrontend-limit)
  - [The Microfrontend Limit Notice](#the-microfrontend-limit-notice)
  - [Development Notices](#development-notices)
  - [Forwarding Through The Runtime](#forwarding-through-the-runtime)
  - [The Page-Close Hand-Over](#the-page-close-hand-over)
  - [The Random Walk Includes Microfrontend Records](#the-random-walk-includes-microfrontend-records)
  - [The Catalog Version Of A Microfrontend](#the-catalog-version-of-a-microfrontend)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-microfrontend-reporting` above carries this feature's identity instead.

### 1.1 Overview

Covers how records made inside a microfrontend reach the shell's connectors. A microfrontend is a part of the application that is built and deployed on its own and loaded by the shell at runtime. A microfrontend holds no client, no connector and no consent. Instead a microfrontend holds a reporter, a small object from the package's second entry point. The reporter batches the microfrontend's records into payloads and hands the payloads to the shell. On the shell's client, the receiver checks each payload, attributes the payload's records and records those records through the client, so enrichment, consent, the collector and connectors apply as for the shell's own records. While consent is unknown, the consent gate holds microfrontend records within a separate limit. When the reporter makes a record, the reporter stamps the record with the shell's generation and page reference, read from the shell's report context. A record meets the consent state and the identity the shell has when the record arrives, with two exceptions. First, the receiver drops a record whose generation is not the shell's current generation, so a record made before a reset or an applied denial never reaches a connector after that reset or denial, with the next user's identity or without one. Second, in a client with application connectors, the receiver drops a record the microfrontend produced while the shell dropped its own records: before the client's start, while consent was denied or before a denial, while consent was unknown with holding off or before such an unknown state, and during a pause of the consent gate. Such a record does not reach a connector after a later grant, start or end of the pause. A grant, a start and a pause begin no generation, so the second rule is needed beside the first.

A few terms used throughout:
- The generation is the number the shell's consent gate keeps, as the consent-gate feature defines it: an integer from 0 that no two clients of one page load share. A client takes its first generation when the client is created. A reset the client applies and a denial that changes the client's effective state to denied each start a new generation, higher than every generation the page's clients took before. So a stamp made under one client never matches the generation of another client, also when the shell replaces its client while a microfrontend stays mounted.
- The page reference is the record identifier of the shell's current page view, which the navigation plugin keeps: the last page view record that neither the record path nor the consent gate dropped on arrival (passed at once or put in the pending list), made in the current generation. The page reference is `null` when navigation capture is off, until the plugin records its first page view, which happens at the first history change after start, not at start, and from the moment a reset or an applied denial starts a generation until the next page view; a page view the gate drops, such as one made while consent is denied, does not become the page reference. A record identifier is a string from `crypto.randomUUID()`: 36 characters, lower-case hexadecimal digits in groups of 8, 4, 4, 4 and 12 separated by `-`. The page reference names a record, not an address, so no part of the page's URL is in the page reference.
- The report context is what the shell's client tells a reporter when the reporter makes a record: `reportContext()` returns `{ generation, page }`, the current generation and the page reference.
- The template wiring is code in the templates repository, not in this package. The template wiring creates the reporter in a microfrontend, binds the reporter's send function to a transport, gives the reporter a function that returns the shell client's report context, registers the payload's schema with that transport, and in the shell registers a handler that calls the receiver.
- A stamp is the generation and the page reference the reporter puts on a record when the reporter makes the record, from one call of the report-context function, the function the template wiring gives the reporter to read the shell's report context. A record the reporter cannot stamp is a record for which no report context answered: the function is missing, throws, or returns no generation.
- The protocol version is the payload's major version number. The reporter writes 2, and the receiver supports 2 only. Version 2 is the version whose entries carry `generation`; version 1 is the payload of a reporter whose entries carry no `generation`. An addition to the payload does not change the protocol version.
- A payload is one batch from one reporter. The payload's fields are `protocol_version`, `namespace`, `mfe_entry_id`, `entries` and the optional `catalog_version`; the receiver ignores every other top-level field. `protocol_version` is the protocol version, a positive integer. The namespace is the microfrontend's namespace, one segment as the declared-events feature defines a namespace: 1 to 64 characters, a lower-case letter first, then lower-case letters, digits, `_` or `-`. `mfe_entry_id` is the entry identity: the microfrontend's identifier as registered with the runtime, without a version or an instance number. `entries` holds 1 to 100 entries.
- An entry has the fields `kind`, `name`, `data`, `time_produced`, `generation` and `page`; the receiver ignores every other field of an entry. `kind` is `'package'` for a package-defined record or `'declared'` for a declared event. `data` is optional and is a record of named JSON-like values. `time_produced` is the time the reporter made the entry, in milliseconds since the epoch, read from the page's monotonic clock: `performance.timeOrigin + performance.now()`, rounded to a whole millisecond. `generation` is the generation of the entry's stamp, an integer from 0. `page` is the page reference of the entry's stamp, a string of the record identifier's form, or `null` when the stamp has none. The receiver treats a `page` that is missing, `undefined` or `null` alike, as no page reference. A payload carries no record identifier, no enrichment, and no consent or identity.
- The microfrontend mark is a flag the receiver puts beside each record the receiver accepts. The mark is not a record field. The mark travels with the record through the client and the events manager to the consent gate. Plugins, the collector queue, the dev inspector and connectors never see the mark. An accepted record's generation and page reference travel the same way, beside the record and outside the record's fields.
- The microfrontend limit is the consent gate's limit for marked records: up to 500, first in, first out by arrival at the gate. The shell limit, from the consent-gate feature, holds up to 1000 of the shell's own records.
- A namespace claim is the receiver's note of which entry identity first sent a payload for a namespace.
- A development notice is a console message that only the development build shows, through the dev inspector. A notice shown at most once per key keeps the keys in a list that exists only in the development build and holds at most 100 keys. Past that, no further notice of that kind is shown.

The public names are:
- The second entry point is `@gears-frontx/telemetry/reporter`. The entry point exports `createTelemetryReporter(options)`, which returns a reporter with `record(name, data)`, `flush()` and `dispose()`. The options are `namespace`, `entryId`, `send(payload)`, `acceptsReportsSource`, `reportContext` and the optional `catalogVersion`, the catalog version of the microfrontend's declared events, which `cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version` defines. `namespace` is required also in a reporter with no catalog, whose records are all package-defined: the receiver refuses a payload without a valid namespace.
- `acceptsReportsSource` is a subscribe function. The reporter passes the source a listener and gets back a function that removes the listener. The source calls the listener with each answer, `true` or `false`, and calls the listener at once with the latest answer if the source has one.
- `reportContext` is the report-context function. The reporter calls the function with no argument once for each record the reporter makes, for the record's stamp. A flow tracker the reporter created also reads the report context through the reporter: a call made while an attempt is open reads the report context once to compare the generation, a `start()` reads the report context once more to take the generation, and a call other than `start()` made with no open attempt reads none, so a `start()` while an attempt is open makes two reads before the stamp of its record. The function returns the shell client's report context, `{ generation, page }`. The option's type requires the function. At runtime the reporter treats a missing function, a function that throws and a function that returns no generation as no report context.
- The main entry exports `telemetryReportPayloadSchema`, the payload's JSON Schema as plain data, and the type `TelemetryReportPayload`. The client gains `receiveReport(payload)` and `reportContext()`.
- The report-context callback is `onReportContextChange`, an optional function in the client's configuration. The client calls the callback with the current report context at start and at each change of the report context, so the template wiring can keep a value it shares with microfrontends current. `TelemetryReportContext` is the exported type of the callback's argument.
- A record the receiver accepts carries three fields beside the shell's own: `context_mfe_namespace`, `context_mfe_produced_time` and `context_mfe_attribution`, whose value `'declared'` says that the microfrontend stated the first two fields and nothing verified those two. A declared event the receiver accepts also carries `context_catalog_version` when the event's payload carried a catalog version the receiver kept, declared by the microfrontend like the namespace. The `caused_by_id` of an accepted record, which the navigation plugin sets, is the page reference the record's entry states, or absent when the entry states none.

The client's `acceptsReports()` method and the value the method returns are specified by the connector-delivery feature: one value fixed at construction, true in the state with a connector, in the delivery-suppression mode and in development builds, and false otherwise. This feature reads the value and adds nothing to the method. The client's `reportContext()` is specified here.

The reporter stamps only the generation and the page reference. Every other context field, such as the session, the device, the viewport, the locale and the user, is added by the shell's plugins when the record arrives, as for any record.

Limits, each with its consequence. This feature states these limits and does not remove them:
- Declared, not verified. The DESIGN states this limit for the receiver: "The generation and the page reference are declared by the microfrontend, like the namespace, and are not verified: a payload built by hand can state the current generation. The check keeps an honest reporter's late records from before a reset or a denial away from connectors; it is not a control against a microfrontend that misstates what it declares." A microfrontend that states the current generation on an old record gets that record delivered, under the identity the shell has when the record arrives.
- Records the user allowed are lost. A record still in a reporter's buffer when the shell applies a reset or a denial is dropped on arrival, also when the record was made under a grant.
- The user is the shell's at receipt. The shell stamps the user the shell knows on a microfrontend record when the receiver takes the entry, not when the reporter made the record. A record made while no user was known and handed over after an `identify` carries that user, because an `identify` after anonymous use is no reset and the record's generation is still current. A record made under one user is never passed under another: an `identify` of another user is a reset, so the record's generation is then older and the receiver or the consent gate drops the record.
- A report context that lags behind the shell only makes the receiver drop the record. A missing report context makes the reporter drop the record. Neither case lets a record pass under another user.
- A record a microfrontend makes before the shell's first history change after start, after a reset or an applied denial and before the next page view, or while navigation capture is off, has no page reference, because the navigation plugin records no page view at start and a new generation clears the reference, so the microfrontend's record has no `caused_by_id`. The shell's own records made then have no `caused_by_id` either.
- Versions. A reporter of package version 0.4.0 or 0.5.0 writes `protocol_version` 1 and no `generation`: this receiver refuses that reporter's payloads whole, with the development notice for an unsupported version, so that reporter's records are lost until the microfrontend is rebuilt with this version. A reporter of this version in a shell whose client offers no `reportContext()`, such as a client of package version 0.4.0 or 0.5.0, gets no report context and drops every record. A receiver of package version 0.4.0 or 0.5.0 also checks `protocol_version`, supports 1 only and refuses version 2, so a reporter of this version loses its records in such a shell for that reason as well.

Out of scope, and touched only where a step meets one of these:
- The interaction recorders and error capture. The interaction-error-events feature brings the reporter's dialog, action and error calls, the names of those records in the receiver's fixed list of package-defined names, and the field allowlist for each of those kinds.
- The flow tracker. The flow-events feature brings the reporter's flow tracker, the flow names in the fixed list and the field allowlists of those names. This feature gives that tracker the read of the generation.
- What starts a generation. The consent-gate feature keeps the generation and starts a new generation on every reset, including the reset an `identify` of a different user implies, and every applied denial. This feature carries and checks the generation.
- The naming rule for declared event names, which the declared-events feature owns. The receiver checks neither the letter case nor the order of a declared name, so a badly named event is still delivered.
- The 2 KB cap the consent gate applies again to a microfrontend record after enrichment, which the consent-gate feature owns. This feature caps an entry's data before the record is made.
- The names in the fixed list. The receiver drops a package-defined entry whose name the list does not hold as an unknown name, on its own and not the whole payload.
- The template wiring. Registering the transport and the payload schema, the shell handler that calls the receiver, the accepts-reports signal in the shell's base domains, and making the shell client's report context reachable from a microfrontend all live in the templates repository. This package offers `reportContext()` on the client and requires a report-context function in the reporter.
- Verifying which microfrontend sent a record. The runtime gives a handler no authenticated sender identity, so attribution is declared only.
- Limiting how often a microfrontend sends. Such a limit is not designed: the DESIGN states it as a trust boundary. Payload size is capped, and a flooding microfrontend can push only other microfrontend records out of the consent hold, and can grow the collector queue where the collector is on.
- The list and tab events, which the p3 requirement `cpt-frontx-telemetry-fr-list-tab-events` brings once the package offers those events.

Not applicable to this feature:
- Authentication, authorization and audit: the package sends nothing under an identity of the package, and the runtime gives no sender identity.
- Database and cache access: nothing is stored.
- Rollout and rollback: the surface is additive and unstable.
- Accessibility: the feature has no user interface.

### 1.2 Purpose

Realizes the microfrontend reporting requirements and the sequence `cpt-frontx-telemetry-seq-mfe-report-forwarding`. A microfrontend reports what happens inside the microfrontend, and nothing more, through the shell's one client. The microfrontend's records go to the shell's connectors under the shell's consent and identity, carry the namespace the microfrontend declared, and are not lost when the microfrontend leaves the page. A record made before a reset or an applied denial never reaches a connector after that reset or denial, and a flow attempt inside a microfrontend never carries two users, as [ADR/0004](../../ADR/0004-record-generations.md) decides. In a shell without telemetry, the reporter sends and prints nothing.

This feature sets the generation of a microfrontend record at step `inst-rgen-stamp` of `cpt-frontx-telemetry-algo-consent-gate-record-generation`: for a record that comes with the microfrontend mark, the events manager keeps the generation the receiver passes instead of reading the current generation, and the rest of that algorithm applies unchanged. This feature gives the navigation plugin a microfrontend record's page reference, which the plugin uses in place of the current page view. This feature gives a flow tracker the reporter creates the read of the generation, which steps `inst-tc-reset-ended` and `inst-tc-open` of `cpt-frontx-telemetry-algo-flow-events-tracker-call` call.

This feature attaches the microfrontend limit to the consent-gate feature's hold, `cpt-frontx-telemetry-algo-consent-gate-hold`, before that algorithm's step `inst-hold-check-full`. This feature carries the microfrontend mark through step `inst-hand-toward-connectors` of `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`, step `inst-pass-at-once` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`, and step `inst-rules-hold` of `cpt-frontx-telemetry-algo-consent-gate-apply-rules`. This feature adds the mark to what those steps carry and changes nothing else in those steps. This feature changes the text of step `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass` so that the notice names both limits. This feature reads the consent gate's denied-end time through the gate's internal accessor, as `cpt-frontx-telemetry-algo-consent-gate-denied-end` gives that time, and changes nothing in the gate. This feature calls dispatch's flush-request entry, step `inst-flush-on-request` of `cpt-frontx-telemetry-algo-connector-delivery-page-flush`, and the collector's immediate drain, step `inst-exec-drain` of `cpt-frontx-telemetry-algo-event-collection-forced-drain`.

**Requirements**: `cpt-frontx-telemetry-fr-mfe-reporting`, `cpt-frontx-telemetry-fr-mfe-report-scope`, `cpt-frontx-telemetry-fr-mfe-declared-attribution`, `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal`, `cpt-frontx-telemetry-fr-event-namespace`, `cpt-frontx-telemetry-fr-declared-events`, `cpt-frontx-telemetry-fr-connectors`, `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-identity-consent`, `cpt-frontx-telemetry-fr-flow-events`, `cpt-frontx-telemetry-fr-telemetry-states`, `cpt-frontx-telemetry-fr-dev-visibility`, `cpt-frontx-telemetry-fr-independent-publication`, `cpt-frontx-telemetry-nfr-non-blocking-emission`, `cpt-frontx-telemetry-nfr-unused-cost`, `cpt-frontx-telemetry-nfr-standalone`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`, `cpt-frontx-telemetry-principle-sdk-owned-identity`, `cpt-frontx-telemetry-principle-additive-cross-version`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`, `cpt-frontx-telemetry-constraint-standalone-boundary`, `cpt-frontx-telemetry-constraint-external-record-schema`

**Components**: `cpt-frontx-telemetry-component-mfe-reporter`, `cpt-frontx-telemetry-component-mfe-receiver`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-connector-dispatch`, `cpt-frontx-telemetry-component-dev-inspector`, `cpt-frontx-telemetry-component-flow-tracker`, `cpt-frontx-telemetry-component-builtin-plugins`

**Interfaces**: `cpt-frontx-telemetry-interface-reporter-entry`, `cpt-frontx-telemetry-interface-mfe-report-payload`, `cpt-frontx-telemetry-interface-declared-capture-surface`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-microfrontend` | Records the microfrontend's declared events through a reporter, which hands the events to the shell; the microfrontend has no path to consent or identity |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client; the shell's handler calls the receiver with each payload, and the shell's consent gate and connectors apply to the records |
| `cpt-frontx-telemetry-actor-application-developer` | Writes a microfrontend's catalog and records the microfrontend's events; on the shell side, supplies connectors and consent as the other features specify |
| `cpt-frontx-telemetry-actor-product-analyst` | Reads a microfrontend's records with the records' declared namespace, marked as not verified |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives microfrontend records only through the shell's connectors, under the shell's consent |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADR**: [ADR/0001-declared-capture-connector-delivery.md](../../ADR/0001-declared-capture-connector-delivery.md); [ADR/0004-record-generations.md](../../ADR/0004-record-generations.md), which decides that a record of an older generation is dropped wherever the record is; the root decision record [ADR/0007-action-dispatch-and-chaining.md](../../../../../architecture/ADR/0007-action-dispatch-and-chaining.md), which states that an action handler gets no authenticated sender identity
- **Dependencies**: The consent-gate feature: this feature attaches the microfrontend limit to the consent gate's hold, and the consent gate's release, denial, destroy drop and hold-off rules apply to that limit unchanged. The connector-delivery feature: that feature's record hand-off, gate stage, flush-request entry and the accepts-reports value are used unchanged, with the mark added to what the first two carry. The declared-events feature: the reporter takes the microfrontend's catalog through that feature's catalog-check type and typed-call check, and the receiver's records are enriched by the declared-events feature's contained enrichment. The event-collection feature: the receiver's records are built by the event-collection record path, the forced drain is called after a report handled while the page is hidden, and the navigation plugin sets a microfrontend record's `caused_by_id` from the page reference. The consent-gate feature also gives the generation, read through `cpt-frontx-telemetry-algo-consent-gate-generation`, and the record-generation hand-off, whose stamp step keeps the receiver's generation for a marked record. The flow-events feature: the tracker call reads the generation this feature's reporter gives. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-measure-flow`

### Microfrontend Reports Its Events

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- The shell accepts reports. The microfrontend records declared events. The reporter stamps each record with the shell's generation and page reference when the record is made, and hands the records over as one payload per batch, with protocol version 2: after a short timer, at 100 records, on flush, when the page becomes hidden, or on pagehide.
- The answer is late. The reporter holds up to 100 stamped records, dropping the oldest, and hands the held records over at once when the answer is true.

**Error Scenarios**:
- No report context answers when a record is made, because the report-context function is missing, throws or returns no generation: the reporter drops that record at once, holds nothing for that record, and prints nothing. In a shell without telemetry the reporter drops every record this way.
- The shell applies a reset or a denial after a record was made and before the record is handed over: the receiver drops the record on arrival, as `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report` says.
- The shell does not accept reports: the reporter drops what the reporter holds, sends nothing and prints nothing.
- The microfrontend records a name the microfrontend's catalog does not declare, or data of the wrong shape: the type check fails before the microfrontend is built.
- The send function throws or returns a rejected promise: that batch is lost, nothing reaches the microfrontend, and nothing is printed.
- The accepts-reports source throws when the reporter subscribes: the reporter has no answer. The reporter holds up to 100 records, drops the held records at dispose, and prints nothing.
- A call after dispose: the call is ignored.

**Steps**:
1. [x] - `p1` - Template wiring creates the reporter with `createTelemetryReporter`, giving the namespace, the entry identity, a send callback bound to the wiring's transport, the accepts-reports source, and a report-context callback that returns the shell client's `reportContext()` - `inst-rep-create`
2. [x] - `p1` - System starts the reporter with no answer, subscribes to the source with `cpt-frontx-telemetry-algo-microfrontend-reporting-answer`, and, where `window` exists, adds one listener for the page becoming hidden and one for pagehide; each listener runs `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`. A subscribe call that throws is discarded and leaves the reporter with no answer: the reporter holds up to 100 records, drops the held records at dispose, and prints nothing - `inst-rep-init`
3. [x] - `p1` - Developer writes the microfrontend's catalog and records a declared event through `record(name, data)`. The type checker applies `cpt-frontx-telemetry-algo-declared-events-catalog-rules` with the reporter's namespace, and `cpt-frontx-telemetry-algo-declared-events-typed-call-check` to the call - `inst-rep-record-call`
4. [x] - `p1` - **IF** the catalog, the namespace or the call breaks a rule, **RETURN** a type error before the microfrontend is built - `inst-rep-type-error`
5. [x] - `p1` - At runtime, system runs `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record` - `inst-rep-run-record`
6. [x] - `p1` - System hands buffered records over by `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` on each trigger that algorithm names; the template's transport carries each payload to the shell's handler, which calls `receiveReport` - `inst-rep-hand-over`
7. [x] - `p1` - **RETURN** nothing to the caller: no value, no promise and no thrown error - `inst-rep-return`

### Shell Receives A Report

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Actor**: `cpt-frontx-telemetry-actor-shell`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- The handler calls `receiveReport` with a payload. Each declared event that passes the checks is recorded through the client with a shell-assigned identifier and trigger time, the declared namespace and the reported time, and with the generation and the page reference its entry states beside the record. The record then reaches the connectors, or the collector in a client without connectors, as the shell's own records do, with `caused_by_id` set to the page the record was made on.
- While consent is unknown, the gate holds the microfrontend's records within the microfrontend limit and releases these records with the shell's held records on a grant, in arrival order.

**Error Scenarios**:
- The payload states a protocol version other than 2, such as 1, the version of a reporter whose entries carry no `generation`: the whole payload is refused, with a development notice. A payload with no protocol version, or one that is not a positive integer, is refused as malformed.
- The payload fails the payload check, claims the shell's namespace, or comes from a second entry identity for a taken namespace: the whole payload is dropped, and nothing reaches the handler.
- An entry's generation is not the shell's current generation, because the shell applied a reset or a denial after the record was made, because the shell replaced its client after the record was made, or because the value is malformed: that entry is dropped before the entry uses any allowance, the rest of the payload goes on, and the shipped logger reports the count once for the payload. The entry is never passed with the next user's identity, and never without one.
- An entry states a page reference that is not of the record identifier's form: that entry is dropped and logged, and the rest of the payload goes on.
- One entry fails the entry's checks or its enrichment: that entry is dropped, and the rest of the payload goes on.
- In a client with application connectors, an entry was produced while the shell dropped its own records, as `cpt-frontx-telemetry-algo-consent-gate-denied-end` decides from the entry's production time: that entry is dropped, the rest of the payload goes on, and the shipped logger reports the count once for the payload.
- The client is destroyed: the payload is dropped silently.
- No `window` present: the payload is dropped silently, before any check, and no namespace claim is made.
- The client has not started: each accepted record goes through the record hand-off as the shell's own records do before start, so the record is queued for the collector where the collector is on and reaches no connector. The namespace claim is still made.

**Steps**:
1. [x] - `p1` - Shell creates the client with the shell's namespace and connectors, and sets the accepts-reports signal from `acceptsReports()`, as the connector-delivery feature specifies - `inst-rcv-create-client`
   1. [x] - `p1` - Shell's client offers `reportContext()`, which runs `cpt-frontx-telemetry-algo-microfrontend-reporting-report-context`; the template wiring gives each microfrontend's reporter a callback that returns that report context - `inst-rcv-report-context`
2. [x] - `p1` - Shell starts the client. At step `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass`, with unknown and holding on, the development notice names both limits: up to 1000 of the shell's own records and up to 500 microfrontend records. The notice's other cases are unchanged - `inst-rcv-start-notice`
3. [x] - `p1` - Template wiring registers `telemetryReportPayloadSchema` with the wiring's transport and a handler that calls `receiveReport(payload)` - `inst-rcv-register`
4. [x] - `p1` - **IF** `window` is undefined when the handler calls `receiveReport`, **RETURN** nothing before the receipt runs, so the payload is not checked and no namespace claim is made - `inst-rcv-no-window`
5. [x] - `p1` - Handler calls `receiveReport(payload)`; system runs `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt` - `inst-rcv-call`
6. [x] - `p1` - Consent gate and connector dispatch handle each accepted record as the consent-gate and connector-delivery features specify, with the microfrontend limit of `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit` while consent is unknown - `inst-rcv-deliver`
7. [x] - `p1` - **RETURN** nothing to the handler; `receiveReport` never throws - `inst-rcv-return`

### Microfrontend Leaves The Page

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- The runtime unmounts the microfrontend. Inside unmount, the wiring calls `flush()` and then `dispose()`, and the records still pending reach the shell before unmount returns.
- The page becomes hidden or closes. The reporter hands over synchronously in the reporter's listener, and the shell follows that payload with another connector flush and an immediate collector drain.

**Error Scenarios**:
- Unmount happens before the shell's answer arrives: what the reporter holds is dropped at dispose, as `cpt-frontx-telemetry-component-mfe-reporter` states. At most 100 records are lost this way. This happens in two cases only: a microfrontend unmounts before the shell sets the accepts-reports signal, which the shell's base domains carry from the start, or the source threw when the reporter subscribed.
- The browser ends the page before a request leaves: the page-close hand-over is best effort.

**Steps**:
1. [x] - `p1` - Runtime calls the microfrontend's unmount; inside unmount, the wiring calls `flush()`, which runs `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` synchronously - `inst-lv-flush`
2. [x] - `p1` - Wiring then calls `dispose()`, which runs `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose` - `inst-lv-dispose`
3. [x] - `p1` - **IF** the page becomes hidden or closes while the microfrontend is mounted, the reporter's listener runs `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` synchronously inside the event, and the receipt asks for another flush and an immediate drain, as `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt` says - `inst-lv-page-close`
4. [x] - `p1` - **RETURN** nothing - `inst-lv-return`

## 3. Processes / Business Logic (CDSL)

### Reporter Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`

**Input**: A declared name and the data given with that name, already accepted by the type check, and the reporter's state

**Output**: One stamped entry added to the buffer, dropped, or handed over with the buffer; nothing returned

**Steps**:
1. [x] - `p1` - **IF** the reporter is disposed, **RETURN** nothing; the call is ignored - `inst-rr-check-disposed`
2. [x] - `p1` - **TRY** the steps below - `inst-rr-try`
   1. [x] - `p1` - **IF** the reporter is silent, because the last answer was false, **RETURN** nothing; the record is dropped at once - `inst-rr-check-silent`
   2. [x] - `p1` - Stamp the record, using `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp`. **IF** that algorithm gives no stamp, **RETURN** nothing: the record is dropped at once and never buffered, whether the reporter has an answer or not, and nothing is sent or printed - `inst-rr-stamp`
   3. [x] - `p1` - Make an entry with `kind` `'declared'`, the name, the data, `time_produced` set to the current time on the page's monotonic clock, and `generation` and `page` set to the stamp's generation and page reference - `inst-rr-make-entry`
   4. [x] - `p1` - **IF** the buffer already holds 100 entries, which can happen only while there is no answer, drop the oldest entry - `inst-rr-evict-oldest`
   5. [x] - `p1` - Add the entry at the end of the buffer, so entries stay in the order made - `inst-rr-add`
   6. [x] - `p1` - **IF** the reporter is sending - `inst-rr-check-sending`
      1. [x] - `p1` - **IF** the buffer holds 100 entries after the add, hand over at once, using `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` - `inst-rr-full-hand-over`
      2. [x] - `p1` - **ELSE IF** no timer is running, start a timer of one second that runs the hand-over. Later records do not restart the timer, so no entry waits longer than one second - `inst-rr-start-timer`
3. [x] - `p1` - **CATCH** any failure: discard the failure; nothing is printed and nothing reaches the caller - `inst-rr-catch`
4. [x] - `p1` - **RETURN** nothing - `inst-rr-return`

### Reporter Hand-Over

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`

**Input**: One trigger: the timer, a full buffer, a call to `flush()`, the page becoming hidden, pagehide, or a true answer

**Output**: At most one payload passed to the send function, synchronously; an empty buffer when one was passed

**Steps**:
1. [x] - `p1` - **IF** the reporter is disposed or is not sending, **RETURN** nothing. With no answer yet, the buffer stays unchanged - `inst-ho-check-sending`
2. [x] - `p1` - **IF** the trigger is a visibility change and the page is not hidden, **RETURN** nothing - `inst-ho-check-hidden`
3. [x] - `p1` - Stop the timer if the timer is running - `inst-ho-stop-timer`
4. [x] - `p1` - **IF** the buffer is empty, **RETURN** nothing - `inst-ho-check-empty`
5. [x] - `p1` - Take every entry out of the buffer, clear the buffer, then build one payload: `protocol_version` 2, `namespace`, `mfe_entry_id` and `entries` in the order made. Each entry keeps the stamp the entry got when made; the hand-over reads no report context. The buffer never holds more than 100 entries, so one payload carries every entry - `inst-ho-build`
6. [x] - `p1` - **TRY** call the send callback with the payload, synchronously, so a hand-over inside unmount or inside a page event happens before that unmount or event returns. **IF** the callback returns a promise, attach a rejection handler that discards the rejection, and do not wait for the promise - `inst-ho-send`
7. [x] - `p1` - **CATCH** a thrown value: discard the value; the batch is lost and nothing is printed - `inst-ho-catch`
8. [x] - `p1` - **RETURN** nothing - `inst-ho-return`

### Accepts-Reports Answer

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-answer`

**Input**: One answer from the accepts-reports source

**Output**: The reporter's state set from the answer; held entries handed over or dropped

**Steps**:
1. [x] - `p1` - **IF** the reporter is disposed, **RETURN** nothing - `inst-ans-check-disposed`
2. [x] - `p1` - **IF** the answer is `true` - `inst-ans-check-true`
   1. [x] - `p1` - Set the state to sending, using `cpt-frontx-telemetry-state-microfrontend-reporting-reporter` - `inst-ans-set-sending`
   2. [x] - `p1` - Hand over what the buffer holds at once, using `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` - `inst-ans-release`
3. [x] - `p1` - **ELSE IF** the answer is `false` - `inst-ans-check-false`
   1. [x] - `p1` - Set the state to silent, drop every entry in the buffer and stop the timer. Nothing is sent and nothing is printed - `inst-ans-drop`
4. [x] - `p1` - **ELSE** the value is neither: ignore the value, and keep the state - `inst-ans-ignore`
5. [x] - `p1` - **RETURN** nothing - `inst-ans-return`

### Reporter Dispose

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose`

**Input**: A call to `dispose()`, which the wiring makes inside unmount after `flush()`

**Output**: A reporter with no listener, no timer and no subscription, which ignores later calls

**Steps**:
1. [x] - `p1` - **IF** the reporter is already disposed, **RETURN** nothing - `inst-dsp-check-disposed`
2. [x] - `p1` - Set the state to disposed first, so later `record`, `flush` and `dispose` calls and later answers are ignored, even if a step below fails - `inst-dsp-set-disposed`
3. [x] - `p1` - **TRY** the steps below - `inst-dsp-try`
   1. [x] - `p1` - Remove the listener for the page becoming hidden and the pagehide listener - `inst-dsp-remove-listeners`
   2. [x] - `p1` - Stop the timer, and remove the listener from the accepts-reports source if the subscribe call returned a remove callback - `inst-dsp-stop`
   3. [x] - `p1` - Drop whatever the buffer still holds. After `flush()` while sending, the buffer is already empty. With no answer yet, the records are dropped, as `cpt-frontx-telemetry-component-mfe-reporter` states. This happens only when the microfrontend unmounts before the shell sets the accepts-reports signal, or when the source threw at subscribe - `inst-dsp-drop`
4. [x] - `p1` - **CATCH** any failure: discard the failure; nothing is printed - `inst-dsp-catch`
5. [x] - `p1` - **RETURN** nothing - `inst-dsp-return`

### Reporter Stamp

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp`

The reporter runs this once for each record the reporter makes, at step `inst-rr-stamp` of `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`, and once for each read made by a flow tracker the reporter created, through `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation`. Each run calls the report-context function again, so a record made after the shell started a new generation or recorded a new page view carries the new values. The stamp algorithm checks only that a generation was given; the receiver checks the values.

**Input**: The report-context function the reporter was created with

**Output**: A stamp, the generation and the page reference as the report-context function gave them, or no stamp

**Steps**:
1. [x] - `p1` - **TRY** the steps below - `inst-st-try`
   1. [x] - `p1` - **IF** the reporter has no report-context callback, because the option is missing or is not callable, **RETURN** no stamp - `inst-st-check-function`
   2. [x] - `p1` - Call the report-context callback once, with no argument - `inst-st-call`
   3. [x] - `p1` - **IF** the `generation` read from the result is not a number, or the read throws because the result is `undefined` or `null`, **RETURN** no stamp: no report context answered. A result that is not an object has no numeric `generation` unless a prototype was altered, which the reporter does not guard against - `inst-st-check-generation`
   4. [x] - `p1` - **RETURN** a stamp: the result's `generation` and its `page`, each as given - `inst-st-return`
2. [x] - `p1` - **CATCH** a thrown value: discard the value, print nothing, and **RETURN** no stamp - `inst-st-catch`

### Tracker Generation

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation`

The reporter gives this read to every flow tracker the reporter creates, at step `inst-rk-generation` of `cpt-frontx-telemetry-algo-flow-events-reporter-tracker`. The tracker calls the read at `start()`, at step `inst-tc-open` of `cpt-frontx-telemetry-algo-flow-events-tracker-call`, and on every later call, at step `inst-tc-reset-ended`, before the call takes a number. When the value differs from the value the attempt took at `start()`, that step ends the attempt with no record, and every call but `start()` is refused until the next `start()`. A reset and an applied denial in the shell each change the generation the report context gives, so one attempt identity never carries two users inside a microfrontend.

**Input**: A read from a flow tracker the reporter created

**Output**: The generation of the shell's report context, or none

**Steps**:
1. [x] - `p1` - Run `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp` - `inst-tg-stamp`
2. [x] - `p1` - **IF** the stamp algorithm gives a stamp, **RETURN** the stamp's generation - `inst-tg-return-generation`
3. [x] - `p1` - **ELSE RETURN** none. None counts as a separate value. An attempt that started with none stays open while the read gives none, and each record the attempt makes is dropped at step `inst-rr-stamp`; the attempt ends at the first call whose read gives a generation. An attempt that started with a generation ends at the first call whose read gives none or another generation - `inst-tg-return-none`

### Report Context

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-report-context`

The shell's client runs this on each `reportContext()` call. The template wiring gives each reporter a function that calls `reportContext()`. This feature gives `reportContext()` no rule for the client's lifecycle, for a locked or paused gate or for a missing `window`: `reportContext()` returns the two values as they stand.

**Input**: A call to `reportContext()`

**Output**: `{ generation, page }`

**Steps**:
1. [x] - `p1` - Read the current generation, using `cpt-frontx-telemetry-algo-consent-gate-generation` - `inst-ctx-generation`
2. [x] - `p1` - **IF** navigation capture is on, read the record identifier of the current page view that the navigation plugin keeps, through the client's internal path, which no public method and no other plugin can reach: the last page view record neither the record path nor the consent gate dropped on arrival, if that record was made in the current generation; the page reference is `null` while the plugin has recorded no such page view, and after a reset or an applied denial until the next page view - `inst-ctx-page`
3. [x] - `p1` - **ELSE** the page reference is `null` - `inst-ctx-no-navigation`
4. [x] - `p1` - **RETURN** `{ generation, page }` - `inst-ctx-return`

### Report Context Change

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-context-change`

The shell's client runs the first six steps at the points where the report context can differ from the value the client last gave the application, and the remaining steps each time one of those points tells the application. The generation differs after a reset the client applies and after a denial that changes the effective state to denied. The page reference differs after a page view and after each generation change that follows a page view. A client whose `acceptsReports()` is `false` runs this algorithm as any other client does, because `reportContext()` answers in that client too.

**Input**: The application's `onReportContextChange`, and the report context the client last gave that callback, or nothing before the first call

**Output**: The callback called with the current report context when that value differs from the last one given, or nothing

**Steps**:
1. [x] - `p1` - Make the first call as the last step of `start()`, once the plugins are set up, the session is refreshed and the start hooks have run, with the value at that moment. So a record a microfrontend makes and flushes inside the first call is enriched with the session, the device and the application, and follows the session-start event. A change made by an earlier step of `start()` is part of that value. The first call is also made when a plugin's set-up or a start hook throws, and when the consent start pass throws, before the error reaches the caller of `start()`, and in a production build without a connector or a collector, whose `start()` captures nothing. Nothing is told before the first call - `inst-cx-first`
2. [x] - `p1` - Tell a change that an application call to `identify`, `setConsent` or `resetIdentity` caused, before that call returns - `inst-cx-own-call`
3. [x] - `p1` - Tell the page reference of a page view once the navigation plugin has kept that page view, before the history call or the event that caused the page view ends - `inst-cx-page-view`
4. [x] - `p1` - Tell what a consent check applied at the end of the check's steps, before `cpt-frontx-telemetry-algo-consent-source-identity-cleared` runs for that check, also when a step of the check threw. A reset and a denial applied by one check are told in one call with the final value - `inst-cx-check`
5. [x] - `p1` - Tell what the steps after the lock of a consent write applied at the end of those steps, in the same way as for a check - `inst-cx-write`
6. [x] - `p1` - **IF** a consent gate operation is running at one of the points above, as in a call from a connector handler, wait until that operation, a consent check or a page-hide pass with its flush request a handler asked for, and the gate's queue have ended. A consent check and the steps of a consent write are one gate operation each, so what one of them applied is told after connectors were told. An `onIdentityCleared` call that waits runs after this callback has returned, also when this callback starts a gate operation - `inst-cx-wait-gate`
7. [x] - `p1` - **IF** the application supplied no `onReportContextChange`, the first call is not due yet, or a call of the callback is still running, **RETURN** nothing. A change made while the callback runs is told by the running loop of step `inst-cx-call` - `inst-cx-check-told`
8. [x] - `p1` - **IF** `window` is undefined or the client is destroyed, **RETURN** nothing - `inst-cx-check-client`
9. [x] - `p1` - Read the report context, using `cpt-frontx-telemetry-algo-microfrontend-reporting-report-context`. **IF** both the generation and the page reference equal the last values given, **RETURN** nothing - `inst-cx-compare`
10. [x] - `p1` - **IF** this run has already called the callback 100 times, the limit of the consent gate's queue, show one development notice per client and **RETURN** nothing. The value left untold is compared again at the next point - `inst-cx-limit`
11. [x] - `p1` - **TRY** keep the value as the last one given and call `onReportContextChange` with that value, outside every gate operation, then go back to step `inst-cx-check-client`. A call the callback makes on the client is an ordinary call and runs at once; the change that call causes is told after the callback has returned. A promise the callback returns is not awaited - `inst-cx-call`
12. [x] - `p1` - **CATCH** a throw, or a rejection of a promise the callback returned: log the error and, in the development build, show one development notice that the `onReportContextChange` callback threw, with the error. The client goes on - `inst-cx-notice`

### Payload Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`

**Input**: The value the handler passed to `receiveReport`

**Output**: The payload accepted so that the payload's entries are checked, or refused as a whole

**Steps**:
1. [x] - `p1` - **IF** the value is not a plain object, refuse the value - `inst-pc-check-object`
2. [x] - `p1` - **IF** the value is a plain object and the value's `protocol_version` is missing or is not a positive safe integer, such as `0`, `-1`, `1.5`, `null` or the string `'1'`, refuse the payload as malformed: report the refusal through the shipped logger, without the value, and **RETURN** refused. No other field is read - `inst-pc-check-version`
3. [x] - `p1` - **ELSE IF** the value is a plain object and the value's `protocol_version` is not 2, the one version this receiver supports - `inst-pc-check-supported`
   1. [x] - `p1` - Raise a development notice that names the version and says the shell supports version 2, at most once for each version, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-pc-version-notice`
   2. [x] - `p1` - Report the refusal through the shipped logger, and **RETURN** refused. No other field is read, so a payload of another major version is never misread - `inst-pc-refuse-version`
4. [x] - `p1` - **IF** `namespace` is not a string of 1 to 64 characters that starts with a lower-case letter and holds only lower-case letters, digits, `_` and `-`, or is reserved (`frontx`, `page_view`, `session_start`, or starting with `autocapture_`), refuse the payload - `inst-pc-check-namespace`
   1. [x] - `p1` - **IF** the namespace is a string longer than 64 characters, raise a development notice that names the namespace, at most once for each namespace, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-pc-long-namespace-notice`
5. [x] - `p1` - **IF** `mfe_entry_id` is not a non-empty string of at most 256 characters, refuse the payload - `inst-pc-check-entry-id`
   1. [x] - `p1` - **IF** the entry identity is a string longer than 256 characters, raise a development notice that names the namespace, at most once for each entry identity, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-pc-long-entry-id-notice`
6. [x] - `p1` - **IF** `entries` is not an array of 1 to 100 items, refuse the payload. The number of items is read once, here, and the receipt goes through that many entries - `inst-pc-check-entries`
7. [x] - `p1` - Ignore every other field of the payload, so a payload from a newer reporter passes - `inst-pc-ignore-unknown`
8. [x] - `p1` - **IF** the payload was refused, report the refusal through the shipped logger, which prints only when verbose logging is on, and **RETURN** refused - `inst-pc-refuse`
9. [x] - `p1` - **RETURN** accepted - `inst-pc-return`

### Namespace Claim

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`

**Input**: An accepted payload's namespace and entry identity, the shell's namespace option, and the claims made so far on this client

**Output**: The payload allowed, or refused as a whole

**Steps**:
1. [x] - `p1` - **IF** the namespace equals the shell's namespace option - `inst-nc-check-shell`
   1. [x] - `p1` - Raise a development notice that a microfrontend payload claimed the shell's namespace, at most once for each pair of namespace and entry identity - `inst-nc-shell-notice`
   2. [x] - `p1` - **RETURN** refused; the namespace is not claimed - `inst-nc-refuse-shell`
2. [x] - `p1` - **IF** the namespace has no claim yet and the client already holds 64 claims - `inst-nc-check-claim-limit`
   1. [x] - `p1` - Raise a development notice that the client's limit of 64 claimed namespaces is reached, naming the namespace and the entry refused, at most once for each pair of namespace and entry identity - `inst-nc-limit-notice`
   2. [x] - `p1` - **RETURN** refused; the namespace is not claimed - `inst-nc-refuse-limit`
3. [x] - `p1` - **IF** the namespace has no claim yet, record a claim for this entry identity and **RETURN** allowed. A claim lasts for the client's life - `inst-nc-first-claim`
4. [x] - `p1` - **IF** the claim holds this same entry identity, **RETURN** allowed; a remount sends the same identity - `inst-nc-same-entry`
5. [x] - `p1` - **ELSE** the claim holds a different entry identity - `inst-nc-taken`
   1. [x] - `p1` - Raise a development notice that names the namespace, the entry that holds the namespace and the entry refused, at most once for each pair of namespace and refused entry identity - `inst-nc-taken-notice`
   2. [x] - `p1` - **RETURN** refused - `inst-nc-refuse-taken`

### Entry Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Input**: One entry from an allowed payload, and the payload's namespace

**Output**: The entry's kind, name, data, production time, generation and page reference accepted, or the entry dropped on its own

**Steps**:
1. [x] - `p1` - **IF** the entry is not a plain object, `name` is not a string, `time_produced` is not a finite number, or `data` is present and is not a plain object, drop the entry - `inst-ec-check-shape`
2. [x] - `p1` - Ignore every other field of the entry - `inst-ec-ignore-unknown`
3. [x] - `p1` - **IF** `kind` is `'package'` - `inst-ec-check-package`
   1. [x] - `p1` - **IF** the name is not in the fixed list of package-defined names, drop the entry. The interaction-error-events feature adds the dialog, action and error names, and the rebuild of each of those kinds from the kind's field allowlist after this step; the flow-events feature adds the flow names and the rebuild of the entries with those names - `inst-ec-drop-unknown-package`
4. [x] - `p1` - **ELSE IF** `kind` is `'declared'` - `inst-ec-check-declared`
   1. [x] - `p1` - **IF** the name's first segment is `frontx`, drop the entry - `inst-ec-drop-frontx`
   2. [x] - `p1` - **IF** the name is `page_view` or `session_start`, or starts with `autocapture_`, drop the entry - `inst-ec-drop-shipped-name`
   3. [x] - `p1` - **IF** the name does not start with the payload's namespace followed by a dot and at least one more character, drop the entry - `inst-ec-drop-outside-namespace`
   4. [x] - `p1` - **IF** the name is longer than 128 characters, drop the entry - `inst-ec-drop-long-name`
      1. [x] - `p1` - Raise a development notice that names the namespace and the event name, at most once for each event name, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-ec-long-name-notice`
   5. [x] - `p1` - For every entry that passed the kind checks, whatever its kind: **IF** data is present, make the data's JSON-like copy by the copy rules of step `inst-deep-copy` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`, which the consent gate uses for records, so no `toJSON` method is called. The copy stops after 2048 visited values; an entry whose data has more values is dropped as over the data cap, as in the next step. **IF** the copy fails for any other reason, drop the entry. Otherwise use the copy as the record's data, serialize it as JSON and measure the JSON in UTF-8 bytes. Absent data measures 0 bytes - `inst-ec-measure`
   6. [x] - `p1` - For every entry that passed the kind checks, whatever its kind: **IF** the data is larger than 2048 bytes, or the copy stopped at the copy's value budget, drop the entry, and raise a development notice that names the namespace and the event name, at most once for each event name - `inst-ec-drop-oversize`
5. [x] - `p1` - **ELSE** the kind is unknown: drop the entry - `inst-ec-drop-unknown-kind`
6. [x] - `p1` - **IF** the entry was not dropped and its `page` is present, that is neither missing, `undefined` nor `null`, and is not a string of the record identifier's form, 36 characters of lower-case hexadecimal digits in groups of 8, 4, 4, 4 and 12 separated by `-`, drop the entry. This check drops a number, an empty string, a longer string, an upper-case identifier and a path alike; the log line names the field and not its value - `inst-ec-check-page`
7. [x] - `p1` - **RETURN** the accepted kind, name, data, production time, generation and page reference, each read once from the entry, with the generation as given, whatever its value, for the receipt to check; a dropped entry is reported through the shipped logger only - `inst-ec-return`

### Report Receipt

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Input**: A call to `receiveReport(payload)` on the shell's client

**Output**: Each accepted entry recorded through the client with the microfrontend mark, the entry's generation and the entry's page reference beside the record; nothing returned

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed, **RETURN** nothing at once; the payload is dropped silently - `inst-rc-check-destroyed`
2. [x] - `p1` - **TRY** the steps below - `inst-rc-try`
   1. [x] - `p1` - Check the payload, using `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`. **IF** the payload is refused, **RETURN** nothing - `inst-rc-check-payload`
   2. [x] - `p1` - Check the namespace claim, using `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`. **IF** the claim is refused, **RETURN** nothing - `inst-rc-check-claim`
   3. [x] - `p1` - **FOR EACH** entry, in payload order, each on its own, so a payload whose entries carry different generations keeps the entries of the current generation - `inst-rc-each-entry`
      1. [x] - `p1` - **IF** the client was destroyed during this loop, stop - `inst-rc-stop-destroyed`
      2. [x] - `p1` - **TRY** check the entry, using `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`, and record an accepted one that the steps below do not drop, using `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record` - `inst-rc-record-entry`
         1. [x] - `p1` - **IF** the client has application connectors, and the consent gate, asked through the gate's internal accessor for each entry, answers that the accepted entry's production time is at or before the denied-end time or within a pause period, as `cpt-frontx-telemetry-algo-consent-gate-denied-end` decides, drop the entry and count the drop. An entry produced while consent was unknown with holding on is not dropped here for that state: the consent gate holds or passes the entry by the state at arrival. This runs for declared and package-defined entries alike and before anything else is done with the entry, so a dropped error entry uses no microfrontend allowance. A collector-only client skips this step - `inst-rc-drop-denied-period`
         2. [x] - `p1` - **IF** the accepted entry's generation is not the client's current generation, read for each entry using `cpt-frontx-telemetry-algo-consent-gate-generation`, drop the entry and count it. Every value other than the current generation drops the entry: a missing value, a value that is not a number, a fraction, a negative number, an older generation and a larger one alike. The receiver trusts the value as declared and checks only that the value equals the current generation. This step runs for declared and package-defined entries alike, in every client, a collector-only one included, and before the entry uses any allowance or reaches the consent gate. An entry dropped here is never recorded, so the entry is never passed with the next user's identity and never without one. Because the generation is read for each entry, a reset or a denial that a connector handler applies while the payload is handled drops the entries that follow - `inst-rc-drop-generation`
      3. [x] - `p1` - **CATCH** a failure for that entry: report the failure through the shipped logger and go on to the next entry - `inst-rc-catch-entry`
   4. [x] - `p1` - **IF** step `inst-rc-drop-generation` dropped at least one entry of the payload, report the count once through the shipped logger, which prints only when verbose logging is on, as a count of entries not of the current generation. The report holds no part of an entry, and raises no development notice - `inst-rc-log-generation`
   5. [x] - `p1` - **IF** step `inst-rc-drop-denied-period` dropped at least one entry of the payload, report the count once through the shipped logger, which prints only when verbose logging is on. The report holds no part of an entry - `inst-rc-log-denied-period`
   6. [x] - `p1` - **IF** at least one entry was recorded, the client is not destroyed, and the page is hidden - `inst-rc-check-hidden`
      1. [x] - `p1` - Ask connector dispatch for another flush, through dispatch's flush-request entry, step `inst-flush-on-request` of `cpt-frontx-telemetry-algo-connector-delivery-page-flush` - `inst-rc-request-flush`
      2. [x] - `p1` - Ask the events manager for an immediate collector drain, as step `inst-exec-drain` of `cpt-frontx-telemetry-algo-event-collection-forced-drain` runs; with the collector off, the collector's queue is empty and nothing is posted - `inst-rc-request-drain`
3. [x] - `p1` - **CATCH** any other failure: report the failure through the shipped logger; nothing reaches the handler - `inst-rc-catch`
4. [x] - `p1` - **RETURN** nothing - `inst-rc-return`

### Marked Record Path

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

The client's internal record path for the receiver. No public client method offers this path, so nothing outside the receiver can set or clear the mark, the generation or the page reference the path carries.

**Input**: An accepted entry's name, data, production time, generation and page reference, and the payload's namespace

**Output**: One record built, enriched and handed on as any record from a surface this design adds, with the mark, the generation and the page reference beside the record until the consent gate

**Steps**:
1. [x] - `p1` - Build the record call from the name, the data, `context_mfe_namespace` set to the payload's namespace, `context_mfe_produced_time` set to the entry's production time, and `context_mfe_attribution` set to `'declared'`, for every accepted entry. Nothing else from the entry or the payload reaches the record at this step; `cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version` adds a declared entry's catalog version right after this step - `inst-mr-build-call`
2. [x] - `p1` - Pass the call, the mark, the entry's generation and the entry's page reference to the events manager as a call from a surface this design adds. The generation and the page reference stay beside the record and never become record fields. The record path assigns the record identifier and the trigger time after these fields, as steps `inst-normalize-params` to `inst-apply-identity-last` of `cpt-frontx-telemetry-algo-event-collection-record-build` say, so the reported time never replaces the trigger time - `inst-mr-pass`
3. [x] - `p1` - Run `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`. Enrichment is contained, using `cpt-frontx-telemetry-algo-declared-events-contained-enrichment`. The collector queue and the dev inspector receive the record without the mark - `inst-mr-handoff`
4. [x] - `p1` - At step `inst-rgen-stamp` of `cpt-frontx-telemetry-algo-consent-gate-record-generation`, the events manager keeps the generation passed with the call beside the record, in place of reading the current generation. The other steps of that algorithm apply unchanged, so the consent gate drops the record on arrival when a reset or a denial started a new generation after the receiver checked the entry - `inst-mr-generation`
5. [x] - `p1` - During enrichment, the navigation plugin reads the page reference passed with the call, through the client's internal path, and sets `caused_by_id` from that page reference in place of the current page view: to the page reference when the entry states one, and to nothing when the entry states none. No other plugin can read the page reference passed with the call, and the plugin hook contract does not change. Every other context field is added by the shell's plugins as for any record - `inst-mr-page`
6. [x] - `p1` - At step `inst-hand-toward-connectors` of that hand-off, pass the mark with the record to the gate's stage. That stage's step `inst-pass-at-once` passes the mark to `cpt-frontx-telemetry-algo-consent-gate-apply-rules` - `inst-mr-carry-mark`
7. [x] - `p1` - The consent rules treat the record as any record: the rules drop the record, pass the record's frozen copy to dispatch without the mark, or at step `inst-rules-hold` hold the copy with the mark, using `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit` - `inst-mr-rules`
8. [x] - `p1` - **RETURN** whether the record was made and neither the record path nor the consent rules dropped the record, so the receipt counts only such a record as recorded - `inst-mr-return`

### Microfrontend Limit

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`

This algorithm attaches to `cpt-frontx-telemetry-algo-consent-gate-hold` and runs at the start of that algorithm, before step `inst-hold-check-full`. A copy without the mark skips this algorithm and goes on to that step, which counts only the shell's own records against the shell limit. Records the shell's own listeners make from a microfrontend's activity, for example through autocapture, carry no mark and count against the shell limit. The consent-gate feature's other rules apply to both limits as they are. A grant releases every held record, from both limits, in the order the records arrived at the gate (steps `inst-chg-snapshot` and `inst-chg-each-held`). A denial drops all held records (`inst-chg-new-generation`). The destroy drop empties both (`inst-dd-drop-all`). With `holdWhileUnknown` off, step `inst-rules-check-drop` drops a marked record before it reaches the hold. Within the gate, a microfrontend record's reported time never orders, drops or releases anything. The receiver reads the reported time once, before the record reaches the gate, at step `inst-rc-drop-denied-period` of `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`.

**Input**: One frozen copy to hold, with the microfrontend mark and the generation the record carries

**Output**: The copy at the end of the hold; at most 500 marked records held, the oldest marked record evicted first; no held shell record touched

**Steps**:
1. [x] - `p1` - **IF** the microfrontend limit is full, with 500 marked records already held - `inst-ml-check-full`
   1. [x] - `p1` - Drop the oldest held marked record. Held shell records stay in place - `inst-ml-evict-oldest`
   2. [x] - `p1` - **IF** the build is the development build and the notice state of `cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice` allows the notice - `inst-ml-check-notice`
      1. [x] - `p1` - Show one development notice that the consent hold's microfrontend limit of 500 records is full and the oldest microfrontend records are being dropped - `inst-ml-notice`
2. [x] - `p1` - Add the copy at the end of the hold, keeping one arrival order across both limits, with its mark kept inside the gate so the limit can count the copy, and with the generation the record carries kept beside it, as `cpt-frontx-telemetry-algo-consent-gate-record-generation` defines - `inst-ml-add`
3. [x] - `p1` - **RETURN** nothing; the hold algorithm's shell steps are skipped for this copy, and the production build shows no notice - `inst-ml-return`

### Catalog Version Of A Payload

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version`

The catalog version is one string for every event the microfrontend declares in one build, which the declared-events feature defines for the shell. The reporter does not check the catalog version, as the reporter checks no other value; the receiver does. The receiver checks only that the catalog version is a string, and the string's length: a string of at most 32 characters is stamped as given, an empty string and control characters included, and the microfrontend and its backend agree on the value's form. The catalog version is declared by the microfrontend, like the namespace, and is not verified. The reporter's part runs at step `inst-ho-build` of `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`. The receiver's part runs once per payload after step `inst-pc-ignore-unknown` of `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`, and for each accepted declared entry right after step `inst-mr-build-call` of `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`. A payload with no catalog version is valid, and the payload's records carry no catalog version. An older receiver ignores the field as an unknown field.

**Input**: The reporter's `catalogVersion` option; on the shell, a payload that passed the payload check and each accepted entry of that payload

**Output**: Every payload carrying `catalog_version` when the option was given; each accepted declared entry's record carrying `context_catalog_version` with a version the receiver kept, or none

**Steps**:
1. [x] - `p1` - **IF** the reporter was created with `catalogVersion`, put the option's value as given on every payload the reporter builds, in the field `catalog_version`. **ELSE** build the payload without that field - `inst-cvp-reporter`
2. [x] - `p1` - On the shell, read the payload's `catalog_version` once - `inst-cvp-read`
3. [x] - `p1` - **IF** the value is a string of at most 32 characters, keep the value for this payload - `inst-cvp-keep`
4. [x] - `p1` - **ELSE IF** the value is a string longer than 32 characters, keep none for this payload, and raise a development notice that names the namespace and says the catalog version is over its 32-character limit and is left off, at most once for each namespace, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`. The payload's records are kept - `inst-cvp-too-long`
5. [x] - `p1` - **ELSE** the field is absent or is not a string: keep none for this payload - `inst-cvp-none`
6. [x] - `p1` - For each accepted entry of kind `'declared'`, **IF** a catalog version is kept for the entry's payload, add `context_catalog_version` with the kept version to the record call built at step `inst-mr-build-call`. **ELSE** add nothing. An entry of kind `'package'` never carries a catalog version - `inst-cvp-stamp`
7. [x] - `p1` - **RETURN** nothing; the receipt goes on unchanged - `inst-cvp-return`

## 4. States (CDSL)

### Reporter State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-microfrontend-reporting-reporter`

**States**: NO_ANSWER, SENDING, SILENT, DISPOSED

**Initial State**: NO_ANSWER

**Transitions**:
1. [x] - `p1` - **FROM** NO_ANSWER **TO** NO_ANSWER **WHEN** a record is made and stamped; the record is held, at most 100 entries with the oldest dropped first, and nothing is sent - `inst-rs-hold`
2. [x] - `p1` - **FROM** NO_ANSWER **TO** SENDING **WHEN** the source answers `true`; what is held is handed over at once as one payload - `inst-rs-no-answer-sending`
3. [x] - `p1` - **FROM** NO_ANSWER **TO** SILENT **WHEN** the source answers `false`; what is held is dropped - `inst-rs-no-answer-silent`
4. [x] - `p1` - **FROM** SENDING **TO** SENDING **WHEN** a record is made and stamped, or a hand-over trigger fires; payloads go to the send callback - `inst-rs-sending`
5. [x] - `p1` - **FROM** SENDING **TO** SILENT **WHEN** the source answers `false`; the buffer is dropped and the timer stopped - `inst-rs-sending-silent`
6. [x] - `p1` - **FROM** SILENT **TO** SILENT **WHEN** a record is made; the record is dropped at once, and nothing is sent or printed - `inst-rs-silent`
7. [x] - `p1` - **FROM** SILENT **TO** SENDING **WHEN** the source answers `true`; records made from then on are sent - `inst-rs-silent-sending`
8. [x] - `p1` - **FROM** NO_ANSWER, SENDING or SILENT **TO** DISPOSED **WHEN** `dispose()` is called - `inst-rs-dispose`
9. [x] - `p1` - **FROM** DISPOSED **TO** DISPOSED **WHEN** any call or answer arrives; the call or answer is ignored - `inst-rs-disposed`
10. [x] - `p1` - **FROM** NO_ANSWER or SENDING **TO** the same state **WHEN** a record is made and no report context answers; the record is dropped at once and never held, and nothing is sent or printed. In SILENT the record is dropped before the report context is read, by transition `inst-rs-silent` - `inst-rs-unstamped`

### Microfrontend Limit Notice State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice`

One machine per consent gate. A period in which consent is unknown starts when the gate is built with an unknown effective state, or when the effective state changes to unknown. Such a period ends when the effective state changes to granted or denied. Only the development build shows the notice.

**States**: ARMED, SHOWN

**Initial State**: ARMED

**Transitions**:
1. [x] - `p1` - **FROM** ARMED **TO** SHOWN **WHEN** a marked record is dropped because the microfrontend limit is full; one notice is shown - `inst-ln-show`
2. [x] - `p1` - **FROM** SHOWN **TO** SHOWN **WHEN** another marked record is dropped in the same period; no notice is shown - `inst-ln-quiet`
3. [x] - `p1` - **FROM** SHOWN **TO** ARMED **WHEN** the effective state changes from unknown to granted or denied, which ends the period; a later period can show one notice again - `inst-ln-rearm`

## 5. Definitions of Done

Unit tests that need to see what a connector cannot, such as the size of each limit, are tests on the gate module itself. These tests read the shell limit's size and the microfrontend limit's size through the gate's internal accessor, which is not part of the public API. Unit tests run under both build-kind values where a notice is involved.

### The Second Entry Point

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-second-entry`

The package **MUST** add the export `./reporter` to its manifest, with declarations and a build in each module format, and **MUST** build that entry from a separate source module. The entry **MUST** export `createTelemetryReporter` and the reporter's types, and nothing else. The entry **MUST NOT** import the client, the events manager, the consent gate, a connector or the receiver. The entry shares type-only modules, such as the catalog types and the payload type, and the flow tracker module, which imports nothing from those. The entry has no development build, because it has no development-only code. The package **MUST NOT** import the microfrontend runtime, in either entry.

**Verification**: The package's post-build check asserts that the reporter's files exist in both module formats with declarations, that the manifest's `./reporter` export points at those files, and that the reporter bundle holds no client code. The package's existing lint and dependency rules, which forbid any ecosystem import from the package's source, cover the runtime.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Constraints**: `cpt-frontx-telemetry-constraint-standalone-boundary`

**Touches**:
- Entities: `ReportPayload`

### The Reporter's Size

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-size`

The reporter entry **MUST** stay small. The entry's budget targets 2 kB minified and gzipped. The package build **MUST** include a size check that minifies and gzips the reporter's module build and fails when that build exceeds 1400 bytes. 1400 bytes is the limit the DESIGN fixes for `cpt-frontx-telemetry-nfr-unused-cost`: the measured size of the entry with the stamp, the protocol version and the flow tracker's generation read, rounded up to a multiple of 100 bytes. The size check runs in the package build after the reporter bundle is built, beside the existing post-build check, prints the measured size, and fails the build above the limit. The size check script, `scripts/check-reporter-size.mjs`, holds the limit.

**Verification**: The size check runs in the package build and passes at 1400 bytes, and the implementing change reports the measured size the check prints. A test of the check itself asserts that the check's limit is 1400 and that the check fails for a file over the limit.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`

### Declared Events In A Microfrontend

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-declared-events`

The reporter **MUST** take the microfrontend's catalog as a type parameter, through the exported catalog-check type, with the reporter's namespace option typed from the catalog; a reporter with no catalog **MUST** take any string as the namespace option, and **MUST NOT** compile without a namespace. Every declared name **MUST** start with that namespace. `record(name, data)` **MUST** accept only declared names and the data shapes declared for those names. Each entry **MUST** carry the time the entry was produced, read from the page's monotonic clock.

**Verification**: Type tests assert that each of these fails to compile: a reporter whose catalog names do not start with the reporter's namespace, a namespace option that does not match the catalog, a call with an undeclared name, and a call with data of the wrong shape. The type tests also assert that a correct call compiles, and that a reporter with no catalog compiles with a namespace and not without a namespace. A unit test sends the dialog, action, error and flow records of a reporter with no catalog to a client's receiver and asserts that the records reach a test connector with the namespace. A unit test with the page clock driven through fake timers asserts that each entry carries the time of the entry's `record` call.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`

**Touches**:
- Entities: `EventCatalog`, `ReportPayload`

### Reporter Buffer And Hand-Over

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-buffer`

The reporter **MUST** buffer at most 100 entries and hand the entries over as one payload per batch: one second after the first buffered entry, at once when the buffer reaches 100, synchronously on `flush()`, when the page becomes hidden, and on pagehide. Entries **MUST** keep the order the entries were made in, within a payload and across payloads.

**Verification**: Unit tests with fake timers assert one payload one second after the first record, and that later records do not delay that payload. The tests assert that the 100th record hands over at once with 100 entries, and that `flush()` hands over before returning. The tests assert that the page becoming hidden and pagehide each hand over inside the event, and that a visibility change to visible hands over nothing. The tests also assert that entries arrive in the order made.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Touches**:
- Entities: `ReportPayload`

### Silent Without Shell Telemetry

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-accepts-reports`

While the accepts-reports source has no answer, the reporter **MUST** hold at most 100 entries, dropping the oldest first, and send nothing. On a `true` answer the reporter **MUST** hand over what the reporter holds and send from then on. On a `false` answer the reporter **MUST** drop what the reporter holds, send nothing and print nothing. This DoD covers the reporter's half of `cpt-frontx-telemetry-nfr-unused-cost`.

**Verification**: Unit tests record 105 entries with no answer, then answer `true`, and assert one payload with the newest 100 in order. A unit test answers `false` and asserts zero send calls and zero console output, with every console method spied on. A unit test answers `true`, then `false`, and asserts the buffer is dropped and nothing more is sent.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-answer`
- `cpt-frontx-telemetry-state-microfrontend-reporting-reporter`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`

### The Shell's Report Context

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-report-context`

The client **MUST** offer `reportContext()`, which returns `{ generation, page }`: the consent gate's current generation, and the record identifier of the current page view the navigation plugin keeps, the last page view record neither the record path nor the consent gate dropped on arrival, or `null` when navigation capture is off, when no such page view has been recorded, and from a reset or an applied denial until the next page view. `reportContext()` **MUST** read both values on each call, so the answer follows a reset, an applied denial and a navigation at once. No public method or plugin other than `reportContext()` and the navigation plugin **MUST** reach the page view's identifier through the client's internal path.

**Verification**: Unit tests assert that after start with navigation capture on and no history change yet, `reportContext()` returns the generation the client had when it was created and a `null` page reference; that after the first history change the page reference is the identifier of that page view record, and after a `pushState` to another path the new page view record's identifier; that the generation rises after `resetIdentity()` and after an applied denial, and not after a grant or a change to unknown, and that the page reference is `null` after each until the next page view; that a page view the gate drops, under a denied or locked gate, does not become the page reference, while a page view held under unknown and then released does; and that with navigation capture off the page reference is `null`.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-report-context`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Touches**:
- Entities: `Record`, `Generation`

### The Report Context Callback

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-context-change`

The configuration **MUST** accept an optional `onReportContextChange` that takes a `TelemetryReportContext`. The client **MUST** call the callback with the value `reportContext()` returns at that moment, first as the last step of `start()`, after the plugins, the session and the start hooks, and then whenever that value differs in the generation or the page reference from the value last given. The client **MUST NOT** give the same value twice in a row, and **MUST NOT** call the callback inside a consent gate operation, without a `window`, or after `destroy()`. A change **MUST** be told before the application's call that caused the change returns, or before the consent check or the steps of the consent write that applied the change end; a change made while the callback runs **MUST** be told after the callback returns, with at most 100 calls in one run. A callback that throws, or whose promise rejects, **MUST** be caught with a development notice.

**Verification**: Unit tests in `src/__tests__/reportContextChange.test.ts` give a client a callback that notes each call and compares each argument with `reportContext()` read inside the callback and with the argument of the call before. The tests assert one first call at start, with the value after a reset called before start or by a plugin's set-up, also when the consent start pass, a plugin's set-up or a start hook throws, in a client whose gate starts locked or paused and in a client whose `acceptsReports()` is `false`, and no call in a client a plugin destroys during start. A reporter that takes its report context from the callback alone records and flushes inside the first call; the tests assert that its record arrives once, after `session_start`, with that record's session and device identifiers, the application's name and the identified user, and, under unknown consent, after the grant. Further tests assert one call after `resetIdentity()`, after an `identify` of a different user, after an own denial and after a page view, each before the call that caused the change returns, and a `null` page reference after a reset; one call for a denial another tab stored that the consent check, the stale check before a record or the consent write finds, and one call for a reset and a denial found by one check, before `onIdentityCleared`; and one call for a reset a connector handler asks for, after the gate operation has ended. The tests assert no call for a grant, a change to unknown, a second denial, a plain record, an `identify` of the first or the same user, and a page view the gate drops, none after `destroy()`, and none without a `window`. The tests also assert that a throw and a rejection are caught with a notice in the development build only, that a `resetIdentity()` made by the callback is told after the callback returns, and that a callback that causes a change every time stops after 100 calls with one notice.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-context-change`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-report-context`

**Touches**:
- Entities: `TelemetryConfig`, `Generation`

### The Reporter Stamps Each Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-stamp`

The reporter **MUST** call its report-context function once for each record the reporter makes, when the record is made, and **MUST** put the generation and the page reference the function returns on that record's entry, as given. A record the reporter cannot stamp, because the function is missing, throws, or returns a value whose `generation` is not a number, **MUST** be dropped at once and **MUST NOT** be buffered, whether the reporter has an answer or not, with nothing sent and nothing printed. While the accepts-reports source has no answer, the reporter **MUST** hold only records the reporter stamped. The hand-over **MUST NOT** read the report context again. This DoD covers, with `cpt-frontx-telemetry-dod-microfrontend-reporting-accepts-reports`, the reporter's half of `cpt-frontx-telemetry-constraint-silent-without-telemetry`.

**Verification**: Unit tests with a report-context function that returns a different generation and page reference on each call assert that each entry carries the values of the call made for that entry, also when the batch is handed over after the function has begun to return other values. Unit tests make records with the function missing, with one that throws, with one that returns `undefined`, and with one whose `generation` is a string, and assert that no entry is buffered or sent for those records, that the records stamped before and after them are sent in order, and that every console method stays silent. A unit test with no accepts-reports answer and no report context records 5 times, then answers `true`, and asserts that no payload is sent. A unit test of a shell without telemetry, where the accepts-reports source answers `false` and no report context answers, records through every call and asserts zero send calls and zero console output.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`
- `cpt-frontx-telemetry-state-microfrontend-reporting-reporter`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`, `Generation`

### What The Reporter Cannot Do

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-reporter-scope`

The reporter **MUST NOT** offer an identify, reset or consent operation, **MUST NOT** install a window error listener, and **MUST NOT** print anything. The reporter's only listeners are for the page becoming hidden and for pagehide. `record`, `flush` and `dispose` **MUST** return nothing awaitable and **MUST NOT** throw, even when the send function throws or rejects.

**Verification**: A type test asserts that the reporter has no identify, reset or consent member. Unit tests spy on `addEventListener` and assert that only the two page listeners are added. A unit test with a send function that throws and one that rejects asserts that no call throws, nothing is printed, and the next batch is still sent. Unit tests with a source whose remove function throws, and with a source whose subscribe call throws, assert that `dispose()` does not throw, that a later `record` sends nothing, and that nothing is printed.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Touches**:
- Entities: `ReportPayload`

### Dispose Removes Listeners And Timer

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-dispose`

`dispose()` **MUST** remove the reporter's two page listeners, stop the reporter's timer, remove the reporter's listener from the accepts-reports source, and drop what the reporter still holds. Later calls **MUST** be ignored.

**Verification**: A unit test disposes a reporter with a running timer and asserts that the listeners are removed, the timer does not fire, the source's listener is removed, and a later `record`, `flush` or answer sends nothing. A unit test records with no answer, then disposes, and asserts that what was held is dropped, nothing is sent and nothing is printed.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Touches**:
- Entities: `ReportPayload`

### The Payload Schema

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-payload-schema`

The main entry **MUST** export `telemetryReportPayloadSchema`, the payload's JSON Schema as plain data, and the type `TelemetryReportPayload`. The schema **MUST** use JSON Schema draft 2020-12, with `$schema` set to `https://json-schema.org/draft/2020-12/schema`, the draft the runtime's type system uses. The schema **MUST** require `protocol_version`, `namespace`, `mfe_entry_id` and `entries` with 1 to 100 items, and each entry's `kind`, `name` and `time_produced`. The schema **MUST** allow additional properties at payload and entry level. The schema **MUST NOT** restrict a field's value more than the receiver's own checks do:
- `protocol_version` is an integer of at least 1, with no fixed value, so a payload of another major version passes the transport and reaches the receiver's refusal and the refusal's notice;
- `namespace`, `mfe_entry_id`, `kind` and `name` are any string, with no enum, pattern or length rule;
- `time_produced` is a number;
- `generation` is an integer, with no range, and is not required;
- `page` is a string or `null`, with no pattern or length rule, and is not required;
- `data` is an object;
- the only count rule is 1 to 100 entries.

The schema is stricter than the receiver in two ways. An entry that lacks `kind`, `name` or `time_produced` fails the whole payload at the transport, while the receiver would drop that entry on its own. An entry field whose value is not of the type above, such as a `generation` that is a string or a fraction, or a `page` that is a number, also fails the whole payload at the transport, while the receiver would drop that entry on its own.

The receiver, not the schema, enforces values and lengths. The payload **MUST** evolve by addition only; a change that cannot be made by addition takes the next protocol version.

**Verification**: Unit tests validate sample payloads against the schema with ajv, the JSON Schema validator the existing schema tests use, in the test only. The tests assert that a payload with an extra top-level field and an entry with an extra field pass; that a payload with `protocol_version` 1, and one with 2, pass; that a payload without `protocol_version`, or with 0, -1, 1.5 or the string `'1'`, fails; that an entry without `generation` or `page`, and one with `page` `null`, passes; that an entry whose `generation` is a string or 1.5, or whose `page` is a number, fails; that a payload of 101 entries or a missing required field fails; and that the schema survives a JSON round trip unchanged. A unit test asserts that an entry with an unknown `kind` passes the schema, and that the receiver drops that entry on its own.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`

**Touches**:
- Entities: `ReportPayload`

### The Payload Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-payload-check`

The receiver **MUST** refuse, as a whole, a payload that is not an object. The receiver **MUST** refuse, as a whole, a payload whose namespace is not 1 to 64 characters, a lower-case letter first and then lower-case letters, digits, `_` or `-`, or is reserved. The refusal is logged like the receiver's other refusals of a payload, without the namespace. The receiver **MUST** refuse, as a whole, a payload that has no entry identity or an entry identity longer than 256 characters, or that has no entries or more than 100. The receiver **MUST** ignore fields the receiver does not know, at payload and entry level, and **MUST NOT** copy such fields into a record.

**Verification**: Unit tests call `receiveReport` with each refused shape and assert that the test connector and the collector queue receive nothing. A unit test adds unknown fields to a payload and to an entry and asserts that the record is accepted and carries none of the unknown fields. Unit tests at each length limit assert that a namespace of 64 characters and an entry identity of 256 characters are accepted, and that one character more refuses the payload. Unit tests assert that the namespaces `Orders`, `orders.eu`, `1orders` and an empty one refuse the payload with one log line that does not repeat the namespace, and that `orders` and `acme-billing_2` are accepted.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Touches**:
- Entities: `ReportPayload`, `Record`

### The Protocol Version

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-protocol-version`

Every payload the reporter hands over **MUST** state `protocol_version` 2. The receiver **MUST** refuse, as a whole, a payload whose `protocol_version` is missing or is not a positive integer, logged like the receiver's other refusals and with no development notice. The receiver **MUST** refuse, as a whole, a payload whose `protocol_version` is a positive integer other than 2, 1 included, with a development notice that names the version, at most once for each version. The receiver **MUST** read no other field of a payload refused for the payload's version. The receiver **MUST** ignore unknown top-level fields, and **MUST NOT** copy such fields into a record.

**Verification**: A unit test asserts that every payload the reporter hands over carries `protocol_version` 2. Unit tests call `receiveReport` with `protocol_version` missing, 0, -1, 1.5, `null` and the strings `'1'` and `'2'`, and assert that each payload is refused with one logger line, no development notice, and nothing at the test connector or in the collector queue. A unit test sends two payloads with `protocol_version` 1 and asserts that both are refused and that the development build shows one notice naming 1, and the production build none; a payload with `protocol_version` 3 gets a notice of its own. A unit test sends a payload in the shape a reporter of package version 0.4.0 hands over, with `protocol_version` 1 and entries without `generation` and `page`, and asserts that the payload is refused whole, that no record reaches the test connector and that the development build shows the version notice once. A unit test sends `protocol_version` 3 with a namespace of 65 characters and asserts that only the version notice is shown and no namespace is claimed. A unit test sends `protocol_version` 2 with an unknown top-level field and asserts that the records are accepted and carry nothing of the field.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`

**Touches**:
- Entities: `ReportPayload`

### Names A Microfrontend May Report

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-names`

The receiver **MUST** accept a `frontx` name only on a package-defined entry and only from the fixed list, whose names come from the interaction-error-events feature, the dialog, action and error names, and from the flow-events feature, the eight flow names. The receiver **MUST** drop, each on its own, a package-defined entry with any other name and an entry of unknown kind. The receiver **MUST** also drop, each on its own, a declared entry whose name is in `frontx`, is `page_view` or `session_start`, starts with `autocapture_`, is outside the payload's namespace or is longer than 128 characters.

**Verification**: Unit tests send one payload mixing a valid declared entry with each dropped kind of entry, and assert that only the valid one reaches the test connector. A unit test sends a package-defined entry named in `frontx` outside the fixed list and asserts that the entry is dropped and the payload's other entries are not. A unit test asserts that a declared name of 128 characters is accepted, and that one of 129 characters is dropped while the rest of the payload goes on.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Touches**:
- Entities: `ReportPayload`

### The Declared Data Cap

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-data-cap`

The receiver **MUST** make the JSON-like copy of every accepted entry's data, whatever its kind, by the copy rules of step `inst-deep-copy` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`, without calling `toJSON`, and use that copy as the record's data. The copy stops after 2048 visited values. The receiver **MUST** drop the entry when the copy fails, when the data has more values than that budget, or when the copy, serialized as JSON, is larger than 2048 bytes in UTF-8. An entry over the value budget is dropped as over the data cap, with the same notice. Absent data measures 0 bytes. The development build **MUST** show at most one notice for each event name dropped for the data's size, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`.

**Verification**: Unit tests send entries with data of exactly 2048 bytes and of 2049 bytes, including multi-byte characters, and assert that the first is accepted and the second dropped. Under the development value the unit tests assert one notice for two oversized entries of the same name, and none under the production value. A unit test asserts that an entry without `data` is accepted. A unit test asserts that an entry whose data holds a nested Map larger than 2048 bytes once copied is dropped. A unit test asserts that an entry whose data is cyclic, or holds a function, is dropped while the rest of the entry's payload goes on, and that a `toJSON` method on the data is never called. Unit tests assert that an entry whose data is a shared-node structure of depth 30, and one whose data holds a sparse array of 5 million holes, are each dropped with the oversize notice. A unit test with a package-defined name added to the fixed list asserts that the entry's data is copied and capped like a declared entry's.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Touches**:
- Entities: `ReportPayload`

### Namespace Ownership

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-namespace-owner`

The receiver **MUST** refuse a payload whose namespace equals the shell's namespace option. The receiver **MUST** keep one entry identity per namespace for the client's life. A payload from a different entry identity for a taken namespace **MUST** be refused, with a development notice. A payload from the same entry identity, as after a remount, **MUST** be accepted. In the development build, a payload claiming the shell's namespace **MUST** show at most one notice for each pair of namespace and entry identity, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`. A client **MUST** hold at most 64 claimed namespaces: a payload that would claim a new namespace beyond that **MUST** be refused, with a development notice.

**Verification**: Unit tests create a client with namespace `shell` and assert that a payload with namespace `shell` is refused, and that the development build shows one notice for that payload. The tests send payloads for namespace `billing` from entry A, then entry B, then entry A again, and assert that A's payloads are accepted, B's is refused, and the development build shows one notice for B. A unit test claims 64 namespaces and asserts that a payload for a 65th is refused with one development notice, while a payload for a claimed namespace is still accepted.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`

**Touches**:
- Entities: `ReportPayload`

### Declared Attribution

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-attribution`

Every record the receiver accepts **MUST** carry `context_mfe_namespace` with the payload's namespace and `context_mfe_produced_time` with the entry's production time. Every record the receiver accepts **MUST** also carry `context_mfe_attribution` set to `'declared'`. The shell **MUST** assign the record's identifier and trigger time on receipt, and neither the payload nor the reported time can replace either. These fields are additions to the external record schema and change no existing field.

**Verification**: A unit test sends an entry with a production time in the past and asserts that the connector's record carries the three fields, an identifier of the shell's own form, and a trigger time from receipt that differs from the reported time. A unit test asserts that a payload carrying `id` or `time_triggered` in an entry changes neither.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `Record`

### The Microfrontend Mark

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-mark`

Every record that arrives through the receiver **MUST** reach the consent gate with the microfrontend mark, whatever the payload carries. The mark **MUST NOT** be a record field, and plugins, the collector queue, the dev inspector and connectors **MUST NOT** see the mark. A public client method **MUST NOT** offer a way to set or clear the mark.

**Verification**: A unit test on the gate module passes copies with and without the mark to the gate's rules and asserts, through the internal accessor, that only marked copies count against the microfrontend limit. A client-level unit test sends 501 entries through `receiveReport` while consent is unknown, grants consent, and asserts that the test connector receives the newest 500. A unit test with a plugin's event hook, a test connector and the collector on asserts that none of the three finds a mark among the record's keys. A type test asserts that no public client method takes a mark.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Touches**:
- Entities: `Record`

### One Entry Never Stops The Rest

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-entry-isolation`

One entry that fails the entry's checks, enrichment or recording **MUST NOT** stop the rest of the payload. `receiveReport` **MUST NOT** throw and **MUST** return nothing awaitable. A plugin hook that throws **MUST** be contained as on every surface this design adds.

**Verification**: A unit test sends three entries, the second of which fails the entry check, with a plugin whose hook throws on the third, and asserts that the first and third reach the test connector, that `receiveReport` does not throw, and that `receiveReport` returns `undefined`.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Touches**:
- Entities: `Record`, `Plugin`

### A Report While The Page Is Hidden

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-hidden-page`

After recording at least one entry of a payload, one whose record neither the record path nor the consent gate dropped, while the page is hidden, the receiver **MUST** ask dispatch for another flush and the events manager for an immediate collector drain. The receiver **MUST NOT** ask for either while the page is visible.

**Verification**: Unit tests set the page hidden, send a payload, and assert that every connector with a flush handler gets one more flush, and that in a client without connectors the collector posts the record without waiting for the debounce. With the page visible, the tests assert neither happens. Unit tests on a hidden page send a payload inside a connector handler, and one while consent is denied, and assert no connector is flushed.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Touches**:
- Entities: `Connector`, `Record`

### Reports After Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-after-destroy`

After the client is destroyed, the receiver **MUST** drop every payload silently, with no record, no notice and no logger output. Before the client starts, each accepted record **MUST** go through the record hand-off as the shell's own records do before start, so the record is queued for the collector where the collector is on and reaches no connector. The namespace claim is still made.

**Verification**: A unit test destroys the client, sends a valid payload, and asserts that the test connector and the collector receive nothing and the console and logger stay silent. A unit test calls `receiveReport` before `start()` and asserts that the test connector receives nothing. A second one does the same in a client without connectors and asserts that the record is in the collector queue and that a later payload for the same namespace from another entry identity is refused.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Touches**:
- Entities: `ReportPayload`

### A Record Made Before A Denial Ended

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period`

In a client with application connectors, the receiver **MUST** drop each entry whose production time is at or before the consent gate's denied-end time or within one of the gate's pause periods, so a record a microfrontend made while the shell dropped its own records reaches no connector, wherever the record waited: a record made before the client's start, while consent was denied or before a denial, while consent was unknown with holding off or before such an unknown state, or during a pause. An entry produced before a pause and not otherwise covered **MUST** be delivered or held as the state at arrival says, and so **MUST** an entry produced while consent was unknown with holding on, or while the state was unset with `unsetCountsAsGranted` on. An entry produced in the same millisecond as one of these times **MUST** be dropped, because the entry can have been made on either side of that time. The receiver **MUST** decide for each entry on its own, leaving the rest of the payload unaffected, for declared and package-defined entries alike, and **MUST** decide before the microfrontend allowance is used, so a dropped error entry uses no allowance. A drop **MUST** be reported through the shipped logger once per payload with the count, and with no part of an entry. A collector-only client **MUST NOT** apply this rule, since the rule concerns records that reach connectors through the consent gate. The entry's production time and the gate's times are all read from the page's monotonic clock, as milliseconds since the epoch, so a change of the system clock moves none of them. The rule has a limit: a payload built by hand can state a later production time.

**Verification**: Unit tests with the page clock driven through fake timers send payloads through `receiveReport` to a client with a test connector. The tests assert that an entry produced during a denial that a grant ended reaches no connector; that an entry produced while consent was unknown, before a denial and a grant, reaches none; that with consent granted from the start entries produced after the start are delivered; that in one payload an entry produced before the grant is dropped while one produced after it is delivered; that an entry produced exactly at the kept time is dropped and one a millisecond later is delivered; and that after a denial set back to unknown, with holding on, an entry produced during the denial is neither held nor released by a later grant, while one produced after the change is held and released. A unit test denies and grants in another client and delivers the tab messages, and asserts the same drop. A unit test sets the system clock back an hour between an entry produced during a denial and the grant, and asserts that the entry still reaches no connector. A unit test sends error entries produced during the denial and then 12 produced after the grant, and asserts the 10 recorded error events are all from after the grant. A unit test asserts one log line for a payload with two such entries, naming the count and no data. A unit test in a collector-only client denies, grants, and asserts the collector posts an entry produced during the denial. Tests in `src/__tests__/droppingPeriod.test.ts` pipe a real reporter into a real client and compare each microfrontend record with a shell record of the same moment: made while unknown with holding off, before and after the grant and in the grant's millisecond; made while unknown with holding on, handed over before and after the grant; made while unset with `unsetCountsAsGranted` on; made before, during, between and after pauses; and made before and after `start()`. The seeded random walk in `src/__tests__/consentFuzz.test.ts` asserts that no connector receives a microfrontend record made while the shell was dropping its records, in walks with `unsetCountsAsGranted` off and on and in walks with holding off; a pause in a walk with holding on and `unsetCountsAsGranted` off is not judged, because a connector is told unknown there for both a pause and a held state. A test of that oracle shows the oracle reports such a record.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`
- `cpt-frontx-telemetry-algo-consent-gate-denied-end`

**Touches**:
- Entities: `ReportPayload`, `Record`, `TelemetryConsentState`

### Entries Of Another Generation Are Dropped

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-generation-check`

The receiver **MUST** drop each entry whose `generation` is not the client's current generation, read for each entry, whatever the value: missing, not a number, a fraction, negative, older, larger than the current generation, or the generation of another client of the page. The receiver **MUST** decide for each entry on its own, so a payload whose entries carry different generations keeps the entries of the current generation. The receiver **MUST** decide before the entry uses any allowance and before the entry reaches the consent gate, in every client, a collector-only one included. A drop **MUST** be reported through the shipped logger once per payload with the count and no part of an entry. An accepted record **MUST** keep the generation its entry states beside the record, so the consent gate compares that generation and never the generation current when the payload arrived. So a record a reporter made before a reset **MUST NOT** reach a connector after that reset, with the next user's identity or without one, and a record made before an applied denial **MUST NOT** reach a connector after a later grant. The check trusts the value as declared, as the DESIGN states: a payload built by hand can state the current generation.

**Verification**: A unit test makes records through a reporter wired to the client's `reportContext()`, with the accepts-reports source answering `true`, calls `resetIdentity()` and then `identify('next')` in the shell before the reporter's timer hands the batch over, and asserts that the test connector receives none of those records, with `next` or without a user. A second run does the same with `setConsent('denied')` and then `setConsent('granted')` in place of the reset. Receiver tests with hand-built payloads send entries whose `generation` is missing, the string `'0'`, 0.5, -1, the current one plus 1 and the current one minus 1, and assert that each is dropped on its own while an entry of the current generation in the same payload is delivered, and that the logger reports the count once for the payload. A test sends a payload of 10 error entries of an older generation followed by 10 of the current one, of one kind, and asserts that 10 error events are recorded, all of the current generation. A test in a collector-only client asserts that an entry of an older generation is not queued. A test has a connector's record handler call `resetIdentity()` while a payload is handled, and asserts that no later entry of that payload reaches the connector. A test asserts that no record the connector receives has a key that holds the generation. Tests replace the shell's client while a reporter stays mounted: a record and a flow attempt made under a client with the user `alice` reach no connector of the next client with the user `bob`, and a record made while the replaced client was denied reaches no connector of a next client that starts granted. A test runs two clients at once and asserts that neither accepts an entry stamped by the other.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Touches**:
- Entities: `ReportPayload`, `Record`, `Generation`

### The Page A Record Was Made On

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-page-reference`

The receiver **MUST** drop an entry whose `page` is present, that is neither missing, `undefined` nor `null`, and is not a string of the record identifier's form, and **MUST** log the drop through the shipped logger with the field's name and not its value. For an accepted record, the navigation plugin **MUST** set `caused_by_id` from the page reference the record's entry states, in place of the current page view, and **MUST** set none when the entry states none. The page reference **MUST NOT** become any other record field. Every other context field **MUST** still be added in the shell when the record arrives.

**Verification**: Unit tests send entries whose `page` is a number, an empty string, a string of 37 characters, an identifier in upper case and a path such as `/orders/42`, and assert that each is dropped on its own with one logger line that does not hold the value. Unit tests assert that an entry without `page`, and one with `page` `null`, is accepted with no `caused_by_id`. A unit test records in a microfrontend through a reporter wired to the client's `reportContext()`, moves the shell to another path with `pushState` before the batch is handed over, and asserts that the connector's record carries the identifier of the page view current when the record was made as `caused_by_id`, and the session, device and locale fields the shell has at receipt. A unit test asserts that no record the connector receives holds the page reference under any key but `caused_by_id`.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Touches**:
- Entities: `ReportPayload`, `Record`

### A Flow Attempt In A Microfrontend Never Spans Two Users

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-tracker-generation`

A flow tracker the reporter creates **MUST** take the generation from the report context at `start()` and read the generation again on every later call, before the call takes a number. When the two generations differ, the attempt **MUST** end with no record, neither flow discarded nor flow completed, and every call but `start()` **MUST** be refused until the next `start()`. A missing report context counts as a separate value: an attempt started with none **MUST** end at the first call whose read gives a generation, and an attempt started with a generation **MUST** end at the first call whose read gives none. So one attempt identity **MUST NOT** carry two users.

**Verification**: Unit tests with a report-context function the test controls start an attempt, record a step, change the generation, and assert that every call but `start()` sends nothing, that no flow discarded or flow completed is sent, and that the next `start()` and `complete()` send two entries numbered 1 and 2 with another attempt identity. A test starts with no report context, calls `stepViewed`, lets the context answer, and asserts that the next call is refused and that no entry of the first attempt is sent. A test starts with a generation, makes the function throw, and asserts that the next call is refused. A client-level test wires a reporter to the client's `reportContext()`, starts an attempt in the microfrontend, calls `resetIdentity()` in the shell, makes every other call, and asserts that the test connector receives no record of that attempt made after the reset; a second run does the same with `setConsent('denied')` and then `setConsent('granted')`.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp`

**Touches**:
- Entities: `Attempt`, `Generation`

### The Microfrontend Limit

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-mfe-limit`

While consent is unknown, the consent gate **MUST** hold at most 500 marked records, first in, first out by arrival at the gate. A full microfrontend limit **MUST** drop the oldest marked record and **MUST NOT** drop a shell record, and a full shell limit **MUST NOT** drop a marked record. A grant **MUST** release both limits together in arrival order; a denial and a destroy **MUST** each empty both; with `holdWhileUnknown` off, neither limit keeps anything.

**Verification**: Unit tests on the gate module read both limit sizes through the internal accessor and assert each rule. A flood of 600 marked records leaves every held shell record in place and keeps the newest 500 marked. A flood of 1100 shell records leaves every held marked record in place. A copy without the mark counts against the shell limit. A grant releases interleaved shell and marked records in arrival order, whatever the records' reported times. A denial and a destroy each leave both limits empty. With holding off, both stay empty. A client-level unit test lets the shell's autocapture make a record from a click inside a microfrontend's element while consent is unknown. The test grants consent and asserts that the test connector receives that record, released in order with the shell's held records, and that the record counted against the shell limit while held.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Touches**:
- Entities: `Record`, `TelemetryConsentState`

### The Microfrontend Limit Notice

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-limit-notice`

In the development build, a marked record dropped because the microfrontend limit is full **MUST** raise a notice at most once for each period in which consent is unknown. The production build **MUST** show none.

**Verification**: A unit test on the gate module fills the microfrontend limit and adds 10 more, and asserts one notice. The test sets consent granted, then unknown, overfills again, and asserts a second notice. Under the production value the test asserts none.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`
- `cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice`

**Touches**:
- Entities: `TelemetryConsentState`

### Development Notices

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`

The dev inspector **MUST** show these notices, in the development build only:
- the receiver's notice for a refused namespace claim;
- the receiver's notice for a declared entry over the data size cap;
- the receiver's notice for a namespace longer than 64 characters, which refuses the payload;
- the receiver's notice for an entry identity longer than 256 characters, which refuses the payload;
- the receiver's notice for a declared event name longer than 128 characters, which drops the entry;
- the receiver's notice for a payload whose protocol version the receiver does not support, which the receiver refuses;
- the gate's microfrontend limit notice.

The four length limits and their notices are those `cpt-frontx-telemetry-component-mfe-receiver` states. The production build **MUST** show none of these notices. The lists that keep each notice to once per key are created only in the development build. Each **MUST** keep at most 100 keys; past that, no further notice of that kind is shown. With consent unknown and holding on, the start notice of step `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass` **MUST** name both limits: up to 1000 of the shell's own records and up to 500 microfrontend records.

**Verification**: Unit tests under both build-kind values assert each notice in the development build and none in the production build. For a namespace over 64 characters, an entry identity over 256 characters, an event name over 128 characters and a payload with `protocol_version` 1, the tests assert one notice for each case in the development build and none in the production build. A unit test raises the oversize notice for 101 distinct event names and asserts that 100 notices are shown. A unit test on the gate module starts a gate with a record handler under unknown with holding on, and asserts that the start notice's text names both limits.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Touches**:
- Entities: `Record`

### Forwarding Through The Runtime

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-runtime-forwarding`

The reporter and the receiver **MUST** work end to end through the real microfrontend runtime and type system, with the test standing in for the template wiring, which gives the reporter a report-context function that returns the shell client's `reportContext()`. That end-to-end run proves `cpt-frontx-telemetry-fr-mfe-reporting` across the real boundary, and `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal` for a reporter that has an answer.

**Verification**: One integration test. The test registers the payload's schema inside an action schema with the type system, registers a shell domain whose handler calls `receiveReport`, and mounts a microfrontend whose reporter's send function runs that action through its bridge and whose report-context function calls the shell client's `reportContext()`. Every payload carries `protocol_version` 2 and every entry its stamp, and the registered schema accepts every payload. The test asserts three things. First, a declared event recorded in the microfrontend reaches a test connector in the shell with `context_mfe_namespace` set to the declared namespace. Second, with the accepts-reports source answering `true`, records pending when the microfrontend is unmounted reach the connector through the synchronous `flush()` inside unmount, before the runtime deactivates the bridge. Third, with the accepts-reports source answering `false`, the microfrontend makes zero send calls and the console stays silent. A second group of tests in the same file shares the report context through one shared property of the runtime: only the client's `onReportContextChange` callback writes the property, whose value is a report context or null, and the reporter takes the accepts-reports answer and the report context from the microfrontend's bridge alone. Those tests assert that a record reaches the connector with the generation the property held, that the property holds the next generation when `resetIdentity()` returns and the page reference after a page view, that a record stamped before a reset and handed over after it reaches no connector, that a null value and a missing value each leave the microfrontend silent, and that the runtime refuses an entry that requires the property in a domain that does not declare the property.

The test lives in the repository's `scripts/` directory and runs in the repo-scripts test project, `vitest.scripts.config.mjs`. That project gains source aliases beside the project's existing aliases for routing and the runtime: for `@gears-frontx/telemetry/reporter` and `@gears-frontx/telemetry`, with the subpath matched first, and for the type-system plugin package. The test file selects happy-dom as the DOM environment itself. The repository root gains happy-dom as a development dependency, at the version the telemetry package uses, because jsdom lacks the `matchMedia` the device plugin calls. For `type-check:scripts`, the test file adds the DOM lib itself, for example with a triple-slash `lib` reference. The test runs under the production build-kind value, because the scripts project defines no build kind and the package then falls back to production. The test cannot live in the telemetry package: that package's lint rule forbids any ecosystem import from the package's source. The test does not live in the type-system plugin package either: a test-only edge to telemetry would be the hidden coupling between two core members that the edge allowlist exists to catch. The repository root is not an ecosystem package, and the root's scripts project already carries source aliases for workspace packages, so a test there can run against package source.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Constraints**: `cpt-frontx-telemetry-constraint-standalone-boundary`, `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`, `Record`, `Connector`

### The Page-Close Hand-Over

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-page-close`

The page-close hand-over is best effort, and unit tests cannot show browser timing, so the package's browser end-to-end test **MUST** measure the hand-over. This feature brings that test. The browser test runs outside the unit test run, in a real browser, from a separate package script.

The test uses Playwright (`@playwright/test`) with Chromium, a development dependency of the telemetry package only. The test lives in the folder `packages/telemetry/e2e/`, which holds the test file and a small page. The package script is `test:e2e`. The test is not part of the unit test run, and CI does not run the test by default.

**Verification**: The page builds a shell client with a test connector whose flush handler sends with `keepalive` to a local server. The page also builds a reporter whose send function calls the client's `receiveReport` directly and whose report-context function calls the client's `reportContext()`; these direct calls stand in for the template wiring. The existing test passes with the stamp. The test records events through the reporter, makes the page hidden, then closes the page. The test fails only if none of the records the reporter handed over when the page became hidden reach the server. The test reports, without asserting, how many records handed over on pagehide arrived, and whether those records arrived after the shell's own page-hide flush.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Touches**:
- Entities: `Connector`, `Record`

### The Random Walk Includes Microfrontend Records

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-generation-walk`

The seeded random-walk test **MUST** make records in a microfrontend through a reporter wired to the walk's client's `reportContext()` and hand the records over at random later steps. The walk's existing generation oracle **MUST** judge microfrontend records by the rule for the shell's records: no record made before a reset or an applied denial reaches a connector after that reset or denial. The oracle's own test **MUST** show that the oracle reports such a microfrontend record.

**Verification**: The walk in `src/__tests__/consentFuzz.test.ts` has a step that records through the reporter and a step that flushes the reporter; the reporter's send function calls the client's `receiveReport`, and the reporter's accepts-reports source answers `true`. The oracle's trace notes each reporter record as made when the reporter's call runs, not when the record's batch is handed over, and the oracle judges every record a connector receives, whichever path the record took. A failure prints the seed and the steps. The oracle's test has a trace in which a microfrontend record made before a reset is handed over and received after that reset, and a trace in which a microfrontend record made before a denial is received after a grant, and asserts that the oracle reports each.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-stamp`

**Touches**:
- Entities: `Record`, `Generation`

### The Catalog Version Of A Microfrontend

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-catalog-version`

The reporter **MUST** accept an optional `catalogVersion` and put that version on every payload as `catalog_version`. The payload schema **MUST** allow `catalog_version` as an optional string with no length rule, and the type `TelemetryReportPayload` **MUST** have `catalog_version` as an optional field. The receiver **MUST** stamp a catalog version of at most 32 characters on every declared entry accepted from that payload, as `context_catalog_version`, and on no package-defined entry. The receiver **MUST** leave off a longer catalog version, with a development notice at most once for each namespace, and keep the payload's records. The reporter entry **MUST** stay within the size limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-size` with this option.

**Verification**: Unit tests with a reporter whose send function keeps each payload assert that `catalog_version` is on every payload when the option is given and absent otherwise. Unit tests on the receiver with a test connector assert that a declared entry of a payload with `catalog_version: 'v7'` carries `context_catalog_version: 'v7'`, that a dialog entry of the same payload carries none, that a payload without the field gives no version, that a 32-character version is stamped, and that a 33-character version is left off with the records still delivered and one notice under the development build-kind value for two such payloads of one namespace. Schema tests with ajv assert that a payload with `catalog_version` passes and a payload without `catalog_version` passes. The reporter's size check passes.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version`

**Touches**:
- Entities: `ReportPayload`, `Record`

## 6. Acceptance Criteria

- [x] `@gears-frontx/telemetry/reporter` is built to both module formats with declarations, imports neither the client, the events manager, the consent gate, a connector nor the receiver, and passes a size check whose limit is 1400 bytes, minified and gzipped.
- [x] A microfrontend's catalog whose names do not start with the microfrontend's namespace fails to compile, and each entry carries the entry's production time.
- [x] The reporter hands over one payload of at most 100 entries after one second, at 100 entries, on `flush()`, when the page becomes hidden, and on pagehide.
- [x] With no answer, the reporter holds at most 100 entries and drops the oldest; on `true` the reporter sends the held entries; on `false` the reporter drops the held entries, sends nothing and prints nothing.
- [x] The reporter has no identify, reset or consent operation, installs no error listener, never prints and never throws; `dispose()` removes the reporter's listeners and timer.
- [x] The main entry exports the payload's JSON Schema as plain data, which requires the protocol version as a positive integer without fixing that version's value and allows additional properties at payload and entry level.
- [x] The receiver refuses a malformed payload, a payload over 100 entries, a payload in the shell's namespace, and a second entry identity for a taken namespace, and accepts a remount.
- [x] Every payload states protocol version 2. The receiver refuses a payload with a missing or malformed protocol version, refuses one with another version with a development notice, and ignores unknown top-level fields.
- [x] The client's `reportContext()` returns the current generation and the current page view's record identifier, or `null` for the page.
- [x] The application's `onReportContextChange` gets the report context once at start and once for each change, outside every gate operation, never with the value of the call before, and never after `destroy()` or without a `window`.
- [x] Every record a reporter makes carries the shell's generation and page reference from the moment the record is made. A record the reporter cannot stamp is dropped at once and silently, and in a shell without telemetry every record is.
- [x] The receiver drops each entry whose generation is not the shell's current generation, before the entry uses any allowance, and logs the count once per payload, so no record made before a reset or an applied denial reaches a connector after that reset or denial, with the next user's identity or without one.
- [x] An accepted record's `caused_by_id` is the page the record was made on, and an entry with a malformed page reference is dropped on its own.
- [x] A flow attempt in a microfrontend ends with no record when the generation the report context gives changes, so one attempt identity never carries two users.
- [x] The seeded random-walk test makes microfrontend records and hands the records over at random later steps, and the walk's generation oracle finds no record received after a reset or an applied denial made after that record.
- [x] The receiver drops, each on its own, every package-defined entry whose name is not in the fixed list, a declared entry with a reserved or shipped name or outside the payload's namespace, and declared data over 2048 bytes. The fixed list's names come from the interaction-error-events feature, the dialog, action and error names, and from the flow-events feature, the eight flow names.
- [x] An accepted record carries the declared namespace, the reported time and `'declared'` attribution, with a shell-assigned identifier and trigger time.
- [x] Every accepted record reaches the consent gate with the microfrontend mark, which no plugin, collector, inspector or connector sees.
- [x] One failing entry does not stop the rest of the payload, and `receiveReport` never throws.
- [x] A payload handled while the page is hidden is followed by another connector flush and an immediate collector drain.
- [x] After destroy, every payload is dropped silently.
- [x] In a client with application connectors, an entry produced while the shell dropped its own records (before start, while denied or before a denial, while unknown with holding off, during a pause) is dropped on its own, before the entry uses any microfrontend allowance, and the drop is logged once per payload with the count.
- [x] While consent is unknown, the gate holds at most 500 marked records, and never displaces a shell record for a marked record or a marked record for a shell record. The gate releases both limits together in arrival order on a grant, and empties both on a denial and on destroy.
- [x] A development build shows the microfrontend limit notice at most once for each period in which consent is unknown, and the receiver's notices; a production build shows none.
- [x] An integration test through the real runtime and type system shows a declared event reaching a shell connector, pending records delivered by the flush inside unmount, and a silent reporter when the shell does not accept reports.
- [x] A browser end-to-end test measures the page-close hand-over.
- [x] A reporter created with a catalog version puts that version on every payload, and the receiver stamps a version of at most 32 characters on the microfrontend's declared events only; a longer version is left off with a development notice and the records are kept.
