---
description: Specifies how the CLI resolves templates from external sources by versioned source-spec into a tracked local inventory, with install, list, local update, and uninstall operations.
---

# Feature: Template Externalization & Source-Spec Resolution


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
  - [1.5 Machine-Readable Listing Envelope](#15-machine-readable-listing-envelope)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Install Template by Versioned Source-Spec](#install-template-by-versioned-source-spec)
  - [List Local Template Inventory](#list-local-template-inventory)
  - [Update Installed Template in Local Inventory](#update-installed-template-in-local-inventory)
  - [Uninstall Template From Local Inventory](#uninstall-template-from-local-inventory)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Source-Spec Parse and Validate](#source-spec-parse-and-validate)
  - [Resolve Source-Spec to Tracked Local Inventory](#resolve-source-spec-to-tracked-local-inventory)
  - [Bounded Local Inventory Update](#bounded-local-inventory-update)
  - [Remove Template From Local Inventory](#remove-template-from-local-inventory)
- [4. States (CDSL)](#4-states-cdsl)
  - [Inventory Template State Machine](#inventory-template-state-machine)
  - [Inventory Entry Removal State Machine](#inventory-entry-removal-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [CLI Installs Template by Versioned Source-Spec](#cli-installs-template-by-versioned-source-spec)
  - [CLI Lists Local Template Inventory](#cli-lists-local-template-inventory)
  - [CLI Updates Local Inventory Entry Without Touching Scaffolded Projects](#cli-updates-local-inventory-entry-without-touching-scaffolded-projects)
  - [CLI Uninstalls Template From Local Inventory](#cli-uninstalls-template-from-local-inventory)
  - [CLI Lists Registering Source and Registration Date](#cli-lists-registering-source-and-registration-date)
  - [Source-Spec Parser Rejects Invalid References](#source-spec-parser-rejects-invalid-references)
  - [Template Identity Comes From the Manifest and Collisions Are Rejected](#template-identity-comes-from-the-manifest-and-collisions-are-rejected)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-template-resolution`
## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-template-resolution`

### 1.1 Overview

The CLI (`@gears-frontx/cli`) bundles no template and resolves each template from an external source by versioned source-spec (`host:owner/repo[//subtree]@ref`) at runtime, materializing the template's actual files on disk in a tracked local inventory at an addressable installed content path — not a single manifest blob — so downstream apply and assembly read that content directly, and providing install, list, bounded local update, and uninstall operations that never disturb already-scaffolded projects. The optional `//subtree` segment addresses a template occupying a subtree of a repository, so one repository can serve several templates; the acquired content is narrowed to that subtree and re-rooted, leaving a template unaware of where in a repository it lives. A template is tracked under the identity its own manifest declares, not under the name of the repository it came from, and an install whose declared identity is already occupied by a different source is rejected before any inventory write rather than merged into the occupant's content path.

### 1.2 Purpose

This feature ensures the CLI command surface is fully decoupled from the content it scaffolds: templates are acquired by versioned reference at runtime, stored in a tracked local inventory, and updatable locally without affecting any scaffolded project. This realizes the CLI-1 design constraint and the template-agnostic-tooling principle.

**Requirements**: `cpt-frontx-fr-cli-template-install`, `cpt-frontx-fr-cli-template-list`, `cpt-frontx-fr-cli-template-update-local`, `cpt-frontx-fr-cli-template-uninstall`

**Principles**: `cpt-frontx-principle-template-agnostic-tooling`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Installs, lists, locally updates, and uninstalls templates to maintain a reproducible local inventory for scaffolding |
| `cpt-frontx-actor-github` | Hosts versioned template repositories fetched by the CLI at install and update time via source-spec |

### 1.4 References

- **PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: None

### 1.5 Machine-Readable Listing Envelope

This feature owns the concrete shape of the listing command's machine-readable form, because that form is a **cross-boundary contract**: it is the surface over which the AI Tooling Framework obtains the selectable set (`cpt-frontx-feature-ai-project-scaffolding`) without linking the CLI or reading its inventory storage (DESIGN §3.4). A consumer on the far side of a process boundary cannot discover the shape by reading the producer's types, so the shape is fixed here rather than left to whichever formatter happens to emit it - the same reason `cpt-frontx-feature-template-manifest` fixes the manifest's field-level schema in its own §1.2 and `cpt-frontx-feature-template-ai-extensions` fixes the bundle convention in its §1.5.

**Request**: the listing command invoked with the `--json` flag. Absent the flag, the human-readable form is emitted unchanged; the two forms never mix on one invocation.

**Response**: exactly one line of JSON on standard output, matching the one-line result convention the upgrade command's machine-readable handshake already established on this command surface:

```json
{"ok": true, "templates": [{"name": "...", "ref": "...", "source": "...", "description": "...", "registeringSource": "...", "registeredAt": "..."}]}
```

- `ok` - always `true` for a successful enumeration; present so a consumer distinguishes a result line from any other output on the stream, and so a future failure form can be added without changing the success shape.
- `templates` - one record per inventory entry, in inventory order. An empty inventory yields `[]`, never an absent key and never the human-readable empty message.
- `name` - the identity the template's own manifest declares, and the argument the seed and add commands take.
- `ref` - the reference the entry is pinned at, as recorded from the source-spec's `@ref` segment. This is the acquisition reference, **not** the manifest's `version` field; the two need not agree in form or value.
- `source` - the full source-spec the entry was resolved from, re-resolvable as-is.
- `description` - the description the entry's manifest declares. **The key is absent, never empty and never a placeholder, when the entry declares none** - a consumer selects templates by this value, and a substituted placeholder would be indistinguishable from a declaration the template never made.
- `manifestUnreadable` - present, and only ever `true`, when the entry's stored manifest no longer satisfies the manifest contract, so no description could be read from it. Absent otherwise, matching `description`'s own convention. It exists because that case and "declares none" both leave `description` absent while calling for opposite responses: a template that declares none is working as intended and is simply not selectable from an intent, whereas an unreadable manifest is a broken installation to reinstall. Reporting the first for the second would be wrong at exactly the moment it matters, and a future tightening of the manifest contract would invalidate stored manifests wholesale and silently report an entire inventory as declaring nothing.
- `registeringSource` - the identity `host:owner/repo` of the registered template source that registered the entry. **The key is absent, never empty and never a placeholder, for a template installed directly**, because a direct install has no registering source; an entry a local update replaced is directly installed (`cpt-frontx-algo-template-resolution-bounded-update`).
- `registeredAt` - an ISO 8601 UTC date-time string of when the entry was registered or last updated by a refresh. A consumer reads it together with `registeringSource` to present when and from which source a template was fetched.

The record carries the two fields through these instructions:

1. [x] - `p1` - Each machine-readable record carries `registeringSource`, the identity of the source that registered the entry, and omits the key for a directly installed template - `inst-envelope-registering-source`
2. [x] - `p1` - Each machine-readable record carries `registeredAt`, an ISO 8601 UTC date-time string of when the entry was registered or last updated by a refresh - `inst-envelope-registration-date`

The key names are the contract; renaming one is a breaking change to the AI Tooling Framework's read path even though no compile-time edge would report it.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-scaffold-composed-project`

### Install Template by Versioned Source-Spec

- [x] `p1` - **ID**: `cpt-frontx-flow-template-resolution-install`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer installs a template and it is added to the local inventory at the pinned version

**Error Scenarios**:
- Source registry is unreachable; install fails with an error before any inventory write
- Source-spec is missing the `host:` prefix or the `@ref` selector, or carries a malformed subtree segment; rejected before any fetch
- The referenced subtree holds no content at the referenced version; install fails with an error before any inventory write
- The fetched template declares an identity the local inventory already tracks for a different template address; install is rejected before any inventory write. A reference differing only in its version selector names the same template and is not a collision
- The fetched template declares an identity that nests with an already-installed identity, one being a leading path segment sequence of the other; install is rejected before any inventory write, because the two are two inventory keys but not two directories

**Steps**:
1. [x] - `p1` - Developer invokes the CLI install command with a versioned source-spec (`host:owner/repo[//subtree]@ref`) - `inst-install-invoke`
2. [x] - `p1` - CLI forwards the source-spec string to the source-spec parser - `inst-install-parse`
3. [x] - `p1` - **IF** the parser returns a parse error (missing `host:` prefix, missing `@ref` selector, or a malformed repository path or subtree segment): - `inst-install-parse-check`
   1. [x] - `p1` - **RETURN** parse error to developer; abort install with no inventory write - `inst-install-parse-reject`
4. [x] - `p1` - CLI forwards the parsed structured reference to the shared resolver - `inst-install-resolve`
5. [x] - `p1` - Shared resolver attempts to fetch template content from the source registry (`cpt-frontx-actor-github`) at the resolved ref - `inst-install-fetch`
6. [x] - `p1` - **IF** the source registry is unreachable or returns an error: - `inst-install-reach-check`
   1. [x] - `p1` - **RETURN** connectivity error to developer; abort install with no inventory write - `inst-install-reach-fail`
7. [x] - `p1` - CLI materializes the fetched content into the tracked local inventory under the identity the fetched template's manifest declares and the pinned version - `inst-install-materialize`
8. [x] - `p1` - **RETURN** install success with the installed identity and pinned version to developer - `inst-install-success`

### List Local Template Inventory

- [x] `p1` - **ID**: `cpt-frontx-flow-template-resolution-list`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer sees all templates installed in the local inventory with their pinned versions
- Caller requests the machine-readable listing and receives, per installed template, its identity, pinned reference, source address, and the description its manifest declares - the form a program consumes over the command surface without parsing prose
- An installed template's stored manifest no longer satisfies the manifest contract; the machine-readable form lists the entry, carries no description for it, and marks it as having an unreadable manifest, so the caller can tell a broken installation from a template that simply declares nothing

**Error Scenarios**:
- Local inventory is empty; CLI reports an empty inventory with no error, as the empty message in the human form and as an empty collection in the machine-readable form
- The invocation carries an argument that is not the recognized machine-readable flag: the command is refused with a usage line naming the unrecognized argument, and neither listing form is emitted. A near-miss flag must not fall through to the human form, because a calling program would then receive a success exit code alongside output it cannot parse - a silently wrong answer where a refusal it can act on was available. Repeating the recognized flag is not an error: it names the same form unambiguously.

**Steps**:
1. [x] - `p1` - Developer or calling program invokes the CLI list command, optionally requesting the machine-readable form - `inst-list-invoke`
2. [x] - `p1` - **IF** the invocation carries any argument that is not the recognized machine-readable flag - `inst-list-check-args`
   1. [x] - `p1` - **RETURN** the command refused, naming the unrecognized argument(s) and the accepted usage form; no listing is emitted in either form - `inst-list-abort-unknown-arg`
3. [x] - `p1` - CLI reads the tracked local inventory index - `inst-list-read`
4. [x] - `p1` - **IF** the inventory index contains no entries: - `inst-list-empty-check`
   1. [x] - `p1` - **RETURN** empty inventory message to developer, or an empty collection when the machine-readable form was requested - `inst-list-empty-return`
5. [x] - `p1` - CLI formats each inventory entry as name and pinned version - `inst-list-format`
6. [x] - `p1` - **IF** the machine-readable form was requested, CLI instead emits one structured record per inventory entry carrying identity, pinned reference, source address, and the description declared by the manifest the entry records - omitting the description for an entry whose manifest declares none, rather than substituting a placeholder a caller could mistake for a declaration, and marking as unreadable an entry whose stored manifest no longer satisfies the manifest contract so that the two causes of an absent description stay distinguishable - `inst-list-format-machine`
7. [x] - `p1` - **RETURN** formatted inventory listing to developer - `inst-list-return`

### Update Installed Template in Local Inventory

- [x] `p1` - **ID**: `cpt-frontx-flow-template-resolution-update-local`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer updates a specific inventory entry to a newer version; no scaffolded project path is modified

**Error Scenarios**:
- Named template is not found in local inventory; CLI reports the error and makes no changes
- Source registry is unreachable; CLI reports the error and leaves the existing inventory entry unchanged
- The new source-spec resolves to a template declaring a different identity; CLI reports the error and leaves the existing inventory entry unchanged rather than substituting one template for another

**Steps**:
1. [x] - `p1` - Developer invokes the CLI update-local command with the template name and a new versioned source-spec - `inst-update-invoke`
2. [x] - `p1` - CLI looks up the named entry in the tracked local inventory index - `inst-update-lookup`
3. [x] - `p1` - **IF** the named entry is absent from the local inventory: - `inst-update-notfound-check`
   1. [x] - `p1` - **RETURN** not-found error to developer; abort update with no inventory write - `inst-update-notfound`
4. [x] - `p1` - CLI forwards the new source-spec to the source-spec parser - `inst-update-parse`
5. [x] - `p1` - **IF** the parser returns a parse error: - `inst-update-parse-check`
   1. [x] - `p1` - **RETURN** parse error to developer; abort update with no inventory write - `inst-update-parse-reject`
6. [x] - `p1` - CLI forwards the parsed reference to the shared resolver and fetches the updated content from the source registry - `inst-update-fetch`
7. [x] - `p1` - **IF** the source registry is unreachable or returns an error: - `inst-update-reach-check`
   1. [x] - `p1` - **RETURN** connectivity error to developer; leave the existing inventory entry unchanged - `inst-update-reach-fail`
8. [x] - `p1` - CLI replaces the inventory store entry for the named template with the fetched content at the new pinned version - `inst-update-write`
9. [x] - `p1` - **RETURN** update success with the template name and new pinned version to developer - `inst-update-success`

### Uninstall Template From Local Inventory

- [x] `p1` - **ID**: `cpt-frontx-flow-template-resolution-uninstall`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer uninstalls an installed template by its identity; its entry and stored content are removed from the local inventory and no project or repository is read or written
- Other installed templates reference the removed one, as a preset references the templates it applies together (`cpt-frontx-fr-cli-composed-template-resolution`); the output names them and the uninstall proceeds

**Error Scenarios**:
- The identity is not installed in the local inventory; the command exits non-zero and nothing is changed

**Steps**:
1. [x] - `p1` - Developer invokes the CLI uninstall command with the template identity - `inst-uninstall-invoke`
2. [x] - `p1` - CLI looks up the identity in the tracked local inventory index - `inst-uninstall-lookup`
3. [x] - `p1` - **IF** the identity is absent from the local inventory: - `inst-uninstall-unknown-check`
   1. [x] - `p1` - **RETURN** an unknown-identity error to developer with a non-zero exit; nothing in the inventory is changed - `inst-uninstall-unknown-fail`
4. [x] - `p1` - CLI removes the entry and its stored content through the uninstall algorithm, working on the local inventory only - `inst-uninstall-remove`
5. [x] - `p1` - **IF** installed templates reference the removed template: - `inst-uninstall-referrers-check`
   1. [x] - `p1` - Name those templates in the output; the uninstall has proceeded - `inst-uninstall-referrers-name`
6. [x] - `p1` - **RETURN** uninstall success naming the removed identity to developer - `inst-uninstall-success`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly. These are reusable building blocks called by Actor Flows or other processes.

### Source-Spec Parse and Validate

- [x] `p2` - **ID**: `cpt-frontx-algo-template-resolution-parse-spec`

**Input**: A raw source-spec string supplied by the developer

**Output**: A structured reference (host, owner, repo, optional subtree, ref) or a parse error

**Steps**:
1. [x] - `p1` - Check that the input string contains a `:` separator - `inst-parse-prefix-check`
2. [x] - `p1` - **IF** no `:` separator is present: - `inst-parse-no-prefix`
   1. [x] - `p1` - **RETURN** parse error: missing `host:` prefix; acquisition cannot proceed without an explicit host - `inst-parse-no-prefix-fail`
3. [x] - `p1` - Extract the host token as the substring before the first `:` - `inst-parse-extract-host`
4. [x] - `p1` - Check that the remainder after `:` contains an `@` separator - `inst-parse-at-check`
5. [x] - `p1` - **IF** no `@` separator is present: - `inst-parse-no-at`
   1. [x] - `p1` - **RETURN** parse error: missing `@ref` version selector; acquisition cannot proceed without an explicit version pin - `inst-parse-no-at-fail`
6. [x] - `p1` - Extract the repository path as the substring between `:` and `@` - `inst-parse-extract-repo`
7. [x] - `p1` - Split the repository path on its first `//` separator into an `owner/repo` part and an optional subtree part - `inst-parse-extract-subtree`
8. [x] - `p1` - **IF** the `owner/repo` part is not exactly one owner segment followed by one repository segment, or a subtree separator is present with a subtree part that is empty, absolute, or carries an empty, `.`, or `..` segment: - `inst-parse-invalid-path`
   1. [x] - `p1` - **RETURN** parse error: malformed repository path or subtree segment; acquisition cannot proceed without an unambiguous repository and subtree - `inst-parse-invalid-path-fail`
9. [x] - `p1` - Extract the ref selector as the substring after `@` - `inst-parse-extract-ref`
10. [x] - `p1` - **RETURN** structured reference containing host, owner, repo, the subtree when present, and ref - `inst-parse-return`

### Resolve Source-Spec to Tracked Local Inventory

- [x] `p2` - **ID**: `cpt-frontx-algo-template-resolution-resolve-to-inventory`

**Input**: A validated structured reference (host, owner, repo, optional subtree, ref)

**Output**: A materialized inventory entry (identity, installed content path addressing the template's actual on-disk files, pinned version) or a resolution error

**Steps**:
1. [x] - `p1` - Construct the fetch address for the source registry (`cpt-frontx-actor-github`) from the structured reference, and the re-resolvable source-spec string that reproduces it — including its subtree when the reference carries one, so a later re-resolution addresses the same template rather than the repository root - `inst-resolve-addr`
2. [x] - `p1` - Fetch the template content from the source registry at the given ref - `inst-resolve-fetch`
3. [x] - `p1` - Send a configured GitHub token as a bearer credential only on a request whose address, parsed, uses `https` and the host `api.github.com` exactly; a request to any other host, including a host that only contains or extends that name and an address naming it only in its path, carries no credential. The rule holds for every request of the fetch adapter, the commit lookup of `cpt-frontx-algo-template-sources-resolve-ref` included - `inst-resolve-fetch-credential`
4. [x] - `p1` - **IF** the fetch fails: - `inst-resolve-fetch-fail-check`
   1. [x] - `p1` - **RETURN** resolution error; do not write to local inventory - `inst-resolve-fetch-fail`
5. [x] - `p1` - **IF** the reference carries a subtree, narrow the acquired content to that subtree and re-root every retained path so it is relative to the subtree rather than to the repository - `inst-resolve-subtree`
6. [x] - `p1` - **IF** the acquired content is not a multi-file bundle, the referenced subtree holds no content at the referenced version, or narrowing would re-root a retained path outside the subtree: - `inst-resolve-subtree-empty`
   1. [x] - `p1` - **RETURN** resolution error naming the subtree and, where a path is at fault, that path; do not write to local inventory - `inst-resolve-subtree-empty-fail`
7. [x] - `p1` - Read the template's manifest from the acquired content and take the identity it declares as the template's identity. The manifest is read under the whole contract, or, when an upgrade resolves its baseline version, under the rules for a template already in use (`cpt-frontx-algo-template-manifest-validate-contract`) - `inst-resolve-name`
8. [x] - `p1` - **IF** the manifest is absent, unreadable, or declares an identity that is empty or not usable as an installed content path — an identity must be relative and free of empty, `.` and `..` segments, while a scoped identity carrying a `/` remains admissible - `inst-resolve-identity-missing`
   1. [x] - `p1` - **RETURN** resolution error; do not write to local inventory - `inst-resolve-identity-missing-fail`
9. [x] - `p1` - **IF** the local inventory already tracks that identity for a different template address — the reference with its version selector removed, so that a reference differing only in version names the same template rather than a colliding one — other than an entry that a refresh of the same source registered, which that refresh replaces because the template moved within its source (`cpt-frontx-algo-template-sources-overlap-different-address`), **OR** the declared identity nests with an identity the inventory already tracks, one being a leading path segment sequence of the other, because two nesting identities are two inventory keys but not two directories and a bounded update of the outer one clears the inner one from disk while leaving it indexed: - `inst-resolve-collision-check`
   1. [x] - `p1` - **RETURN** resolution error naming the occupying identity together with the requested one, and for an address collision both sources; do not write to local inventory and do not merge into or nest beneath the occupant's content path - `inst-resolve-collision-fail`
10. [x] - `p1` - Materialize the acquired template content — the template's actual files together with its manifest — on disk in the local inventory store under the declared identity, addressable at an installed content path - `inst-resolve-write`
11. [x] - `p1` - Record the installed identity and pinned ref in the inventory index - `inst-resolve-index`
12. [x] - `p1` - **RETURN** inventory entry containing identity, installed content path, and pinned version - `inst-resolve-return`

### Bounded Local Inventory Update

- [x] `p2` - **ID**: `cpt-frontx-algo-template-resolution-bounded-update`

**Input**: Template name and a validated structured reference for the new version

**Output**: An updated inventory entry (name, new pinned version) or an update error; scaffolded projects are not touched

**Steps**:
1. [x] - `p1` - Look up the named entry in the inventory index - `inst-bupd-lookup`
2. [x] - `p1` - **IF** the named entry is absent: - `inst-bupd-absent-check`
   1. [x] - `p1` - **RETURN** not-found error; abort with no inventory write - `inst-bupd-absent-fail`
3. [x] - `p1` - Fetch the new template content from the source registry at the new ref using the shared resolver - `inst-bupd-fetch`
4. [x] - `p1` - **IF** the fetch fails: - `inst-bupd-fetch-fail-check`
   1. [x] - `p1` - **RETURN** fetch error; leave the existing inventory entry unchanged - `inst-bupd-fetch-fail`
5. [x] - `p1` - **IF** the newly fetched content declares an identity other than the entry being updated: - `inst-bupd-identity-mismatch`
   1. [x] - `p1` - **RETURN** update error naming both the entry's identity and the declared one; leave the existing inventory entry unchanged, since replacing it would substitute one template for another under the entry's identity - `inst-bupd-identity-mismatch-fail`
6. [x] - `p1` - Replace the named template's materialized files in the inventory store with the newly fetched content at its installed content path - `inst-bupd-replace`
7. [x] - `p1` - Update the inventory index to record the new pinned ref for the named entry - `inst-bupd-index-update`
8. [x] - `p1` - **IF** the entry records a registering source, clear it, so that the entry is directly installed: later refreshes treat it as directly installed and removing that source with its templates keeps it; the entry's registration date is left as it is - `inst-bupd-clear-registering-source`
9. [x] - `p1` - Confirm that no paths outside the local inventory store were written during this operation - `inst-bupd-boundary-confirm`
10. [x] - `p1` - **RETURN** updated inventory entry containing name and new pinned version - `inst-bupd-return`

### Remove Template From Local Inventory

- [x] `p1` - **ID**: `cpt-frontx-algo-template-resolution-uninstall`

**Input**: A template identity

**Output**: The inventory without that entry and its stored content, together with the installed templates that referenced the removed one, or an unknown-identity error; no project or repository is read or written

**Steps**:
1. [x] - `p1` - Look up the identity in the inventory index - `inst-unin-lookup`
2. [x] - `p1` - **IF** the identity is absent: - `inst-unin-absent-check`
   1. [x] - `p1` - **RETURN** unknown-identity error; abort with no inventory change - `inst-unin-absent-fail`
3. [x] - `p1` - Collect the identities of the other installed templates that reference the identity being removed, in the sense of a preset's referenced templates (`cpt-frontx-fr-cli-composed-template-resolution`) - `inst-unin-collect-referrers`
4. [x] - `p1` - Remove the entry from the inventory index through the index port - `inst-unin-index-remove`
5. [x] - `p1` - Remove the template's stored content from the inventory store through the content-store port - `inst-unin-content-remove`
6. [x] - `p1` - **RETURN** the removed identity together with the collected referencing identities - `inst-unin-return`

## 4. States (CDSL)

Include when entities have explicit lifecycle states.

### Inventory Template State Machine

- [x] `p2` - **ID**: `cpt-frontx-state-template-resolution-inventory-lifecycle`

**States**: UNRESOLVED, RESOLVED, INSTALLED, UPDATED

**Initial State**: UNRESOLVED

**Transitions**:
1. [x] - `p1` - **FROM** UNRESOLVED **TO** RESOLVED **WHEN** the source-spec is successfully parsed and the source registry returns the template content for the given ref - `inst-state-to-resolved`
2. [x] - `p1` - **FROM** RESOLVED **TO** INSTALLED **WHEN** the fetched content is materialized into the local inventory store and the inventory index is updated with the pinned version - `inst-state-to-installed`
3. [x] - `p1` - **FROM** INSTALLED **TO** UPDATED **WHEN** a bounded local update fetches new content for the named inventory entry, replaces it in the inventory store, and updates the index without touching any scaffolded project - `inst-state-to-updated`
4. [x] - `p1` - **FROM** UNRESOLVED **TO** UNRESOLVED **WHEN** source-spec parse validation fails (missing `host:` prefix, missing `@ref` selector, or a malformed repository path or subtree segment) and the inventory is not written - `inst-state-parse-fail-loop`
5. [x] - `p1` - **FROM** RESOLVED **TO** UNRESOLVED **WHEN** the source registry fetch fails after a successful parse and the inventory is not written - `inst-state-fetch-fail-loop`
6. [x] - `p1` - **FROM** RESOLVED **TO** UNRESOLVED **WHEN** the referenced subtree holds no content, the acquired content declares no usable identity, or the declared identity is already tracked for a different source-spec, and the inventory is not written - `inst-state-reject-loop`

### Inventory Entry Removal State Machine

- [x] `p2` - **ID**: `cpt-frontx-state-template-resolution-uninstall-lifecycle`

**States**: INSTALLED, UNINSTALLED

**Initial State**: INSTALLED

An entry in the INSTALLED state is an entry the local inventory tracks, whether or not it has been locally updated.

**Transitions**:
1. [x] - `p1` - **FROM** INSTALLED **TO** UNINSTALLED **WHEN** an uninstall names the entry's identity and removes the entry from the inventory index and its stored content from the inventory store without touching any project or repository - `inst-state-to-uninstalled`
2. [x] - `p1` - **FROM** INSTALLED **TO** INSTALLED **WHEN** an uninstall names an identity other than the entry's, or fails because the identity is not tracked, and the inventory is not changed - `inst-state-uninstall-unchanged-loop`

## 5. Definitions of Done

Specific implementation tasks derived from flows/algorithms above.

### CLI Installs Template by Versioned Source-Spec

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-install-by-spec`

The system **MUST** install a template into the local inventory by resolving a developer-supplied `host:owner/repo[//subtree]@ref` source-spec through the shared resolver, materialize the fetched content as the template's actual on-disk files in the tracked inventory store addressable at an installed content path (not a single manifest blob), and record the pinned version — with zero template content bundled in the CLI distribution. When the source-spec carries a subtree segment, the system **MUST** materialize only that subtree, re-rooted so every materialized path is relative to the subtree rather than to the repository, and **MUST** retain the subtree in the re-resolvable source-spec it records.

**Implements**:
- `cpt-frontx-flow-template-resolution-install`
- `cpt-frontx-algo-template-resolution-parse-spec`
- `cpt-frontx-algo-template-resolution-resolve-to-inventory`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- Entities: `Template`

### CLI Lists Local Template Inventory

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-list-inventory`

The system **MUST** enumerate all entries in the tracked local inventory and report each installed template name with its pinned version when the developer invokes the list command, and **MUST** additionally offer a machine-readable form of the same enumeration carrying each entry's identity, pinned reference, source address, and manifest-declared description - the surface over which a calling program obtains the selectable set without reading the inventory's storage. An entry whose manifest declares no description carries none in that form, an entry whose stored manifest no longer satisfies the manifest contract is marked as unreadable rather than reported as declaring none, and the command **MUST** refuse an invocation carrying any argument that is not the recognized machine-readable flag rather than falling through to either listing form (`target` for the machine-readable form and for the argument refusal).

**Implements**:
- `cpt-frontx-flow-template-resolution-list`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- Entities: `Template`
- CLI: list command, machine-readable output form (`target`)

### CLI Updates Local Inventory Entry Without Touching Scaffolded Projects

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-bounded-local-update`

The system **MUST** replace a named inventory entry with the newly fetched content at the new pinned version, writing exclusively within the local inventory store and leaving every scaffolded project path unchanged. The updated entry **MUST** be directly installed: a registering source it recorded is cleared, and its registration date is kept.

**Implements**:
- `cpt-frontx-flow-template-resolution-update-local`
- `cpt-frontx-algo-template-resolution-bounded-update`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- Entities: `Template`

### CLI Uninstalls Template From Local Inventory

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-uninstall-from-inventory`

The system **MUST** remove an installed template's entry from the tracked local inventory index and its stored content from the inventory store when the developer invokes the uninstall command with its identity, operating on the local inventory only: no project or repository is read or written and projects that applied the template remain unaffected. The system **MUST** report an identity that is not installed as an error with a non-zero exit and change nothing. When other installed templates reference the removed one, the system **MUST** name them in the output and the uninstall **MUST** proceed.

**Implements**:
- `cpt-frontx-flow-template-resolution-uninstall`
- `cpt-frontx-algo-template-resolution-uninstall`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- CLI: uninstall command
- Entities: `Template`

### CLI Lists Registering Source and Registration Date

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-list-registration-fields`

The system **MUST** carry in each machine-readable listing record the `registeringSource` and `registeredAt` fields specified in the machine-readable listing envelope, omitting `registeringSource` for a template installed directly.

**Implements**:
- `cpt-frontx-flow-template-resolution-list`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- CLI: list command, machine-readable output form
- Entities: `Template`

### Source-Spec Parser Rejects Invalid References

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-spec-parser-rejection`

The system **MUST** reject any source-spec that omits the `host:` prefix or the `@ref` version selector before any fetch or inventory write is attempted, **MUST** reject rather than reinterpret a repository path whose segment count is not two, an empty or trailing-slash subtree segment, and a subtree segment carrying an empty, `.`, or `..` segment, **MUST** round-trip a valid `host:owner/repo//subtree@ref` reference into its five constituent parts (host, owner, repo, subtree, ref), and **MUST** parse a reference without the subtree segment into the same four parts as before, carrying no subtree.

**Implements**:
- `cpt-frontx-algo-template-resolution-parse-spec`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- Entities: `Template`

### Template Identity Comes From the Manifest and Collisions Are Rejected

- [x] `p1` - **ID**: `cpt-frontx-dod-template-resolution-manifest-identity`

The system **MUST** take a template's identity from the identity its own manifest declares rather than from the repository the reference names, and **MUST** use that identity as the inventory index key, as the installed content path, and as the identity recorded for the template. The system **MUST** reject a reference whose acquired content carries no readable manifest or declares an identity that is empty or not usable as an installed content path — relative, free of empty, `.` and `..` segments, with a scoped identity carrying a `/` remaining admissible — and **MUST** reject an install whose declared identity is already tracked for a different template address — naming both the occupying source and the requested one — rather than writing into the occupant's content path, while admitting a reference that differs only in its version selector, which names the same template at another version. The system **MUST** likewise reject an install whose declared identity nests with an identity the inventory already tracks, one being a leading path segment sequence of the other, naming the occupying identity: two nesting identities are two inventory keys but not two directories, so a bounded update of the outer one clears the inner one from disk while leaving it indexed.

**Implements**:
- `cpt-frontx-flow-template-resolution-install`
- `cpt-frontx-algo-template-resolution-resolve-to-inventory`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- Entities: `Template`

## 6. Acceptance Criteria

- [ ] CLI install command resolves a valid `host:owner/repo@ref` source-spec, fetches from the source registry, and writes the result to the local inventory at the pinned version
- [ ] CLI install command with a source-spec missing the `host:` prefix or the `@ref` selector fails with a parse error before any fetch or inventory write
- [ ] CLI install command resolves a valid `host:owner/repo//subtree@ref` source-spec and materializes only that subtree, with every materialized path relative to the subtree rather than to the repository
- [ ] A source-spec whose repository path does not consist of exactly one owner segment and one repository segment, or whose subtree segment is empty, trailing-slash, or carries an empty, `.`, or `..` segment, fails with a parse error before any fetch or inventory write
- [ ] A source-spec naming a subtree that holds no content at the referenced version fails with an error identifying the subtree, and nothing is written to the local inventory
- [ ] A subtree whose acquired content carries a path that escapes the subtree once re-rooted is refused outright, and nothing is written to the local inventory
- [ ] The identity a template is tracked under is the identity its manifest declares, and it is the inventory index key, the installed content path segment, and the identity recorded in the re-resolvable source-spec's provenance
- [ ] Two source-specs differing only in their subtree segment, whose manifests declare different identities, install as two distinct templates from one repository at one version, each at its own installed content path; if the two declare one identity the second install is refused as a collision
- [ ] Installing a template whose declared identity is already tracked for a different source-spec fails with an error naming both sources, and the occupying template's content path is left unmodified
- [ ] Installing a template whose declared identity nests with an already-installed identity, such as `@acme/tools/extra` against an installed `@acme/tools`, fails with an error naming the occupying identity, and nothing is written under the occupant's content path
- [ ] CLI list command returns all installed templates and their pinned versions from the local inventory
- [ ] CLI list command reports an empty inventory when no templates are installed
- [x] CLI list command offers a machine-readable form carrying each installed template's identity, pinned reference, source address, and manifest-declared description, emitting an empty collection for an empty inventory and no description for an entry whose manifest declares none (`target`)
- [x] CLI list command refuses an unrecognized argument with a usage line naming it, emitting neither listing form, while a repeated recognized flag is accepted (`target`)
- [x] An entry whose stored manifest no longer satisfies the manifest contract is listed with no description and marked unreadable, distinguishably from an entry that conforms and declares none (`target`)
- [x] CLI uninstall command removes the named entry from the local inventory index and its stored content from the inventory store, and reads or writes no project or repository
- [x] CLI uninstall command with an identity that is not installed fails with an error and a non-zero exit, and the inventory is unchanged
- [x] CLI uninstall command names the installed templates that reference the removed one in its output, and the uninstall proceeds
- [x] CLI list command's machine-readable form carries `registeringSource`, absent for a directly installed template, and `registeredAt` on each record
- [x] CLI update-local command on an entry a source registered clears its registering source and keeps its registration date, so that later refreshes treat it as directly installed and removing the source with its templates keeps it
- [ ] CLI update-local command replaces the named inventory entry with newly fetched content at the new pinned version, leaving every scaffolded project path unmodified
- [ ] CLI update-local command reports a not-found error when the named template is absent from the local inventory
- [x] A configured GitHub token is sent only on requests to `https://api.github.com`, for content fetches and commit lookups alike; a request to another host, a look-alike host or an address naming that host only in its path carries no credential
- [ ] No template content is bundled in the CLI distribution (zero template assets or dependencies in the CLI package)
- [x] Inventory entry removal state machine moves an entry from INSTALLED to UNINSTALLED under a successful uninstall and leaves every entry INSTALLED when the uninstall names an unknown identity
- [ ] Inventory template state machine cycles UNRESOLVED → RESOLVED → INSTALLED → UPDATED under successful install and update flows
