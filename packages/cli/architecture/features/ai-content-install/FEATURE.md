---
description: Specifies `frontx init`, which installs the AI tooling content into a project under `.frontx/base/`, generates the files each supported coding tool reads, records exactly what it wrote, and refreshes the installation when run again.
---

# Feature: AI Tooling Content Installation


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
  - [1.5 Install Surface](#15-install-surface)
  - [1.6 Install Record Schema](#16-install-record-schema)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Install or Refresh the AI Tooling Content](#install-or-refresh-the-ai-tooling-content)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Validate Arguments](#validate-arguments)
  - [Resolve the Target Directory](#resolve-the-target-directory)
  - [Read and Validate the Bundled Manifest](#read-and-validate-the-bundled-manifest)
  - [Read the Install Record and Guard Its Paths](#read-the-install-record-and-guard-its-paths)
  - [Plan the Base Files](#plan-the-base-files)
  - [Plan the Per-Tool Files and Blocks](#plan-the-per-tool-files-and-blocks)
  - [Apply a Marked Block](#apply-a-marked-block)
  - [Write the Install Record](#write-the-install-record)
- [4. States (CDSL)](#4-states-cdsl)
  - [Install Run State Machine](#install-run-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Init Installs and Refreshes the Content](#init-installs-and-refreshes-the-content)
  - [The Install Record Is Read Under a Path Guard](#the-install-record-is-read-under-a-path-guard)
  - [Refresh Protects Edits and Reports Differences](#refresh-protects-edits-and-reports-differences)
  - [Per-Tool Files Are Pointers and Marked Blocks](#per-tool-files-are-pointers-and-marked-blocks)
  - [Marked Blocks Are Rewritten Only Between Their Markers](#marked-blocks-are-rewritten-only-between-their-markers)
  - [`--tool` Merges the Install Record](#tool-merges-the-install-record)
  - [Seed and Add Treat the Record's Files as Non-Content](#seed-and-add-treat-the-records-files-as-non-content)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-ai-content-install`
## 1. Feature Context

- [x] `p1` - `cpt-frontx-feature-ai-content-install`

### 1.1 Overview

`frontx init [dir] [--tool <key>]` installs the AI tooling content that the published CLI bundles into one project. It copies the declared resources to `.frontx/base/` mirroring the content package layout, generates the files each supported coding tool reads — for every supported tool, or for the one named — and writes an install record that lists everything it wrote. Running the same command again is the refresh: it rewrites the CLI's own files, leaves an edited user-editable file alone and reports it, removes files the new content does not have, and reports the version difference. All CDSL behavior is `target` (GREENFIELD — grounded in `cpt-frontx-cli-adr-cli-internal-decomposition` and DESIGN §3.2).

### 1.2 Purpose

A project creator who has only the `frontx` CLI must receive the ecosystem's AI capabilities in the coding tool they use, and keep them current with the same command. This feature specifies that command and the install record that is the only identification of the CLI's own files: nothing the CLI wrote is ever recognised by a naming pattern, so a later template application (`cpt-frontx-feature-cli-scaffolding`) can tell the CLI's files from template content by reading the record. The resource set and the manifest that declares it are owned by `cpt-frontx-feature-ai-content-packaging`; this feature reads and validates that manifest and installs exactly the resources it declares, which realizes the CLI side of the content-installation contract (`cpt-frontx-ai-tooling-contract-content-installation`). The command surface is `cpt-frontx-interface-cli`.

**Requirements**: `cpt-frontx-fr-cli-ai-content-install`, `cpt-frontx-fr-ai-supported-coding-tools`, `cpt-frontx-fr-ai-content-resource-set`

**Principles**: `cpt-frontx-principle-template-agnostic-tooling`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Runs `frontx init` for a project, optionally naming one coding tool, runs it again to refresh, and commits the installed files with the project. |
| `cpt-frontx-actor-ai-agent-host` | The coding tool's agent host, which discovers the generated skills and rules from the files written for its tool without further wiring. |

### 1.4 References

- **PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADR**: `cpt-frontx-cli-adr-cli-internal-decomposition`, `cpt-frontx-ai-tooling-adr-ai-tooling-framework-packaging`
- **Dependencies**: `cpt-frontx-feature-ai-content-packaging`

### 1.5 Install Surface

The tools `frontx init` serves, by the keys `--tool` accepts, and where each tool reads its files. Every instruction that writes a tool's files cites "the location recorded for that tool in this table". Each location is one the tool's current documentation lists and the repository's agent-generation tooling writes to or reads from; a tool with no row here has no recorded location, is reported and left out, and never gets a guessed one.

Every tool has native skills, so each tool's pointers are written in a folder `frontx-<skill>` under its skills location and no tool gets entries in a rules file. `claude` reads `.claude/skills/`. The other five tools read the shared location `.agents/skills/`, so their pointers are written there once and the record owner of those pointers is `agents`. The always-loaded rules are the marked block in the project's root `AGENTS.md` (owner `agents`, read by the five tools that read the shared location) and the marked block in `CLAUDE.md` (owner `claude`, read by `claude`).

| Tool key | Skills location and form | Always-loaded rules | Evidence: documentation (fetched 2026-12-18) | Evidence: agent-generation tooling in this repository |
|----------|--------------------------|---------------------|-----------------------------------------------|--------------------------------------------------------|
| `windsurf` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://docs.devin.ai/desktop/devin-local/customizations> (Devin Desktop documentation, reached from the Windsurf docs address): "`.devin/skills/<name>/` (`.agents/skills/` and the legacy `.windsurf/skills/` are also read)"; "`AGENTS.md` ... read as always-on rules" | `cfs generate-agents --agent windsurf --dry-run` reports no skill file for the tool; the repository's generated `.agents/skills/` folders are the skills this tool reads |
| `cursor` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://docs.grok.com/build/agents-window/skills> (Grok Build documentation, reached from the Cursor docs address): "`.agents/skills/` Project-level"; <https://docs.grok.com/build/agents-window/rules>: "supports AGENTS.md in the project root and subdirectories" | `cfs generate-agents --agent cursor --dry-run` reports no skill file for the tool; the generated `.agents/skills/` folders are read by it |
| `claude` | `.claude/skills/frontx-<skill>/SKILL.md`, owner `claude` | block in `CLAUDE.md`, owner `claude` | <https://code.claude.com/docs/en/skills>: "Project `.claude/skills/<skill-name>/SKILL.md`"; <https://code.claude.com/docs/en/memory>: "CLAUDE.md ... files ... are loaded at launch" | `cfs generate-agents --agent claude --dry-run` completes with no further file; the repository's generated skills are in `.claude/skills/` |
| `copilot` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://docs.github.com/en/copilot/concepts/agents/about-agent-skills>: "Project skills, stored in your repository (`.github/skills`, `.claude/skills`, or `.agents/skills`)"; <https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference>: "`.github/copilot-instructions.md` or `AGENTS.md`" | `cfs generate-agents --agent copilot --dry-run` reports no skill file for the tool; the generated `.agents/skills/` folders are read by it |
| `openai` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://learn.chatgpt.com/docs/build-skills> (reached from the Codex docs address): "Codex scans `.agents/skills` in every directory from your current working directory up to the repository root"; <https://learn.chatgpt.com/docs/agent-configuration/agents-md>: "`AGENTS.override.md`, then `AGENTS.md`" | `cfs generate-agents --agent openai --dry-run` reports no skill file for the tool; the generated `.agents/skills/` folders are the skills it reads |
| `opencode` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://opencode.ai/docs/skills/>: "Project compatibility `.claude/skills`, `.agents/skills`"; <https://opencode.ai/docs/instructions/>: "every AGENTS.md from the current workspace directory" | `cfs generate-agents --agent opencode --dry-run` reports "skipped: OpenCode consumes existing .agents/skills directly" |

### 1.6 Install Record Schema

The install record is the JSON file `.frontx/base/install-record.json`. It is a JSON object with these fields:

| Field | Type | Meaning |
|-------|------|---------|
| `recordVersion` | string | The schema version of the record |
| `installedVersion` | string | The version of the content last installed, which is the CLI's version |
| `tools` | array of strings | The tool keys files have been generated for |
| `files` | array of objects | Every file `frontx init` wrote or created, each `{ path, owner, hash }` |
| `blocks` | array of objects | Every marked block `frontx init` wrote into a file, each `{ path, owner, begin, end }` |

In `files`, `path` is relative to the project directory, `owner` is `base` for a file copied from the content package, `claude` for a file written at the `claude` location and `agents` for a file written at the location shared by the other five tools (a file at the shared location exists once, however many of those tools are selected), and `hash` is present only for a user-editable base file and holds the SHA-256 digest, in lowercase hexadecimal, of the file's bytes as written. The record's own path is listed in `files` with owner `base`. In `blocks`, `path` is the file holding the block, `owner` is `agents` or `claude` as for files, and `begin` and `end` are the two marker lines delimiting the block. A file that `frontx init` created only to hold a block is also listed in `files`; a file that already existed is listed only through its block.

The marker lines of a block are `<!-- frontx:ai-content:<owner> begin -->` and `<!-- frontx:ai-content:<owner> end -->`, each alone on its line, where `<owner>` is `base`, `agents` or `claude`, so two owners that write into the same file keep separate blocks.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-install-ai-tooling-content`

### Install or Refresh the AI Tooling Content

- [x] `p1` - **ID**: `cpt-frontx-flow-ai-content-install-init`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer runs `frontx init` in a project that holds no install record; the CLI copies the content to `.frontx/base/`, generates the files for every supported tool, and writes the record last.
- Developer runs `frontx init --tool <key>` and only that tool's files are generated; the content under `.frontx/base/` is installed or refreshed in the same run.
- Developer runs the command again; own files are rewritten, an edited user-editable file is left alone and reported, files the new content does not have are removed, and a version difference is reported.
- Developer runs `frontx init --tool <key>` in a project already initialised for other tools; the record keeps the other tools' entries and no other tool's file is removed.

**Error Scenarios**:
- The `--tool` value is not one of `windsurf`, `cursor`, `claude`, `copilot`, `openai`, `opencode`: the run is refused, naming the value and the six keys, with nothing written.
- The target path does not exist or is not a directory: the run is refused, naming the resolved absolute path, with nothing written.
- The install record names a path that is not relative, not normalised, holds a `..` segment, or resolves outside the project directory, or an entry owned by `base` whose path lies outside `.frontx/base/`: the run is refused, naming the path, with nothing deleted and nothing written; the same holds for a `files` entry with an unknown owner or owned by `agents` or `claude` at a path that is neither one of that owner's pointer paths nor its root rules file, and for a `blocks` entry not at its tool owner's root rules file, naming the path and the owner.
- A file that receives a marked block carries a malformed marker: the run is refused, naming the file and the marker's line number, before any file is written.
- The bundled manifest fails validation, or a planned write fails unexpectedly: the run exits with the internal-error code.

**Steps**:
1. [x] - `p1` - Developer invokes `frontx init` with an optional target directory and an optional `--tool` key. - `inst-init-invoke`
2. [x] - `p1` - The CLI validates the arguments (`cpt-frontx-algo-ai-content-install-validate-arguments`). - `inst-init-validate-arguments`
3. [x] - `p1` - **IF** the arguments are refused - `inst-init-if-arguments-refused`
   1. [x] - `p1` - **RETURN** the refusal is reported and the process exits with the user-error code; nothing is written. - `inst-init-return-arguments-refused`
4. [x] - `p1` - The CLI resolves the target directory (`cpt-frontx-algo-ai-content-install-resolve-target`). - `inst-init-resolve-target`
5. [x] - `p1` - **IF** the target is refused - `inst-init-if-target-refused`
   1. [x] - `p1` - **RETURN** the refusal is reported and the process exits with the user-error code; nothing is written. - `inst-init-return-target-refused`
6. [x] - `p1` - The CLI reads and validates the bundled manifest (`cpt-frontx-algo-ai-content-install-read-manifest`). - `inst-init-read-manifest`
7. [x] - `p1` - **IF** the bundled manifest fails validation - `inst-init-if-manifest-invalid`
   1. [x] - `p1` - **RETURN** the violations are reported and the process exits with the internal-error code; nothing is written, because the bundled manifest is not something the developer can correct. - `inst-init-return-manifest-invalid`
8. [x] - `p1` - The CLI reads the install record, when one exists, applying the path guard (`cpt-frontx-algo-ai-content-install-read-record`). - `inst-init-read-record`
9. [x] - `p1` - **IF** the record is refused - `inst-init-if-record-refused`
   1. [x] - `p1` - **RETURN** the refusal names the offending path or the unreadable record and the process exits with the user-error code; nothing is deleted and nothing is written. - `inst-init-return-record-refused`
10. [x] - `p1` - The CLI plans every write and removal of the run: the base files (`cpt-frontx-algo-ai-content-install-plan-base-files`) and the files and blocks of each selected tool (`cpt-frontx-algo-ai-content-install-plan-tool-files`). - `inst-init-plan`
11. [x] - `p1` - **IF** the plan is refused because a marker is malformed - `inst-init-if-plan-refused`
    1. [x] - `p1` - **RETURN** the refusal names the file and the marker's line number and the process exits with the user-error code; nothing is written, because the markers of every target are validated before the first write. - `inst-init-return-plan-refused`
12. [x] - `p1` - The CLI performs the planned writes and removals: the base files first, then each tool's files and blocks (`cpt-frontx-algo-ai-content-install-apply-marked-block` for every block). - `inst-init-apply`
13. [x] - `p1` - The CLI writes the install record last, merged with the entries of tools not selected in this run (`cpt-frontx-algo-ai-content-install-write-record`). - `inst-init-write-record`
14. [x] - `p1` - The CLI reports what it wrote, updated, removed and left alone, each left-alone user-editable file by path, and the version difference when the installed version changed. - `inst-init-report`
15. [x] - `p1` - **RETURN** the run is complete and the process exits with the success code. - `inst-init-return-done`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures called by actor flows above.

### Validate Arguments

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-validate-arguments`

**Input**: The arguments after `init`.

**Output**: The target argument (defaulting to the current directory) and the selected tool keys, or a refusal.

**Steps**:
1. [x] - `p1` - Accept at most one positional argument, the target directory, and at most one `--tool <key>` option. - `inst-va-shape`
2. [x] - `p1` - **IF** a second positional argument, an unknown option, a repeated `--tool`, or a `--tool` with no value is present - `inst-va-if-shape-invalid`
   1. [x] - `p1` - **RETURN** a refusal stating the usage of `frontx init [dir] [--tool <key>]`. - `inst-va-return-shape-refused`
3. [x] - `p1` - **IF** `--tool` is present and its value is not one of the six keys `windsurf`, `cursor`, `claude`, `copilot`, `openai`, `opencode` - `inst-va-if-tool-unknown`
   1. [x] - `p1` - **RETURN** a refusal naming the value given and listing the six keys. - `inst-va-return-tool-refused`
4. [x] - `p1` - **IF** `--tool` is absent - `inst-va-if-no-tool`
   1. [x] - `p1` - Select all six tool keys. - `inst-va-select-all`
5. [x] - `p1` - **ELSE** select only the named key. - `inst-va-select-one`
6. [x] - `p1` - **RETURN** the target argument and the selected keys. - `inst-va-return`

### Resolve the Target Directory

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-resolve-target`

**Input**: The target argument, or none.

**Output**: The resolved absolute project directory, or a refusal.

**Steps**:
1. [x] - `p1` - Resolve the target argument against the current working directory to an absolute path; with no argument the current working directory is the target. - `inst-rt-resolve`
2. [x] - `p1` - **IF** the resolved path does not exist - `inst-rt-if-missing`
   1. [x] - `p1` - **RETURN** a refusal naming the resolved absolute path as not existing; `frontx init` installs into an existing project directory and creates none. - `inst-rt-return-missing`
3. [x] - `p1` - **IF** the resolved path exists and is not a directory - `inst-rt-if-not-directory`
   1. [x] - `p1` - **RETURN** a refusal naming the resolved absolute path as a file where a directory was expected. - `inst-rt-return-not-directory`
4. [x] - `p1` - **RETURN** the resolved absolute path; every refusal quotes it in this form, whatever form the developer typed. - `inst-rt-return`

### Read and Validate the Bundled Manifest

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-read-manifest`

**Input**: The AI tooling content bundled into the published CLI.

**Output**: The validated resource set, or the violations.

**Steps**:
1. [x] - `p1` - Read the manifest `frontx-content.json` from the bundled content (`cpt-frontx-algo-ai-content-packaging-manifest-validation` owns its schema). - `inst-rm-read`
2. [x] - `p1` - Validate it with `cpt-frontx-algo-ai-content-packaging-manifest-validation`. - `inst-rm-validate`
3. [x] - `p1` - **IF** validation fails - `inst-rm-if-invalid`
   1. [x] - `p1` - **RETURN** FAIL with the violation list. - `inst-rm-return-fail`
4. [x] - `p1` - **RETURN** the resources in manifest order, each with its id, path, kind, entry-point flag and user-editable flag; a directory resource is expanded to the files it holds. - `inst-rm-return`

### Read the Install Record and Guard Its Paths

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-read-record`

**Input**: The resolved project directory.

**Output**: The parsed record, none when no record exists, or a refusal.

**Steps**:
1. [x] - `p1` - **IF** `.frontx/base/install-record.json` does not exist in the project directory - `inst-rr-if-absent`
   1. [x] - `p1` - **RETURN** no record; the run is a first installation. - `inst-rr-return-none`
2. [x] - `p1` - Read and parse the file. - `inst-rr-parse`
3. [x] - `p1` - **IF** the file cannot be read, is not valid JSON, or lacks a field of the record schema - `inst-rr-if-unreadable`
   1. [x] - `p1` - **RETURN** a refusal naming the record path and that it cannot be read; nothing is deleted and nothing is written. - `inst-rr-return-unreadable`
4. [x] - `p1` - **FOR EACH** `path` in the record's `files` and `blocks` - `inst-rr-foreach-path`
   1. [x] - `p1` - **IF** the path is absolute, is not in normalised form, contains a `..` segment under either separator convention, or resolves outside the project directory - `inst-rr-if-path-unsafe`
      1. [x] - `p1` - **RETURN** a refusal naming the offending path; nothing is deleted and nothing is written. The record is read before anything is removed, so a record edited by hand or by a hostile hand cannot direct a deletion or a write outside the project. - `inst-rr-return-path-refused`
   2. [x] - `p1` - **IF** the entry is owned by `base` and its path does not lie under `.frontx/base/` - `inst-rr-if-base-outside`
      1. [x] - `p1` - **RETURN** a refusal naming the path as owned by the base content but outside `.frontx/base/`; nothing is deleted and nothing is written, because the CLI removes a base-owned file by its recorded path and writes base files only under `.frontx/base/`. - `inst-rr-return-base-refused`
   3. [x] - `p1` - **IF** a `files` entry's owner is neither `base` nor an owner the install surface table names - `inst-rr-if-owner-unknown`
      1. [x] - `p1` - **RETURN** a refusal naming the path and the owner; nothing is deleted and nothing is written. - `inst-rr-return-owner-refused`
   4. [x] - `p1` - **IF** a `files` entry is owned by an owner the install surface table names (`agents`, `claude`) and its path is neither a pointer path of that owner, that is `<that owner's skills location>/frontx-<name>/SKILL.md` exactly, nor that owner's root rules file (`AGENTS.md` for `agents`, `CLAUDE.md` for `claude`) - `inst-rr-if-tool-foreign`
      1. [x] - `p1` - **RETURN** a refusal naming the path and the owner; nothing is deleted and nothing is written, because the CLI removes a tool-owned file by its recorded path and writes only those files. - `inst-rr-return-tool-refused`
   5. [x] - `p1` - **IF** a `blocks` entry's owner is not an owner the install surface table names, or its path is not that owner's root rules file - `inst-rr-if-block-foreign`
      1. [x] - `p1` - **RETURN** a refusal naming the path and the owner; nothing is deleted and nothing is written. Each of these refusals ends the run with the user-error code, like the other refusals of this guard. - `inst-rr-return-block-refused`
5. [x] - `p1` - **RETURN** the parsed record. - `inst-rr-return`

### Plan the Base Files

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-plan-base-files`

**Input**: The validated resource set, the record or none, and the project directory.

**Output**: A list of base-file writes, left-alone reports and removals, and the hash to record for each user-editable file written.

**Steps**:
1. [x] - `p1` - **FOR EACH** file of the resource set, at its path mirrored under `.frontx/base/`, and for the manifest file itself - `inst-pb-foreach-file`
   1. [x] - `p1` - **IF** the resource's `userEditable` flag is `false` - `inst-pb-if-own`
      1. [x] - `p1` - Plan to write the file, replacing the file on disk when one exists, since the CLI owns it. - `inst-pb-write-own`
   2. [x] - `p1` - **ELSE IF** no file exists on disk at the path - `inst-pb-if-user-absent`
      1. [x] - `p1` - Plan to write the file and to record the SHA-256 digest of the bytes written. - `inst-pb-write-user-new`
   3. [x] - `p1` - **ELSE IF** the record lists the path and the digest of the file on disk equals the recorded digest - `inst-pb-if-user-unedited`
      1. [x] - `p1` - Plan to write the new content and to record the digest of the bytes written. - `inst-pb-write-user-update`
   4. [x] - `p1` - **ELSE** the file on disk differs from what the CLI wrote, or the record does not list it - `inst-pb-else-user-edited`
      1. [x] - `p1` - Plan to leave the file untouched, to report its path as edited, and to keep its recorded digest unchanged. - `inst-pb-leave-user-edited`
2. [x] - `p1` - **FOR EACH** `base`-owned path the record lists that the resource set does not produce - `inst-pb-foreach-stale`
   1. [x] - `p1` - **IF** the path is a user-editable file whose digest on disk differs from the recorded digest - `inst-pb-if-stale-edited`
      1. [x] - `p1` - Plan to leave the file in place and to report it; a recorded user-editable file whose digest differs is never removed. The path is dropped from the record. - `inst-pb-leave-stale-edited`
   2. [x] - `p1` - **ELSE** plan to remove the file, together with any directory under `.frontx/base/` the removal leaves empty. - `inst-pb-remove-stale`
3. [x] - `p1` - **RETURN** the plan. - `inst-pb-return`

### Plan the Per-Tool Files and Blocks

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-plan-tool-files`

**Input**: The selected tool keys, the validated resource set, the record or none, the install surface table, and the project directory.

**Output**: A list of pointer writes, block writes, removals and reports, or a refusal naming a malformed marker.

**Steps**:
1. [x] - `p1` - **FOR EACH** selected tool key - `inst-pt-foreach-tool`
   1. [x] - `p1` - **IF** the install surface table records no location for the tool - `inst-pt-if-no-location`
      1. [x] - `p1` - Plan to report the tool as left out and to write none of its files. - `inst-pt-report-left-out`
   2. [x] - `p1` - **ELSE** **FOR EACH** resource of kind `skill` whose entry-point flag is `true` - `inst-pt-foreach-skill`
      1. [x] - `p1` - Read the `name` and `description` from the frontmatter of the source skill. - `inst-pt-read-frontmatter`
      2. [x] - `p1` - **IF** the source skill has no `name` or no non-empty `description` in its frontmatter - `inst-pt-if-frontmatter-missing`
         1. [x] - `p1` - **RETURN** an internal error naming the resource; nothing is written. - `inst-pt-return-frontmatter-missing`
      3. [x] - `p1` - **IF** the tool has native skills - `inst-pt-if-native`
         1. [x] - `p1` - Plan to write, at the location recorded for that tool in the install surface table, a pointer in a folder named `frontx-<skill>`, where `<skill>` is the source skill's frontmatter `name` (`ecosystem`, `setup`, `project-scaffolding`, `ui-verification`; the root skill's pointer is `frontx-ecosystem`). The pointer's frontmatter `name` equals that folder name and its `description` is copied unchanged from the source skill. Its body is the fixed header — follow the steps in order, stop where the skill says stop, load the real skill from `.frontx/base/` — followed by the path of the source skill under `.frontx/base/`. - `inst-pt-write-pointer`
      4. [x] - `p1` - **ELSE** plan one entry for the skill in the tool's rules file at the location recorded for that tool in the install surface table, carrying the same name, unchanged description and fixed header, inside the tool's marked block. - `inst-pt-write-rules-entry`
2. [x] - `p1` - Group the selected tools that have a recorded location by the owner their table row names: the pointers and the block owned by `agents` are planned once when at least one of `windsurf`, `cursor`, `copilot`, `openai` and `opencode` is selected, and those of every owner that no selected tool's row names, with their record entries, are left unchanged. - `inst-pt-group-owners`
3. [x] - `p1` - **IF** the resource set holds the rules document `frontx_agents` and at least one selected tool has a recorded location - `inst-pt-if-rules`
   1. [x] - `p1` - Plan a marked block of owner `agents` in the project's root `AGENTS.md` that points at `.frontx/base/AGENTS.md` when the owner `agents` is among the grouped owners, and one of owner `claude` in `CLAUDE.md` that points there too when `claude` is among the selected tools. - `inst-pt-plan-rules-blocks`
4. [x] - `p1` - **FOR EACH** file that receives a marked block or loses one - `inst-pt-foreach-block-file`
   1. [x] - `p1` - Validate its markers: every begin marker is closed by one end marker of the same owner after it, no end marker stands without a begin marker before it, and the file holds at most one block for each owner. - `inst-pt-validate-markers`
   2. [x] - `p1` - **IF** a marker is malformed - `inst-pt-if-marker-malformed`
      1. [x] - `p1` - **RETURN** a refusal naming the file, the marker's line number and which of the three it is — an unterminated begin marker, an orphaned end marker, or a second block of one owner; nothing is written. This validation of every target's markers completes before the first write, so one malformed file refuses the whole run. - `inst-pt-return-marker-refused`
5. [x] - `p1` - **FOR EACH** `files` entry owned by a grouped owner that the new plan does not produce - `inst-pt-foreach-stale-file`
   1. [x] - `p1` - Plan to remove the file, together with the folder it leaves empty when that folder was created for it; a file that holds a block is never removed, and a root rules file (`AGENTS.md`, `CLAUDE.md`) is never removed: when a recorded root rules file is not produced by the new plan, only its block text is removed, as the stale-block instruction says, and the file stays. - `inst-pt-remove-stale-file`
6. [x] - `p1` - **FOR EACH** `blocks` entry owned by a grouped owner that the new plan does not produce - `inst-pt-foreach-stale-block`
   1. [x] - `p1` - Plan to remove the text between the block's markers only, never the file, and to drop the entry from the record. - `inst-pt-remove-stale-block`
7. [x] - `p1` - **RETURN** the plan. - `inst-pt-return`

### Apply a Marked Block

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-apply-marked-block`

**Input**: A file path, the block text, and the file's current content when it exists.

**Output**: The file with the block written, and whether the file was created.

**Steps**:
1. [x] - `p1` - **IF** the file does not exist - `inst-mb-if-absent`
   1. [x] - `p1` - Create it holding the begin marker, the block text and the end marker only, and record the file in `files` as created. - `inst-mb-create`
2. [x] - `p1` - **ELSE IF** the file holds a block of the same owner - `inst-mb-if-block`
   1. [x] - `p1` - Rewrite only the text between that block's two markers; every byte outside them is kept. - `inst-mb-rewrite`
3. [x] - `p1` - **ELSE** append the begin marker, the block text and the end marker to the end of the file after one blank line, keeping the existing content unchanged. - `inst-mb-append`
4. [x] - `p1` - Record the block in `blocks` with its begin and end marker lines. - `inst-mb-record`
5. [x] - `p1` - **RETURN** the written file. - `inst-mb-return`

### Write the Install Record

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-write-record`

**Input**: The record read at the start or none, the entries produced by this run, the selected tool keys, and the installed version.

**Output**: The install record written to `.frontx/base/install-record.json`.

**Steps**:
1. [x] - `p1` - Build the new record's `files` and `blocks` from the base entries and the selected tools' entries produced by this run, each user-editable base file carrying the digest of the bytes written, or its unchanged recorded digest when it was left alone. - `inst-wr-build`
2. [x] - `p1` - Keep, unchanged, every entry of the earlier record owned by an owner this run does not rewrite — an owner no selected tool's table row names — and keep the keys of the tools not selected in `tools`; a run with `--tool <key>` therefore removes no other tool's file, and a run selecting only `claude` leaves every entry owned by `agents` as it was. - `inst-wr-merge`
3. [x] - `p1` - Set `installedVersion` to the version of the running CLI and `tools` to the union of the earlier keys and the selected keys that have a recorded location. - `inst-wr-version`
4. [x] - `p1` - Write the file as the last write of the run, after every base file, pointer, block and removal has completed, so a run that fails earlier leaves the earlier record, which still describes what is on disk, in place. - `inst-wr-last`
5. [x] - `p1` - **RETURN** the record. - `inst-wr-return`

## 4. States (CDSL)

### Install Run State Machine

- [x] `p2` - **ID**: `cpt-frontx-state-ai-content-install-run`

**States**: REQUESTED, VALIDATED, PLANNED, WRITING, RECORDED, REFUSED, FAILED

**Initial State**: REQUESTED

**Transitions**:
1. [x] - `p1` - **FROM** REQUESTED **TO** VALIDATED **WHEN** the arguments and the target are accepted, the bundled manifest validates, and the install record, when present, passes its path guard. - `inst-st-req-validated`
2. [x] - `p1` - **FROM** REQUESTED **TO** REFUSED **WHEN** the arguments, the target or the install record are refused; nothing is written or deleted. - `inst-st-req-refused`
3. [x] - `p1` - **FROM** REQUESTED **TO** FAILED **WHEN** the bundled manifest fails validation; nothing is written. - `inst-st-req-failed`
4. [x] - `p1` - **FROM** VALIDATED **TO** PLANNED **WHEN** every write and removal is planned and the markers of every target file are valid. - `inst-st-validated-planned`
5. [x] - `p1` - **FROM** VALIDATED **TO** REFUSED **WHEN** a marker of a target file is malformed; nothing is written. - `inst-st-validated-refused`
6. [x] - `p1` - **FROM** PLANNED **TO** WRITING **WHEN** the first planned write begins. - `inst-st-planned-writing`
7. [x] - `p1` - **FROM** WRITING **TO** RECORDED **WHEN** all base files, pointers, blocks and removals are done and the install record has been written last. - `inst-st-writing-recorded`
8. [x] - `p1` - **FROM** WRITING **TO** FAILED **WHEN** a planned write fails unexpectedly; the install record is not rewritten. - `inst-st-writing-failed`

## 5. Definitions of Done

### Init Installs and Refreshes the Content

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-init-command`

The system **MUST** provide `frontx init [dir] [--tool <key>]` that copies exactly the resources the bundled manifest declares to `.frontx/base/` mirroring the content package layout, generates the files for every supported tool or for the one named, writes the install record last, exits 0 on success, 1 on a refusal and 2 on an internal error, writes no ignore rules, and, run again, is the refresh. A directory that does not exist is refused, and no tool outside the six keys is accepted (`target`).

**Implements**:
- `cpt-frontx-flow-ai-content-install-init`
- `cpt-frontx-algo-ai-content-install-validate-arguments`
- `cpt-frontx-algo-ai-content-install-resolve-target`
- `cpt-frontx-algo-ai-content-install-read-manifest`
- `cpt-frontx-state-ai-content-install-run`

**Constraints**: `cpt-frontx-ai-tooling-constraint-zero-solution-content`

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli`, `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] Every declared resource is present under `.frontx/base/` at its mirrored path after the run, and no undeclared file is written there
- [x] `--tool` with a value outside the six keys is refused naming the value and the six keys, with nothing written
- [x] A target that does not exist or is not a directory is refused naming its resolved absolute path
- [x] A run that is refused writes nothing and deletes nothing

### The Install Record Is Read Under a Path Guard

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-record-path-guard`

The system **MUST** write the install record with the schema of the Install Record Schema section, and **MUST** refuse a record in which any path is not relative, not normalised, holds a `..` segment, or resolves outside the project directory, or in which an entry owned by `base` names a path outside `.frontx/base/`, or a `files` entry has an owner that is neither `base` nor named by the install surface table, or a `files` entry owned by `agents` or `claude` names a path that is neither a pointer path of that owner nor its root rules file, or a `blocks` entry is not owned by a tool owner at that owner's root rules file — naming the offending path and neither deleting nor writing anything — and **MUST** never remove a recorded user-editable file whose hash differs from the recorded hash, only report it (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-read-record`
- `cpt-frontx-algo-ai-content-install-write-record`
- `cpt-frontx-algo-ai-content-install-plan-base-files`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] A record path that is absolute, not normalised, containing `..`, or resolving outside the project directory is refused with the path named
- [x] A record entry owned by `base` whose path lies outside `.frontx/base/` is refused with the path named
- [x] A `files` entry with an owner that is neither `base` nor named by the install surface table, or owned by `agents` or `claude` with a path that is not a pointer path of that owner (`<skills location>/frontx-<name>/SKILL.md`) or its root rules file, and a `blocks` entry not at its tool owner's root rules file, is refused with the path and the owner named, with exit code 1
- [x] A root rules file is never removed as a stale file; only its block text is removed
- [x] A refused record leaves every file in the project untouched
- [x] A recorded user-editable file whose hash differs is never removed

### Refresh Protects Edits and Reports Differences

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-refresh`

The system **MUST**, on a repeated run, rewrite the CLI's own files, update an unedited user-editable file, leave a user-editable file whose hash differs from the recorded hash alone and report it, remove files the record lists that the new content does not have, and report the version difference when the installed version changes (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-plan-base-files`
- `cpt-frontx-flow-ai-content-install-init`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] An unedited user-editable file is updated and its new hash recorded
- [x] An edited user-editable file is left unchanged, reported by path, and keeps its recorded hash
- [x] A recorded own file the new content does not have is removed with the folder it leaves empty under `.frontx/base/`
- [x] The report states the earlier and the new installed version when they differ

### Per-Tool Files Are Pointers and Marked Blocks

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-tool-files`

The system **MUST**, for each selected tool among windsurf, cursor, claude, copilot, openai and opencode, write at the location recorded for that tool in the install surface table a pointer in a folder named `frontx-<skill>` for each entry-point skill — whose frontmatter `name` equals the folder name and whose `description` is copied unchanged from the source skill, with the fixed header — where the tool has native skills, and entries in that tool's rules file otherwise; **MUST** report a tool with no recorded location as left out; and **MUST** list every file and block it wrote in the install record, writing a pointer at the location shared by `windsurf`, `cursor`, `copilot`, `openai` and `opencode` once, with the owner `agents`, however many of those tools are selected (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-plan-tool-files`
- `cpt-frontx-flow-ai-content-install-init`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] The root skill's pointer is named `frontx-ecosystem`, and each pointer's `name` equals its folder name
- [x] Each pointer's `description` is identical to the source skill's `description`
- [x] Each pointer's body is the fixed header and the path of the real skill under `.frontx/base/`
- [x] Every pointer, rules-file entry and block written appears in the install record
- [x] `init --tool cursor` then `init --tool openai` leaves one set of four pointers in `.agents/skills/`, recorded once
- [x] `init --tool claude` writes nothing under `.agents/skills/`

### Marked Blocks Are Rewritten Only Between Their Markers

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-marked-blocks`

The system **MUST** write the rules block into the project's root `AGENTS.md` when a tool that reads the shared location is selected, and into `CLAUDE.md` when `claude` is selected, pointing at `.frontx/base/AGENTS.md`, rewriting only the text between its markers and keeping every byte outside them, creating the file when absent, validating the markers of every target file before the first write and refusing the whole run when one is malformed, and removing a recorded block by removing the text between its markers only, never the file (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-apply-marked-block`
- `cpt-frontx-algo-ai-content-install-plan-tool-files`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] A file holding user content and no block gains the block at its end with the user content unchanged
- [x] A refresh rewrites the block text between the markers and leaves all other bytes unchanged
- [x] An absent `AGENTS.md` is created holding the block only
- [x] An unterminated begin marker, an orphaned end marker or a second block of one owner in any target file refuses the run, naming the file and line, with no file written
- [x] Removing a recorded block leaves the file and its other content in place

### `--tool` Merges the Install Record

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-tool-merge`

The system **MUST**, when `frontx init --tool <key>` runs in a project already initialised for other tools, keep the other tools' entries in the install record, update the base content entries and the named tool's entries, and remove no other tool's file (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-write-record`
- `cpt-frontx-algo-ai-content-install-plan-tool-files`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] After a `--tool` run the record still lists every file and block of the other tools
- [x] No file owned by another tool is removed or rewritten by a `--tool` run
- [x] `init --tool claude` on a project initialised for all tools leaves the `.agents/skills/` pointers and their record entries untouched

### Seed and Add Treat the Record's Files as Non-Content

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-seed-add-exemption`

The system **MUST** expose the install record so that the seed and add flows treat exactly the files it lists as non-content, identified from the record and never by pattern, and so that a template declaring a path the record lists is refused with the path named, except a root rules file (`AGENTS.md`, `CLAUDE.md`) that `frontx init` created to hold its block and that holds nothing but the block and whitespace, which the template may own: seed and add write the template's content and re-apply the recorded block, and the record is not rewritten, so a later `frontx init` reports the file unchanged; those behaviours are specified in `cpt-frontx-feature-cli-scaffolding` (`cpt-frontx-dod-cli-scaffolding-seed-empty-target`, `cpt-frontx-dod-cli-scaffolding-add-undeclared-content`) and read the record through `cpt-frontx-algo-ai-content-install-read-record` (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-read-record`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`, `cpt-frontx-component-cli-assembler`
- Entities: `AIContentInstall`, `Assembly`

**Verifiable clauses**:
- [x] The seed and add guards read the same record, under the same path guard, that `frontx init` writes
- [x] A later `frontx init` on a project where a template owns a root rules file carrying the recorded block reports that file unchanged and keeps the template's text outside the markers

## 6. Acceptance Criteria

- [ ] `frontx init` in a project with no record copies exactly the declared resources to `.frontx/base/`, generates the files for all six tools, writes `.frontx/base/install-record.json` last, reports what it wrote and exits 0. (`target`)
- [ ] `frontx init --tool <key>` generates only that tool's files; a value outside windsurf, cursor, claude, copilot, openai, opencode is refused naming the value and the six keys with nothing written. (`target`)
- [ ] The install record holds `recordVersion`, `installedVersion`, `tools`, `files` and `blocks`, a SHA-256 hash for each user-editable file as written, and lists every file and block written. (`target`)
- [ ] A record containing a path that is not relative, not normalised, holds `..`, or resolves outside the project, or an entry owned by `base` outside `.frontx/base/`, or a `files` entry with an unknown owner or owned by `agents` or `claude` at a path that is neither that owner's pointer path nor its root rules file, or a `blocks` entry not at its tool owner's root rules file, is refused with the path (and the owner) named, deleting and writing nothing. (`target`)
- [ ] A refresh updates an unedited user-editable file, leaves an edited one alone and reports it, never removes a recorded user-editable file whose hash differs, removes recorded files the new content does not have, and reports a version difference. (`target`)
- [ ] Each pointer is in a folder `frontx-<skill>` with frontmatter `name` equal to that folder name and `description` copied unchanged; the root skill's pointer is `frontx-ecosystem`. (`target`)
- [ ] The rules block is written in root `AGENTS.md` and, for Claude Code, `CLAUDE.md`; only text between the markers is rewritten, an absent file is created, a malformed marker in any target refuses the whole run before the first write, and removing a recorded block removes the text between the markers only. (`target`)
- [ ] `frontx init --tool <key>` in a project already initialised for other tools keeps the other tools' entries in the record and removes none of their files. (`target`)
- [ ] The install surface table has one row for each of the six tools with its confirmed location, form and evidence, and a tool with no recorded location is reported and left out. (`target`)
- [ ] `frontx init` writes no ignore rules and modifies no file outside the record's lists. (`target`)
