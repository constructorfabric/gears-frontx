---
description: Specifies the upgrade change-set engine that upgrades each applied template independently by diffing within its ownership boundary and applying an approved change set.
---

# Feature: Upgrade Change-Set Engine


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Developer Review and Approval of an Upgrade Change Set](#developer-review-and-approval-of-an-upgrade-change-set)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Compute Template-Version Diff Against Provenance Baseline](#compute-template-version-diff-against-provenance-baseline)
  - [Apply Change Set Non-Destructively; Support Rollback; Update Provenance](#apply-change-set-non-destructively-support-rollback-update-provenance)
  - [Rollback an Applied Change Set](#rollback-an-applied-change-set)
- [4. States (CDSL)](#4-states-cdsl)
  - [Change-Set Lifecycle](#change-set-lifecycle)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Change-Set Computation and Presentation](#change-set-computation-and-presentation)
  - [Non-Destructive Application and Provenance Update](#non-destructive-application-and-provenance-update)
  - [Rollback to Pre-Upgrade State](#rollback-to-pre-upgrade-state)
  - [Single Authoritative Engine](#single-authoritative-engine)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [ ] `p1` - **ID**: `cpt-frontx-featstatus-upgrade-changeset`
## 1. Feature Context

- [ ] `p2` - `cpt-frontx-feature-upgrade-changeset`

### 1.1 Overview

The Upgrade Change-Set Engine is the single `target` CLI-owned mechanism (`cpt-frontx-component-cli`) that upgrades each applied template independently: for a selected applied template it re-resolves the baseline version through the shared resolver using the source-spec its provenance record carries, computes a diff to a target version scoped to the ownership boundary that version declares (whole files for exclusive subtrees, owned regions only for shared files), presents it as a reviewable and approvable change set, applies it non-destructively within that boundary on approval, and supports rollback of the template content and its provenance record to the pre-upgrade state. Each applied template adopts a newer version on its own cadence — there is no forced whole-repository upgrade, and one template's upgrade never touches another template's regions in a shared file. For template content, the reviewed change equals the applied change and a rollback restores the pre-upgrade state. The bundle list in the block of a root rules file is derived content the CLI regenerates from the provenance records: it lies outside the reviewed change set and outside the pre-upgrade snapshot, and the engine invokes the AI content installer to rewrite it after an applied upgrade and after a rollback when the set of applied templates with a bundle changed (`cpt-frontx-algo-ai-content-install-rewrite-bundle-list`).

Recorded debt — upgrade-target selection: how a developer names WHICH applied template to upgrade is a not-yet-made design decision. The shipped command surface takes no template argument (`upgrade <projectRoot> <targetVersion>`), and the engine resolves its baseline from the first provenance record in the set, printing a which-record-was-picked notice when more records exist (`packages/cli/src/adapters/provenance-io.ts`). This feature's status stays unchecked until selection lands and the flow's first two instructions are true as written (tracked by issue #508).

### 1.2 Purpose

This feature exists to let a project developer safely adopt newer versions of any applied template without hand-editing files or risking unreviewed changes. It satisfies the requirement that upgrades are expressed as approvable change sets (`cpt-frontx-fr-cli-project-upgrade-changeset`) and that no modification reaches repository files until the developer grants explicit approval (`cpt-frontx-fr-cli-upgrade-review-approval`). Each applied template is diffed and applied independently against its own provenance record. The engine is reusable across invokers — direct CLI and AI orchestration (F17) both drive the same engine without a second implementation.

**Requirements**: `cpt-frontx-fr-cli-project-upgrade-changeset`, `cpt-frontx-fr-cli-upgrade-review-approval`

**Principles**: —

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Triggers the upgrade, reviews the computed change set, and approves or declines it |

### 1.4 References

- **PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**:
  - `cpt-frontx-feature-composed-provenance` (F13) — owns `ProjectProvenance` and `cpt-frontx-contract-project-provenance`; this engine reads the per-applied-template provenance records written at apply time but does not redefine the entity or the contract.
  - `cpt-frontx-feature-ai-content-install` — owns the bundle-list rewrite (`cpt-frontx-algo-ai-content-install-rewrite-bundle-list`) and the rule that decides which applied templates have a bundle; this engine invokes the rewrite after an applied upgrade and after a rollback.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-ai-driven-template-upgrade`

### Developer Review and Approval of an Upgrade Change Set

- [x] `p1` - **ID**: `cpt-frontx-flow-upgrade-changeset-review-approval`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer approves the change set; engine applies it non-destructively, updates provenance to the newer version and its declared ownership boundary, and, when the set of applied templates with a bundle changed, has the AI content installer rewrite the bundle list; a warning the rewrite returns is reported with the applied outcome.
- Developer approves a change set that still holds conflicts; engine applies the clean entries, leaves every conflicting file as the developer has it, moves the record to the newer version and keeps each conflict in the record as a pending conflict, so every later upgrade offers it again until it is resolved.

**Error Scenarios**:
- Developer declines the change set; no project files are written and the project remains at its current version.
- Target template version cannot be resolved; the engine reports the failure and aborts before any file is written.
- The recorded source-spec address serves a different template at the target version than at the baseline version; the engine reports both declared identities and aborts before computing a diff or writing any file.
- The provenance record names an identity that neither resolved version declares and that is not the repository its own source-spec addresses; the engine reports the refusal and aborts before computing a diff or writing any file.
- Change set contains conflicts with developer modifications; engine surfaces them in the presented change set for manual resolution before approval.

**Steps**:
1. [x] - `p1` - Developer invokes the upgrade command, naming the applied template to upgrade and providing the target version or requesting the latest available version - `inst-invoke-upgrade`
2. [x] - `p1` - Engine reads the selected applied template's provenance record via `cpt-frontx-contract-project-provenance` to determine that template's identity and current version - `inst-read-provenance`
3. [x] - `p1` - **IF** the target version cannot be resolved: - `inst-if-no-target`
   1. [x] - `p1` - Engine reports the resolution failure and **RETURN** without writing any files - `inst-abort-no-target`
4. [x] - `p1` - Engine computes the template-version diff against the provenance baseline (see `cpt-frontx-algo-upgrade-changeset-compute`) - `inst-compute-diff`
5. [x] - `p1` - Engine presents the change set to the developer for review, including any flagged conflicts - `inst-present-changeset`
6. [x] - `p1` - **IF** developer approves the change set: - `inst-if-approved`
   1. [x] - `p1` - Engine applies the change set non-destructively (see `cpt-frontx-algo-upgrade-changeset-apply`) - `inst-apply-changeset`
   2. [x] - `p1` - Engine updates the selected applied template's provenance record to the newer version and to that version's declared ownership boundary, keeping each conflict the change set left unresolved as a pending conflict (see `inst-app-update-prov`) - `inst-update-provenance`
   3. [x] - `p1` - **RETURN** success: change set applied, provenance updated, and any warning the bundle-list rewrite returned reported with the outcome - `inst-return-success`
7. [x] - `p1` - **ELSE** (developer declines): - `inst-else-declined`
   1. [x] - `p1` - Engine makes no changes to project files - `inst-no-write-on-decline`
   2. [x] - `p1` - **RETURN** declined: project remains at current version, no files written - `inst-return-declined`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly. Reusable building blocks called by Actor Flows or other processes.

### Compute Template-Version Diff Against Provenance Baseline

- [x] `p2` - **ID**: `cpt-frontx-algo-upgrade-changeset-compute`

**Input**: Project root path; target template version reference.

**Output**: A change set describing the diff between the provenance-recorded baseline version and the target version (added, modified, and removed files; flagged conflicts), scoped to the ownership boundary the target version of the selected template declares, together with each pending conflict the record carries that is still unresolved, offered again against the target version's content.

**Steps**:
1. [x] - `p1` - Read `target` the selected applied template's provenance record from the repository via `cpt-frontx-contract-project-provenance`; extract that template's identity, current (baseline) version and re-resolvable source-spec; the record's occupied ownership boundary is not read for the diff, whose scope comes from the manifests of the two versions resolved below; read the record's pending conflicts too (`cpt-frontx-algo-composed-provenance-pending-conflicts-read`), and **RETURN** failure having resolved and read nothing when they are not a list of safe entries - `inst-cmp-read-provenance`
2. [x] - `p1` - Resolve `target` the baseline-version template content by re-fetching it through the shared resolver (`cpt-frontx-feature-template-resolution`) using the provenance record's source-spec at the baseline version — never from the local inventory, which retains only one version per entry and cannot supply an older baseline - `inst-cmp-resolve-baseline`
3. [x] - `p1` - Resolve `target` the target-version template content through the same shared resolver using the same source-spec at the target version - `inst-cmp-resolve-target`
4. [x] - `p1` - Verify `target`, before computing any diff, that the baseline-resolved and target-resolved content are two versions of the one template the provenance record describes — the record's identity is what the diff scopes ownership and matches region markers by, so a mismatch would diff one template's boundaries and markers against another template's content - `inst-cmp-verify-identity`
   1. [x] - `p1` - **IF** the identity the target version's manifest declares differs from the identity the baseline version's manifest declares: - `inst-cmp-if-identity-drift`
      1. [x] - `p1` - Report that the recorded source-spec address serves a different template at the target version than at the baseline version, naming both declared identities, the address and both versions, and **RETURN** failure having computed no diff - `inst-cmp-abort-identity-drift`
   2. [x] - `p1` - **IF** the provenance record's identity differs from the identity both resolved versions declare: - `inst-cmp-if-record-identity-differs`
      1. [x] - `p1` - **IF** the record's identity is the repository name its own source-spec addresses and that source-spec addresses no subtree — the shape of a record written before identity came from the manifest, which no resolved version can declare any more: - `inst-cmp-if-legacy-record`
         1. [x] - `p1` - Accept the record as naming this template, treating the difference as the identity-scheme change it is, and mark the acceptance as a pre-manifest-identity one so the diff step can tell such a record from one whose identity the resolved manifests declare, then continue - `inst-cmp-accept-legacy-record`
      2. [x] - `p1` - **ELSE**: - `inst-cmp-else-record-unrecognized`
         1. [x] - `p1` - Report that the record's identity is neither the identity the resolved versions declare nor the repository its own source-spec addresses, so the template being upgraded cannot be established, and **RETURN** failure having computed no diff - `inst-cmp-abort-record-unrecognized`
5. [x] - `p1` - Compute the file-level diff between the baseline-version and target-version template files, each version's files read from the content its own resolution fetched (never from the local inventory, whose one installed version would serve both sides), scoped to the ownership boundary the target version declares: for an exclusive subtree, diff whole files; for a `region-union` shared file, diff only within that template's owned marker-delimited region(s), leaving co-owning templates' regions out of the diff - `inst-cmp-diff-files`
   1. [x] - `p1` - Leave out of both versions' files every file outside the target version's declared ownership boundaries (its exclusive subtrees and declared shared files, the scope seeding writes), so a file the template's content carries but does not own, such as its manifest, a README or anything under `.git/`, never enters the diff, and a file the target version no longer declares is left in place rather than removed; the baseline version's files are also scoped to its own declared boundaries, the scope seeding wrote, so a file its content carried but only the target declares is added, never treated as already present, and a target that drops such a file removes nothing; a path that is absolute, uses a backslash or has an empty, `.` or `..` segment lies inside no boundary, so a fetched path such as `src/../../outside.txt` can never reach a write outside the project - `inst-cmp-scope-to-boundaries`
   2. [x] - `p1` - **IF** the record was accepted as a pre-manifest-identity one: leave every `region-union` shared file out of the diff entirely, so no such file contributes an entry whichever identity its markers carry, because the record's identity matches no marker the resolved content carries and any entry a region comparison produced would report a region the template still owns as added or removed - `inst-cmp-skip-region-union-legacy`
6. [x] - `p1` - **FOR EACH** changed file in the diff: - `inst-cmp-for-each-file`
   1. [x] - `p1` - Check whether the developer has locally modified the file in the project - `inst-cmp-check-local-mod`
   2. [x] - `p1` - **IF** the project already holds what the target version wants for the file — the same bytes (for a `region-union` shared file, the same owned region), or no file or region where the target removes it: leave it out of the change set and continue with the next file, because there is nothing to apply and nothing to resolve - `inst-cmp-skip-already-at-target`
   3. [x] - `p1` - **IF** both the template diff and a local developer modification affect the same file: - `inst-cmp-if-conflict`
      1. [x] - `p1` - Mark the file as a conflict in the change set, recording both the template-level change and the local modification - `inst-cmp-flag-conflict`
   4. [x] - `p1` - **ELSE**: - `inst-cmp-else-clean`
      1. [x] - `p1` - Add the file as a clean change-set entry (add / modify / remove) - `inst-cmp-add-clean-entry`
7. [x] - `p1` - **FOR EACH** pending conflict the provenance record carries — a conflict the template's last applied upgrade left unresolved, named by its path and, for a region, its region key: - `inst-cmp-for-each-pending`
   1. [x] - `p1` - **IF** the change set already holds an entry for the same path and region key: drop the pending conflict and keep that entry, because the diff already compares the project with the target there — a conflict is the same conflict against the newer content, and a clean entry means the file holds what the template last wrote, so the developer took it - `inst-cmp-pending-superseded`
   2. [x] - `p1` - **IF** the target version no longer owns that place — the path lies outside its declared ownership boundaries, a region entry's path is no longer a `region-union` shared file owning that region key, a whole-file entry's path has become one, or the record was accepted as a pre-manifest-identity one and the entry names a region: drop the pending conflict, leaving the file to the developer - `inst-cmp-pending-released`
   3. [x] - `p1` - **IF** the project holds the target version's content there — the same bytes or owned region, or no file or region where the target has none — or the developer has removed the file or the region: drop the pending conflict as resolved - `inst-cmp-pending-resolved`
   4. [x] - `p1` - Add it to the change set as a conflict against the target version's content, marked as left by an earlier upgrade - `inst-cmp-pending-reoffer`
8. [x] - `p1` - Assemble and **RETURN** the computed change set (clean entries + flagged conflicts) - `inst-cmp-return-changeset`

### Apply Change Set Non-Destructively; Support Rollback; Update Provenance

- [x] `p2` - **ID**: `cpt-frontx-algo-upgrade-changeset-apply`

**Input**: Approved change set; project root path; the target version's declared ownership boundary, the one the diff was scoped to.

**Output**: Applied template content with provenance updated; rollback capability retained until explicitly released; any warning the bundle-list rewrite returned.

**Steps**:
1. [x] - `p1` - Capture `target` a pre-upgrade snapshot of all files affected by the change set and of the provenance file, so rollback can restore the exact pre-upgrade template content and provenance; the bundle list in a root rules file is derived content outside the snapshot - `inst-app-snapshot`
2. [x] - `p1` - **TRY**: - `inst-app-try`
   1. [x] - `p1` - **FOR EACH** clean entry in the change set, in dependency order: - `inst-app-for-each-entry`
      1. [x] - `p1` - Apply the entry to the project root within the template's ownership boundary: for an exclusive subtree, write or remove the whole file; for a `region-union` shared file, rewrite only the template's own marker-delimited region(s) in place, leaving every co-owning template's region byte-for-byte untouched - `inst-app-apply-entry`
   2. [x] - `p1` - Update `target` the selected applied template's provenance record to the newer version and set its occupied ownership boundary to the target version's declared ownership boundary — its exclusive subtrees and shared-file entries — as part of the same atomic application as the project-file writes above, not after it, whether or not conflicts are left; every other record is written back unchanged - `inst-app-update-prov`
      1. [x] - `p1` - **IF** the change set holds conflicts: set the record's pending conflicts to them, each by its path and, for a region conflict, its region key, replacing the pending conflicts the record held, which compute has already offered again in this change set or dropped; every conflict is still unresolved, because the application writes no conflicting file - `inst-app-record-pending`
      2. [x] - `p1` - **ELSE**: leave the record without pending conflicts - `inst-app-clear-pending`
3. [x] - `p1` - **CATCH** application error, including a failure writing the updated provenance record: - `inst-app-catch`
   1. [x] - `p1` - Restore `target` all affected files, including the provenance file, from the pre-upgrade snapshot, attempting every file even when restoring an earlier one fails; when every file is restored, the project is byte-for-byte unchanged - `inst-app-restore-on-error`
      1. [x] - `p1` - **IF** restoring a file fails: record that file and the failure, and continue with the next file - `inst-app-record-restore-failure`
   2. [x] - `p1` - **IF** any file could not be restored: - `inst-app-if-restore-incomplete`
      1. [x] - `p1` - Report the application error first, then that the repository may be left partially upgraded, naming each file that could not be restored and why, and **RETURN** failure carrying those files, never reporting the project as restored - `inst-app-return-restore-incomplete`
   3. [x] - `p1` - Report the error and **RETURN** failure without leaving a partially-upgraded repository - `inst-app-return-failure`
4. [x] - `p1` - **IF** the set of applied templates with a bundle differs between the provenance records before the update and after it, by the bundle rule `cpt-frontx-feature-ai-content-install` applies to a record's identity and occupied ownership boundary - `inst-app-if-bundle-set-changed`
   1. [x] - `p1` - Invoke `cpt-frontx-algo-ai-content-install-rewrite-bundle-list` for the project root - `inst-app-rewrite-bundle-list`
   2. [x] - `p1` - **IF** the rewrite returns a warning, keep it for the outcome; the upgrade stays applied and its snapshot retained, because the bundle list lies outside the change set - `inst-app-keep-bundle-warning`
5. [x] - `p1` - Retain `target` the pre-upgrade snapshot for rollback until the developer explicitly releases it or a new upgrade cycle begins - `inst-app-retain-snapshot`
6. [x] - `p1` - **RETURN** success: applied entries, updated provenance, rollback available, and any warning the bundle-list rewrite returned - `inst-app-return-success`

### Rollback an Applied Change Set

- [x] `p2` - **ID**: `cpt-frontx-algo-upgrade-changeset-rollback`

**Input**: Project root path; retained pre-upgrade snapshot.

**Output**: Template content and provenance restored to exact pre-upgrade state; the bundle list regenerated from the restored records when the set of applied templates with a bundle changed; any warning the bundle-list rewrite returned.

**Steps**:
1. [x] - `p1` - **IF** no retained pre-upgrade snapshot exists for the project: - `inst-rb-if-no-snapshot`
   1. [x] - `p1` - Report that rollback is not available and **RETURN** failure - `inst-rb-no-snapshot`
2. [x] - `p1` - **FOR EACH** file in the pre-upgrade snapshot: - `inst-rb-for-each`
   1. [x] - `p1` - Restore the file from the snapshot, overwriting the post-apply state - `inst-rb-restore-file`
3. [x] - `p1` - Restore `target` the provenance record to the pre-upgrade version from the snapshot - `inst-rb-restore-provenance`
4. [x] - `p1` - **IF** the set of applied templates with a bundle differs between the provenance records the rollback replaced and the records it restored, by the bundle rule `cpt-frontx-feature-ai-content-install` applies - `inst-rb-if-bundle-set-changed`
   1. [x] - `p1` - Invoke `cpt-frontx-algo-ai-content-install-rewrite-bundle-list` for the project root, so the bundle list is regenerated from the restored records rather than restored from the snapshot - `inst-rb-rewrite-bundle-list`
   2. [x] - `p1` - **IF** the rewrite returns a warning, keep it for the outcome; the rollback stays complete - `inst-rb-keep-bundle-warning`
5. [x] - `p1` - Release the snapshot - `inst-rb-release-snapshot`
6. [x] - `p1` - **RETURN** success: template content and provenance at exact pre-upgrade state, with any warning the bundle-list rewrite returned - `inst-rb-return-success`

## 4. States (CDSL)

### Change-Set Lifecycle

- [x] `p2` - **ID**: `cpt-frontx-state-upgrade-changeset-lifecycle`

**States**: COMPUTED, PRESENTED, APPROVED, APPLIED, ROLLED_BACK, REJECTED

**Initial State**: COMPUTED

**Transitions**:
1. [x] - `p1` - **FROM** COMPUTED **TO** PRESENTED **WHEN** the change set has been built and shown to the developer for review - `inst-st-computed-to-presented`
2. [x] - `p1` - **FROM** PRESENTED **TO** APPROVED **WHEN** the developer grants explicit approval - `inst-st-presented-to-approved`
3. [x] - `p1` - **FROM** PRESENTED **TO** REJECTED **WHEN** the developer declines the change set - `inst-st-presented-to-rejected`
4. [x] - `p1` - **FROM** APPROVED **TO** APPLIED **WHEN** the engine has applied all change-set entries non-destructively and updated provenance - `inst-st-approved-to-applied`
5. [x] - `p1` - **FROM** APPLIED **TO** ROLLED_BACK **WHEN** the developer requests rollback and the engine restores the pre-upgrade snapshot - `inst-st-applied-to-rolledback`

## 5. Definitions of Done

### Change-Set Computation and Presentation

- [x] `p1` - **ID**: `cpt-frontx-dod-upgrade-changeset-computation`

The system **MUST** compute a reviewable change set by re-resolving the baseline version through the shared resolver from the source-spec recorded in the selected template's provenance record (not from the single-version local inventory), diffing the target template version against that baseline scoped to the ownership boundary the target version declares — whole files for exclusive subtrees and owned marker-delimited regions only for shared files — and presenting it to the developer before writing any project file; no project file may be created, modified, or deleted until the developer explicitly approves.

Each version's files **MUST** be read from the content its own re-resolution fetched. The local inventory holds one version per template, so reading both versions' files from it gives both sides the same files: the change set comes out empty, and approving it still moves the provenance record to the target version. The diff **MUST** cover only files inside the target version's declared ownership boundaries, the same scope seeding writes. A file the template's content carries outside them, such as its manifest or anything under `.git/`, never enters the change set, and a file the target version stops declaring is left in place.

Because a source-spec address may legitimately begin serving a different template, the system **MUST**, before computing any diff, confirm that the baseline-resolved and target-resolved content declare one and the same template identity, and that the provenance record's recorded identity is either that declared identity or the repository name its own subtree-less source-spec addresses — the identity a record written before identity came from the manifest carried. Any other combination **MUST** be refused with the identities that were compared named, and no diff computed; an identity that cannot be read is never treated as a match.

The change set for a record admitted on the repository-name match covers that template's exclusive subtrees only. Owned regions are matched by the identity the record carries, which no resolved version declares in its markers any more, so every `region-union` shared file **MUST** be left out of that change set whichever identity its markers carry, rather than contributing an entry a region comparison across the two identity schemes produced.

A file, or an owned region of a shared file, whose project content already equals the target version's, or which is absent where the target removes it, **MUST** be left out of the change set, neither a clean entry nor a conflict.

Each pending conflict the record carries **MUST** be offered again as a conflict against the target version's content, once, until it clears. It clears when the diff itself holds an entry at the same place, when the target no longer owns that place, when the project holds the target's content there, or when the developer has removed the file or the region. A malformed list of pending conflicts **MUST** be refused before any version is resolved or any project file is read.

**Implements**:
- `cpt-frontx-flow-upgrade-changeset-review-approval`
- `cpt-frontx-algo-upgrade-changeset-compute`

**Touches**:
- Entities: `ProjectProvenance`

### Non-Destructive Application and Provenance Update

- [x] `p1` - **ID**: `cpt-frontx-dod-upgrade-changeset-apply`

The system **MUST** apply the approved change set non-destructively by writing only the approved entries as template content within the selected template's ownership boundary — rewriting only that template's own marker-delimited region(s) in a shared file and leaving every co-owning template's region untouched — retain a pre-upgrade snapshot for rollback, and update the selected applied template's provenance record to the newer version and to that version's declared ownership boundary upon successful application.

The application writes no conflicting file, so every conflict of the approved change set is still unresolved once it has run. The system **MUST** still move the record to the newer version, so that a later upgrade diffs from the content the project now holds, and **MUST** keep each conflict in the record as a pending conflict, so that it is not lost. The pending conflicts written replace the ones the record held. The rule is the same whoever approves, including an invoker that approves without presenting the change set first, such as the CLI's `--yes`. There is no command to mark a pending conflict resolved: a developer who merges the template's change into their own edit by hand keeps seeing it, until the file holds the target's content, the template stops owning the path, or the developer removes the entry from the record.

Once the application has succeeded, when the set of applied templates with a bundle changed, the system **MUST** invoke the AI content installer's bundle-list rewrite (`cpt-frontx-algo-ai-content-install-rewrite-bundle-list`). The bundle list is derived content outside the approved change set and outside the snapshot: a warning the rewrite returns **MUST** be reported with the applied outcome and **MUST NOT** undo the upgrade.

The provenance write **MUST** be treated as part of the same atomic application as the project-file writes, not as a step that follows it: if writing the updated provenance fails, the system **MUST** restore every snapshotted project file and the prior provenance bytes to their pre-upgrade state and **RETURN** a typed failure, rather than throwing after project files have already been changed.

Restoring the snapshot can itself fail. The system **MUST** then still attempt every other snapshotted file, and **MUST** return a typed failure that keeps the application error as its primary message and names each file it could not restore. It **MUST NOT** report the project as restored.

**Implements**:
- `cpt-frontx-flow-upgrade-changeset-review-approval`
- `cpt-frontx-algo-upgrade-changeset-apply`

**Touches**:
- Entities: `ProjectProvenance`

### Rollback to Pre-Upgrade State

- [x] `p1` - **ID**: `cpt-frontx-dod-upgrade-changeset-rollback`

The system **MUST** support rollback of an applied change set by restoring all affected template-content files and the provenance record to their exact pre-upgrade state from the retained snapshot. The bundle list in a root rules file is not restored from the snapshot: when the set of applied templates with a bundle changed, the system **MUST** invoke `cpt-frontx-algo-ai-content-install-rewrite-bundle-list` after the records are restored, and a warning it returns **MUST** be reported with the rollback outcome without undoing the rollback.

**Implements**:
- `cpt-frontx-flow-upgrade-changeset-review-approval`
- `cpt-frontx-algo-upgrade-changeset-rollback`

**Touches**:
- Entities: `ProjectProvenance`

### Single Authoritative Engine

- [x] `p1` - **ID**: `cpt-frontx-dod-upgrade-changeset-single-engine`

The system **MUST** provide exactly one change-set engine in `cpt-frontx-component-cli`; both direct CLI invocation and AI-driven orchestration (`cpt-frontx-feature-ai-upgrade-orchestration`, F17) **MUST** drive this same engine — no second implementation is permitted, and no other path mutates template content in a repository. The bundle-list rewrite the engine invokes belongs to the AI content installer and changes no template content.

**Implements**:
- `cpt-frontx-flow-upgrade-changeset-review-approval`
- `cpt-frontx-algo-upgrade-changeset-apply`

**Touches**:
- Entities: `ProjectProvenance`

## 6. Acceptance Criteria

- [x] Invoking the upgrade command with an available newer template version produces a reviewable change set and writes no project files until the developer approves.
- [x] The baseline version is re-resolved through the shared resolver from the source-spec recorded in the selected template's provenance record, so the diff baseline is obtainable even though the local inventory retains only one version per entry.
- [x] The computed diff and the applied change set are scoped to the ownership boundary the target version of the selected template declares: whole files for exclusive subtrees, and only the template's own marker-delimited region(s) for a shared file, leaving every co-owning template's region byte-for-byte unchanged.
- [x] The change set holds the files the two versions add, modify and remove whichever version the local inventory holds, because each version's files come from the content fetched for it.
- [x] No file outside the target version's declared ownership boundaries, such as the template's manifest, a README or anything under `.git/`, enters the change set, and a file the target version stops declaring is not removed.
- [x] Approving the change set writes only the approved entries as template content and updates the selected applied template's provenance record to the newer version, whether or not the change set holds conflicts.
- [x] Approving a change set that holds a conflict leaves the conflicting file untouched and keeps the conflict as a pending conflict in the record; the next upgrade offers it again against its target's content, and offers none of the clean changes already applied.
- [x] A pending conflict stops being offered once the file or region holds the target's content, the developer removes it, or the target no longer owns its path; a later version that changes the path again yields one conflict against the newer content.
- [x] After an upgrade that left a conflict, an upgrade to a later version diffs from the version the record moved to, so the target's changes are delivered relative to the content the project holds.
- [x] A file whose project content already equals the target version's, or which is absent where the target removes it, is neither a clean entry nor a conflict in the change set.
- [x] After an applied upgrade the selected template's provenance record carries the target version's declared ownership boundary as its occupied ownership boundary, every other record is unchanged, and a record that held the whole-repository value `.` carries the declared boundary from then on.
- [x] Declining the change set leaves the project byte-for-byte unchanged, with no file created, modified, or deleted.
- [x] Applying a change set and then rolling it back restores the exact pre-upgrade template content, including the provenance record.
- [x] When an applied upgrade or a rollback changes the set of applied templates with a bundle, the engine invokes `cpt-frontx-algo-ai-content-install-rewrite-bundle-list` after the provenance records are written or restored, and the bundle list in the `AGENTS.md` block the install record lists then matches the records; when the set is unchanged the engine does not invoke it.
- [x] A warning the bundle-list rewrite returns is reported with the upgrade or rollback outcome, and the upgrade stays applied, or the rollback complete.
- [x] An application that fails and is restored from the snapshot invokes no bundle-list rewrite.
- [x] Both direct CLI invocation and AI-driven orchestration (F17) drive the same change-set engine; no second diff-and-apply implementation exists.
- [x] A target version that cannot be resolved causes the engine to report the failure and abort before writing any project file.
- [x] An address whose target version declares a different template identity than its baseline version causes the engine to refuse the upgrade, naming both declared identities, and to compute no diff and write no project file.
- [x] A provenance record written before identity came from the manifest, its recorded identity being the repository name its subtree-less source-spec addresses, still upgrades without a refusal, provided both resolved versions declare one identity.
- [x] The change set computed for such a record covers that template's exclusive subtrees only: every `region-union` shared file is excluded from it, contributing neither a clean entry nor a conflict whichever identity its markers carry.
- [x] A provenance record whose identity is neither the identity the resolved versions declare nor the repository its own source-spec addresses causes the engine to refuse rather than assume a match.
- [x] A provenance-write failure occurring after at least one project file has already been applied restores every changed project file and the prior provenance bytes byte-for-byte, and the engine returns a typed failure rather than throwing.
- [x] When restoring a file fails after an application error, the engine still restores every other snapshotted file, and its typed failure keeps the application error first and names each file it could not restore instead of reporting the project as restored.
