---
description: Specifies how the CLI registers template sources, refreshes each into registered templates pinned at a resolved commit, and removes sources with or without the templates they registered.
---

# Feature: Registered Template Sources

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Register or Repin a Template Source](#register-or-repin-a-template-source)
  - [List Registered Template Sources](#list-registered-template-sources)
  - [Refresh Template Sources](#refresh-template-sources)
  - [Remove a Template Source](#remove-a-template-source)
  - [Remove a Template Source With the Templates It Registered](#remove-a-template-source-with-the-templates-it-registered)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Resolve a Source Ref to a Commit](#resolve-a-source-ref-to-a-commit)
  - [Scan a Source for Members](#scan-a-source-for-members)
  - [Register Members at the Resolved Commit](#register-members-at-the-resolved-commit)
  - [Do Nothing When the Commit Is Unchanged](#do-nothing-when-the-commit-is-unchanged)
  - [Keep and Report a Member That Left the Source](#keep-and-report-a-member-that-left-the-source)
  - [Overlap Rule: Identity Held From a Different Address](#overlap-rule-identity-held-from-a-different-address)
  - [Overlap Rule: Directly Installed Template Left Alone](#overlap-rule-directly-installed-template-left-alone)
  - [Overlap Rule: Direct Install Over a Source-Registered Template](#overlap-rule-direct-install-over-a-source-registered-template)
  - [Record the Registering Source on an Inventory Entry](#record-the-registering-source-on-an-inventory-entry)
  - [Dispatch Uninstall and Source Commands From the Entrypoint](#dispatch-uninstall-and-source-commands-from-the-entrypoint)
- [4. States (CDSL)](#4-states-cdsl)
  - [Source Registration State Machine](#source-registration-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [CLI Registers, Repins and Lists Template Sources](#cli-registers-repins-and-lists-template-sources)
  - [CLI Refreshes a Template Source Into Registered Templates](#cli-refreshes-a-template-source-into-registered-templates)
  - [CLI Removes a Template Source, Keeping or Uninstalling Its Templates](#cli-removes-a-template-source-keeping-or-uninstalling-its-templates)
  - [Inventory Entry Records Its Registering Source](#inventory-entry-records-its-registering-source)
  - [Entrypoint Dispatches Uninstall and Source Commands](#entrypoint-dispatches-uninstall-and-source-commands)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-template-sources`
## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-template-sources`

### 1.1 Overview

The CLI (`@gears-frontx/cli`) lets a developer register a template source: a repository at a ref, written `host:owner/repo@ref` and identified by `host:owner/repo`. Registering a source only records it. Refreshing a source resolves its ref to a commit, treats every directory carrying `frontx-template.json`, other than those inside a `node_modules` or `.git` directory, as a template of the source, and registers each template at that commit through the one shared resolver. Listing shows the registered sources, and removing a source keeps the templates it registered unless the developer asks for them to be uninstalled with it. Every operation is bounded to the local inventory and reads or writes no project or repository.

### 1.2 Purpose

This feature lets a developer reach every template a repository publishes by registering one address, with each registered template pinned at a stable commit baseline and never replacing a template the developer holds from elsewhere. It realizes the source commands of `cpt-frontx-cli-interface-source-commands` and the refresh sequence `cpt-frontx-cli-seq-source-refresh`, and extends the inventory entry of `cpt-frontx-feature-template-resolution` with the field that records the source that registered it.

**Requirements**: `cpt-frontx-fr-cli-source-add`, `cpt-frontx-fr-cli-source-list`, `cpt-frontx-fr-cli-source-refresh`, `cpt-frontx-fr-cli-source-remove`

**Principles**: `cpt-frontx-principle-template-agnostic-tooling`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Registers, lists, refreshes and removes template sources to bring templates into the local inventory |
| `cpt-frontx-actor-github` | Hosts the source repository; resolves a ref to a commit and serves the repository content at that commit |

### 1.4 References

- **PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: `cpt-frontx-feature-template-resolution`

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-register-template-source`

### Register or Repin a Template Source

- [x] `p1` - **ID**: `cpt-frontx-flow-template-sources-add`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer registers a repository at a ref; the source is recorded with no last resolved commit, nothing is fetched, no network is needed, and the output says to run `frontx source refresh`
- Developer adds a repository that is already registered at another ref; the source's ref is updated and the output says so; a tag or a commit is a valid ref
- Developer adds a repository at the ref it is already registered at; nothing changes and the output says so, with the instruction to run `frontx source refresh`

**Error Scenarios**:
- The address is not a well-formed `host:owner/repo@ref` source address; the command is refused and nothing is recorded

**Steps**:
1. [x] - `p1` - Developer invokes the CLI source add command with an address `host:owner/repo@ref` - `inst-sadd-invoke`
2. [x] - `p1` - CLI forwards the address to the source-spec parser (`cpt-frontx-algo-template-resolution-parse-spec`) - `inst-sadd-parse`
3. [x] - `p1` - **IF** the parser returns a parse error, or the address carries a subtree segment: - `inst-sadd-parse-check`
   1. [x] - `p1` - **RETURN** the error to developer; nothing is recorded - `inst-sadd-parse-reject`
4. [x] - `p1` - CLI derives the source identity `host:owner/repo` from the parsed address - `inst-sadd-identity`
5. [x] - `p1` - CLI looks up the identity among the source registrations in the local inventory - `inst-sadd-lookup`
6. [x] - `p1` - **IF** the identity is already registered: - `inst-sadd-registered-check`
   1. [x] - `p1` - **IF** the given ref equals the registered ref, **RETURN** to developer that the source is already registered at that ref and nothing changed, with the instruction to run `frontx source refresh` - `inst-sadd-same-ref`
   2. [x] - `p1` - CLI replaces the registered ref with the given ref, keeping one ref for the repository - `inst-sadd-repin`
   3. [x] - `p1` - **RETURN** to developer that the source's ref was updated, naming the previous and the new ref, with the instruction to run `frontx source refresh` - `inst-sadd-repin-return`
7. [x] - `p1` - CLI records a source registration for the identity with the given ref and no last resolved commit - `inst-sadd-record`
8. [x] - `p1` - **RETURN** to developer that the source is registered, with the instruction to run `frontx source refresh` - `inst-sadd-return`

### List Registered Template Sources

- [x] `p1` - **ID**: `cpt-frontx-flow-template-sources-list`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer sees, for each registered source, its identity, its ref, and the commit it last resolved to, or that it has never been refreshed
- Caller requests the machine-readable form and receives, for each source, `name` (the identity), `ref` and `lastResolvedCommit`

**Error Scenarios**:
- No source is registered; the command reports that none is registered, with no error, and in the machine-readable form returns an empty collection

**Steps**:
1. [x] - `p1` - Developer or calling program invokes the CLI source list command, optionally with `--json` - `inst-slist-invoke`
2. [x] - `p1` - CLI reads the source registrations from the local inventory - `inst-slist-read`
3. [x] - `p1` - **IF** no source is registered: - `inst-slist-empty-check`
   1. [x] - `p1` - **RETURN** that no source is registered, or an empty collection when `--json` was given - `inst-slist-empty-return`
4. [x] - `p1` - CLI formats each source as its identity, its ref, and its last resolved commit, or a statement that it has never been refreshed when it has none - `inst-slist-format`
5. [x] - `p1` - **IF** `--json` was given, CLI instead emits one structured record per source carrying `name` (the identity `host:owner/repo`), `ref` and `lastResolvedCommit`, the key being absent for a source never refreshed - `inst-slist-format-machine`
6. [x] - `p1` - **RETURN** the formatted listing to the invoker - `inst-slist-return`

### Refresh Template Sources

- [x] `p1` - **ID**: `cpt-frontx-flow-template-sources-refresh`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer refreshes with `--json`; the output is one record per refreshed source carrying `name`, `ref`, `commit`, `status` (refreshed, unchanged or failed), `registered`, `skipped` (each with `address`, the member address, and `reason`, why the member was not registered, together with `name`, the template identity, when the member's manifest declares one, `description` when the member's manifest file can be read and declares one, and `heldFrom`, the source address of the entry already holding the identity, for a member skipped because its identity is held from a different address), `leftAlone` and `leftSource`; the record of a failed source carries `error`, the resolution, fetch or scan error text, and carries no `commit`
- Developer refreshes a named source; each template of the source is registered at the resolved commit, and the registered members, the skips and the members that left the source are reported
- Developer refreshes with no name; every registered source is refreshed one after another and each is reported
- The resolved commit equals the last resolved one and every template found at that commit has an inventory entry, whoever registered it; nothing is fetched or changed and the output says so
- The resolved commit equals the last resolved one and a template found at that commit has no inventory entry, or the templates found at that commit are not recorded; the source is fetched and scanned again, each template without an entry is registered, the templates already held are handled as in any refresh, and the status is refreshed

**Error Scenarios**:
- The named identity is not a registered source; the command is refused and nothing is changed
- The source's ref cannot be resolved (registry unreachable, or the ref names no commit), or the source cannot be fetched or scanned at the resolved commit; the error is reported for that source with status failed, its registration is left unchanged, the remaining sources are still refreshed, and the command exits non-zero
- A member's manifest cannot be read or resolved; the member is skipped and reported with its address and the reason, and a template the source registered earlier from that member's address is not reported as having left the source
- A member's identity is already installed from a different address, by a direct install or by another source; that member is skipped with a reason naming the address that holds it and saying that uninstalling that template and refreshing registers it from this source, the refresh continues, and the skip is in the output
- A member's identity is held by an entry this source registered from a different member address; the template moved within the source, so it is registered from the member's address at the resolved commit, stays registered by this source, and is reported as registered
- Two members of the source declare one identity; the first in scan order is registered and each later one is skipped with a reason naming the member address that already declared it in this refresh
- A member's identity is installed directly; the member is left alone and reported

**Steps**:
1. [x] - `p1` - Developer invokes the CLI source refresh command, optionally with a source identity `host:owner/repo` and optionally with `--json` - `inst-srefresh-invoke`
2. [x] - `p1` - **IF** a name was given: - `inst-srefresh-name-check`
   1. [x] - `p1` - CLI looks up the name among the source registrations - `inst-srefresh-lookup`
   2. [x] - `p1` - **IF** the name is not registered, **RETURN** an unknown-source error to developer; nothing is changed - `inst-srefresh-unknown`
   3. [x] - `p1` - The sources to refresh are that source only - `inst-srefresh-select-one`
3. [x] - `p1` - **ELSE** the sources to refresh are every registered source, in registration order - `inst-srefresh-select-all`
4. [x] - `p1` - **FOR EACH** source to refresh, one after another: - `inst-srefresh-each`
   1. [x] - `p1` - Resolve the source's ref to a commit (`cpt-frontx-algo-template-sources-resolve-ref`) - `inst-srefresh-resolve`
   2. [x] - `p1` - **IF** the resolution failed, record the resolution error as the source's report with status failed, leave the registration unchanged, and continue with the next source - `inst-srefresh-failed`
   3. [x] - `p1` - **IF** the commit equals the source's last resolved commit, the identities of the members found at that commit are recorded, and each of them has an inventory entry, apply the unchanged-commit no-op (`cpt-frontx-algo-template-sources-unchanged-noop`) and continue with the next source - `inst-srefresh-unchanged`
   4. [x] - `p1` - Fetch the source's repository at the commit and scan it for members (`cpt-frontx-algo-template-sources-scan-members`) - `inst-srefresh-scan`
   5. [x] - `p1` - **IF** the fetch or the scan failed, record the error as the source's report with status failed, leave the registration unchanged, and continue with the next source - `inst-srefresh-scan-failed`
   6. [x] - `p1` - Register each member at the commit (`cpt-frontx-algo-template-sources-register-members`) - `inst-srefresh-register`
   7. [x] - `p1` - Keep and report each template the source registered earlier that is absent from the current members (`cpt-frontx-algo-template-sources-left-source`) - `inst-srefresh-left`
   8. [x] - `p1` - Record the commit as the source's last resolved commit, and the identities the current members declare as the members found at that commit - `inst-srefresh-record-commit`
   9. [x] - `p1` - Report the source: members registered, skips, members left alone, and members that left the source - `inst-srefresh-report`
5. [x] - `p1` - **IF** `--json` was given, emit one record per refreshed source carrying `name`, `ref`, `commit`, `status` (refreshed, unchanged or failed), `registered`, `skipped` (each with `address`, the member address, and `reason`, why the member was not registered, together with `name`, the template identity, when the member's manifest declares one, `description` when the member's manifest file can be read and declares one, and `heldFrom`, the source address of the entry already holding the identity, for a member skipped because its identity is held from a different address), `leftAlone` and `leftSource`; the record of a failed source carries `error`, the resolution, fetch or scan error text, and carries no `commit`; otherwise emit the human-readable report, which names a skipped member by its identity when its manifest declares one and by its address otherwise - `inst-srefresh-format`
6. [x] - `p1` - **RETURN** the report of each source to developer, with a non-zero exit when any source failed - `inst-srefresh-return`

### Remove a Template Source

- [x] `p1` - **ID**: `cpt-frontx-flow-template-sources-remove`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer removes a registered source; its registration is removed, the templates it registered stay registered and are listed in the output

**Error Scenarios**:
- The named identity is not a registered source; the command is refused and nothing is changed

**Steps**:
1. [x] - `p1` - Developer invokes the CLI source remove command with a source identity `host:owner/repo` - `inst-sremove-invoke`
2. [x] - `p1` - CLI looks up the identity among the source registrations - `inst-sremove-lookup`
3. [x] - `p1` - **IF** the identity is not registered: - `inst-sremove-unknown-check`
   1. [x] - `p1` - **RETURN** an unknown-source error to developer; nothing is changed - `inst-sremove-unknown`
4. [x] - `p1` - CLI collects the inventory entries whose registering source is the identity - `inst-sremove-collect`
5. [x] - `p1` - CLI removes the source registration - `inst-sremove-deregister`
6. [x] - `p1` - **RETURN** to developer that the source was removed, listing the collected templates as kept - `inst-sremove-return`

### Remove a Template Source With the Templates It Registered

- [x] `p1` - **ID**: `cpt-frontx-flow-template-sources-remove-with-templates`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer removes a registered source with `--with-templates`; the source registration is removed and the templates that source registered, and no other, are uninstalled from the local inventory
- Templates installed directly, and templates registered by another source, are not touched

**Error Scenarios**:
- The named identity is not a registered source; the command is refused and nothing is changed

**Steps**:
1. [x] - `p1` - Developer invokes the CLI source remove command with a source identity `host:owner/repo` and `--with-templates` - `inst-swt-invoke`
2. [x] - `p1` - CLI looks up the identity among the source registrations - `inst-swt-lookup`
3. [x] - `p1` - **IF** the identity is not registered: - `inst-swt-unknown-check`
   1. [x] - `p1` - **RETURN** an unknown-source error to developer; nothing is changed - `inst-swt-unknown`
4. [x] - `p1` - CLI collects the inventory entries whose registering source is the identity - `inst-swt-collect`
5. [x] - `p1` - **FOR EACH** collected entry: - `inst-swt-each`
   1. [x] - `p1` - CLI uninstalls the entry through the uninstall algorithm (`cpt-frontx-algo-template-resolution-uninstall`) - `inst-swt-uninstall`
6. [x] - `p1` - CLI removes the source registration - `inst-swt-deregister`
7. [x] - `p1` - **RETURN** to developer that the source was removed, naming the uninstalled templates and the installed templates that referenced them - `inst-swt-return`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly. These are reusable building blocks called by Actor Flows or other processes.

### Resolve a Source Ref to a Commit

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-resolve-ref`

**Input**: A registered source (repository and ref)

**Output**: The commit the ref names, or a resolution error

**Steps**:
1. [x] - `p1` - Ask the source registry (`cpt-frontx-actor-github`) for the commit the source's ref names, whether the ref is a branch, a tag or a commit - `inst-rref-ask`
2. [x] - `p1` - **IF** the source registry is unreachable or the ref names no commit: - `inst-rref-fail-check`
   1. [x] - `p1` - **RETURN** a resolution error naming the source and its ref, for the refresh flow to report for that source; the source registration is left unchanged - `inst-rref-fail`
3. [x] - `p1` - **RETURN** the commit - `inst-rref-return`

### Scan a Source for Members

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-scan-members`

**Input**: A source and the commit it resolved to

**Output**: The members of the source: the directories of the repository at the commit that carry `frontx-template.json`, other than directories inside a `node_modules` or `.git` directory, which are not scanned

**Steps**:
1. [x] - `p1` - Fetch the source's repository at the commit through the shared resolver - `inst-scan-fetch`
2. [x] - `p1` - **FOR EACH** directory of the fetched repository, including its root and excluding directories inside a `node_modules` or `.git` directory: - `inst-scan-each`
   1. [x] - `p1` - **IF** the directory carries `frontx-template.json`, add it to the members - `inst-scan-member`
   2. [x] - `p1` - **ELSE** ignore the directory without error - `inst-scan-ignore`
3. [x] - `p1` - **RETURN** the members - `inst-scan-return`

### Register Members at the Resolved Commit

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-register-members`

**Input**: A source, the commit it resolved to, and its members

**Output**: The members registered, the members skipped and the members left alone, each with its reason; the identities the members declare; and the addresses of the members that could not be resolved

**Steps**:
1. [x] - `p1` - **FOR EACH** member: - `inst-reg-each`
   1. [x] - `p1` - Form the member's address: the source's repository narrowed to the member's directory, at the commit - `inst-reg-address`
   2. [x] - `p1` - Resolve the member at the commit through the shared resolver (`cpt-frontx-algo-template-resolution-resolve-to-inventory`), the same resolution path as a direct install, to learn the identity its manifest declares - `inst-reg-resolve`
   3. [x] - `p1` - **IF** the member cannot be resolved because its manifest cannot be read or resolved, record it as skipped with its address and the resolution error as the reason, adding the identity and the description its manifest file declares when the file can be read and declares them, record its address, the ref removed, as unresolved, and continue with the next member - `inst-reg-unresolved`
   4. [x] - `p1` - **IF** an earlier member in scan order declared the same identity in this refresh, record the member as skipped with its identity, its address, its declared description when it declares one, and the reason `Template identity "<identity>" is already declared by <first member address> in this refresh of <source identity>, so <member address> was not registered: the first member in scan order is registered.`, and continue with the next member; otherwise record the identity as declared by this member - `inst-reg-duplicate`
   5. [x] - `p1` - Apply the overlap rules to the member's identity (`cpt-frontx-algo-template-sources-overlap-direct-left-alone`, `cpt-frontx-algo-template-sources-overlap-different-address`) - `inst-reg-overlap`
   6. [x] - `p1` - **IF** a rule skipped the member or left it alone, record that in the result and continue with the next member - `inst-reg-skipped`
   7. [x] - `p1` - **IF** the inventory holds the member's identity, registered by this source from the member's address at the commit, leave the entry unchanged, report nothing for it, and continue with the next member - `inst-reg-current`
   8. [x] - `p1` - Register the member in the local inventory at the commit through the install path, recording the source identity as the entry's registering source and the time of registration (`cpt-frontx-algo-template-sources-entry-registering-source`); when the install path refuses the member because its identity nests with an installed one, record the member as skipped with that refusal as the reason and continue with the next member - `inst-reg-record`
2. [x] - `p1` - **RETURN** the members registered, skipped and left alone, the declared identities and the unresolved addresses - `inst-reg-return`

### Do Nothing When the Commit Is Unchanged

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-unchanged-noop`

**Input**: A source registration, with its last resolved commit and the identities of the members found at that commit, and the commit its ref resolved to

**Output**: A report that nothing was done

**Steps**:
1. [x] - `p1` - **IF** the source has a last resolved commit, the resolved commit equals it, the identities of the members found at that commit are recorded, and each of them has an entry in the inventory, whoever registered it: - `inst-noop-check`
   1. [x] - `p1` - Fetch nothing and register nothing; leave every entry and the source registration unchanged - `inst-noop-skip`
   2. [x] - `p1` - **RETURN** a report that the source is already at the commit - `inst-noop-return`

When the commit is the last resolved one but the members found at it are not recorded, or one of them has no inventory entry, the refresh fetches and scans the source as for any refresh: a member already held is handled by the register-members algorithm and the overlap rules, a member without an entry is registered, and the source's report has status refreshed.

### Keep and Report a Member That Left the Source

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-left-source`

**Input**: A source, the identities its current members declare, and the addresses of its members that could not be resolved

**Output**: The entries the source registered earlier whose identity is absent from the current members, reported as kept

**Steps**:
1. [x] - `p1` - Collect the inventory entries whose registering source is the source's identity - `inst-left-collect`
2. [x] - `p1` - **FOR EACH** collected entry whose identity is not an identity declared by a current member, and whose address, the ref removed, is not the address of a member that could not be resolved: - `inst-left-each`
   1. [x] - `p1` - Keep the entry and its stored content in the inventory unchanged - `inst-left-keep`
   2. [x] - `p1` - Add the entry's identity to the report as having left the source - `inst-left-report`
3. [x] - `p1` - **RETURN** the reported identities - `inst-left-return`

### Overlap Rule: Identity Held From a Different Address

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-overlap-different-address`

**Input**: A member's identity and address, and the source being refreshed

**Output**: Skip with a reason naming the remedy, registration from the member's address for a template that moved within the source, or no objection

**Steps**:
1. [x] - `p1` - **IF** the inventory already tracks the member's identity for a different template address, compared with the version selector removed, and the entry holding it records no registering source or another source as its registering source: - `inst-ovl-addr-check`
   1. [x] - `p1` - Skip the member, so the template registered first wins, and continue the refresh - `inst-ovl-addr-skip`
   2. [x] - `p1` - Add the skip, naming the identity and the address that holds it, to the refresh output and to the `skipped` field of its `--json` record, carrying the identity as `name`, the member address as `address`, the description the member's manifest declares as `description` when it declares one, the source address of the entry holding the identity as `heldFrom`, and as `reason` the text `Template identity "<identity>" is already installed from "<heldFrom>", so <member address> was not registered. To register it from <source identity>, uninstall it with "frontx uninstall <identity>" and refresh the source.`, which names the remedy and never the local update command - `inst-ovl-addr-report`
2. [x] - `p1` - **IF** the entry holding the member's identity records this source as its registering source and a different member address, the template moved within the source: the install path replaces the entry from the member's address at the commit instead of refusing it as a collision, keeping this source as its registering source, and the member is reported as registered - `inst-ovl-addr-moved`

### Overlap Rule: Directly Installed Template Left Alone

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-overlap-direct-left-alone`

**Input**: A member's identity and address

**Output**: Leave alone and report, or no objection

**Steps**:
1. [x] - `p1` - **IF** the inventory holds the member's identity from the same address and the entry records no registering source: - `inst-ovl-direct-check`
   1. [x] - `p1` - Leave the entry unchanged and continue the refresh - `inst-ovl-direct-leave`
   2. [x] - `p1` - Add the entry, as left alone, to the refresh output and to the `leftAlone` field of its `--json` record - `inst-ovl-direct-report`

An entry records no registering source when a direct install registered it (`cpt-frontx-algo-template-sources-entry-registering-source`), when a direct install replaced a source-registered entry (`cpt-frontx-algo-template-sources-overlap-install-over-source`), and when a local update replaced its content (`cpt-frontx-algo-template-resolution-bounded-update`).

### Overlap Rule: Direct Install Over a Source-Registered Template

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-overlap-install-over-source`

**Input**: A direct install of an identity whose entry records a registering source, from the same address with the version selector removed

**Output**: The entry registered as directly installed

**Steps**:
1. [x] - `p1` - **IF** the install's identity is held by an entry that records a registering source, and the install passes the existing collision check: - `inst-ovl-over-check`
   1. [x] - `p1` - Register the installed content for the entry as the install does for any direct install - `inst-ovl-over-install`
   2. [x] - `p1` - Record no registering source for the entry, so that it is directly installed and later refreshes leave it alone - `inst-ovl-over-clear`

### Record the Registering Source on an Inventory Entry

- [x] `p2` - **ID**: `cpt-frontx-algo-template-sources-entry-registering-source`

**Input**: An inventory entry being registered, and the identity of the registering source when a refresh registers it

**Output**: The entry carrying its registering source, or none, and its registration date, persisted in the inventory index

**Steps**:
1. [x] - `p1` - **IF** a refresh registers the entry, set the entry's registering source to the source identity `host:owner/repo` - `inst-esrc-set`
2. [x] - `p1` - **ELSE** a direct install registers the entry; set the entry's registering source to none - `inst-esrc-none`
3. [x] - `p1` - Set the entry's registration date to the time of registration - `inst-esrc-date`
4. [x] - `p1` - Persist the registering source and the registration date with the entry in the inventory index - `inst-esrc-persist`
5. [x] - `p1` - **RETURN** the entry - `inst-esrc-return`

### Dispatch Uninstall and Source Commands From the Entrypoint

- [x] `p1` - **ID**: `cpt-frontx-algo-template-sources-dispatch-commands`

`cpt-frontx-feature-cli-invocation` owns parsing an invocation and dispatching every `frontx` command (`cpt-frontx-algo-cli-invocation-parse-dispatch`); this algorithm states the command-to-behavior mapping for `uninstall` and the `source` subcommands, which that dispatch cites.

**Input**: The `frontx` entrypoint's command token (the entrypoint is `cpt-frontx-flow-cli-invocation-run-command`) and its remaining arguments, where the token is `uninstall` or `source` followed by `add`, `list`, `refresh` or `remove`.

**Output**: The dispatch of the invocation to the behavior that owns the command, and usage output that names those commands.

**Steps**:
1. [x] - `p1` - Dispatch `uninstall` to `cpt-frontx-flow-template-resolution-uninstall` - `inst-disp-uninstall`
2. [x] - `p1` - Dispatch `source add` to `cpt-frontx-flow-template-sources-add` - `inst-disp-source-add`
3. [x] - `p1` - Dispatch `source list` to `cpt-frontx-flow-template-sources-list` - `inst-disp-source-list`
4. [x] - `p1` - Dispatch `source refresh` to `cpt-frontx-flow-template-sources-refresh` - `inst-disp-source-refresh`
5. [x] - `p1` - Dispatch `source remove` to `cpt-frontx-flow-template-sources-remove` - `inst-disp-source-remove`
6. [x] - `p1` - Dispatch `source remove` with `--with-templates` to `cpt-frontx-flow-template-sources-remove-with-templates` instead - `inst-disp-source-remove-with-templates`
7. [x] - `p1` - Name `uninstall` in the usage summary - `inst-disp-usage-uninstall`
8. [x] - `p1` - Name `source add`, `source list`, `source refresh` and `source remove` in the usage summary - `inst-disp-usage-source`

## 4. States (CDSL)

Include when entities have explicit lifecycle states.

### Source Registration State Machine

- [x] `p2` - **ID**: `cpt-frontx-state-template-sources-registration`

**States**: UNREGISTERED, NEVER_REFRESHED, REFRESHED

**Initial State**: UNREGISTERED

A source registration records the source identity `host:owner/repo`, its ref, its last resolved commit, and the identities of the members its last completed scan found at that commit. A source in NEVER_REFRESHED is registered with no last resolved commit. A source in REFRESHED is registered with a last resolved commit; the identities of the members found at it are unknown when the registration does not carry them.

**Transitions**:
1. [x] - `p1` - **FROM** UNREGISTERED **TO** NEVER_REFRESHED **WHEN** a source add names a repository that is not registered - `inst-state-added`
2. [x] - `p1` - **FROM** NEVER_REFRESHED **TO** NEVER_REFRESHED **WHEN** a source add names the registered repository and its ref is updated - `inst-state-repin-never`
3. [x] - `p1` - **FROM** REFRESHED **TO** REFRESHED **WHEN** a source add names the registered repository and its ref is updated, the last resolved commit being kept - `inst-state-repin-refreshed`
4. [x] - `p1` - **FROM** NEVER_REFRESHED **TO** REFRESHED **WHEN** a refresh resolves the ref, registers the members and records the commit as last resolved together with the identities of the members found at it - `inst-state-first-refresh`
5. [x] - `p1` - **FROM** REFRESHED **TO** REFRESHED **WHEN** a refresh resolves a commit that differs from the last resolved one, or resolves the last resolved one while the members found at it are unknown or one of them has no inventory entry, registers the members and records the commit and the identities of the members found at it - `inst-state-refresh-changed`
6. [x] - `p1` - **FROM** REFRESHED **TO** REFRESHED **WHEN** a refresh resolves the last resolved commit, each member found at it has an inventory entry, and the refresh does nothing - `inst-state-refresh-unchanged`
7. [x] - `p1` - **FROM** NEVER_REFRESHED **TO** NEVER_REFRESHED **WHEN** a refresh fails to resolve the ref, or to fetch or scan the source at the commit, and the registration is left unchanged - `inst-state-refresh-fail-never`
8. [x] - `p1` - **FROM** REFRESHED **TO** REFRESHED **WHEN** a refresh fails to resolve the ref, or to fetch or scan the source at the commit, and the registration is left unchanged - `inst-state-refresh-fail-refreshed`
9. [x] - `p1` - **FROM** NEVER_REFRESHED **TO** UNREGISTERED **WHEN** a source remove names the source - `inst-state-removed-never`
10. [x] - `p1` - **FROM** REFRESHED **TO** UNREGISTERED **WHEN** a source remove names the source - `inst-state-removed-refreshed`

## 5. Definitions of Done

Specific implementation tasks derived from flows/algorithms above.

### CLI Registers, Repins and Lists Template Sources

- [x] `p1` - **ID**: `cpt-frontx-dod-template-sources-register-and-list`

The system **MUST** record a source address `host:owner/repo@ref` under its identity `host:owner/repo` when the developer invokes source add, fetching nothing, needing no network, and saying in the output to run `frontx source refresh`. Adding an already registered repository **MUST** update its ref and say so, adding it at the ref it is registered at **MUST** change nothing and say so, and a repository **MUST** carry one ref at a time, a tag or a commit being a valid ref. The source list command **MUST** show, for each source, its identity, its ref, and the commit it last resolved to or that it has never been refreshed, and **MUST** carry in its `--json` form, for each source, `name` (the identity), `ref` and `lastResolvedCommit`, the key being absent when the source has never been refreshed.

**Implements**:
- `cpt-frontx-flow-template-sources-add`
- `cpt-frontx-flow-template-sources-list`
- `cpt-frontx-state-template-sources-registration`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- CLI: source add command, source list command
- Entities: `TemplateSource`

### CLI Refreshes a Template Source Into Registered Templates

- [x] `p1` - **ID**: `cpt-frontx-dod-template-sources-refresh`

The system **MUST** resolve a registered source's ref to a commit and register each directory carrying `frontx-template.json`, other than those inside a `node_modules` or `.git` directory, as a template at that commit through the shared resolver, ignoring a directory without one without error, and keeping and reporting a template that left the source. When the commit equals the last resolved one, the refresh **MUST** do nothing if every template found at that commit has an inventory entry, whoever registered it, and **MUST** otherwise fetch and scan the source again and register each template without an entry, with status refreshed; the source registration **MUST** record the identities of the members found at its last resolved commit, and a registration that does not carry them **MUST** load and be treated as having them unknown. With no name every registered source **MUST** be refreshed one after another and each reported; with a name only that source. A source whose ref cannot be resolved, or that cannot be fetched or scanned at the commit, **MUST** be reported with the error and left unchanged, the remaining sources **MUST** still be refreshed, and the command **MUST** exit non-zero when any source failed. With `--json` the output **MUST** be one record per refreshed source carrying `name`, `ref`, `commit`, `status` (refreshed, unchanged or failed), `registered`, `skipped` (each with `address`, the member address, and `reason`, why the member was not registered, together with `name`, the template identity, when the member's manifest declares one, `description` when the member's manifest file can be read and declares one, and `heldFrom`, the source address of the entry already holding the identity, for a member skipped because its identity is held from a different address), `leftAlone` and `leftSource`; the record of a failed source carries `error`, the resolution, fetch or scan error text, and carries no `commit`. A member whose manifest cannot be read or resolved **MUST** be skipped and reported with its address, and a template the source registered earlier from that member's address **MUST NOT** be reported as having left the source in the same refresh. A member whose identity is installed from a different address, by a direct install or by another source, **MUST** be skipped while the refresh continues, with a reason naming the address that holds it and saying that uninstalling that template and refreshing registers it from this source, never the local update command; a member whose identity this source registered from a different member address **MUST** be registered from the member's address and stay registered by this source; when two members declare one identity, the first in scan order **MUST** be registered and each later one skipped with a reason naming the member that declared it first; a directly installed template **MUST** be left alone and reported, every skip **MUST** appear in the output including its `--json` record, and a direct install over a source-registered template **MUST** make it directly installed. A refresh **MUST** read and write only the local inventory.

**Implements**:
- `cpt-frontx-flow-template-sources-refresh`
- `cpt-frontx-algo-template-sources-resolve-ref`
- `cpt-frontx-algo-template-sources-scan-members`
- `cpt-frontx-algo-template-sources-register-members`
- `cpt-frontx-algo-template-sources-unchanged-noop`
- `cpt-frontx-algo-template-sources-left-source`
- `cpt-frontx-algo-template-sources-overlap-different-address`
- `cpt-frontx-algo-template-sources-overlap-direct-left-alone`
- `cpt-frontx-algo-template-sources-overlap-install-over-source`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`, `cpt-frontx-constraint-cli-shared-resolver`

**Touches**:
- CLI: source refresh command, install command
- Entities: `TemplateSource`, `InstalledEntry`

### CLI Removes a Template Source, Keeping or Uninstalling Its Templates

- [x] `p1` - **ID**: `cpt-frontx-dod-template-sources-remove`

The system **MUST** remove a registered source named by its identity and keep the templates it registered, listing them in the output; and **MUST**, when invoked with `--with-templates`, also uninstall the templates that source registered and no other, leaving a directly installed template and a template registered by another source untouched. An identity that is not a registered source **MUST** be reported as an error with nothing changed. Removal **MUST** read and write only the local inventory.

**Implements**:
- `cpt-frontx-flow-template-sources-remove`
- `cpt-frontx-flow-template-sources-remove-with-templates`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- CLI: source remove command
- Entities: `TemplateSource`, `InstalledEntry`

### Inventory Entry Records Its Registering Source

- [x] `p1` - **ID**: `cpt-frontx-dod-template-sources-entry-registering-source`

The system **MUST** hold on each inventory entry a registering source field of type source identity `host:owner/repo`, set when a refresh registers the entry and none for a directly installed entry, together with the entry's registration date. The system **MUST** persist both with the entry in the inventory index, so that they remain after the source registration is removed and are available to the machine-readable listing (`cpt-frontx-dod-template-resolution-list-registration-fields`).

**Implements**:
- `cpt-frontx-algo-template-sources-entry-registering-source`

**Constraints**: `cpt-frontx-constraint-cli-template-independence`

**Touches**:
- Entities: `InstalledEntry`

### Entrypoint Dispatches Uninstall and Source Commands

- [x] `p1` - **ID**: `cpt-frontx-dod-template-sources-dispatch-commands`

The system **MUST** dispatch `frontx uninstall` and `frontx source add|list|refresh|remove` to the behaviors that own them, referenced by ID and not redefined, adding no second dispatch path, and **MUST** name those commands in the usage summary (`target`).

**Implements**:
- `cpt-frontx-algo-template-sources-dispatch-commands`

**Constraints**: (none owned by this feature)

**Touches**:
- CLI: uninstall command, source commands, usage summary

## 6. Acceptance Criteria

- [x] Source add records `host:owner/repo@ref` under its identity without fetching or needing network, and its output says to run `frontx source refresh`
- [x] Source add on a registered repository updates its ref, says so, and leaves one ref for the repository; a tag and a commit are accepted as refs; source add at the ref the repository is registered at changes nothing and says so
- [x] Source list shows each source's identity, ref, and last resolved commit or that it was never refreshed, and `--json` records carry `name`, `ref` and `lastResolvedCommit`, the last absent when never refreshed
- [x] Source refresh with a name refreshes that source only; with no name it refreshes every registered source one after another and reports each
- [x] A refresh registers every directory carrying `frontx-template.json`, other than a directory inside a `node_modules` or `.git` directory, at the resolved commit and ignores a directory without one without error
- [x] A source whose ref cannot be resolved, or that cannot be fetched or scanned at the commit, is reported with the error and left unchanged, the remaining sources are still refreshed, and the command exits non-zero
- [x] With `--json`, refresh emits one record per refreshed source carrying `name`, `ref`, `commit`, `status`, `registered`, `skipped` (`address` and `reason`, with `name`, `description` and `heldFrom` when known), `leftAlone` and `leftSource`
- [x] A refresh whose resolved commit equals the last resolved one, with every template found at that commit held in the inventory, fetches and registers nothing and reports that; when a template found at that commit has no inventory entry, or the templates found at it are not recorded, the refresh registers each template without an entry and reports status refreshed
- [x] A template registered earlier that has left the source stays in the inventory and is reported
- [x] A member whose manifest cannot be read or resolved is reported as skipped with its address, and a template the source registered from that address is not reported as having left the source
- [x] A member whose identity is installed from a different address, directly or by another source, is skipped, the refresh continues, the first registered wins, and the skip appears in the output and in the `skipped` field of its `--json` record with a reason that names the uninstall-and-refresh remedy and not the local update command
- [x] A template that moved to another directory of its own source is registered from its new address and stays registered by that source
- [x] When two members of one source declare one identity, the first in scan order is registered and each later one is skipped, at a changed and at an unchanged commit alike
- [x] A directly installed template is left unchanged by a refresh and reported; a direct install over a source-registered template makes it directly installed
- [x] Source remove keeps the templates the source registered and lists them
- [x] Source remove with `--with-templates` uninstalls the templates that source registered and no other, and leaves directly installed templates and templates of other sources in place
- [x] An identity that is not a registered source is an error for refresh and remove, and nothing is changed
- [x] Each inventory entry records its registering source, none for a direct install, with its registration date, persisted in the inventory index
- [x] The `frontx` entrypoint dispatches `uninstall` and each source command to its owning flow, `source remove --with-templates` to the cascade flow, and names them in the usage summary
- [x] No source command reads or writes a project or a repository
