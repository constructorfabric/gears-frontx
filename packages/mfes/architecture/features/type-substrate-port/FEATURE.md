---
description: Specifies the MFE runtime's opaque type-substrate port, which delegates schema registration, validation, and type-hierarchy operations to an injected provider.
---

# Feature: Opaque Type-Substrate Port


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Register Application Type Definitions and Validate MFE](#register-application-type-definitions-and-validate-mfe)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Schema Validation Port Delegation](#schema-validation-port-delegation)
  - [Type-Of Resolution](#type-of-resolution)
  - [Instance Query by Pattern](#instance-query-by-pattern)
- [4. States (CDSL)](#4-states-cdsl)
  - [Schema Registration Lifecycle](#schema-registration-lifecycle)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Port Contract Extraction into @gears-frontx/mfes](#port-contract-extraction-into-gears-frontxmfes)
  - [Opaque Boundary Enforcement](#opaque-boundary-enforcement)
  - [Validation and Hierarchy Delegation](#validation-and-hierarchy-delegation)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [ ] `p1` - **ID**: `cpt-frontx-featstatus-type-substrate-port`
## 1. Feature Context

- [ ] `p2` - `cpt-frontx-feature-type-substrate-port`

### 1.1 Overview

Defines and extracts the MFE Runtime's opaque type-substrate port — the narrow interface through which the runtime reasons about types solely by identity, delegating every schema registration, validation, and type-hierarchy operation to an injected provider, keeping the runtime independent of any concrete type-definition specification.

### 1.2 Purpose

The MFE Runtime must validate microfrontends and their extensions against type definitions and resolve type hierarchies for handler selection, yet it must carry no concrete type-format knowledge. This feature establishes the opaque port contract that makes this possible — `TypeSystemPlugin` — and publishes it from the `@gears-frontx/mfes` package, hardening the MFES-1, MFES-4, and MFES-5 boundaries so they are CI-enforceable invariants.

**Requirements**: `cpt-frontx-fr-application-type-definitions`, `cpt-frontx-fr-mfe-type-validation`

**Principles**: `cpt-frontx-principle-opaque-type-substrate`, `cpt-frontx-principle-agnostic-core`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Supplies application type definitions to the port and registers microfrontends that are admitted only after type validation through the port |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADRs**: `cpt-frontx-adr-runtime-type-system-coupling`, `cpt-frontx-adr-core-package-boundaries`, `cpt-frontx-gts-plugin-adr-type-store-scope`
- **Dependencies**: None

**Checklist applicability**:
- PERF — Not applicable because this feature sets no latency or throughput target of its own.
- SEC — Addressed in §2 (Register Application Type Definitions and Validate MFE) and §3 (Schema Validation Port Delegation): a microfrontend whose type validation or hierarchy check fails through the port is rejected.
- REL — Not applicable because this feature defines no retry, timeout or recovery; a failed validation or hierarchy check is a rejection returned to the caller (§2, Error Scenarios).
- DATA — Not applicable because this feature stores nothing durable; the port records schemas by identifier (§4, Schema Registration Lifecycle), and the runtime holds only opaque type identifiers.
- INT — Addressed in §5 (Port Contract Extraction into @gears-frontx/mfes; Validation and Hierarchy Delegation): the `TypeSystemPlugin` port is the contract an injected provider implements.
- OPS — Not applicable because this feature is library code with no deployed service, configuration or monitoring of its own.
- MAINT — Addressed in §5 (Opaque Boundary Enforcement): the runtime carries no type-format literal, no schema field access beyond the identifier, and no format-specific dependency, checked in CI.
- TEST — Addressed in §6: the acceptance criteria an implementation is tested against.
- COMPL — Not applicable because this feature handles no regulated or personal data.
- UX — Not applicable because this feature renders no user interface.
- BIZ — Not applicable because this is an internal library feature; its requirements are cited by ID in §1.2.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-add-microfrontend-to-project`

### Register Application Type Definitions and Validate MFE

- [ ] `p1` - **ID**: `cpt-frontx-flow-type-substrate-port-register-validate`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer supplies application schemas and registers a microfrontend; runtime validates the MFE through the opaque port and admits it for further lifecycle operations

**Error Scenarios**:
- Developer registers a microfrontend whose declared type identifier has no corresponding schema in the port; validation fails and the runtime rejects the MFE with error details
- Developer registers a microfrontend whose type does not satisfy the required base type; hierarchy check fails and the runtime rejects the MFE

**Steps**:
1. [ ] - `p1` - Developer supplies application-specific type definition schemas to the injected type-substrate port - `inst-supply-schemas`
2. [x] - `p1` - Port records each schema by its identifier (opaque string; runtime has no access to schema structure) - `inst-port-register`
3. [ ] - `p1` - Developer configures the MFE Runtime with the injected type-substrate port at construction time - `inst-configure-runtime`
4. [ ] - `p1` - Developer registers a microfrontend with the runtime, providing its declared type identifier - `inst-register-mfe`
5. [ ] - `p1` - Runtime extracts the declared type identifier from the microfrontend entry as an opaque string (no schema structure accessed) - `inst-extract-type-id`
6. [x] - `p1` - Runtime delegates entity validation to the port, passing only the opaque type identifier - `inst-delegate-validate`
   1. [x] - `p1` - A caller that must not overwrite an entity the port already holds registers it with the port's no-replace option (`register(entity, { replace: false })`): an entity whose id is not held is registered and validated as usual, one held with the same content is left as it is, and one held with different content is refused by an error that names the id, the stored entity staying unchanged. Whether content is the same is the plugin's decision, never the runtime's. Without the option, or with `replace: true`, a registration replaces what the port holds under the id - `inst-port-no-replace`
7. [ ] - `p1` - **IF** validation fails: - `inst-check-valid`
   1. [ ] - `p1` - Runtime collects structured error details from the port result - `inst-collect-errors`
   2. [ ] - `p1` - Runtime rejects the microfrontend and surfaces error details to the developer - `inst-reject-mfe`
   3. [ ] - `p1` - **RETURN** rejection result with validation error details - `inst-return-reject`
8. [x] - `p1` - Runtime delegates type-hierarchy check to the port, confirming the MFE type satisfies the required base type - `inst-delegate-is-type-of`
9. [ ] - `p1` - **IF** hierarchy check fails: - `inst-check-hierarchy`
   1. [ ] - `p1` - Runtime rejects the microfrontend with a type-mismatch reason - `inst-reject-hierarchy`
   2. [ ] - `p1` - **RETURN** rejection result - `inst-return-hierarchy-reject`
10. [ ] - `p1` - Runtime admits the microfrontend for subsequent lifecycle operations - `inst-admit-mfe`
11. [ ] - `p1` - **RETURN** admission success to caller - `inst-return-success`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly. These are reusable building blocks called by Actor Flows or other processes.

### Schema Validation Port Delegation

- [ ] `p2` - **ID**: `cpt-frontx-algo-type-substrate-port-schema-validation-delegation`

**Input**: Microfrontend entry carrying a declared type identifier; required base type identifier

**Output**: Validation outcome — admitted or rejected with structured error details

**Steps**:
1. [ ] - `p1` - Receive declared type identifier from microfrontend entry as an opaque string - `inst-recv-type-id`
2. [x] - `p1` - Delegate instance validation to the injected port using the opaque type identifier (runtime performs no schema interpretation) - `inst-call-validate`
3. [ ] - `p1` - **IF** port returns a validation failure: - `inst-check-port-result`
   1. [ ] - `p1` - Collect structured error details from the port result - `inst-collect-port-errors`
   2. [ ] - `p1` - **RETURN** rejection outcome with error details - `inst-return-failure`
4. [x] - `p1` - Delegate type-hierarchy check to the port, passing declared type identifier and required base type identifier - `inst-call-is-type-of`
5. [ ] - `p1` - **IF** hierarchy check returns false: - `inst-check-hierarchy-result`
   1. [ ] - `p1` - **RETURN** rejection outcome indicating type mismatch - `inst-return-type-mismatch`
6. [ ] - `p1` - **RETURN** admission outcome (validation and hierarchy both resolved through the port) - `inst-return-admitted`

### Type-Of Resolution

- [ ] `p2` - **ID**: `cpt-frontx-algo-type-substrate-port-type-of-resolution`

**Input**: Declared type identifier; required base type identifier (both opaque strings)

**Output**: Boolean indicating whether the declared type satisfies the base type

**Steps**:
1. [ ] - `p1` - Receive declared type identifier and required base type identifier as opaque strings - `inst-recv-ids`
2. [x] - `p1` - Delegate hierarchy resolution to the injected port (runtime performs no identifier parsing, grammar interpretation, or format knowledge) - `inst-delegate-hierarchy`
3. [ ] - `p1` - **RETURN** the boolean result received from the port unchanged - `inst-return-bool`
4. [x] - `p1` - For the framework's well-known `load_ext` lifecycle action, delegate resolution of its base type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-load-ext`
5. [x] - `p1` - For the framework's well-known `mount_ext` lifecycle action, delegate resolution of its base type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-mount-ext`
6. [x] - `p1` - For the framework's well-known `unmount_ext` lifecycle action, delegate resolution of its base type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-unmount-ext`
7. [ ] - `p1` - For the framework's well-known `fetch_ext` lifecycle action, delegate resolution of its base type identifier to the injected port's dedicated method, which every implementer of the port must supply like the other basic-action resolvers, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-fetch-ext`
8. [x] - `p1` - Determine whether a given action type is exactly one of the framework's well-known infrastructure lifecycle actions (fetch_ext, load_ext, mount_ext, unmount_ext) by resolving each ID from the injected port and comparing identifiers — shared by contract-matching and mediator entry-declaration exemption so both stay consistent - `inst-is-infrastructure-action`
9. [x] - `p1` - For the framework's well-known `init` lifecycle stage, delegate resolution of its type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-lifecycle-stage-init`
10. [x] - `p1` - For the framework's well-known `activated` lifecycle stage, delegate resolution of its type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-lifecycle-stage-activated`
11. [x] - `p1` - For the framework's well-known `deactivated` lifecycle stage, delegate resolution of its type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-lifecycle-stage-deactivated`
12. [x] - `p1` - For the framework's well-known `destroyed` lifecycle stage, delegate resolution of its type identifier to the injected port's dedicated method, rather than the runtime holding any concrete type-format literal for this concept - `inst-resolve-lifecycle-stage-destroyed`

### Instance Query by Pattern

- [x] `p2` - **ID**: `cpt-frontx-algo-type-substrate-port-query`

**Input**: A pattern string: a type identifier followed by `*`

**Output**: The identifiers of the registered entities that match the pattern, as an array of strings (possibly empty)

**Steps**:
1. [x] - `p1` - Receive the pattern as a string. The runtime sends one form: a type identifier the port supplies followed by `*`, which matches every registered identifier that begins with that type identifier, the type's own and those of its instances and derived types. Every conforming provider matches that form; any further grammar is the provider's own - `inst-query-recv-pattern`
2. [x] - `p1` - Delegate the match to the port's `query` method, which takes the pattern and returns the matching identifiers - `inst-query-delegate`
3. [x] - `p1` - In the GTS provider, `query` delegates to `GtsStore.query` of gts-ts 0.11.2 on the provider's store pair and returns the identifiers it yields, without interpreting the pattern - `inst-query-gts-delegation`
4. [x] - `p1` - **RETURN** the identifier array unchanged; the caller reads each entity through the port's lookup methods - `inst-query-return`

## 4. States (CDSL)

Include when entities have explicit lifecycle states.

### Schema Registration Lifecycle

- [x] `p2` - **ID**: `cpt-frontx-state-type-substrate-port-schema-lifecycle`

**States**: UNREGISTERED, REGISTERED, SUPERSEDED

**Initial State**: UNREGISTERED

**Transitions**:
1. [x] - `p1` - **FROM** UNREGISTERED **TO** REGISTERED **WHEN** the application supplies the schema and the port records it by its identifier - `inst-transition-register`
2. [x] - `p1` - **FROM** REGISTERED **TO** SUPERSEDED **WHEN** a schema with the same identifier is registered again and the provider replaces the prior record. Whether a provider replaces the prior record or keeps it is the provider's to define. The runtime registers no schema twice and relies on neither outcome. The default provider keeps the first record (`cpt-frontx-gts-plugin-adr-type-store-scope`), so under it this transition does not occur - `inst-transition-supersede`

## 5. Definitions of Done

Specific implementation tasks derived from flows and algorithms above.

### Port Contract Extraction into @gears-frontx/mfes

- [x] `p1` - **ID**: `cpt-frontx-dod-type-substrate-port-port-contract-extraction`

The system **MUST** define and ship the `TypeSystemPlugin` port contract in `@gears-frontx/mfes` (`packages/mfes/src/type-substrate/index.ts`), so the opaque type-substrate port is the sole published surface that MFE Runtime consumers depend on.

**Implements**:
- `cpt-frontx-flow-type-substrate-port-register-validate`

**Constraints**: `cpt-frontx-constraint-mfes-opaque-schema-surface`

**Touches**:
- Entities: `Schema`

### Opaque Boundary Enforcement

- [x] `p1` - **ID**: `cpt-frontx-dod-type-substrate-port-opaque-boundary`

The system **MUST** ensure the MFE Runtime holds the type-substrate port exclusively through the port interface, carrying no concrete type-definition format literals, no schema field access beyond the identifier, and no format-specific import or dependency — enforced as a CI-checkable invariant.

**Implements**:
- `cpt-frontx-flow-type-substrate-port-register-validate`

**Constraints**: `cpt-frontx-constraint-mfes-no-type-format-literals`, `cpt-frontx-constraint-mfes-no-type-format-dependency`

**Touches**:
- Entities: `Schema`

### Validation and Hierarchy Delegation

- [x] `p1` - **ID**: `cpt-frontx-dod-type-substrate-port-validation-delegation`

The system **MUST** delegate every schema validation and type-hierarchy-resolution operation to the injected port and **MUST NOT** perform any local schema interpretation, format parsing, or direct schema field inspection inside the runtime.

The port **MUST** offer `query(pattern: string): string[]`, which returns the identifiers of the registered entities matching a pattern. The GTS provider **MUST** delegate it to `GtsStore.query` of gts-ts 0.11.2 and **MUST NOT** interpret the pattern itself. The runtime **MUST** treat the pattern and the returned identifiers as opaque strings.

When the runtime registers a domain or an extension through `register`, the provider **MUST** also validate each action in the declaration's lifecycle hooks against the action's own registered type, through every `next` and `fallback` in each chain. The check covers each action's type and shape, including what kind of entity each reference names. An action's target **MUST** be registered or be the declaration itself. The provider **MUST NOT** require the entities an action's payload names to be registered: a hook action may name, for example as a `mount_ext` subject, an extension of the domain being registered, which registers after the domain. The mediator checks that they are registered when it dispatches the action. When any action fails, `register` **MUST** throw and **MUST** persist nothing. The runtime relies on this to refuse, at registration, a hook that would otherwise fail only when the mediator dispatches it (`inst-algo-ra-domain-hook-actions`, `inst-algo-ra-extension-hook-actions`).

**Implements**:
- `cpt-frontx-algo-type-substrate-port-schema-validation-delegation`
- `cpt-frontx-algo-type-substrate-port-type-of-resolution`
- `cpt-frontx-algo-type-substrate-port-query`

**Constraints**: `cpt-frontx-constraint-mfes-opaque-schema-surface`

**Touches**:
- Entities: `Schema`

## 6. Acceptance Criteria

- [x] The `TypeSystemPlugin` port contract is published from `@gears-frontx/mfes` (defined in `packages/mfes/src/type-substrate/index.ts`)
- [x] A CI boundary check on MFE Runtime source returns 0 hits for any concrete type-definition format literals, schema field access beyond identifier, or format-specific imports
- [x] A conforming `TypeSystemPlugin` implementation can be injected into the runtime without any runtime modification
- [x] The runtime correctly rejects a microfrontend whose declared type identifier fails port validation, surfacing port-supplied error details to the caller
- [x] The runtime rejects a domain or extension registration when the port refuses an action in one of its lifecycle hooks, and leaves nothing of the declaration registered
- [x] `TypeSystemPlugin.query(pattern: string): string[]` returns the identifiers of the registered entities matching the pattern; the GTS provider delegates it to `GtsStore.query` of gts-ts 0.11.2
- [x] The runtime correctly resolves type hierarchy through the port for handler-selection decisions, without local identifier parsing
