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
  - [1.7 Root Rules Block Text](#17-root-rules-block-text)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Install or Refresh the AI Tooling Content](#install-or-refresh-the-ai-tooling-content)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Validate Arguments](#validate-arguments)
  - [Resolve the Target Directory](#resolve-the-target-directory)
  - [Bundle the Content into the CLI Build](#bundle-the-content-into-the-cli-build)
  - [Read and Validate the Bundled Manifest](#read-and-validate-the-bundled-manifest)
  - [Read the Install Record and Guard Its Paths](#read-the-install-record-and-guard-its-paths)
  - [Plan the Base Files](#plan-the-base-files)
  - [Plan the Per-Tool Files and Blocks](#plan-the-per-tool-files-and-blocks)
  - [Derive the Bundle List](#derive-the-bundle-list)
  - [Apply a Marked Block](#apply-a-marked-block)
  - [Write the Install Record](#write-the-install-record)
  - [Rewrite the Bundle List](#rewrite-the-bundle-list)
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
  - [The Bundle List in Root Rules Blocks](#the-bundle-list-in-root-rules-blocks)
  - [The CLI Build Bundles Exactly the Declared Content](#the-cli-build-bundles-exactly-the-declared-content)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-ai-content-install`
## 1. Feature Context

- [x] `p1` - `cpt-frontx-feature-ai-content-install`

### 1.1 Overview

`frontx init [dir] [--tool <key>]` installs the AI tooling content that the published CLI bundles into one project. It copies the declared resources to `.frontx/base/` mirroring the content package layout, generates the files each supported coding tool reads — for every supported tool, or for the one named — and writes an install record that lists everything it wrote. The marked block it writes in the project's root `AGENTS.md`, the one root rules file it writes, points at the installed rules and holds the bundle list: the `.frontx/ai/<template-identity>/` bundle of each applied template that has one. Running the same command again is the refresh: it rewrites the CLI's own files, takes as its own a user-editable file that already holds the bundled bytes, leaves an edited user-editable file alone, reports it and keeps it in the record, removes files the new content does not have, and reports the version difference. The AI content installer also rewrites the bundle list on its own when another component invokes it, which happens when the set of applied templates with a bundle changed. All CDSL behavior is `target` (GREENFIELD — grounded in `cpt-frontx-cli-adr-cli-internal-decomposition` and DESIGN §3.2).

### 1.2 Purpose

A project creator who has only the `frontx` CLI must receive the ecosystem's AI capabilities in the coding tool they use, and keep them current with the same command. This feature specifies that command and the install record that is the only identification of the CLI's own files: nothing the CLI wrote is ever recognised by a naming pattern, so a later template application (`cpt-frontx-feature-cli-scaffolding`) can tell the CLI's files from template content by reading the record. The resource set and the manifest that declares it are owned by `cpt-frontx-feature-ai-content-packaging`; this feature reads and validates that manifest and installs exactly the resources it declares, which realizes the CLI side of the content-installation contract (`cpt-frontx-ai-tooling-contract-content-installation`). The command surface is `cpt-frontx-interface-cli`.

The root rules files, `AGENTS.md` and `CLAUDE.md` at the project root, are reserved from template declaration by the template-manifest contract's reservation of root rules files, and templates contribute no text to them. The AI content installer writes its block into `AGENTS.md` only and is the only writer of that block, including the bundle list, which it generates from the provenance records of the applied templates (`cpt-frontx-contract-project-provenance`); it reads those records and writes none. `CLAUDE.md` belongs to the project: the installer creates none and writes no block into one, and when the project has one it reports how to make Claude Code read `AGENTS.md` too. The assembler (`cpt-frontx-feature-cli-scaffolding`) and the change-set engine (`cpt-frontx-feature-upgrade-changeset`) invoke it to rewrite the list when the set of applied templates with a bundle changed.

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

Every supported tool reads native skills, so every tool is served by pointers, each in a folder `frontx-<skill>` under the tool's skills location. `claude` reads `.claude/skills/`. The other five tools read the shared location `.agents/skills/`, so their pointers are written there once and the record owner of those pointers is `agents`. The always-loaded rules are one marked block, owner `agents`, in the project's root `AGENTS.md`, which all six tools read; it holds the text of the Root Rules Block Text section. Every run writes that block, whichever tools are selected, and no run writes `CLAUDE.md`.

Claude Code reads `AGENTS.md` from v2.1.277, and only when the project holds none of `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md`; when it holds one, Claude Code reads those files instead, and an `@AGENTS.md` import in the project's `CLAUDE.md` makes it read `AGENTS.md` too. `frontx init` leaves such a file untouched and reports a hint to add that import (`inst-init-if-claude-rules`). The documentation also counts a `CLAUDE.md` in a directory above the working directory; `frontx init` looks at the project root only.

| Tool key | Skills location and form | Always-loaded rules | Evidence: documentation (fetched 2026-12-18) | Evidence: agent-generation tooling in this repository |
|----------|--------------------------|---------------------|-----------------------------------------------|--------------------------------------------------------|
| `windsurf` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://docs.devin.ai/desktop/devin-local/customizations> (Devin Desktop documentation, reached from the Windsurf docs address): "`.devin/skills/<name>/` (`.agents/skills/` and the legacy `.windsurf/skills/` are also read)"; "`AGENTS.md` ... read as always-on rules" | `cfs generate-agents --agent windsurf --dry-run` reports no skill file for the tool; the repository's generated `.agents/skills/` folders are the skills this tool reads |
| `cursor` | `.agents/skills/frontx-<skill>/SKILL.md`, owner `agents` | block in root `AGENTS.md`, owner `agents` | <https://docs.grok.com/build/agents-window/skills> (Grok Build documentation, reached from the Cursor docs address): "`.agents/skills/` Project-level"; <https://docs.grok.com/build/agents-window/rules>: "supports AGENTS.md in the project root and subdirectories" | `cfs generate-agents --agent cursor --dry-run` reports no skill file for the tool; the generated `.agents/skills/` folders are read by it |
| `claude` | `.claude/skills/frontx-<skill>/SKILL.md`, owner `claude` | block in root `AGENTS.md`, owner `agents` | <https://code.claude.com/docs/en/skills>: "Project `.claude/skills/<skill-name>/SKILL.md`"; <https://code.claude.com/docs/en/memory> (fetched 2026-12-22), section "AGENTS.md": "Claude Code can read `AGENTS.md` as your project instructions, so a repository already set up for other coding agents works without adding a `CLAUDE.md`, an import, or a setting"; "Reading `AGENTS.md` directly requires Claude Code v2.1.277 or later"; "By default, Claude reads `AGENTS.md` only when you have no `CLAUDE.md` in your working directory or above it" — a project's own `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` takes precedence, and the page's remedy is "putting an `@AGENTS.md` import in a `CLAUDE.md` next to it" | `cfs generate-agents --agent claude --dry-run` completes with no further file; the repository's generated skills are in `.claude/skills/` |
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
| `files` | array of objects | Every file `frontx init` wrote or created, and every user-editable base file it left alone, each `{ path, owner, hash }` |
| `blocks` | array of objects | Every marked block `frontx init` wrote into a file, each `{ path, owner, begin, end }` |

In `files`, `path` is relative to the project directory, `owner` is `base` for a file copied from the content package, `claude` for a file written at the `claude` location, and `agents` for a file written at the location shared by the other five tools (a file at the shared location exists once, however many of those tools are selected) and for the root `AGENTS.md` when `frontx init` created it, and `hash` is present for every user-editable base file and only for those. It holds the SHA-256 digest, in lowercase hexadecimal, of the bundled bytes the CLI last wrote to the file or found already in it; for a user-editable file the CLI found holding other bytes with no digest recorded for it, and left untouched, it holds the digest of the bundled bytes the CLI did not write. A user-editable file whose bytes on disk match neither its digest nor the bundled bytes is an edited file. The record's own path is listed in `files` with owner `base`. In `blocks`, `path` is the file holding the block, `AGENTS.md`, `owner` is `agents`, and `begin` and `end` are the two marker lines delimiting the block. A file that `frontx init` created only to hold a block is also listed in `files`; a file that already existed is listed only through its block.

A record may also list a block of owner `claude` at `CLAUDE.md`, and `CLAUDE.md` in `files` under owner `claude`. `frontx init` writes neither: the record guard accepts them, and the next run removes that block from `CLAUDE.md` and lists neither in the record it writes (`inst-pt-if-claude-block`).

The marker lines of a block are `<!-- frontx:ai-content:<owner> begin -->` and `<!-- frontx:ai-content:<owner> end -->`, each alone on its line, where `<owner>` is `agents` for the block `frontx init` writes and `claude` for the block it removes from `CLAUDE.md`; marker lines of every owner are validated together. A byte order mark (U+FEFF) at the very start of a file is not part of its first line when marker lines are matched, so a begin marker on line 1 after a byte order mark is a marker; the character stays in the text and a write keeps it. A U+FEFF anywhere else is ordinary text, and a marker line that holds one is not a marker.

**Containment rule.** A project-relative path stays inside the project when the path, resolved to what it will be once its missing directories exist, lies inside the real project directory. The path is resolved one component at a time: a symbolic link is read and followed whether or not its target exists, a relative target is taken from the link's own directory and an absolute target as written, `..` applies to the part already resolved, and a component that does not exist is taken as written. A path whose links cannot be resolved within a fixed bound of link expansions, a link cycle included, cannot be shown to stay inside and is treated as leaving the project. A path that resolves to the project directory itself or outside it does not stay inside. The install record's path guard applies this rule to every recorded path, and `frontx init` applies the same rule to every path its plan writes, rewrites, creates or removes. A link whose target is inside the project, such as `AGENTS.md` pointing at `docs/RULES.md` or `.claude/skills` pointing at `.agents/skills`, stays inside and is written through: every installer write lands at the path the link resolves to, so the link is kept, and a target that does not exist yet is created there, with its missing directories.

### 1.7 Root Rules Block Text

The block of owner `agents` in the project's root `AGENTS.md` holds, between its two marker lines, these lines in this order:

| Line | Text | Present |
|------|------|---------|
| Pointer | ``FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.`` | Always, first |
| Separator | An empty line | Only when at least one applied template has a bundle |
| List heading | `Applied templates keep their guidance for agents in these folders:` | Only when at least one applied template has a bundle |
| List item | ``- `.frontx/ai/<template-identity>/` `` — a hyphen, a space, then the bundle's project-relative path between backticks | One line per bundle, directly after the list heading |

The lines are joined by one line break each and the text has no line break after its last line. The text between the markers is every character after the line break that ends the begin marker line and before the line break that precedes the end marker line; the block text is written and compared in that form. The line break is a line feed, except in a file that already holds the block, where it is the line break that ends the begin marker line, so a file is never left with two kinds of line break between its markers and a block whose text is current is not rewritten.

A template has a bundle when the occupied ownership boundary recorded in its provenance record, in `.frontx/provenance.json` (`cpt-frontx-contract-project-provenance`), holds an exclusive subtree equal to `.frontx/ai/<template-identity>/`, compared by whole path segments; the disk is not probed. A record whose occupied ownership boundary is not recorded (`cpt-frontx-algo-composed-provenance-occupied-boundary-read`) gives its template no bundle. A template identity that is not a safe relative path, such as one holding a line break or a control character, names no bundle, so no identity can add a line of its own to the block. The list items are in ascending order of template identity, compared character by character by code point, and each bundle appears once. With no provenance records, or with no applied template that has a bundle, the block holds the pointer only. The list is generated by `cpt-frontx-algo-ai-content-install-derive-bundle-list`; no template text and nothing else is written into the block.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-install-ai-tooling-content`

### Install or Refresh the AI Tooling Content

- [x] `p1` - **ID**: `cpt-frontx-flow-ai-content-install-init`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer runs `frontx init` in a project that holds no install record; the CLI copies the content to `.frontx/base/`, generates the files for every supported tool, and writes the record last.
- Developer runs `frontx init --tool <key>` and only that tool's files are generated, with the block in `AGENTS.md` that every run writes; the content under `.frontx/base/` is installed or refreshed in the same run.
- Developer runs the command again; own files are rewritten, an edited user-editable file is left alone, reported and kept in the record, files the new content does not have are removed, and a version difference is reported.
- Developer runs `frontx init` after the install record was deleted; each user-editable file holding the bundled bytes is recorded as the CLI's own, and each holding other bytes is left alone, reported as edited and recorded, so seed and add still treat it as non-content.
- Developer runs `frontx init` in a project with applied templates; the block in `AGENTS.md` lists, after the pointer, the bundle of each applied template that has one.
- Developer runs `frontx init --tool <key>` in a project already initialised for other tools; the record keeps the other tools' entries, no other tool's file is removed, and the block in `AGENTS.md` is the same block every run writes.
- Developer runs `frontx init` for Claude Code in a project that has its own `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md`; every such file is left untouched and the report carries a hint to add the line `@AGENTS.md` to the project's `CLAUDE.md`, unless one of them already imports `AGENTS.md` or is a link to it.
- Developer runs `frontx init` in a project whose record lists a block of owner `claude` in `CLAUDE.md`; the run removes that block, removes the file when `frontx init` created it and nothing else remains in it, and writes a record that lists no `CLAUDE.md` entry.

**Error Scenarios**:
- The `--tool` value is not one of `windsurf`, `cursor`, `claude`, `copilot`, `openai`, `opencode`: the run is refused, naming the value and the six keys, with nothing written.
- The target path does not exist or is not a directory: the run is refused, naming the resolved absolute path, with nothing written.
- The install record names a path that is not relative, not normalised, holds a `..` segment, or resolves outside the project directory, or an entry owned by `base` whose path lies outside `.frontx/base/`: the run is refused, naming the path, with nothing deleted and nothing written; the same holds for a `files` entry with an unknown owner or owned by `agents` or `claude` at a path that is neither one of that owner's pointer paths nor its root rules file, and for a `blocks` entry not at the root file its owner may list (`AGENTS.md` for `agents`, `CLAUDE.md` for `claude`), naming the path and the owner.
- A path the plan would write, rewrite, create or remove resolves, through a symbolic link, outside the project directory: the run is refused, naming the path as the project-relative path and where it resolves, saying nothing was written and what to do (replace the link with a file inside the project, or remove it), before any file is written.
- A path the plan would write, rewrite, create or remove runs through a symbolic link whose target does not exist yet, or through a link cycle, and the target, once the directories the run creates exist, lies outside the project directory, or the links cannot be resolved within the bound: the run is refused as for any other path that resolves outside, with nothing written, created or removed, the link not having to resolve at the time of the check.
- `AGENTS.md`, which receives or loses the marked block, carries a malformed marker: the run is refused, naming the file and the marker's line number, before any file is written. A `CLAUDE.md` holding a recorded `claude` block that cannot be removed is reported and left alone; it does not refuse the run.
- `.frontx/provenance.json` exists and cannot be read as the provenance records: the run is refused, naming that file, before any file is written.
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
10. [x] - `p1` - The CLI plans every write and removal of the run: the base files (`cpt-frontx-algo-ai-content-install-plan-base-files`), the files of each selected tool and the block in `AGENTS.md` (`cpt-frontx-algo-ai-content-install-plan-tool-files`). - `inst-init-plan`
11. [x] - `p1` - **IF** the plan is refused because a marker is malformed or because the provenance records cannot be read - `inst-init-if-plan-refused`
    1. [x] - `p1` - **RETURN** the refusal names the file, and for a marker the marker's line number, and the process exits with the user-error code; nothing is written, because the markers of every target are validated and the provenance records read before the first write. - `inst-init-return-plan-refused`
12. [x] - `p1` - The CLI resolves every path the plan writes, rewrites, creates or removes, the install record's own path included, through symbolic links, applying the containment rule of the Install Record Schema section, the rule the record guard applies to recorded paths (`cpt-frontx-algo-ai-content-install-read-record`). - `inst-init-check-targets`
13. [x] - `p1` - **IF** any planned path resolves outside the project directory - `inst-init-if-target-outside`
    1. [x] - `p1` - **RETURN** the refusal names the path as the project-relative path and the real path it resolves to, states that nothing was written, and tells the developer to replace the link with a file inside the project or to remove it; the process exits with the user-error code and nothing is written or removed, because every target is resolved before the first write. A link that stays inside the project is accepted. - `inst-init-return-target-outside`
14. [x] - `p1` - The CLI performs the planned writes and removals: the base files first, then each tool's files and the block (`cpt-frontx-algo-ai-content-install-apply-marked-block`). - `inst-init-apply`
15. [x] - `p1` - The CLI writes the install record last, merged with the entries of tools not selected in this run (`cpt-frontx-algo-ai-content-install-write-record`). - `inst-init-write-record`
16. [x] - `p1` - **IF** `claude` is among the tools the run generated files for, the run wrote the block in `AGENTS.md`, and, after the run's writes, the project root holds `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` of which none imports `AGENTS.md` — its text contains `@AGENTS.md`, or `@` followed by `./` or `../` segments and `AGENTS.md` — and none resolves, through symbolic links, to the same file as the project's `AGENTS.md`. Each of those files is read under the containment rule and as UTF-8: one that resolves outside the project, cannot be read or is not valid UTF-8 is skipped and named nowhere. - `inst-init-if-claude-rules`
    1. [x] - `p1` - Add to the report the hint "Hint: Claude Code reads <files> instead of AGENTS.md, which holds the FrontX rules. Add the line @AGENTS.md to CLAUDE.md at the project root so Claude Code also reads them.", where `<files>` names the files found, comma-separated. Every one of those files is left untouched; the hint is information and changes neither the exit status nor anything written. - `inst-init-hint-claude-rules`
17. [x] - `p1` - The CLI reports what it wrote, updated, removed and left alone, each left-alone user-editable file by path, what it did with a recorded `claude` block in `CLAUDE.md`, and the version difference when the installed version changed. - `inst-init-report`
18. [x] - `p1` - **RETURN** the run is complete and the process exits with the success code. - `inst-init-return-done`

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

### Bundle the Content into the CLI Build

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-bundle-content`

This runs when the CLI is built, not at `frontx init`: it produces the bundled content that `cpt-frontx-algo-ai-content-install-read-manifest` reads.

**Input**: The content package's manifest `frontx-content.json` and the content package root it sits in.

**Output**: The bundled content directory of the CLI distribution, or a build failure.

**Steps**:
1. [x] - `p1` - Read the content manifest from the content package (`cpt-frontx-algo-ai-content-packaging-manifest-validation` owns its schema). - `inst-bc-read`
2. [x] - `p1` - Copy the manifest to the root of the bundled content directory. - `inst-bc-copy-manifest`
3. [x] - `p1` - **FOR EACH** resource the manifest declares; only declared paths are visited, so no undeclared file is copied - `inst-bc-foreach-resource`
   1. [x] - `p1` - **IF** the declared path does not exist in the content package - `inst-bc-if-missing`
      1. [x] - `p1` - **RETURN** a build failure naming the resource and its path. - `inst-bc-return-missing`
   2. [x] - `p1` - Copy the file or directory at the declared path to the same relative path under the bundled content directory, preserving the content package layout; inside a directory resource, no entry of the closed environment set of `cpt-frontx-algo-ai-content-packaging-declared-set` (`.git`, `.DS_Store`, `Thumbs.db`), at any depth, is copied, nor anything inside a directory so named. - `inst-bc-copy-resource`
4. [x] - `p1` - Validate the bundled content directory with `cpt-frontx-algo-ai-content-packaging-manifest-validation`, supplying it as a package content root. - `inst-bc-validate`
5. [x] - `p1` - **IF** validation fails - `inst-bc-if-invalid`
   1. [x] - `p1` - **RETURN** a build failure with the violation list. - `inst-bc-return-invalid`
6. [x] - `p1` - **RETURN** the bundled content directory. - `inst-bc-return`

### Read and Validate the Bundled Manifest

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-read-manifest`

**Input**: The AI tooling content bundled into the published CLI.

**Output**: The validated resource set, or the violations.

**Steps**:
1. [x] - `p1` - Read the manifest `frontx-content.json` from the bundled content (`cpt-frontx-algo-ai-content-packaging-manifest-validation` owns its schema). - `inst-rm-read`
2. [x] - `p1` - Validate it with `cpt-frontx-algo-ai-content-packaging-manifest-validation`, supplying the bundled content directory as an installed content root: every declared path must exist, and a file the manifest does not declare is not a violation. - `inst-rm-validate`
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
   1. [x] - `p1` - **IF** the path is absolute, is not in normalised form, contains a `..` segment under either separator convention, or resolves, through symbolic links, outside the project directory by the containment rule `frontx init` applies to its own plan - `inst-rr-if-path-unsafe`
      1. [x] - `p1` - **RETURN** a refusal naming the offending path; nothing is deleted and nothing is written. The record is read before anything is removed, so a record edited by hand or by a hostile hand cannot direct a deletion or a write outside the project. - `inst-rr-return-path-refused`
   2. [x] - `p1` - **IF** the entry is owned by `base` and its path does not lie under `.frontx/base/` - `inst-rr-if-base-outside`
      1. [x] - `p1` - **RETURN** a refusal naming the path as owned by the base content but outside `.frontx/base/`; nothing is deleted and nothing is written, because the CLI removes a base-owned file by its recorded path and writes base files only under `.frontx/base/`. - `inst-rr-return-base-refused`
   3. [x] - `p1` - **IF** a `files` entry's owner is neither `base` nor an owner the install surface table names - `inst-rr-if-owner-unknown`
      1. [x] - `p1` - **RETURN** a refusal naming the path and the owner; nothing is deleted and nothing is written. - `inst-rr-return-owner-refused`
   4. [x] - `p1` - **IF** a `files` entry is owned by an owner the install surface table names (`agents`, `claude`) and its path is neither a pointer path of that owner, that is `<that owner's skills location>/frontx-<name>/SKILL.md` exactly, nor the root file that owner may list: `AGENTS.md` for `agents`, which every run writes its block into, and `CLAUDE.md` for `claude`, which a run only removes a recorded block from (`inst-pt-if-claude-block`) - `inst-rr-if-tool-foreign`
      1. [x] - `p1` - **RETURN** a refusal naming the path and the owner; nothing is deleted and nothing is written, because the CLI removes a tool-owned file by its recorded path and writes only those files. - `inst-rr-return-tool-refused`
   5. [x] - `p1` - **IF** a `blocks` entry's owner is not an owner the install surface table names, or its path is not the root file that owner may list (`AGENTS.md` for `agents`, `CLAUDE.md` for `claude`) - `inst-rr-if-block-foreign`
      1. [x] - `p1` - **RETURN** a refusal naming the path and the owner; nothing is deleted and nothing is written. Each of these refusals ends the run with the user-error code, like the other refusals of this guard. - `inst-rr-return-block-refused`
5. [x] - `p1` - **RETURN** the parsed record. - `inst-rr-return`

### Plan the Base Files

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-plan-base-files`

**Input**: The validated resource set, the record or none, and the project directory.

**Output**: A list of base-file writes, left-alone reports and removals, and the record entry of each base file after the run, each user-editable one with the digest to record.

**Steps**:
1. [x] - `p1` - **FOR EACH** file of the resource set, at its path mirrored under `.frontx/base/`, and for the manifest file itself - `inst-pb-foreach-file`
   1. [x] - `p1` - **IF** the resource's `userEditable` flag is `false` - `inst-pb-if-own`
      1. [x] - `p1` - Plan to write the file, replacing the file on disk when one exists, since the CLI owns it. - `inst-pb-write-own`
   2. [x] - `p1` - **ELSE IF** no file exists on disk at the path - `inst-pb-if-user-absent`
      1. [x] - `p1` - Plan to write the file and to record the SHA-256 digest of the bytes written. - `inst-pb-write-user-new`
   3. [x] - `p1` - **ELSE IF** the bytes on disk equal the bytes the CLI would write, whether or not the record lists the path, or the record holds a digest for the path and the digest of the file on disk equals it - `inst-pb-if-user-unedited`
      1. [x] - `p1` - Plan to write the new content and to record the digest of the bundled bytes; when the bytes on disk already equal them, plan no rewrite and report the file unchanged. A file the record did not list is thereby recorded as the CLI's own and is updated by a later refresh like any unedited file. - `inst-pb-write-user-update`
   4. [x] - `p1` - **ELSE** the bytes on disk differ from the bundled bytes, and the record holds no digest for the path or the digest of the file on disk differs from the recorded digest - `inst-pb-else-user-edited`
      1. [x] - `p1` - Plan to leave the file untouched, to report its path as edited, and to keep it listed in the record as a `base` file: with its recorded digest unchanged when the record holds one, and otherwise with the digest of the bundled bytes, which the file on disk does not match, so a later refresh finds it edited again and seed and add treat it as non-content. - `inst-pb-leave-user-edited`
2. [x] - `p1` - **FOR EACH** `base`-owned path the record lists that the resource set does not produce - `inst-pb-foreach-stale`
   1. [x] - `p1` - **IF** the path is a user-editable file whose digest on disk differs from the recorded digest - `inst-pb-if-stale-edited`
      1. [x] - `p1` - Plan to leave the file in place, to report it, and to keep its entry in the record with its recorded digest; a recorded user-editable file whose digest differs is never removed and stays listed while it differs. - `inst-pb-leave-stale-edited`
   2. [x] - `p1` - **ELSE** plan to remove the file, together with any directory under `.frontx/base/` the removal leaves empty. - `inst-pb-remove-stale`
3. [x] - `p1` - **RETURN** the plan. - `inst-pb-return`

### Plan the Per-Tool Files and Blocks

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-plan-tool-files`

**Input**: The selected tool keys, the validated resource set, the record or none, the install surface table, and the project directory.

**Output**: A list of pointer writes, block writes, removals and reports, with what was done with a recorded `claude` block, or a refusal naming a malformed marker or the unreadable provenance file.

**Steps**:
1. [x] - `p1` - **FOR EACH** selected tool key - `inst-pt-foreach-tool`
   1. [x] - `p1` - **IF** the install surface table records no location for the tool - `inst-pt-if-no-location`
      1. [x] - `p1` - Plan to report the tool as left out and to write none of its files. - `inst-pt-report-left-out`
   2. [x] - `p1` - **ELSE** **FOR EACH** resource of kind `skill` whose entry-point flag is `true` - `inst-pt-foreach-skill`
      1. [x] - `p1` - Read the `name` and `description` from the frontmatter of the source skill. - `inst-pt-read-frontmatter`
      2. [x] - `p1` - **IF** the source skill has no `name` or no non-empty `description` in its frontmatter - `inst-pt-if-frontmatter-missing`
         1. [x] - `p1` - **RETURN** an internal error naming the resource; nothing is written. - `inst-pt-return-frontmatter-missing`
      3. [x] - `p1` - Plan to write, at the location recorded for that tool in the install surface table, a pointer in a folder named `frontx-<skill>`, where `<skill>` is the source skill's frontmatter `name` (`ecosystem`, `setup`, `project-scaffolding`, `ui-verification`; the root skill's pointer is `frontx-ecosystem`). The pointer's frontmatter `name` equals that folder name and its `description` is copied unchanged from the source skill. Its body is the fixed header — follow the steps in order, stop where the skill says stop, load the real skill from `.frontx/base/` — followed by the path of the source skill under `.frontx/base/`. - `inst-pt-write-pointer`
2. [x] - `p1` - Group the selected tools that have a recorded location by the owner their table row names: the pointers owned by `agents` are planned once when at least one of `windsurf`, `cursor`, `copilot`, `openai` and `opencode` is selected, and the pointers of every owner that no selected tool's row names, with their record entries, are left unchanged. The block in `AGENTS.md` is not grouped: it belongs to every run, whichever tools are selected. - `inst-pt-group-owners`
3. [x] - `p1` - **IF** the resource set holds the rules document `frontx_agents` - `inst-pt-if-rules`
   1. [x] - `p1` - Derive the bundle list with `cpt-frontx-algo-ai-content-install-derive-bundle-list`. - `inst-pt-derive-bundle-list`
   2. [x] - `p1` - **IF** the provenance records cannot be read - `inst-pt-if-provenance-unreadable`
      1. [x] - `p1` - **RETURN** a refusal naming `.frontx/provenance.json` as a file that cannot be read as the provenance records; nothing is written. Like the marker validation, this completes before the first write. - `inst-pt-return-provenance-refused`
   3. [x] - `p1` - Plan a marked block of owner `agents` in the project's root `AGENTS.md`, whichever tools are selected, since all six tools read that file, holding the text of the Root Rules Block Text section: the pointer at `.frontx/base/AGENTS.md`, followed by the derived bundle list when it is not empty. No block is planned in `CLAUDE.md`. - `inst-pt-plan-rules-blocks`
4. [x] - `p1` - **FOR EACH** file that receives the marked block or loses a recorded one, which is `AGENTS.md` alone - `inst-pt-foreach-block-file`
   1. [x] - `p1` - Validate its markers, after reading the file as UTF-8 (a file that is not valid UTF-8 is refused naming it, since its markers cannot be found without changing its other bytes): a byte order mark at the start of the file is not part of its first line, and every begin marker is closed by one end marker of the same owner after it, no end marker stands without a begin marker before it, and the file holds at most one block for each owner. - `inst-pt-validate-markers`
   2. [x] - `p1` - **IF** a marker is malformed - `inst-pt-if-marker-malformed`
      1. [x] - `p1` - **RETURN** a refusal naming the file, the marker's line number and which of the three it is — an unterminated begin marker, an orphaned end marker, or a second block of one owner; nothing is written. This validation completes before the first write, so a malformed `AGENTS.md` refuses the whole run. - `inst-pt-return-marker-refused`
5. [x] - `p1` - **FOR EACH** `files` entry owned by a grouped owner that the new plan does not produce - `inst-pt-foreach-stale-file`
   1. [x] - `p1` - Plan to remove the file, together with the folder it leaves empty when that folder was created for it; a file that holds a block is never removed, and neither root file is removed by this step: `AGENTS.md` is never removed, and when `frontx init` created it, it stays listed in `files` while it exists; `CLAUDE.md` is removed only as `inst-pt-remove-claude-file` says. - `inst-pt-remove-stale-file`
6. [x] - `p1` - **FOR EACH** `blocks` entry of owner `agents` that the new plan does not produce, which is the case when the resource set holds no rules document - `inst-pt-foreach-stale-block`
   1. [x] - `p1` - Plan to remove the text between the block's markers only, never the file, and to drop the entry from the record. - `inst-pt-remove-stale-block`
7. [x] - `p1` - **IF** the record lists a block of owner `claude` in `CLAUDE.md`; whichever branch follows, the record the run writes lists neither that block nor `CLAUDE.md` (`inst-wr-merge`) - `inst-pt-if-claude-block`
   1. [x] - `p1` - Read `CLAUDE.md` as UTF-8. When it resolves, through symbolic links, to the same file as `AGENTS.md` and the run writes or removes the `agents` block, take the text this run plans for `AGENTS.md` instead, so the one file is changed once. - `inst-pt-read-claude-file`
   2. [x] - `p1` - **IF** the file does not exist, cannot be read, is not valid UTF-8, holds a malformed marker of any owner, or holds no block of owner `claude` - `inst-pt-if-claude-block-unusable`
      1. [x] - `p1` - Plan to leave the file as it is and to report it with the reason; the run is not refused. - `inst-pt-report-claude-block-left`
   3. [x] - `p1` - **ELSE** plan to remove the block whole: its begin marker line, the text between the markers, its end marker line with its line break, and the one blank line directly before the begin marker line when there is one, which `inst-mb-append` adds; every other byte is kept. When `CLAUDE.md` is the same file as `AGENTS.md`, the removal and the `agents` block are applied to one text, which is written once. - `inst-pt-remove-claude-block`
   4. [x] - `p1` - **IF** the record lists `CLAUDE.md` in `files` under owner `claude`, so `frontx init` created it, and nothing but whitespace remains in it - `inst-pt-if-claude-file-empty`
      1. [x] - `p1` - Plan to remove the file and report it removed; otherwise the file stays as the project's own, holding the remaining text, and is reported with the block removed. - `inst-pt-remove-claude-file`
8. [x] - `p1` - **RETURN** the plan. - `inst-pt-return`

### Derive the Bundle List

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-derive-bundle-list`

**Input**: The project directory.

**Output**: The bundle paths of the applied templates that have a bundle, in order, or a failure naming the provenance file.

**Steps**:
1. [x] - `p1` - **IF** `.frontx/provenance.json` does not exist in the project directory - `inst-db-if-absent`
   1. [x] - `p1` - **RETURN** an empty list; a project with no applied template has a block holding only the pointer. - `inst-db-return-empty`
2. [x] - `p1` - Read the provenance records (`cpt-frontx-contract-project-provenance`), taking from each record only its template identity and its occupied ownership boundary, the boundary read with `cpt-frontx-algo-composed-provenance-occupied-boundary-read`; no record is written. - `inst-db-read`
3. [x] - `p1` - **IF** the file cannot be read or is not a valid set of provenance records, including when the boundary read reports a record invalid - `inst-db-if-unreadable`
   1. [x] - `p1` - **RETURN** a failure naming `.frontx/provenance.json`. - `inst-db-return-unreadable`
4. [x] - `p1` - **FOR EACH** provenance record - `inst-db-foreach-record`
   1. [x] - `p1` - **IF** the record's occupied ownership boundary is recorded and holds an exclusive subtree equal to `.frontx/ai/<template-identity>/` for the record's template identity, compared by whole path segments, so that a subtree such as `.frontx/ai/` or `.frontx/ai/<template-identity>-extra/`, or a shared file beneath the bundle path, does not count, and a record whose boundary is not recorded has no bundle - `inst-db-if-bundle`
      1. [x] - `p1` - Add `.frontx/ai/<template-identity>/` to the list. The disk is not probed: whether the folder exists or what it holds does not decide whether the template has a bundle. - `inst-db-add-bundle`
5. [x] - `p1` - Order the list in ascending order of template identity, compared character by character by code point, and keep each bundle once. - `inst-db-order`
6. [x] - `p1` - **RETURN** the list. - `inst-db-return`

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
4. [x] - `p1` - Record the block in `blocks` with its begin and end marker lines, at the path it was planned for, `AGENTS.md`, also when that path is a symbolic link. - `inst-mb-record`
5. [x] - `p1` - **RETURN** the written file. - `inst-mb-return`

### Write the Install Record

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-write-record`

**Input**: The record read at the start or none, the entries produced by this run, the selected tool keys, and the installed version.

**Output**: The install record written to `.frontx/base/install-record.json`.

**Steps**:
1. [x] - `p1` - Build the new record's `files` and `blocks` from the base entries, the selected tools' pointer entries, and the block and `AGENTS.md` entries produced by this run, each user-editable base file carrying the digest its plan gives: the digest of the bundled bytes when it was written or found equal to them, its unchanged recorded digest when it was left alone with one, and the digest of the bundled bytes when it was left alone with none. Every user-editable base file the run declares, written or left alone, is listed, and so is every recorded one the new content no longer declares that the run kept as edited. - `inst-wr-build`
2. [x] - `p1` - Keep, unchanged, every pointer entry of the earlier record owned by an owner this run does not rewrite — an owner no selected tool's table row names — and keep the keys of the tools not selected in `tools`; a run with `--tool <key>` therefore removes no other tool's file, and a run selecting only `claude` leaves every pointer entry owned by `agents` as it was. Keep no earlier `blocks` entry and no earlier `files` entry for `AGENTS.md` or `CLAUDE.md`: every run lists the block it planned and `AGENTS.md` when `frontx init` created it, whatever the selection, and no run lists a `claude` block or `CLAUDE.md`. - `inst-wr-merge`
3. [x] - `p1` - Set `installedVersion` to the version of the running CLI and `tools` to the union of the earlier keys and the selected keys that have a recorded location. - `inst-wr-version`
4. [x] - `p1` - Write the file as the last write of the run, after every base file, pointer, block and removal has completed, so a run that fails earlier leaves the earlier record, which still describes what is on disk, in place. - `inst-wr-last`
5. [x] - `p1` - **RETURN** the record. - `inst-wr-return`

### Rewrite the Bundle List

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-install-rewrite-bundle-list`

This is the AI content installer's entry point for other components. The assembler invokes it after a seed or add (`cpt-frontx-feature-cli-scaffolding`), and the change-set engine after an applied upgrade and after a rollback (`cpt-frontx-feature-upgrade-changeset`), each time after the provenance records are written and when the set of applied templates with a bundle changed. `frontx init` does not invoke it: it plans the same block text through `cpt-frontx-algo-ai-content-install-plan-tool-files`.

**Input**: The project directory.

**Output**: `AGENTS.md` when it was rewritten, and a warning naming the file when it was left unchanged because of a failure.

**Steps**:
1. [x] - `p1` - Read the install record with `cpt-frontx-algo-ai-content-install-read-record`, under its path guard. - `inst-rb-read-record`
2. [x] - `p1` - **IF** the record is refused - `inst-rb-if-record-refused`
   1. [x] - `p1` - **RETURN** no file rewritten and one warning carrying the refusal, which names the record or the offending path. - `inst-rb-return-record-refused`
3. [x] - `p1` - **IF** no record exists or the record lists no block - `inst-rb-if-no-block`
   1. [x] - `p1` - **RETURN** no file rewritten and no warning; `AGENTS.md` holds a list only where `frontx init` recorded its block. - `inst-rb-return-no-block`
4. [x] - `p1` - Derive the bundle list with `cpt-frontx-algo-ai-content-install-derive-bundle-list`. - `inst-rb-derive`
5. [x] - `p1` - **IF** the provenance records cannot be read - `inst-rb-if-provenance-unreadable`
   1. [x] - `p1` - **RETURN** no file rewritten and a warning naming `.frontx/provenance.json`. - `inst-rb-return-provenance-unreadable`
6. [x] - `p1` - Compose the block text of the Root Rules Block Text section from the pointer and the derived list. - `inst-rb-compose`
7. [x] - `p1` - **FOR EACH** `blocks` entry of the record that is the block of owner `agents` in `AGENTS.md`; a recorded `claude` block in `CLAUDE.md` is left as it is, for the next `frontx init` to remove (`inst-pt-if-claude-block`) - `inst-rb-foreach-block`
   1. [x] - `p1` - **IF** the file does not exist - `inst-rb-if-file-missing`
      1. [x] - `p1` - Leave it absent, creating nothing, add a warning naming the file, and continue with the next entry. A file that exists and cannot be read, such as a directory at that path or a file without read permission, is left as it is with a warning naming it. - `inst-rb-warn-file-missing`
   2. [x] - `p1` - **ELSE IF** the file is not valid UTF-8, or holds no block of the entry's owner, or its markers fail the validation that `cpt-frontx-algo-ai-content-install-plan-tool-files` applies before a write (an unterminated begin marker, an orphaned end marker, or a second block of one owner) - `inst-rb-if-markers-unusable`
      1. [x] - `p1` - Leave the file unchanged, add a warning naming the file and, for a malformed marker, its line number, and continue with the next entry. - `inst-rb-warn-markers-unusable`
   3. [x] - `p1` - **ELSE IF** the text between the block's markers already equals the composed text - `inst-rb-if-unchanged`
      1. [x] - `p1` - Leave the file unchanged, with no warning. - `inst-rb-leave-unchanged`
   4. [x] - `p1` - **ELSE** rewrite only the text between that block's two markers with the composed text, keeping every byte outside them, as `cpt-frontx-algo-ai-content-install-apply-marked-block` does for a file holding a block of the same owner but recording nothing; the file is replaced whole, so a write that fails leaves its earlier content. - `inst-rb-rewrite`
      1. [x] - `p1` - **IF** the write fails - `inst-rb-if-write-failed`
         1. [x] - `p1` - Add a warning naming the file and the failure, and continue with the next entry. - `inst-rb-warn-write-failed`
8. [x] - `p1` - **RETURN** the files rewritten and the warnings. No install record is written and no other file is changed. A warning does not fail the caller: the invoking seed, add, upgrade or rollback stands and reports success with each warning, and the next `frontx init` restores the block and its list. - `inst-rb-return`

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
5. [x] - `p1` - **FROM** VALIDATED **TO** REFUSED **WHEN** a marker of a target file is malformed, the provenance records cannot be read, or a planned path resolves outside the project directory; nothing is written. - `inst-st-validated-refused`
6. [x] - `p1` - **FROM** PLANNED **TO** WRITING **WHEN** the first planned write begins. - `inst-st-planned-writing`
7. [x] - `p1` - **FROM** WRITING **TO** RECORDED **WHEN** all base files, pointers, blocks and removals are done and the install record has been written last. - `inst-st-writing-recorded`
8. [x] - `p1` - **FROM** WRITING **TO** FAILED **WHEN** a planned write fails unexpectedly; the install record is not rewritten. - `inst-st-writing-failed`

## 5. Definitions of Done

### Init Installs and Refreshes the Content

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-init-command`

The system **MUST** provide `frontx init [dir] [--tool <key>]` that copies exactly the resources the bundled manifest declares to `.frontx/base/` mirroring the content package layout, generates the files for every supported tool or for the one named, writes the install record last, exits 0 on success, 1 on a refusal and 2 on an internal error, writes no ignore rules, refuses before any write a plan with a path that resolves through a symbolic link outside the project directory, and, run again, is the refresh. A directory that does not exist is refused, and no tool outside the six keys is accepted (`target`).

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
- [x] A path the plan would write, rewrite, create or remove that resolves through a symbolic link outside the project directory, in a root rules file, under `.frontx/base/` or in a skills folder, refuses the run as a user error, naming the project-relative path and where it resolves, with nothing written, no install record written and the linked file outside the project unchanged; after the link is replaced or removed the next run succeeds
- [x] A symbolic link whose target does not exist when the run starts is judged by where it points, so a link that points outside the project, directly, through a folder the run is about to create, or through a chain or cycle of links, refuses the run with nothing written, no directory created outside the project and no file outside it replaced or removed, in the plan's paths and in the paths of the install record alike; a dangling link that points inside the project is accepted
- [x] A symbolic link that stays inside the project, such as `AGENTS.md` pointing at `docs/RULES.md` or `.claude/skills` pointing at `.agents/skills`, is accepted and written through: the link is kept, and when its target does not exist yet the target is created, with its missing directories

### The Install Record Is Read Under a Path Guard

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-record-path-guard`

The system **MUST** write the install record with the schema of the Install Record Schema section, and **MUST** refuse a record in which any path is not relative, not normalised, holds a `..` segment, or resolves outside the project directory, or in which an entry owned by `base` names a path outside `.frontx/base/`, or a `files` entry has an owner that is neither `base` nor named by the install surface table, or a `files` entry owned by `agents` or `claude` names a path that is neither a pointer path of that owner nor the root file that owner may list (`AGENTS.md` for `agents`, `CLAUDE.md` for `claude`), or a `blocks` entry is not owned by a tool owner at that root file — naming the offending path and neither deleting nor writing anything — and **MUST** never remove a recorded user-editable file whose hash differs from the recorded hash, only report it (`target`).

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
- [x] A `files` entry with an owner that is neither `base` nor named by the install surface table, or owned by `agents` or `claude` with a path that is not a pointer path of that owner (`<skills location>/frontx-<name>/SKILL.md`) or the root file that owner may list, and a `blocks` entry not at its tool owner's root file, is refused with the path and the owner named, with exit code 1
- [x] A record listing a block of owner `claude` in `CLAUDE.md`, and `CLAUDE.md` in `files` under owner `claude`, is accepted
- [x] `AGENTS.md` is never removed as a stale file; only its block text is removed. `CLAUDE.md` is removed only when the record lists it in `files` under owner `claude` and nothing but whitespace remains in it once the recorded `claude` block is removed
- [x] A refused record leaves every file in the project untouched
- [x] A recorded user-editable file whose hash differs is never removed

### Refresh Protects Edits and Reports Differences

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-refresh`

The system **MUST**, on a run that finds the content already on disk, rewrite the CLI's own files; update an unedited user-editable file; take as its own a user-editable file whose bytes equal the bundled bytes, recording its hash whether or not the record lists it; leave alone, report and keep listed in the record a user-editable file whose bytes differ from the bundled bytes and from what the record shows the CLI wrote, or that the record holds no hash for; keep, report and keep listed a recorded edited user-editable file the new content no longer declares; remove files the record lists that the new content does not have; and report the version difference when the installed version changes (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-plan-base-files`
- `cpt-frontx-algo-ai-content-install-write-record`
- `cpt-frontx-flow-ai-content-install-init`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: `AIContentInstall`

**Verifiable clauses**:
- [x] An unedited user-editable file is updated and its new hash recorded
- [x] A user-editable file whose bytes equal the bundled bytes is not rewritten, is reported unchanged and is recorded with its hash, whether or not the record listed it
- [x] An edited user-editable file is left unchanged, reported by path, and stays listed in the record: with its recorded hash, or with the hash of the bundled bytes when the record did not list it
- [x] A recorded user-editable file the new content no longer declares and whose hash differs is kept, reported, and stays listed in the record with its recorded hash
- [x] After the install record is deleted, `frontx init` records each user-editable file whose bytes equal the bundled bytes as the CLI's own and keeps each differing one listed, so a later refresh still reports the differing file as edited and seed and add treat both as non-content
- [x] A recorded own file the new content does not have is removed with the folder it leaves empty under `.frontx/base/`
- [x] The report states the earlier and the new installed version when they differ

### Per-Tool Files Are Pointers and Marked Blocks

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-tool-files`

The system **MUST**, for each selected tool among windsurf, cursor, claude, copilot, openai and opencode, write at the location recorded for that tool in the install surface table a pointer in a folder named `frontx-<skill>` for each entry-point skill, whose frontmatter `name` equals the folder name and whose `description` is copied unchanged from the source skill, with the fixed header; **MUST** report a tool with no recorded location as left out; and **MUST** list every file and the block it wrote in the install record, writing a pointer at the location shared by `windsurf`, `cursor`, `copilot`, `openai` and `opencode` once, with the owner `agents`, however many of those tools are selected (`target`).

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
- [x] Every pointer and block written appears in the install record
- [x] `init --tool cursor` then `init --tool openai` leaves one set of four pointers in `.agents/skills/`, recorded once
- [x] `init --tool claude` writes nothing under `.agents/skills/` and writes the block in `AGENTS.md`

### Marked Blocks Are Rewritten Only Between Their Markers

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-marked-blocks`

The system **MUST** write the rules block into the project's root `AGENTS.md` on every run, whichever tools are selected, pointing at `.frontx/base/AGENTS.md`, rewriting only the text between its markers and keeping every byte outside them, creating the file when absent, validating its markers before the first write and refusing the whole run when one is malformed, removing a recorded `agents` block by removing the text between its markers only, never the file, and treating a byte order mark at the start of a file as outside its first line; **MUST NOT** create `CLAUDE.md` or write a block into it; **MUST**, when Claude Code is among the generated tools and the project root holds `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` of which none imports `AGENTS.md` or resolves to it, leave every such file untouched and report a hint to add the line `@AGENTS.md` to the project's `CLAUDE.md`; and **MUST** remove a block of owner `claude` the record lists in `CLAUDE.md` whole, as `inst-pt-if-claude-block` specifies (`target`).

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
- [x] An unterminated begin marker, an orphaned end marker or a second block of one owner in `AGENTS.md` refuses the run, naming the file and line, with no file written
- [x] Removing a recorded `agents` block leaves the file and its other content in place
- [x] `frontx init`, with any `--tool` selection or none, creates no `CLAUDE.md`, and an existing `CLAUDE.md` is byte-identical after it
- [x] With Claude Code among the generated tools, a project root holding `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` gets the hint naming each such file, with exit code 0; there is no hint when one of them contains `@AGENTS.md` (or `@` followed by `./` or `../` segments and `AGENTS.md`), when one of them is a symbolic link resolving to the project's `AGENTS.md`, or when Claude Code is not among the generated tools; a file that resolves outside the project, cannot be read or is not valid UTF-8 is skipped without failing the run
- [x] A recorded `claude` block in a `CLAUDE.md` that `frontx init` created and that holds nothing else is removed with the file; in a `CLAUDE.md` holding other text, the block's marker lines, the text between them and the one blank line before the begin marker are removed and every other byte is kept; a missing, unreadable or not UTF-8 `CLAUDE.md`, or one with unusable markers, is left as it is and reported; in every case the new record lists no `CLAUDE.md` entry
- [x] With `CLAUDE.md` linked to `AGENTS.md`, the run writes the block once in the one physical file, the link is kept and no hint is reported; a recorded `claude` block in that file is removed in the same single write
- [x] A byte order mark before the begin marker on line 1 is not a malformed marker: the block is rewritten between its markers and the byte order mark is kept; a byte order mark before a marker line anywhere else makes that line ordinary text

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
- [x] After a `--tool` run the record still lists every file of the other tools, and the block in `AGENTS.md`
- [x] No file owned by another tool is removed or rewritten by a `--tool` run
- [x] `init --tool claude` on a project initialised for all tools leaves the `.agents/skills/` pointers and their record entries untouched
- [x] `init --tool claude` on a fresh project writes the `.claude/skills` pointers and the block in `AGENTS.md`; `init --tool cursor` then adds the `.agents/skills` pointers, leaves the block unchanged and records both tools; a plain `init` then writes, updates and removes no tool file, and a run that changes nothing leaves the install record byte-identical

### Seed and Add Treat the Record's Files as Non-Content

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-seed-add-exemption`

The system **MUST** expose the install record so that the seed and add flows treat exactly the files it lists as non-content, identified from the record and never by pattern, and so that a template declaring any path the record lists is refused with the path named. The root rules files (`AGENTS.md`, `CLAUDE.md`) are reserved from template declaration by the template-manifest contract's reservation of root rules files, so seed and add write no template content into them; the only change seed and add cause there is the bundle list in the block in `AGENTS.md`, through `cpt-frontx-algo-ai-content-install-rewrite-bundle-list`. Those behaviours are specified in `cpt-frontx-feature-cli-scaffolding` (`cpt-frontx-dod-cli-scaffolding-seed-empty-target`, `cpt-frontx-dod-cli-scaffolding-add-undeclared-content`) and read the record through `cpt-frontx-algo-ai-content-install-read-record` (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-read-record`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`, `cpt-frontx-component-cli-assembler`
- Entities: `AIContentInstall`, `Assembly`

**Verifiable clauses**:
- [x] The seed and add guards read the same record, under the same path guard, that `frontx init` writes
- [x] A template declaring any path the record lists, a root rules file included, is refused with the path named, and nothing is written
- [x] After seed and add, every byte of `AGENTS.md` outside the text between its block's markers is as it was before them, no template text is written between the markers, and `CLAUDE.md` is unchanged

### The Bundle List in Root Rules Blocks

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-bundle-list`

The system **MUST** write in the block in `AGENTS.md`, after the pointer at `.frontx/base/AGENTS.md`, the bundle list of the Root Rules Block Text section — the `.frontx/ai/<template-identity>/` path of each applied template whose occupied ownership boundary in its provenance record holds that exclusive subtree, compared by whole path segments and with no probe of the disk, in ascending order of template identity — whenever `frontx init` writes the block; and **MUST** provide `cpt-frontx-algo-ai-content-install-rewrite-bundle-list`, which rewrites only the text between the markers of the `agents` block the install record lists in `AGENTS.md`, writes nothing where the record lists no block, writes no install record and no other file, `CLAUDE.md` included, and, when `AGENTS.md` is missing, its markers are missing or malformed, or its write fails, leaves that file unchanged and returns a warning naming it, so the invoking apply stands and reports success with the warning (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-derive-bundle-list`
- `cpt-frontx-algo-ai-content-install-rewrite-bundle-list`
- `cpt-frontx-algo-ai-content-install-plan-tool-files`
- `cpt-frontx-flow-ai-content-install-init`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: `cli`
- Component: `cpt-frontx-component-cli-ai-content-installer`, `cpt-frontx-component-cli-assembler`, `cpt-frontx-component-cli-change-set-engine`, `cpt-frontx-component-cli-provenance-recorder`
- Entities: `AIContentInstall`, `ProjectProvenance`, `OwnershipBoundary`

**Verifiable clauses**:
- [x] `frontx init` in a project whose provenance records hold applied templates with a bundle writes, in the block in `AGENTS.md`, the pointer followed by one list item `.frontx/ai/<template-identity>/` per such template, in ascending order of template identity
- [x] A template whose occupied ownership boundary holds no exclusive subtree equal to its `.frontx/ai/<template-identity>/` path by whole segments, such as one holding only `.frontx/ai/` or `.frontx/ai/<template-identity>-extra/`, is not listed, whatever the disk holds; a template whose boundary holds that subtree is listed even when the folder is absent
- [x] With no `.frontx/provenance.json`, or with no applied template that has a bundle, the block holds the pointer only
- [x] A `.frontx/provenance.json` that cannot be read as the provenance records refuses `frontx init` with that file named and nothing written, and makes the rewrite return a warning naming it with no file changed
- [x] The rewrite changes only the text between the markers of the `agents` block the install record lists; every byte outside them is unchanged, a recorded `claude` block in `CLAUDE.md` is not written, and a block already holding the current text leaves its file unchanged
- [x] The rewrite with no install record, or with a record that lists no block, writes nothing and returns no warning
- [x] The rewrite writes no install record, no provenance record and no file other than `AGENTS.md` when the record lists its block
- [x] A missing `AGENTS.md` the record lists a block for is left absent, and a warning names it; the invoking apply stands and reports success with the warning
- [x] An `AGENTS.md` whose block of the recorded owner is missing, or whose markers are malformed, is left unchanged, and a warning names it; the invoking apply stands and reports success with the warning
- [x] An `AGENTS.md` whose write fails keeps its earlier content, and a warning names it; the invoking apply stands and reports success with the warning
- [x] The next `frontx init` after a warned rewrite writes the block with its current list in `AGENTS.md`, once any malformed marker, which `frontx init` refuses naming its line, is repaired
- [x] The rewrite after a seed or add, and after an applied upgrade or a rollback, after the provenance records are written and when the set of applied templates with a bundle changed, is specified by the invoking features `cpt-frontx-feature-cli-scaffolding` and `cpt-frontx-feature-upgrade-changeset`

### The CLI Build Bundles Exactly the Declared Content

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-install-build-bundle`

The system **MUST**, when the CLI is built, copy the content manifest and every resource it declares into the bundled content directory of the CLI distribution, preserving the content package layout and copying no other file; **MUST** leave out of the copy of a directory resource every entry of the closed environment set (`.git`, `.DS_Store`, `Thumbs.db`) at any depth; **MUST** fail the build when a declared path is missing; and **MUST** validate the copied directory as a package content root with `cpt-frontx-algo-ai-content-packaging-manifest-validation`, failing the build when validation fails (`target`).

**Implements**:
- `cpt-frontx-algo-ai-content-install-bundle-content`

**Constraints**: (none owned by this feature)

**Touches**:
- Interface: none (build time)
- Component: `cpt-frontx-component-cli-ai-content-installer`
- Entities: the content manifest (owned by `cpt-frontx-feature-ai-content-packaging`)

**Verifiable clauses**:
- [x] After a build, the bundled content directory holds the manifest and every declared resource at its declared path, and no other file
- [x] An entry named `.git`, `.DS_Store` or `Thumbs.db` inside a declared directory resource, at any depth, is absent from the bundled content directory
- [x] A content manifest declaring a path that does not exist fails the build, naming the path
- [x] A copied directory that fails validation as a package content root fails the build with the violations

## 6. Acceptance Criteria

- [x] `frontx init` in a project with no record copies exactly the declared resources to `.frontx/base/`, generates the files for all six tools, writes `.frontx/base/install-record.json` last, reports what it wrote and exits 0. (`target`)
- [x] `frontx init --tool <key>` generates only that tool's files and the block in `AGENTS.md`; a value outside windsurf, cursor, claude, copilot, openai, opencode is refused naming the value and the six keys with nothing written. (`target`)
- [x] The install record holds `recordVersion`, `installedVersion`, `tools`, `files` and `blocks`, lists every file and block written and every user-editable base file left alone, and carries for each user-editable base file the SHA-256 hash the Install Record Schema section defines. (`target`)
- [x] A record containing a path that is not relative, not normalised, holds `..`, or resolves outside the project, or an entry owned by `base` outside `.frontx/base/`, or a `files` entry with an unknown owner or owned by `agents` or `claude` at a path that is neither that owner's pointer path nor the root file that owner may list (`AGENTS.md`, `CLAUDE.md`), or a `blocks` entry not at its tool owner's root file, is refused with the path (and the owner) named, deleting and writing nothing. (`target`)
- [x] A refresh updates an unedited user-editable file, takes as its own one whose bytes equal the bundled bytes whether or not the record lists it, leaves an edited one alone, reports it and keeps it listed in the record, never removes a recorded user-editable file whose hash differs and keeps it listed, removes recorded files the new content does not have, and reports a version difference. (`target`)
- [x] Each pointer is in a folder `frontx-<skill>` with frontmatter `name` equal to that folder name and `description` copied unchanged; the root skill's pointer is `frontx-ecosystem`. (`target`)
- [x] Every supported tool is served by pointers in a skills folder; no tool is served by entries in a rules file. (`target`)
- [x] The rules block is written in root `AGENTS.md` only, on every run whatever `--tool` selects, Claude Code included; only text between the markers is rewritten, an absent file is created, a malformed marker in `AGENTS.md` refuses the whole run before the first write, and removing a recorded `agents` block removes the text between the markers only. (`target`)
- [x] `frontx init` creates no `CLAUDE.md` and writes no block into one; with Claude Code among the generated tools, a project root holding `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` that does not import `AGENTS.md` and is not a link to it gets a hint to add the line `@AGENTS.md` to the project's `CLAUDE.md`, the run exiting 0; a `claude` block the record lists in `CLAUDE.md` is removed whole, with the file when `frontx init` created it and nothing else remains, and the new record lists no `CLAUDE.md` entry. (`target`)
- [x] The block in `AGENTS.md` holds the pointer at `.frontx/base/AGENTS.md` followed by the bundle list, one `.frontx/ai/<template-identity>/` path per applied template whose recorded occupied ownership boundary holds that exclusive subtree, in ascending order of template identity, and the pointer only when no applied template has a bundle; an unreadable `.frontx/provenance.json` refuses `frontx init` with the file named and nothing written. (`target`)
- [x] The bundle list rewrite changes only the text between the markers of the `agents` block the install record lists in `AGENTS.md`, writes nothing where the record lists no block, writes no install record and nothing in `CLAUDE.md`, and leaves a missing `AGENTS.md`, one with missing or malformed markers, and one whose write fails unchanged with a warning naming it, while the invoking seed, add, upgrade or rollback stands and reports success with the warning. (`target`)
- [x] Seed and add treat exactly the files the install record lists as non-content, refuse a template declaring any of them with the path named, and write no template content into a root rules file. (`target`)
- [x] `frontx init --tool <key>` in a project already initialised for other tools keeps the other tools' entries in the record and removes none of their files. (`target`)
- [x] The install surface table has one row for each of the six tools with its confirmed location, form and evidence, and a tool with no recorded location is reported and left out. (`target`)
- [x] `frontx init` writes no ignore rules and modifies no file outside the record's lists. (`target`)
- [x] `frontx init` refuses, before any write, a plan in which a path it would write, rewrite, create or remove resolves through a symbolic link outside the project directory, naming the project-relative path and where it resolves and saying nothing was written, and accepts a link that stays inside the project. (`target`)
- [x] A path is judged by where its symbolic links lead, including a link whose target does not exist yet, whose target is followed with `..` applied to the resolved part, and a path whose links cannot be resolved within the bound is judged as leaving the project. (`target`)
- [x] An `AGENTS.md` that is a symbolic link inside the project is written through and stays a link, its target created when it does not exist yet; a byte order mark before the begin marker on line 1 does not make the marker malformed and is kept. (`target`)
- [x] Building the CLI copies the content manifest and exactly the resources it declares into the bundled content directory, preserving the layout and leaving out `.git`, `.DS_Store` and `Thumbs.db` entries inside a directory resource; a declared path that is missing, or a copied directory that fails validation as a package content root, fails the build. (`target`)
