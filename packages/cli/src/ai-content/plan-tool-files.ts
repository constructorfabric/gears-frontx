// @cpt-dod:cpt-frontx-dod-ai-content-install-tool-files:p1
// @cpt-dod:cpt-frontx-dod-ai-content-install-tool-merge:p1
// Plans the per-tool files and the rules block of one run: a pointer per
// entry-point skill at each selected tool's recorded location, the marked rules
// block in the root `AGENTS.md`, which every run writes whatever the selection,
// the removal of a `claude` block a record lists in `CLAUDE.md`, and the removal
// of what the new plan no longer produces. Planning only reads; `applyToolPlan`
// performs the writes.
import path from 'node:path';

import { composeBlockText, deriveBundleList } from './bundle-list';
import { AGENTS_OWNER, CLAUDE_BLOCK_FILE, CLAUDE_BLOCK_OWNER, INSTALL_SURFACE, RECORDED_ROOT_FILES, ROOT_AGENTS_FILE } from './install-surface';
import type { InstallSurface } from './install-surface';
import {
  applyMarkedBlock,
  beginMarker,
  decodeBlockFile,
  endMarker,
  findMarkerProblem,
  hasBlock,
  removeBlockText,
  removeWholeBlock,
} from './marked-block';
import { parseSkillFrontmatter, pointerFrontmatter } from './skill-frontmatter';
import { BASE_DIR } from './types';
import type { AiContentFs, BundleFile, InstallRecord, ProvenanceReader, RecordBlock, RecordFile, ToolKey } from './types';

/** The id of the rules document the rules block points at. */
export const RULES_RESOURCE_ID = 'frontx_agents';

const FIXED_HEADER =
  'Follow the steps in order. Stop where the skill says stop. Load the real skill from `.frontx/base/` and follow it:';

export interface ToolWrite {
  /** Relative to the project directory, POSIX separators. */
  path: string;
  bytes: Uint8Array;
}

export interface ToolPlan {
  /** Pointer files whose content changes. */
  writes: ToolWrite[];
  /** Whole-file results for files whose blocks are written or removed. */
  blockFiles: ToolWrite[];
  /** Recorded files the new plan does not produce, to remove. */
  removals: string[];
  /** The record entries of this run: its pointers, and `AGENTS.md` when `frontx init` created it. */
  entries: RecordFile[];
  blocks: RecordBlock[];
  /** The owners whose earlier pointer entries this run replaces. */
  rewrittenOwners: string[];
  /** Selected tools that have a recorded location. */
  generatedTools: ToolKey[];
  /** Selected tools with no recorded location. */
  leftOut: ToolKey[];
  /** `notes` says what was done with a `claude` block the record lists in `CLAUDE.md`. */
  report: { created: string[]; updated: string[]; unchanged: string[]; removed: string[]; notes: string[] };
}

export type PlanToolFilesResult =
  | { ok: true; plan: ToolPlan }
  // A marker of AGENTS.md is malformed: the developer can correct it.
  | { ok: false; reason: 'marker'; message: string }
  // `.frontx/provenance.json` cannot be read as the provenance records: the developer can repair it.
  | { ok: false; reason: 'provenance'; message: string }
  // A bundled skill has no usable frontmatter: the developer cannot correct it.
  | { ok: false; reason: 'content-invalid'; message: string };

export interface PlanToolFilesInput {
  tools: readonly ToolKey[];
  files: BundleFile[];
  record: InstallRecord | undefined;
  projectDir: string;
  fs: AiContentFs;
  surface?: InstallSurface;
  /** Reads the provenance records the bundle list in the rules block is derived from. */
  readProvenanceRecords: ProvenanceReader;
}

interface Skill {
  name: string;
  description: string;
  /** The skill's path relative to the content root. */
  sourcePath: string;
}

const absolute = (projectDir: string, relativePath: string): string => path.join(projectDir, ...relativePath.split('/'));
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index]);
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function pointerText(skill: Skill): string {
  return `${pointerFrontmatter(`frontx-${skill.name}`, skill.description)}\n${FIXED_HEADER}\n\n${BASE_DIR}/${skill.sourcePath}\n`;
}

const CLAUDE_BLOCK = `frontx:ai-content:${CLAUDE_BLOCK_OWNER}`;
const RULES_ARE_IN_AGENTS = `The FrontX rules block is in ${ROOT_AGENTS_FILE}.`;

/** The text of a `CLAUDE.md` whose recorded `claude` block can be removed, or why it cannot. */
function usableClaudeText(text: string | undefined): { text: string } | { reason: string } {
  if (text === undefined) return { reason: 'it does not exist' };
  const problem = findMarkerProblem(text);
  if (problem !== undefined) {
    return { reason: `its markers are malformed (line ${problem.line}: ${problem.kind} for the frontx:ai-content:${problem.owner} block)` };
  }
  if (!hasBlock(text, CLAUDE_BLOCK_OWNER)) return { reason: `it holds no ${CLAUDE_BLOCK} block` };
  return { text };
}

/** Reads `CLAUDE.md` for the removal of a recorded `claude` block; never throws for an unreadable file. */
async function readClaudeFile(absolutePath: string, fs: AiContentFs): Promise<{ text: string } | { reason: string }> {
  let bytes: Uint8Array | undefined;
  try {
    bytes = await fs.readBytes(absolutePath);
  } catch (error) {
    return { reason: `it could not be read (${reasonOf(error)})` };
  }
  if (bytes === undefined) return usableClaudeText(undefined);
  const text = decodeBlockFile(bytes);
  if (text === undefined) return { reason: 'it is not valid UTF-8' };
  return usableClaudeText(text);
}

/** Plans every pointer, block, removal and report of the selected tools; touches nothing on disk. */
// @cpt-algo:cpt-frontx-algo-ai-content-install-plan-tool-files:p1
export async function planToolFiles(input: PlanToolFilesInput): Promise<PlanToolFilesResult> {
  const { files, record, projectDir, fs } = input;
  const surface = input.surface ?? INSTALL_SURFACE;
  const generatedTools: ToolKey[] = [];
  const leftOut: ToolKey[] = [];
  const owners = new Set<string>();
  const pointers = new Map<string, { owner: string; text: string }>();

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-skill
  const skills: Skill[] = [];
  for (const file of files.filter((f) => f.kind === 'skill' && f.entryPoint)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-read-frontmatter
    const frontmatter = parseSkillFrontmatter(decode(file.bytes));
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-read-frontmatter
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-frontmatter-missing
    if (!frontmatter.ok) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-frontmatter-missing
      return {
        ok: false,
        reason: 'content-invalid',
        message:
          `The bundled skill ${file.id ?? file.path} (${file.path}) has no usable frontmatter: ${frontmatter.reason}. ` +
          'Nothing was written. This is a defect of the installed frontx package, not of the project.',
      };
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-frontmatter-missing
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-frontmatter-missing
    skills.push({ name: frontmatter.name, description: frontmatter.description, sourcePath: file.path });
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-skill

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-tool
  for (const tool of input.tools) {
    const entry = surface[tool];
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-no-location
    if (entry === undefined) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-report-left-out
      leftOut.push(tool);
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-report-left-out
      continue;
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-no-location
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-group-owners
    generatedTools.push(tool);
    owners.add(entry.owner);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-group-owners
    for (const skill of skills) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-write-pointer
      pointers.set(`${entry.folder}/frontx-${skill.name}/SKILL.md`, { owner: entry.owner, text: pointerText(skill) });
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-write-pointer
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-tool

  let blockText: string | undefined;
  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-rules
  if (files.some((f) => f.id === RULES_RESOURCE_ID)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-derive-bundle-list
    const derived = await deriveBundleList(projectDir, input.readProvenanceRecords);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-derive-bundle-list
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-provenance-unreadable
    if (!derived.ok) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-provenance-refused
      return {
        ok: false,
        reason: 'provenance',
        message: `In ${projectDir}: ${derived.message}. Nothing was written. Repair or restore the file, then run frontx init again.`,
      };
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-provenance-refused
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-provenance-unreadable
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-plan-rules-blocks
    blockText = composeBlockText(derived.bundles);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-plan-rules-blocks
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-rules

  const recordedBlocks = record?.blocks ?? [];
  const staleAgentsBlock =
    blockText === undefined && recordedBlocks.some((b) => b.owner === AGENTS_OWNER && b.path === ROOT_AGENTS_FILE);
  const agentsTouched = blockText !== undefined || staleAgentsBlock;
  const agentsAbsolute = absolute(projectDir, ROOT_AGENTS_FILE);

  // The text of AGENTS.md, validated before anything is written.
  let agentsBefore: string | undefined;
  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-block-file
  if (agentsTouched) {
    const bytes = await fs.readBytes(agentsAbsolute);
    agentsBefore = bytes === undefined ? undefined : decodeBlockFile(bytes);
    if (bytes !== undefined && agentsBefore === undefined) {
      // Marker lines cannot be found in text that is not valid UTF-8 without changing its other bytes.
      return {
        ok: false,
        reason: 'marker',
        message:
          `${agentsAbsolute} is not valid UTF-8, so the frontx:ai-content block in it cannot be written. ` +
          'Nothing was written. Save the file as UTF-8, then run frontx init again.',
      };
    }
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-validate-markers
    const problem = agentsBefore === undefined ? undefined : findMarkerProblem(agentsBefore);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-validate-markers
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-marker-malformed
    if (problem !== undefined) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-marker-refused
      return {
        ok: false,
        reason: 'marker',
        message:
          `${agentsAbsolute} line ${problem.line}: ${problem.kind} for the frontx:ai-content:${problem.owner} block. ` +
          'Nothing was written. Fix or remove the marker line, then run frontx init again.',
      };
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-marker-refused
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-marker-malformed
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-block-file

  const plan: ToolPlan = {
    writes: [],
    blockFiles: [],
    removals: [],
    entries: [],
    blocks: [],
    rewrittenOwners: [...owners],
    generatedTools,
    leftOut,
    report: { created: [], updated: [], unchanged: [], removed: [], notes: [] },
  };

  for (const [pointerPath, { owner, text }] of pointers) {
    const bytes = encode(text);
    const onDisk = await fs.readBytes(absolute(projectDir, pointerPath));
    if (onDisk !== undefined && sameBytes(onDisk, bytes)) {
      plan.report.unchanged.push(pointerPath);
    } else {
      plan.writes.push({ path: pointerPath, bytes });
      (onDisk === undefined ? plan.report.created : plan.report.updated).push(pointerPath);
    }
    plan.entries.push({ path: pointerPath, owner });
  }

  const rootFiles = new Set(RECORDED_ROOT_FILES.values());
  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-file
  for (const recorded of record?.files ?? []) {
    if (!owners.has(recorded.owner) || pointers.has(recorded.path) || rootFiles.has(recorded.path)) continue;
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-file
    plan.removals.push(recorded.path);
    plan.report.removed.push(recorded.path);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-file
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-file

  // An AGENTS.md an earlier run created to hold the block stays listed while it exists, whatever the selection.
  if (
    (record?.files ?? []).some((f) => f.path === ROOT_AGENTS_FILE && f.owner === AGENTS_OWNER) &&
    (agentsTouched ? agentsBefore !== undefined : (await fs.pathKind(agentsAbsolute)) === 'file')
  ) {
    plan.entries.push({ path: ROOT_AGENTS_FILE, owner: AGENTS_OWNER });
  }

  let agentsAfter = agentsBefore;
  if (blockText !== undefined) {
    const applied = applyMarkedBlock(agentsAfter, AGENTS_OWNER, blockText);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-return
    agentsAfter = applied.content;
    // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-return
    // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-record
    plan.blocks.push({ path: ROOT_AGENTS_FILE, owner: AGENTS_OWNER, begin: beginMarker(AGENTS_OWNER), end: endMarker(AGENTS_OWNER) });
    if (applied.created && !plan.entries.some((e) => e.path === ROOT_AGENTS_FILE)) plan.entries.push({ path: ROOT_AGENTS_FILE, owner: AGENTS_OWNER });
    // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-record
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-block
  if (staleAgentsBlock && agentsAfter !== undefined && hasBlock(agentsAfter, AGENTS_OWNER)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-block
    agentsAfter = removeBlockText(agentsAfter, AGENTS_OWNER);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-block
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-block

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-claude-block
  if (recordedBlocks.some((b) => b.owner === CLAUDE_BLOCK_OWNER && b.path === CLAUDE_BLOCK_FILE)) {
    const claudeAbsolute = absolute(projectDir, CLAUDE_BLOCK_FILE);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-read-claude-file
    const sameFile = agentsTouched && (await fs.resolveReal(claudeAbsolute)) === (await fs.resolveReal(agentsAbsolute));
    const claude = sameFile ? usableClaudeText(agentsAfter) : await readClaudeFile(claudeAbsolute, fs);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-read-claude-file
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-claude-block-unusable
    if ('reason' in claude) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-report-claude-block-left
      plan.report.notes.push(
        `${CLAUDE_BLOCK_FILE}: the install record lists a ${CLAUDE_BLOCK} block, but ${claude.reason}, ` +
          'so the file was left as it is and dropped from the install record.',
      );
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-report-claude-block-left
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-claude-block-unusable
    if ('text' in claude) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-claude-block
      const remaining = removeWholeBlock(claude.text, CLAUDE_BLOCK_OWNER);
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-claude-block
      const kept = `${CLAUDE_BLOCK_FILE}: removed the ${CLAUDE_BLOCK} block; the rest of the file is unchanged. ${RULES_ARE_IN_AGENTS}`;
      // In one physical file with AGENTS.md, the removal joins the one write of AGENTS.md.
      if (sameFile) agentsAfter = remaining;
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-claude-file-empty
      const createdByInit = (record?.files ?? []).some((f) => f.path === CLAUDE_BLOCK_FILE && f.owner === CLAUDE_BLOCK_OWNER);
      const removeFile = !sameFile && createdByInit && remaining.trim() === '';
      if (removeFile) {
        // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-claude-file
        plan.removals.push(CLAUDE_BLOCK_FILE);
        plan.report.removed.push(CLAUDE_BLOCK_FILE);
        plan.report.notes.push(
          `${CLAUDE_BLOCK_FILE}: removed the ${CLAUDE_BLOCK} block and the file, which frontx init had created and which held nothing else. ${RULES_ARE_IN_AGENTS}`,
        );
        // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-claude-file
      }
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-claude-file-empty
      if (!sameFile && !removeFile) {
        plan.blockFiles.push({ path: CLAUDE_BLOCK_FILE, bytes: encode(remaining) });
        plan.report.updated.push(CLAUDE_BLOCK_FILE);
      }
      if (!removeFile) plan.report.notes.push(kept);
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-claude-block

  // AGENTS.md is written once, with the block and any removal applied.
  if (agentsAfter !== undefined) {
    if (agentsAfter === agentsBefore) {
      plan.report.unchanged.push(ROOT_AGENTS_FILE);
    } else {
      plan.blockFiles.push({ path: ROOT_AGENTS_FILE, bytes: encode(agentsAfter) });
      (agentsBefore === undefined ? plan.report.created : plan.report.updated).push(ROOT_AGENTS_FILE);
    }
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return
  return { ok: true, plan };
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return
}

/** Performs the planned pointer writes, block-file writes and removals; each removed pointer takes its own empty folder with it. */
export async function applyToolPlan(plan: ToolPlan, projectDir: string, fs: AiContentFs): Promise<void> {
  for (const write of [...plan.writes, ...plan.blockFiles]) {
    await fs.writeBytes(absolute(projectDir, write.path), write.bytes);
  }
  for (const removal of plan.removals) {
    await fs.removeFile(absolute(projectDir, removal));
    // The folder a pointer was created in goes with it, never any other folder.
    const folder = path.posix.dirname(removal);
    if (path.posix.basename(removal) === 'SKILL.md' && path.posix.basename(folder).startsWith('frontx-')) {
      await fs.removeDirIfEmpty(absolute(projectDir, folder));
    }
  }
}
