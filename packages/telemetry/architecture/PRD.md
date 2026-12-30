---
description: Product requirements for the telemetry package, a browser SDK that collects product events, adds consistent context and sends batches to a deployment-chosen collector endpoint.
---

# PRD - Telemetry SDK

<!-- toc -->

- [1. Overview](#1-overview)
  - [1.1 Purpose](#11-purpose)
  - [1.2 Background / Problem Statement](#12-background--problem-statement)
  - [1.3 Goals (Business Outcomes)](#13-goals-business-outcomes)
  - [1.4 Glossary](#14-glossary)
- [2. Actors](#2-actors)
  - [2.1 Human Actors](#21-human-actors)
  - [2.2 System Actors](#22-system-actors)
- [3. Operational Concept & Environment](#3-operational-concept--environment)
  - [3.1 Module-Specific Environment Constraints](#31-module-specific-environment-constraints)
- [4. Scope](#4-scope)
  - [4.1 In Scope](#41-in-scope)
  - [4.2 Out of Scope](#42-out-of-scope)
- [5. Functional Requirements](#5-functional-requirements)
  - [5.1 Client Lifecycle](#51-client-lifecycle)
  - [5.2 Event Collection And Delivery](#52-event-collection-and-delivery)
  - [5.3 Context Enrichment](#53-context-enrichment)
  - [5.4 Extension](#54-extension)
  - [5.5 Automatic Capture](#55-automatic-capture)
  - [5.6 Distribution](#56-distribution)
  - [5.7 Connectors](#57-connectors)
  - [5.8 Declared Events](#58-declared-events)
  - [5.9 Flows](#59-flows)
  - [5.10 Interaction And Error Events](#510-interaction-and-error-events)
  - [5.11 Microfrontend Reporting](#511-microfrontend-reporting)
  - [5.12 Consent And Identity](#512-consent-and-identity)
  - [5.13 Performance Measurement](#513-performance-measurement)
- [6. Non-Functional Requirements](#6-non-functional-requirements)
  - [6.1 NFR Inclusions](#61-nfr-inclusions)
  - [6.2 NFR Exclusions](#62-nfr-exclusions)
- [7. Public Library Interfaces](#7-public-library-interfaces)
  - [7.1 Public API Surface](#71-public-api-surface)
  - [7.2 External Integration Contracts](#72-external-integration-contracts)
- [8. Use Cases](#8-use-cases)
- [9. Acceptance Criteria](#9-acceptance-criteria)
- [10. Dependencies](#10-dependencies)
- [11. Assumptions](#11-assumptions)
- [12. Risks](#12-risks)

<!-- /toc -->

## 1. Overview

### 1.1 Purpose

`@gears-frontx/telemetry` is a browser telemetry SDK published as its own package. It helps an application collect product events, add consistent context, and send batches to a collector endpoint chosen by the deployment.

### 1.2 Background / Problem Statement

The SDK exists so applications do not each invent their own event naming, session rules, device identity and capture controls. It gives teams a small integration surface while keeping destination, consent and retention decisions outside the package.

### 1.3 Goals (Business Outcomes)

- An Application Developer can start collecting useful events with minimal setup.
- Event streams from different applications use consistent session, device, navigation and application context.
- A deployment controls where telemetry is sent.
- DOM interaction can be captured without per-element instrumentation.
- Applications can suppress capture for sensitive subtrees and extend attribution for their own components.
- The package evolves independently as a published-library member.
- A deployment can send telemetry to whichever analytics backend it chooses, through a connector the application supplies.
- A product team can see completion and drop-off for forms and multi-step flows without setting up each flow by hand.
- An application composed of independently delivered microfrontends reports telemetry from all of them through one place.

### 1.4 Glossary

| Term | Definition |
|------|------------|
| Client | The application-owned telemetry instance used to start collection, log events and tear down collection. |
| Record | One telemetry event with an event name, event data and SDK-added context. |
| Batch | A group of records sent together to the collector. |
| Session | A period of user activity represented by a session identifier. |
| Device id | A pseudonymous browser-profile identifier used to connect records across sessions. |
| Plugin | An extension that adds context or behavior the SDK cannot know by itself. |
| Autocapture | Recording DOM interaction without per-element event calls. |
| Element hook | Application code attached to a DOM subtree to contribute attribution or suppress capture. |
| Collector | The deployment-operated endpoint that receives batches. |
| Connector | Application-supplied code that delivers records to one analytics backend. The application writes it and the mapping it applies. |
| Mapping | The translation from the SDK's records to what a chosen analytics backend accepts, written by the application from that backend's documentation. |
| Flow | A user journey of one or more steps that the application describes once. A form is a one-step flow. |
| Attempt | One run through a flow by one user, identified by an attempt identity the SDK assigns. |
| Namespace | The short name a microfrontend declares for the events it owns. |
| Measurement | A performance reading with a name, a numeric value and a unit. |
| Consent | Whether the end user has allowed telemetry: unknown, granted or denied. The application asks and tells the system, and keeps the answer where it chooses; in a client with connectors, the system stores each change there through the means the application gives; a grant or a change to unknown made right before the page unloads can stay unstored. |
| Generation | The span of a client's activity between two resets of the user or denials the client has applied. A record produced in an earlier generation never reaches a connector. |
| Telemetry state | Whether an application has telemetry at all, has it without a connector, or has it with a connector. |

## 2. Actors

### 2.1 Human Actors

#### Application Developer

**ID**: `cpt-frontx-telemetry-actor-application-developer`

**Role**: Integrates the SDK into an application — creates the client, configures the collector endpoint, starts collection at boot and tears it down, logs domain events, and writes plugins or element hooks for context the SDK cannot infer.
**Needs**: A surface small enough to adopt in one sitting, defaults that are safe when left alone, and explicit control over what is captured and where it is sent.

#### Application End User

**ID**: `cpt-frontx-telemetry-actor-end-user`

**Role**: Uses the instrumented application. Does not interact with the SDK directly; their interaction with the page is what autocapture records, and their browser is what holds the device and session identifiers.
**Needs**: That interaction with the application is not degraded by collection, and that data the application did not intend to collect is not collected.

#### Product Analyst

**ID**: `cpt-frontx-telemetry-actor-product-analyst`

**Role**: Reads the collected telemetry in the analytics backend the deployment chose, to see where users leave a form or a multi-step flow and how the application performs. Does not write application code.
**Needs**: Flow records that can be turned into a funnel without per-flow setup, the same event names wherever a flow runs, and a list of the events the application records.

### 2.2 System Actors

#### Collector Endpoint

**ID**: `cpt-frontx-telemetry-actor-collector`

**Role**: Receives batches over HTTP POST and is responsible for storage, querying and retention. Operated by the deployment. The SDK treats it as opaque and holds no expectation about it beyond accepting the request.

#### Browser Runtime

**ID**: `cpt-frontx-telemetry-actor-browser-runtime`

**Role**: Supplies the capabilities the SDK is built on — `document` and its event system, `localStorage`, `fetch` with `keepalive`, `crypto.randomUUID`, `Intl.Locale`, and the History API events the navigation plugin observes.

#### Analytics Backend

**ID**: `cpt-frontx-telemetry-actor-analytics-backend`

**Role**: Whichever analytics or monitoring service the deployment chooses. It receives records through a connector the application supplies. The SDK knows nothing about it: which service it is, what it accepts and how records are mapped to it are the application's decisions.

#### Shell Application

**ID**: `cpt-frontx-telemetry-actor-shell`

**Role**: The host application that composes microfrontends. It owns the telemetry client, its connectors, and the consent and identity state for the whole application.

#### Microfrontend

**ID**: `cpt-frontx-telemetry-actor-microfrontend`

**Role**: An independently developed and delivered part of the application, loaded by the shell at runtime. It reports what happens inside it to the shell's telemetry and holds no connector of its own.

## 3. Operational Concept & Environment

The SDK runs in a browser application. It must remain safe to import in server-side rendering contexts, but active collection requires browser capabilities.

The package ships as a library. It does not host a collector, operate a dashboard, make consent decisions, or bind itself to an application framework.

### 3.1 Module-Specific Environment Constraints

- A browser environment is required for active collection.
- Server-side imports and client calls must not throw.
- A client with connectors the application supplies needs the Web Locks API; in a browser without it, that client passes no record and no identity to connectors, whatever consent is set, and a development build shows one notice (`cpt-frontx-telemetry-fr-consent-gate`).
- The package must be publishable as a standalone dependency with type declarations.

## 4. Scope

### 4.1 In Scope

- Client lifecycle for starting, stopping and logging events.
- Product event collection and batched delivery to a configured collector.
- Session continuity and pseudonymous device identity.
- Built-in context enrichment for application, navigation, browser, locale and session context.
- Plugin registration for application-owned context.
- DOM interaction autocapture.
- Subtree opt-out, element attribution and pattern-based redaction.
- Independent package publication.
- Delivery through application-supplied connectors to an analytics backend the application chooses.
- An application-declared event catalog with a namespace per microfrontend.
- Flow events for forms and multi-step flows, from which funnels can be built.
- Dialog, key-action and minimal error events.
- Reporting from microfrontends through the shell's telemetry.
- A consent gate driven by the decision the application supplies.
- Performance measurement that an application turns on explicitly.

### 4.2 Out of Scope

- Collector storage, querying, dashboards and retention.
- Consent decisions, and where the consent answer is kept.
- Guaranteed delivery, offline queueing or retry policy.
- Error monitoring beyond recording that an error occurred: messages, stack traces and grouping. Tracing.
- Framework-specific application wiring.
- Server-side collection.
- Any specific analytics backend, its client, or a mapping to it.
- Rating measurements, thresholds, alerting or dashboards.
- Funnel definitions and reports inside an analytics backend.
- Detecting that a user abandoned a flow.
- Form, wizard or step user interface, and navigation between steps.
- Verifying which microfrontend sent a record. The microfrontend runtime gives a handler the action type and payload with no authenticated sender identity, an accepted limitation recorded in the decision on action dispatch and chaining, and microfrontends share one realm, so attribution stays declared (`cpt-frontx-telemetry-fr-mfe-declared-attribution`).

## 5. Functional Requirements

### 5.1 Client Lifecycle

#### Client creation and configuration

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-client-creation`

The system **MUST** let an application create a telemetry client with application identity and sensible defaults, and **MUST** remain safe when imported or called without a browser runtime.

**Rationale**: Adoption should not require a custom instrumentation framework, and server rendering should not need defensive imports.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Single-use client lifecycle

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-client-lifecycle`

The system **MUST** start collection only when requested, **MUST** prevent duplicate starts on the same client, and **MUST** tear down owned collection resources when the application is finished with the client.

**Rationale**: Duplicate collection silently corrupts event counts, while incomplete teardown leaves listeners and queued records behind.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

### 5.2 Event Collection And Delivery

#### Custom event logging

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-custom-events`

The system **MUST** let a caller record a named event with optional data, and **MUST** assign event identity and trigger timing itself.

**Rationale**: Application code owns event meaning, but the SDK must own identity and timing so records stay comparable.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Batched delivery

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-batched-delivery`

The system **MUST** collect records in memory and send them to the collector in batches, including when the page lifecycle indicates that pending records should be flushed.

**Rationale**: Batching reduces request volume while still protecting recent records when a page is about to stop running.

**Actors**: `cpt-frontx-telemetry-actor-collector`

#### Configurable collector endpoint

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-collector-endpoint`

The system **MUST** send telemetry only to the collector destination selected by application configuration, and **MUST** identify the batch format a collector receives. This restriction governs the shipped collector delivery, which goes to no other destination; delivery through connectors the application supplies (`cpt-frontx-telemetry-fr-connectors`) is outside it.

**Rationale**: Deployments may be private, on-premise or air-gapped, so the destination cannot be built into the SDK.

**Actors**: `cpt-frontx-telemetry-actor-collector`

#### Collection without delivery

- [x] `p2` - **ID**: `cpt-frontx-telemetry-fr-delivery-disable`

The system **MUST** offer a mode that suppresses delivery while preserving normal collection behavior, and **MUST** describe that mode as delivery suppression rather than collection suppression.

**Rationale**: Development and consent-gated deployments need a no-send mode, but teams must not mistake it for a privacy off switch.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

### 5.3 Context Enrichment

#### Session continuity

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-session-continuity`

The system **MUST** maintain a session identity across page activity and replace it after a configurable inactivity window. In a client with connectors the application supplies, `cpt-frontx-telemetry-fr-consent-gate` decides whether it is kept across page loads and replaces it on every denial the client applies, and `cpt-frontx-telemetry-fr-identity-consent` replaces it when the user is reset.

**Rationale**: Product analysis usually asks questions by session, and sessions must survive ordinary navigation.

**Actors**: `cpt-frontx-telemetry-actor-end-user`

#### Persistent device identity

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-device-identity`

The system **MUST** maintain a pseudonymous device identity per configured storage scope and attach it to records. In a client with connectors the application supplies, `cpt-frontx-telemetry-fr-consent-gate` decides whether it is kept across page loads and replaces it on every denial the client applies, and `cpt-frontx-telemetry-fr-identity-consent` replaces it when the user is reset.

**Rationale**: Return-visit analysis needs continuity across sessions without requiring a signed-in user.

**Actors**: `cpt-frontx-telemetry-actor-end-user`

#### Built-in context enrichment

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-builtin-context`

The system **MUST** enrich records with common application, session, device, browser, viewport, timezone, locale and navigation context, and **MAY** let an application switch off an enrichment whose signal it already owns. The system **MUST** let an application state what counts as a page, so that page views follow the screens its users see; where the application states nothing, a page is a path.

**Rationale**: Events are useful only when consumers can relate them to the application state and user context around them.

**Actors**: `cpt-frontx-telemetry-actor-end-user`

#### Locale normalization from an application source

- [x] `p2` - **ID**: `cpt-frontx-telemetry-fr-locale-source`

The system **MUST** allow an application-supplied locale source to override the browser fallback for record context.

**Rationale**: The browser language is not always the application's active language.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

### 5.4 Extension

#### Plugin registration

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-plugin-registration`

The system **MUST** let applications register named plugins that add context or behavior during collection.

**Rationale**: No fixed SDK can know every deployment's tenant, account, feature flag, user or domain context.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Element-level attribution

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-element-attribution`

The system **MUST** let application components contribute attribution or suppress autocapture for interaction inside their DOM subtree.

**Rationale**: In composed applications, the component often knows ownership and context better than the page shell.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

### 5.5 Automatic Capture

#### DOM interaction autocapture

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-dom-autocapture`

The system **MUST** capture common DOM interaction without requiring application code at every element.

**Rationale**: Manual interaction instrumentation is expensive and usually incomplete.

**Actors**: `cpt-frontx-telemetry-actor-end-user`

#### Capture opt-out

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-capture-opt-out`

The system **MUST** let an application suppress autocapture for a DOM subtree.

**Rationale**: Applications need an authoritative way to exclude sensitive or irrelevant regions without changing SDK internals.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Sensitive-value redaction

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-redaction`

The system **MUST** reduce accidental sensitive-data capture through default suppression and redaction behavior, and **MUST** present that behavior as a safety net rather than a compliance guarantee. This requirement covers what the shipped automatic capture collects from the page. A record made through a declared call carries the data the application passes for it, which this requirement does not inspect.

**Rationale**: Pattern-based protection helps, but only application-owned controls can decide all privacy-sensitive cases.

**Actors**: `cpt-frontx-telemetry-actor-end-user`

### 5.6 Distribution

#### Independent publication

- [x] `p1` - **ID**: `cpt-frontx-telemetry-fr-independent-publication`

The system **MUST** be published as an independent package with its own version line and required distribution notices.

**Rationale**: Telemetry fixes and improvements should not force unrelated ecosystem upgrades.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

### 5.7 Connectors

#### Application-supplied connectors

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-connectors`

The system **MUST** let an application supply one or more connectors, and **MUST** hand every record the consent gate passes (`cpt-frontx-telemetry-fr-consent-gate`) to every connector, unless consent stops being granted, or the user is reset, while the record is being handed over. Each record **MUST** carry the time it was produced, so that a backend can place records in time whatever order they arrive in; the order of records produced at the same instant is not defined, except within one flow attempt (`cpt-frontx-telemetry-fr-flow-events`). Delivery through a connector is best effort. A client with connectors the application supplies **MUST NOT** also use the shipped collector delivery, so one client delivers one way.

**Rationale**: The deployment chooses its analytics backend; the SDK should not have to know which one.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-analytics-backend`

#### Backend-agnostic mapping

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-connector-mapping`

The system **MUST** give a connector the SDK's typed signals - events, measurements, identity changes, consent changes, and requests to flush and to shut down - and **MUST** leave the mapping to a backend entirely to the application. The system **MUST NOT** contain knowledge of any specific analytics backend.

**Rationale**: A mapping written by the application from its backend's own documentation stays correct when that backend changes; one built into the SDK would not.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-analytics-backend`

#### Telemetry states

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-telemetry-states`

An application **MUST** be in exactly one of three telemetry states: no telemetry, in which nothing is captured; telemetry without a connector, in which nothing is sent; and telemetry with a connector, in which records are delivered through it. In the state without a connector, a production build **MUST** capture nothing, and a development build **MUST** show records locally together with a notice that no connector is configured. Until the shipped collector delivery is retired under the decision record on declared capture and connector delivery ([ADR/0001](./ADR/0001-declared-capture-connector-delivery.md)), the collector counts as a configured connector for these states and for nothing else, and the shipped delivery-suppression mode (`cpt-frontx-telemetry-fr-delivery-disable`) stays outside them: an application in that mode keeps collecting and sends nothing, as shipped.

**Rationale**: A team must be able to tell at a glance whether telemetry is absent, present but going nowhere, or live.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-shell`

#### Development visibility

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-dev-visibility`

In a development build the system **MUST** make every record visible locally and readable by tests. This capability **MUST** be absent from a production build. The system **MUST** let a project find out which of the two builds its toolchain selected, so that a project can test that it ships the production build.

**Rationale**: Instrumentation that cannot be observed while it is being written breaks without anyone noticing.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

### 5.8 Declared Events

#### Declared events

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-declared-events`

The system **MUST** let an application declare the events it records and the shape of their data, so that recording an undeclared event or mismatched data is reported before the application runs wherever the event name and the shape of the data are known before it runs. A recording whose name or data is known only at runtime is outside that check. Recording without a declaration keeps working. An application **MUST** be able to state one version for the events it declares, and a record of a declared event **MUST** carry that version when one is stated, so that a reader of the analytics can tell which declaration a record follows. Declared event names **MUST** follow one naming rule fixed in DESIGN. The rule is checked where an event is declared and not when a record is made, so a record with a badly formed name is still delivered, except where the shell checks a microfrontend's report and drops a declared event whose name is outside that microfrontend's namespace or too long.

**Rationale**: Event names and data are a contract with whoever reads the analytics; an error in them should fail a build, not a report.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Microfrontend namespace

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-event-namespace`

Each microfrontend **MUST** declare one namespace, and the first segment of the name of every event it declares **MUST** be exactly that namespace. Two microfrontends composed in one application **MUST NOT** declare the same namespace. Events the SDK defines **MUST** use names an application cannot declare.

**Rationale**: Teams that build microfrontends separately must not collide on event names, and an analyst must be able to tell whose event it is from its name.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-product-analyst`

#### Event inventory

- [ ] `p3` - **ID**: `cpt-frontx-telemetry-fr-event-inventory`

The system **MUST** make the declared events and their data shapes available as a machine-readable list.

**Rationale**: Analysts and reviewers need to see what an application records, and what changed between releases, without reading its source.

**Actors**: `cpt-frontx-telemetry-actor-product-analyst`

### 5.9 Flows

#### Flow declaration

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-flow-declaration`

The system **MUST** let an application describe a flow once, with a stable identity and an ordered list of steps. A form **MUST** be describable as a one-step flow. The system **MUST** only observe a flow; presenting steps and moving between them remain the application's.

**Rationale**: One vocabulary for forms and wizards gives one kind of funnel, however the flow is built.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Flow events

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-flow-events`

For a declared flow the system **MUST** record: flow started, step viewed, step validation failed, step failed, step completed, step went back, flow completed and flow discarded. Each **MUST** identify the flow, the step, the step's position, the number of steps, and an attempt identity the system assigns when the flow starts. Each **MUST** also carry its place in the sequence of records of its attempt, so that the records of one attempt can be put in order whatever their times and whatever order they arrive in. Step completed and flow completed **MUST** carry the time spent. Step validation failed **MUST** identify the field and the kind of failure, and **MUST NOT** carry the entered value or the message shown. An attempt running when the user is reset or a denial is applied (`cpt-frontx-telemetry-fr-identity-consent`) **MUST** end without a further record, in the shell as in a microfrontend: no flow completed or flow discarded is recorded for it, and the flow records nothing until it is started again.

**Rationale**: A funnel can be built only when the events of one attempt can be told apart and ordered; validation messages often repeat what the user typed. One attempt must never carry two users.

**Actors**: `cpt-frontx-telemetry-actor-product-analyst`, `cpt-frontx-telemetry-actor-end-user`

#### No abandonment event

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-no-abandonment-event`

The system **MUST NOT** record that a flow was abandoned. Flow discarded **MUST** be recorded only when the user explicitly cancels.

**Rationale**: Leaving cannot be observed reliably: a hidden page may return, and a closed one reports nothing. An attempt that starts and never completes is read as incomplete where the data is analysed.

**Actors**: `cpt-frontx-telemetry-actor-product-analyst`, `cpt-frontx-telemetry-actor-end-user`

#### One set of flow event names

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-uniform-flow-events`

Flow events **MUST** carry the same names wherever the flow runs, including inside a microfrontend.

**Rationale**: An analyst builds one funnel report for the application, not one per microfrontend.

**Actors**: `cpt-frontx-telemetry-actor-product-analyst`, `cpt-frontx-telemetry-actor-microfrontend`

### 5.10 Interaction And Error Events

#### Dialog events

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-dialog-events`

The system **MUST** let an application record that a dialog was opened and that it was closed.

**Rationale**: Closing a dialog is a deliberate user action and is recorded as such, separately from flow progress.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-product-analyst`

#### Key-action events

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-action-events`

The system **MUST** let an application record a primary or destructive action under a stable identity the developer assigns. The visible label **MUST NOT** serve as that identity.

**Rationale**: Key actions must stay comparable across copy changes and translations.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-product-analyst`

#### List and tab events

- [ ] `p3` - **ID**: `cpt-frontx-telemetry-fr-list-tab-events`

The system **MUST** let an application record a search by the length of its query only, a filter or sort being applied, a page change in a list, and a tab switch. Using these is optional.

**Rationale**: They complete the interaction vocabulary for teams that want it, without making every list and tab mandatory to instrument.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Error events

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-error-events`

When the application supplies at least one connector, the system **MUST** record unhandled errors and unhandled promise rejections without application code. An application that delivers only through the shipped collector gets no such records, so what it sends does not change. The system **MUST** let application code report an error it caught. Error events **MUST** be recorded up to a limit fixed in DESIGN, so that an error that repeats cannot flood a connector. An error event **MUST** carry the kind of error only, and **MUST NOT** carry its message or stack trace.

**Rationale**: Knowing that a flow stopped because of an error explains a drop-off. Errors caught by a UI framework can be reported only by code that uses that framework, which is outside this package.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-end-user`

### 5.11 Microfrontend Reporting

#### Reporting through the shell

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-mfe-reporting`

Records produced inside a microfrontend **MUST** be delivered through the shell's connectors, under the shell's consent and identity state. A microfrontend **MUST NOT** hold a connector or a backend client. A record a microfrontend reports **MUST** state, from the moment it is produced, the generation and the page it was produced on, both taken from the shell; a record that cannot state its generation is dropped, a record that states no page carries none, and a record whose stated page is malformed is dropped. Both are declared by the microfrontend and are not verified. The shell **MUST** drop a reported record whose declared generation is not the current one, and credits a record it passes to the page it declares. The shell adds the rest of the record's context. A report a microfrontend hands to the shell **MUST** state the version of the reporting format it uses. The shell **MUST** refuse a report in a version it does not support, with a notice in a development build, and **MUST** accept a report that carries fields it does not know. An application that asks to be told **MUST** be told the generation and the page a record produced at that moment would state, when the client starts and whenever either of the two changes, so that the shell can pass both on to its microfrontends.

**Rationale**: Flows and forms live in microfrontends; one place for connectors, consent and identity keeps them consistent across the application. A record reaches the shell some time after it is produced, so a record judged by when it arrives could be credited to the next page or the next user. A microfrontend and its shell are built and released separately, so the shell must be able to tell which reporting format it receives.

**Actors**: `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-shell`

#### What a microfrontend may report

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-mfe-report-scope`

A microfrontend **MUST** be able to report flow progress, dialog, key-action and error events, the list and tab events of `cpt-frontx-telemetry-fr-list-tab-events` once the system offers them, and the events it declared. It **MUST NOT** be able to produce any other record the SDK defines, identify or reset the user, or change consent.

**Rationale**: Session, navigation, identity and consent belong to the application as a whole, not to one of its parts.

**Actors**: `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-shell`

#### Declared attribution

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-mfe-declared-attribution`

Every record a microfrontend reports **MUST** carry the namespace that microfrontend declared, and the system **MUST** present that attribution as declared by the microfrontend, not as verified.

**Rationale**: Per-microfrontend analysis needs attribution from the first release, and its limits must be visible to whoever relies on it.

**Actors**: `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-product-analyst`

#### No loss on removal

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal`

Records a microfrontend produced before it was removed from the page **MUST NOT** be lost because of the removal. A microfrontend removed before the shell has answered whether it takes reports is outside this requirement: the records it holds for that answer are dropped.

**Rationale**: The last events of a flow are often produced at the moment its microfrontend goes away.

**Actors**: `cpt-frontx-telemetry-actor-microfrontend`, `cpt-frontx-telemetry-actor-product-analyst`

### 5.12 Consent And Identity

#### Consent gate

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-consent-gate`

The system **MUST** gate what connectors receive by the end user's consent. The application asks for consent and tells the system: the state is unknown, granted or denied, and it applies to every part of the application alike. The application **MUST** be able to configure that a state it has not set counts as granted; without that configuration the state is unknown. Every rule here and in `cpt-frontx-telemetry-fr-identity-consent` reads the effective state after that configuration is applied, so an application that configures it has no unknown state except while the stored answer cannot be read: nothing waits for an answer, and records and identity are passed at once. A connector **MUST** receive a record only while consent is granted.

Records produced while consent is unknown, other than while the stored answer cannot be read, **MUST** reach connectors if consent is then granted, up to limits fixed in DESIGN, and **MUST NOT** reach any connector if it is denied; the application **MUST** be able to turn this off, so that nothing produced before an answer is kept. When more records wait than those limits allow, the oldest **MUST** be dropped, and records microfrontends report **MUST NOT** displace records the shell produced, nor the other way round. After a grant, the held records **MUST** reach connectors without the call that grants consent waiting for them, and the system **MUST NOT** pass more of them than a limit fixed in DESIGN before the page can run again, except in a pass made when the page is hidden or closing. No record is passed to a connector twice, and consent is honoured for each record at the moment it is passed. When the page is hidden or closing while consent is granted, the system **MUST** pass the records it holds before it asks connectors to flush, honouring consent for each; while consent is unknown it passes nothing then. Passing a record to a connector is not delivery, so delivery when the page closes is best effort.

When consent stops being granted, or the user is reset, delivery **MUST** stop at once, also between two connectors of one record, so one connector can have received a record that the next one does not get. Records held when consent is denied are dropped and never reach a connector, also after a later grant. A record a microfrontend reports reaches the shell within the reporting interval fixed in DESIGN. A reported record produced at a time when the system drops the records it is offered (while consent was denied or before a denial, while consent was unknown with holding turned off, while the stored answer could not be read, or before the system was started) **MUST NOT** reach any connector, whatever the state when the record arrives. For every other reported record these rules read the state when the record arrives. A consent change **MUST** take effect at once and **MUST** be passed to connectors; after a grant, the held records follow as described above.

The application keeps the answer where it chooses, in a place every tab of the application reads and that outlasts the closing of every tab, so a consent change made in one tab **MUST** take effect in every other open tab of the application in the same browser, without a reload. An application that supplies connectors **MUST** give the system the means to read its stored answer together with two opaque values, as they stood at one moment, and the means to store them; the system makes those values and stores every change made through it, except that a grant or a change to unknown made right before the page unloads can stay unstored, keeps no store of its own, and a change made around it is outside these rules. A denial or a reset a tab makes through the system after start, other than from inside a connector's handler, **MUST** be stored before the call that makes it returns, unless the stored answer cannot be read or stored at that moment, so that it survives the page unloading right after the call, by a reload, a redirect or the tab closing: it takes effect at the next page start and reaches every other open tab. The system uses the two values only to detect a denial or a reset that a tab missed: they identify no user, are never part of a record and never reach a connector. Changes made through the system in different tabs at the same time **MUST NOT** overwrite one another, except that a denial or a reset stored inside its call and a change another tab stores at that same moment can displace one another. A displaced denial or reset is stored again, unless its page unloads first or its tab had already finished storing it; until then, a tab that had applied it can pass records under the answer that displaced it. A grant or a change to unknown a tab makes before it learned of another tab's denial is dropped, not displaced: the tab takes the answer it read and nothing is stored for it. Another tab learns a change by reading the stored answer. A tab takes the answer it reads, so changes that follow each other closely can reach another tab as one change, but a denial is not lost that way: a tab that missed a denial **MUST** still apply it before it passes anything further to connectors, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored, even when consent has been granted again since. What a tab reads when it starts is its starting point: a denial or a reset made before then is not applied again. A consent change **MUST** reach every other open tab whose page is visible within a limit fixed in DESIGN; a tab whose page is hidden, or suspended by the browser, **MUST** apply what it missed before it passes anything further to connectors, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored. What another tab passes to connectors before a denial reaches it is outside this requirement, and outside the rule above that a connector receives a record only while consent is granted.

When the stored answer cannot be read, or a read after start lacks either of the two values, the system **MUST NOT** count it as a grant or as a denial. Until it next reads an answer, it passes no record and no identity to connectors, tells them once that consent is unknown unless the state was denied, keeps the records it already holds, drops records produced meanwhile, and changes nothing about the user's identity or the session and device identity, in memory or in storage, because of the failure. The answer it reads next applies as any answer does. A development build reports repeated failures to read, at a limited rate.

A client with connectors the application supplies **MUST** lock its gate, treating the effective state as denied whatever is set, and **MUST** show one notice in a development build, when the application gives it no means to read or to store the answer, when the first answer it reads has a valid state but lacks either of the two values, or in a browser without the Web Locks API. An answer the system has not yet stored carries both values empty, and an empty value is not a missing one. Any other answer that cannot be read is handled as above.

A client with connectors the application supplies **MUST** keep its session and device identity across page loads only while the effective consent state is granted. While the state is unknown or denied, other than while the stored answer cannot be read, it **MUST** hold them for the current page only and **MUST** remove any kept earlier, including by an earlier version of the application. Every denial it applies, including one a tab missed, **MUST** replace its session and device identity with new ones, as a reset does. After a client with connectors the application supplies has applied a denial or a reset, a session and device identity kept before it **MUST NOT** be taken up again, in any tab. An earlier version of the application had no consent gate and no reset: the application gated it by when it started the system, so it applied no denial and no reset, and a pair it kept carries no sign of either. The first start under a stored grant **MUST** take over a session and device identity that an earlier version of the application kept, unless the application reset the user before that start, so that a returning user keeps them across the upgrade; a start in any other state removes them as above. The application **MUST** be able to tell the system the state before it starts the system. Where the application gives the means to read the stored answer, the system **MUST** read it when it starts, and the answer it reads applies, so that an application with a stored grant starts in the granted state and a returning user keeps their device identity and, within the inactivity window, their session. A microfrontend **MUST NOT** be able to change consent. The gate applies to connectors the application supplies; it does not apply to the shipped collector delivery, which the application keeps gating by when it starts the system until that delivery is retired under [ADR/0001](./ADR/0001-declared-capture-connector-delivery.md).

**Rationale**: No telemetry may be collected from an end user who has not allowed it, in any part of the application or in any tab, and an application should not lose what happened before the user answered. A user who has not answered, or who declines, must not be left with a stored identifier. A denial must take effect in a tab that missed the news of it, and an answer that cannot be read must not be taken for an answer. Asking, and choosing where the answer is kept, are the product's; the system acts on the answer and writes it only through the means the product gives.

**Actors**: `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-shell`

#### Identity under consent

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-fr-identity-consent`

Identifying the user **MUST** follow the effective consent state (`cpt-frontx-telemetry-fr-consent-gate`): an identity the application supplies **MUST NOT** reach a connector while consent is unknown, **MUST** be passed to connectors when it is granted, and **MUST** be dropped when it is denied. Identifying a user other than the one the system knows **MUST** count as resetting the user and then identifying the other one, with a notice in a development build; identifying a user when none is known, or the same user again, is not a reset. A reset this tab makes after start, other than from inside a connector's handler, **MUST** be passed to connectors inside the call that resets the user, in every consent state, because it carries no identity; a client whose gate is locked is the exception and passes connectors nothing after the denied state. Resetting the user in one tab **MUST** take effect in every other open tab of the application in the same browser, without a reload. Resetting the user **MUST** also replace the session and device identity with new ones in every open tab of the application in the same browser, and only the ones that replace them may then be kept across page loads. The tabs are not required to end on the same new identity: until each is reloaded, tabs under one storage scope can report different device identities. A reset this tab makes after start, other than from inside a connector's handler, **MUST** be stored before the call that resets the user returns, as `cpt-frontx-telemetry-fr-consent-gate` states for a denial, so that it survives the page unloading right after the call; a client whose gate is locked stores and announces nothing. A reset **MUST** reach every other open tab whose page is visible within a limit fixed in DESIGN; a tab whose page is hidden, or suspended by the browser, **MUST** apply it before it passes anything further to connectors, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored. A tab that missed a reset **MUST** still apply it, once, before it passes anything further to connectors, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored, also when every other tab of the application has been closed since. What a tab passes to connectors before the reset reaches it, a tab closed before then and a page loaded before then are outside this requirement.

A record produced before a tab applied a reset or a denial **MUST NOT** reach a connector after it, neither with the next user's identity nor without one: it is dropped, including a record a microfrontend reported that reaches the shell late. When a tab has cleared the user's identity because of a denial or a reset that did not come from a call in that tab, the system **MUST** tell the application if the application asked to be told, and **MUST NOT** identify the earlier user again by itself; whether to identify the user again is the application's decision. An error the application's code throws when it is told **MUST NOT** reach the application. This applies to connectors the application supplies and leaves the shipped collector delivery unchanged until it is retired.

**Rationale**: A user identifier must not reach an analytics backend before the user has allowed telemetry. After one user signs out, the next user on the same browser must not share a session or a device identity with them, and a record of one user must not be credited to the next.

**Actors**: `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-application-developer`

### 5.13 Performance Measurement

#### Opt-in performance capture

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-fr-performance-opt-in`

The system **MUST** offer performance measurement as capture an application turns on explicitly, and **MUST** do no measurement work while it is off.

**Rationale**: Performance data has its own cost, so collecting it is the application's decision.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

#### Page performance

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-fr-page-performance`

When performance capture is on, the system **MUST** record the page's loading, responsiveness and visual-stability measurements, and the duration of navigation inside the application.

**Rationale**: These are the measurements teams already compare against public benchmarks, plus the in-application navigation those benchmarks do not cover.

**Actors**: `cpt-frontx-telemetry-actor-end-user`, `cpt-frontx-telemetry-actor-product-analyst`

#### Reported part timing

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-fr-part-timing`

The system **MUST** let an application record how long an independently delivered part took to load and to become usable, attributed to that part.

**Rationale**: In a composed application a duration attributed to one part is actionable; a slow page is not. The package can accept such a timing but cannot observe a part loading.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`, `cpt-frontx-telemetry-actor-product-analyst`

#### Raw measurements

- [ ] `p2` - **ID**: `cpt-frontx-telemetry-fr-raw-measurements`

The system **MUST** record measurements as raw values with their units, and **MUST NOT** rate them or compare them with thresholds.

**Rationale**: What counts as good depends on the application and its history; that judgement belongs where the history is kept.

**Actors**: `cpt-frontx-telemetry-actor-product-analyst`

#### Measurement sampling

- [ ] `p3` - **ID**: `cpt-frontx-telemetry-fr-measurement-sampling`

The system **MUST** let an application limit performance measurement to a share of sessions, applied to a session as a whole.

**Rationale**: Analytics backends charge or cap by volume; sampling whole sessions keeps one session's measurements complete.

**Actors**: `cpt-frontx-telemetry-actor-application-developer`

## 6. Non-Functional Requirements

### 6.1 NFR Inclusions

#### Standalone Package Boundary

- [x] `p1` - **ID**: `cpt-frontx-telemetry-nfr-standalone`

The system **MUST** remain independent from other FrontX packages, UI frameworks and template territory.

**Threshold**: Zero imports from those sources in published code.

**Rationale**: A telemetry SDK should be usable by applications that consume none of the rest of the ecosystem.

#### Dependency Minimalism

- [x] `p2` - **ID**: `cpt-frontx-telemetry-nfr-dependency-minimalism`

The system **MUST** keep runtime dependencies minimal.

**Threshold**: At most one third-party runtime dependency without a reviewed requirement change.

**Rationale**: Every dependency increases consumer bundle and supply-chain review cost.

#### Element-Hook Forward Compatibility

- [x] `p1` - **ID**: `cpt-frontx-telemetry-nfr-hook-compatibility`

The system **MUST** evolve element-hook behavior additively when independently deployed code may read and write the same contract.

**Threshold**: No semantic reinterpretation of existing element-hook fields or suppression behavior.

**Rationale**: Mixed SDK versions can run on one page, so a changed meaning can corrupt data silently.

#### Server-Import Safety

- [x] `p2` - **ID**: `cpt-frontx-telemetry-nfr-server-import-safety`

The system **MUST NOT** throw when imported or called in an environment without browser globals.

**Threshold**: Import and every client call complete without error in server-side rendering contexts, and nothing is recorded, stored or sent there.

**Rationale**: Applications should not need special import paths only to avoid telemetry startup.

#### Connector Failure Isolation

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-nfr-connector-isolation`

A connector that fails, or whose sending stalls or is blocked by the browser, **MUST NOT** affect the application or what other connectors receive. A handler can run inside a recording call or in a later task: the time a handler takes before it returns, and a handler that does not return as `cpt-frontx-telemetry-interface-connector` requires, are outside this requirement.

**Threshold**: Zero application errors, and zero records withheld from other connectors, when one connector fails on every call.

**Rationale**: Analytics hosts are commonly blocked in end users' browsers; that must never break the product.

#### Non-Blocking Emission

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-nfr-non-blocking-emission`

Recording an event or a measurement **MUST NOT** throw into application code, **MUST NOT** return anything application code can wait on, and **MUST NOT** hold more than a bounded number of undelivered records in memory. The data of every record of an event the package defines or the application declared, recorded in the shell or in a microfrontend, **MUST** stay within a size limit fixed in DESIGN; a record over it is dropped, with a notice in a development build. Shipped behaviours are exceptions until they are retired under [ADR/0001](./ADR/0001-declared-capture-connector-delivery.md): the shipped recording call rethrows an error thrown by a plugin's event hook, the shipped collector queue has no bound, and records from shipped automatic capture and from the shipped recording call are outside the size limit.

**Threshold**: Outside the shipped exceptions, zero exceptions reach application code from recording; the memory bound and the size limit are fixed in DESIGN from measurement.

**Rationale**: Recording sits on clicks, submits and navigation; it must not change application behaviour or grow without limit.

#### No Cost For Unused Telemetry

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-nfr-unused-cost`

A shell that has no telemetry **MUST NOT** carry capture, connector or measurement code. The part a microfrontend carries in order to report **MUST** stay small, and in a shell without telemetry it **MUST** send nothing and print nothing.

**Threshold**: Zero telemetry capture code in the bundle of a shell that does not include it; zero requests and zero console output from an instrumented microfrontend in a shell without telemetry. The size limit of the microfrontend part is fixed in DESIGN from measurement.

**Rationale**: A microfrontend is built separately and cannot know what its shell will decide, so what it carries must be cheap and silent.

### 6.2 NFR Exclusions

- Delivery success has no guarantee in this scope.
- Collector availability and retention are collector responsibilities.
- Regulatory compliance is an application and deployment responsibility.

## 7. Public Library Interfaces

### 7.1 Public API Surface

#### Client Factory And Service

- [x] `p1` - **ID**: `cpt-frontx-telemetry-interface-client`

**Type**: Public TypeScript library surface.

**Description**: The application-facing surface for creating and operating a telemetry client.

**Breaking Change Policy**: Major version bump after the surface stabilizes.

#### Plugin Contract

- [x] `p1` - **ID**: `cpt-frontx-telemetry-interface-plugin`

**Type**: Public TypeScript extension contract.

**Description**: The application-facing surface for adding context the SDK cannot infer.

**Breaking Change Policy**: Additive within a stable major version.

#### Element Hook Contract

- [x] `p1` - **ID**: `cpt-frontx-telemetry-interface-element-hook`

**Type**: Public DOM integration contract.

**Description**: The surface by which an element subtree contributes attribution or suppresses autocapture.

**Breaking Change Policy**: Additive only for the existing contract identity.

#### Connector Contract

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-interface-connector`

**Type**: Public TypeScript extension contract.

**Description**: The application-facing surface for supplying a connector: what it is given and when. A handler can run inside a recording call or in a later task, so a handler **MUST** return without waiting for its sending to finish. When consent changes to denied and when the user is reset, a connector **MUST** start no further sends, clear what it has not yet sent and remove its backend's association with the user; a request already in flight need not be cancelled. A connector that cannot do this **MUST** stay disabled, sending nothing, until it can; other connectors continue. When consent changes to unknown, including when the stored answer cannot be read (`cpt-frontx-telemetry-fr-consent-gate`), a connector **MUST** start no further sends and keep what it holds. A connector **MUST** send over HTTPS only, **MUST NOT** put a secret in a URL, and **MUST** authenticate to its backend as that backend requires. The package cannot enforce these duties, and the contract says so.

**Breaking Change Policy**: Additive within a stable major version.

### 7.2 External Integration Contracts

#### Event Batch Envelope

- [x] `p1` - **ID**: `cpt-frontx-telemetry-contract-batch-envelope`

**Direction**: provided by library

**Description**: The collector-facing event batch format selected by application configuration.

**Compatibility**: A collector should receive only the format version the application selected.

#### Locale Source

- [x] `p2` - **ID**: `cpt-frontx-telemetry-contract-locale-source`

**Direction**: required from client

**Description**: The application-owned source of the current locale, when browser language is not authoritative.

**Compatibility**: The source may change during a session.

## 8. Use Cases

#### Instrument An Application

- [x] `p1` - **ID**: `cpt-frontx-telemetry-usecase-instrument-application`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Preconditions**:
- The application knows its name and version.
- A collector destination is available if delivery is enabled.

**Main Flow**:
1. The developer creates a telemetry client.
2. The developer registers any application plugins.
3. The developer starts collection when the application is ready.
4. The developer logs domain events.
5. The SDK enriches records, batches them and delivers them when delivery is enabled.
6. The developer tears down the client when the application no longer needs it.

**Postconditions**:
- The collector receives enriched records when delivery is enabled.
- The client releases collection resources when torn down.

#### Attribute A Component's Events

- [x] `p2` - **ID**: `cpt-frontx-telemetry-usecase-attribute-component`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Preconditions**:
- Autocapture is enabled.
- A component has ownership or context that should appear on captured records.

**Main Flow**:
1. The developer attaches an element hook to the component subtree.
2. An end user interacts inside that subtree.
3. The SDK captures the interaction when it is allowed.
4. The captured record carries attribution or suppression according to the hook.

**Postconditions**:
- Component-owned interaction is either attributed correctly or intentionally not captured.

#### Connect An Analytics Backend

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-usecase-connect-backend`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Preconditions**:
- The deployment has chosen an analytics backend.
- The application has telemetry and no connector.

**Main Flow**:
1. The developer runs the application in development and sees records shown locally with a notice that no connector is configured.
2. The developer writes a connector and its mapping from the backend's documentation.
3. The developer supplies the connector to the telemetry client, connects the application's consent choice to the consent gate, and gives the client the means to read and to store the consent answer with the two values the system keeps beside it.
4. Records reach the backend once the end user has granted consent.

**Postconditions**:
- The application is in the state with a connector, and nothing in the SDK names the backend.

**Alternative Flows**:
- **Consent is not granted**: the connector receives no record and no identity; it still receives consent changes and resets.
- **The backend is blocked in the end user's browser**: the application and other connectors are unaffected.

#### Measure A Flow

- [ ] `p1` - **ID**: `cpt-frontx-telemetry-usecase-measure-flow`

**Actor**: `cpt-frontx-telemetry-actor-product-analyst`

**Preconditions**:
- A microfrontend describes a flow and reports progress through it.
- A connector delivers records to a backend the Product Analyst can query.

**Main Flow**:
1. End users go through the flow; some complete it, some discard it, some simply leave.
2. The SDK records each attempt's flow events under the same names as everywhere else in the application.
3. The Product Analyst selects the flow's events in the backend and builds a funnel.

**Postconditions**:
- Completion, explicit discards and time spent per step are visible; attempts with no completion are read as incomplete: the user may have left, may still be in the flow, may have been reset or have denied consent during it, or the completion record may not have been delivered.

**Alternative Flows**:
- **A step is skipped or revisited**: the records show the path actually taken.
- **The microfrontend is removed mid-flow**: the events it produced before removal are still delivered.

## 9. Acceptance Criteria

- [x] An application can create a client, start it, log an event and see an enriched record reach the configured collector.
- [x] Event identity and trigger timing are SDK-owned.
- [x] Queued records are delivered in batches and flushed at important page lifecycle points.
- [ ] An application whose screens share one path can state what counts as a page, and each change of page is recorded as a page view that later records name.
- [x] In a client without connectors the application supplies, session identity survives ordinary navigation and is replaced after inactivity.
- [x] In a client without connectors the application supplies, device identity is stable for the configured browser storage scope, where no client with connectors uses that scope.
- [x] Autocapture records common DOM interaction without per-element instrumentation.
- [x] A subtree opt-out suppresses capture for that subtree.
- [x] Pattern-based redaction reduces accidental sensitive-value capture.
- [x] Element attribution works across independently loaded SDK copies.
- [x] Published code contains no ecosystem, UI-framework or template-territory imports.
- [x] Server-side import and every client call complete without error.
- [x] The package distribution contains required library files, license and notice.
- [ ] An application with telemetry and no connector sends nothing; in development it shows records locally with a notice that no connector is configured.
- [ ] An application-supplied connector receives every record the consent gate passes, except one that stops before it reaches that connector because consent stops being granted, or the user is reset, while it is being handed over, each carrying the time it was produced, and a connector that fails on every call causes no application error and withholds nothing from other connectors.
- [ ] Nothing in the published package names an analytics backend.
- [ ] A form and a multi-step flow each produce the same eight flow events, from which a funnel can be built; no abandonment event is produced.
- [ ] A step validation failure carries no entered value and no message text.
- [ ] Flow events reported by a microfrontend carry the same names as flow events from the shell and the namespace that microfrontend declared.
- [ ] A connector receives no record and no user identity from a tab while consent is not granted in that tab.
- [ ] While consent is unknown or denied, a user who reloads the page gets a new session and a new device identifier from a client with connectors; with a stored answer of granted that the client reads at start, a returning user keeps their device identifier and, within the inactivity window, their session identifier, also on the first start after an upgrade from an earlier version of the application.
- [ ] A session and a device identifier kept before a denial or a reset that a client with connectors applied are not taken up again after it, in any tab; a pair an earlier version of the application kept is taken up only at the first start under a stored grant.
- [ ] After consent is denied in one tab, every other open tab stops passing records to connectors within the limit fixed in DESIGN; after it is granted in one tab, every other open tab whose page is visible starts passing them within that limit.
- [ ] A denial or a reset a tab makes after start, other than from inside a connector's handler, while the stored answer can be read and stored, is stored before the call returns, and a client whose gate is locked stores nothing: when the page reloads, navigates away or closes right after the call, the page loaded next starts with the denial applied, or without the session and device identifier from before the reset, and every other open tab applies it.
- [ ] Granting consent passes no held record to a connector inside the call that grants it; the held records then reach connectors once each, and the system never passes more of them than the limit fixed in DESIGN before the page can run again, except in a pass made when the page is hidden or closing.
- [ ] A denial, a change of consent to unknown or a reset made while held records are being released, or while one record is being handed to several connectors, stops delivery before the next record or the next connector; the records held when consent is denied reach no connector, also after a later grant.
- [ ] When more records wait than a limit fixed in DESIGN allows, the oldest is dropped, and records that microfrontends report never displace records the shell produced, nor the other way round.
- [ ] When the page is hidden while consent is granted, the held records are passed before connectors are asked to flush; while consent is unknown, nothing is passed.
- [ ] When consent is denied and then granted again in one tab, another open tab that missed the denial applies it before it passes anything further, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored: it drops what it holds, clears the user's identity, replaces its session and device identifier and tells connectors that consent is denied before it tells them that it is granted. A tab started after both changes starts granted and applies no denial.
- [ ] A tab whose page the browser suspended applies a denial or a reset it missed before it passes any held record.
- [ ] Consent changes and resets made through the system in two tabs at the same time are stored through the means the application gives, and every tab applies each denial or reset among them. A denial or a reset stored inside its call and a change another tab stores at that same moment can displace one another: a displaced grant or change to unknown stays lost, and a displaced denial or reset is stored again unless its page unloads first or its tab had already finished storing it. A grant or a change to unknown made before the tab learned of another tab's denial is dropped and the tab takes the answer it read.
- [ ] While the stored answer cannot be read, connectors are told once that consent is unknown, unless it was denied, and receive no record and no identity, records produced meanwhile are dropped, records already held are kept, and the session and device identifier are left as they are; a failure to read never leads to a grant, and a development build reports repeated failures at a limited rate.
- [ ] A client with connectors passes no record and no identity to them, whatever consent is set, and a development build shows one notice, when the client has no means to read or to store the answer, when the first answer it reads has a valid state but lacks either of the two values, an empty value not counting as missing, or in a browser that does not meet the environment constraint in section 3.1.
- [ ] A reset this tab makes after start, other than from inside a connector's handler, reaches connectors inside the call that resets the user, in every consent state, including while the stored answer cannot be read; a client whose gate is locked passes nothing.
- [ ] After a denial, later records from the denying tab and from each tab the denial has reached, once consent is granted again, carry a session and a device identifier that differ from the ones before the denial.
- [ ] After the user is reset in one tab, the reset reaches every other open tab whose page is visible within the limit fixed in DESIGN, a tab whose page is hidden applies it before it passes anything further, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored, and later records from the resetting tab and from each tab it has reached carry a session and a device identifier that differ from the ones before the reset.
- [ ] A tab that missed a reset applies it once, before it passes anything further, other than a consent or identity change made from inside a connector's handler or while a change of the tab's own is still being stored, also when every other tab has been closed since.
- [ ] No record produced before a tab applied a reset or a denial reaches a connector after it, with the next user's identity or without one, including a record a microfrontend reported that reaches the shell late.
- [ ] Identifying a user other than the one the client knows replaces the session and device identifier as a reset does, with a notice in a development build; identifying the same user again, or a user when none is known, does not.
- [ ] An application that asked to be told is told when a tab cleared the user's identity because of a denial or a reset that did not come from a call in that tab; only the application identifies the earlier user again, and an error its code throws when it is told does not reach it.
- [ ] A flow attempt running when the user is reset or a denial is applied records nothing more, in the shell as in a microfrontend: no flow completed, no flow discarded, and nothing until the flow is started again.
- [ ] A record a microfrontend reports is credited to the page it declares it was produced on, whenever it reaches the shell; the shell drops a reported record whose declared generation is not the current one, a record that cannot state its generation is dropped, and so is a record whose stated page is malformed.
- [ ] An application that asked to be told is told the generation and the page a reported record would state, once at start and again at each change of either, and never the same pair twice in a row; an error its code throws when it is told does not reach it.
- [ ] The shell refuses a microfrontend report in a reporting format version it does not support, with a notice in a development build, and accepts a report that carries fields it does not know.
- [ ] A record of an event the package defines or the application declared, from the shell or from a microfrontend, whose data is over the size limit fixed in DESIGN is dropped, with a notice in a development build.
- [ ] The connector contract states that a handler returns without waiting for its sending to finish, what a connector does on a denial, on a reset and when consent changes to unknown, and that the package cannot enforce those duties.
- [ ] An instrumented microfrontend sends nothing and prints nothing in a shell without telemetry.

## 10. Dependencies

| Dependency | Description | Criticality |
|------------|-------------|-------------|
| Browser runtime | Supplies active collection, storage, DOM observation and delivery capabilities. | p1 |
| Collector endpoint | Receives event batches. | p1 |
| User-agent parser | Supports device and browser context. | p2 |
| Application locale source | Supplies application-selected locale when configured. | p3 |
| Page performance measurement | Browser capability, and possibly a measurement library, used only when performance capture is on. A library would be a second runtime dependency and needs the review `cpt-frontx-telemetry-nfr-dependency-minimalism` requires. | p2 |

## 11. Assumptions

- For the shipped collector delivery, the application controls consent and starts the SDK only when collection is allowed. For connectors the application supplies, the consent gate decides what is delivered, so the SDK can run before the user has answered.
- The collector accepts the selected batch contract.
- Browser storage may be unavailable; persistent identity then degrades.
- Element hooks are written by deployment-owned code but are treated as untrusted at runtime.
- The runtime's existing host-microfrontend communication can carry telemetry records; a spike on the shipped runtime showed it does.
- Code that uses a UI framework, such as an error boundary or a form binding, lives outside this package and calls into it.
- One client records a flow from start to end; a journey that continues in another microfrontend is recorded as separate flows.
- The mapping to an analytics backend, and anything that backend's own client collects by itself, are the application's responsibility.

## 12. Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Delivery can fail after a batch leaves the queue. | Some records can be lost without application recovery. | Document the limitation and treat reliable transport as future scope. |
| Delivery suppression is mistaken for collection suppression. | A deployment may store identifiers it did not intend to create. | State that the flag suppresses delivery only and consent should gate start. |
| Redaction is pattern-based. | Sensitive data outside known patterns may be captured. | Present redaction as a safety net and provide subtree opt-out and hook suppression. |
| A plugin registered too late may not enrich records. | Application context can be missing. | Document plugin registration order and keep start behavior explicit. |
| Attribution is declared, not verified. | A microfrontend can label its records as another's. | State the limit wherever attribution is offered. Namespaces are unique across the application, and verifying the sender is out of scope. |
| A user identifier is put in event data. | It reaches connectors outside the identity rules: resetting the user leaves it in place, the shipped collector delivery sends it, and a microfrontend can attach one although it cannot identify the user. | The connection guide and the AI instructions state that a user identifier is supplied only through the application's identity, and that event data carries none. |
| A connector does not stop sending, clear what it holds or remove its backend's association with the user on a denial or a reset. | The backend keeps receiving data, or keeps linking it to the user, after the user declined or signed out. | The connector contract states these duties and that the package cannot enforce them; the connection guide shows how a connector meets them. |
| A backend's own client collects data the SDK does not control. | Data the application did not intend reaches the backend despite the consent gate. | The consent gate covers what the SDK hands to a connector; the connection guide tells developers to start the backend's client switched off and review what it collects. |
| An earlier version of the application kept a session and device identity, and the user signed out or withdrew consent in the application while that version ran. | The first start of a client with connectors under a stored grant takes the pair over, so records after the upgrade can be linked to the user from before the sign-out or the withdrawal. | The connection guide states the take-over. An application that needs otherwise resets the user before it first starts the system under this version, which replaces the kept pair, or removes the earlier version's identifier keys before then. |
| A client with connectors and a client without them run on one page under the same storage scope. | While consent is unknown or denied the first removes the identity the second keeps, so the second gets a new device identity on every page load. | An application that runs both gives them different storage scopes. |
| Shipped behaviour and the declared-capture model coexist for a time. | Two ways to record and deliver exist side by side. | Each shipped behaviour is retired in the same change that delivers its replacement, as recorded in the decision record. |
| Performance capture needs a second runtime dependency. | Bundle and supply-chain review cost grows. | Keep it opt-in, load it only when on, and review it under the dependency requirement. |
