// @cpt-dod:cpt-frontx-dod-ai-content-install-tool-files:p1
// @cpt-dod:cpt-frontx-dod-ai-content-install-tool-merge:p1
// Plans the per-tool files and blocks of one run: a pointer per entry-point
// skill at each selected tool's recorded location, the marked rules blocks in
// the root files, and the removal of what the new plan no longer produces.
// Planning only reads; `applyToolPlan` performs the writes.
import path from 'node:path';

import { composeBlockText, deriveBundleList } from './bundle-list';
import { AGENTS_OWNER, CLAUDE_OWNER, INSTALL_SURFACE, ROOT_AGENTS_FILE, ROOT_CLAUDE_FILE } from './install-surface';
import type { InstallSurface } from './install-surface';
import { applyMarkedBlock, beginMarker, decodeBlockFile, endMarker, findMarkerProblem, hasBlock, removeBlockText } from './marked-block';
import { parseSkillFrontmatter, pointerFrontmatter } from './skill-frontmatter';
import { BASE_DIR } from './types';
import type { AiContentFs, BundleFile, InstallRecord, ProvenanceReader, RecordBlock, RecordFile, ToolKey } from './types';

/** The id of the rules document the rules blocks point at. */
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
  /** The record entries of this run for the owners it rewrites. */
  entries: RecordFile[];
  blocks: RecordBlock[];
  /** The owners whose earlier entries this run replaces. */
  rewrittenOwners: string[];
  /** Selected tools that have a recorded location. */
  generatedTools: ToolKey[];
  /** Selected tools with no recorded location. */
  leftOut: ToolKey[];
  report: { created: string[]; updated: string[]; unchanged: string[]; removed: string[] };
}

export type PlanToolFilesResult =
  | { ok: true; plan: ToolPlan }
  // A marker of a target file is malformed: the developer can correct it.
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
  /** Reads the provenance records the bundle list in the rules blocks is derived from. */
  readProvenanceRecords: ProvenanceReader;
}

interface Skill {
  name: string;
  description: string;
  /** The skill's path relative to the content root. */
  sourcePath: string;
}

/** The blocks of one physical file, which one or more project-relative paths resolve to. */
interface BlockFileGroup {
  /** The project-relative paths asked for, ascending; the first is where the file is written. */
  paths: string[];
  before: string | undefined;
  running: string | undefined;
}

interface PlannedBlock {
  path: string;
  owner: string;
  text: string;
}

const absolute = (projectDir: string, relativePath: string): string => path.join(projectDir, ...relativePath.split('/'));
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index]);

function pointerText(skill: Skill): string {
  return `${pointerFrontmatter(`frontx-${skill.name}`, skill.description)}\n${FIXED_HEADER}\n\n${BASE_DIR}/${skill.sourcePath}\n`;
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
  const planned: PlannedBlock[] = [];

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

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-rules
  if (files.some((f) => f.id === RULES_RESOURCE_ID) && generatedTools.length > 0) {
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
    const text = composeBlockText(derived.bundles);
    if (owners.has(AGENTS_OWNER)) planned.push({ path: ROOT_AGENTS_FILE, owner: AGENTS_OWNER, text });
    if (generatedTools.includes('claude')) planned.push({ path: ROOT_CLAUDE_FILE, owner: CLAUDE_OWNER, text });
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-plan-rules-blocks
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-rules

  const plannedKeys = new Set(planned.map((b) => `${b.path}\0${b.owner}`));
  const staleBlocks = (record?.blocks ?? []).filter((b) => owners.has(b.owner) && !plannedKeys.has(`${b.path}\0${b.owner}`));
  const blockPaths = new Set([...planned.map((b) => b.path), ...(record?.blocks ?? []).map((b) => b.path)]);

  // The text of every physical file that receives or loses a block, validated
  // before anything is written. Block paths that resolve to one file share one group.
  const groups = new Map<string, BlockFileGroup>();
  const groupOf = new Map<string, BlockFileGroup>();
  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-block-file
  for (const target of [...new Set([...planned, ...staleBlocks].map((b) => b.path))].sort()) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-group-same-file
    const real = await fs.resolveReal(absolute(projectDir, target));
    const shared = groups.get(real);
    if (shared !== undefined) {
      shared.paths.push(target);
      groupOf.set(target, shared);
      continue;
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-group-same-file
    const bytes = await fs.readBytes(absolute(projectDir, target));
    const text = bytes === undefined ? undefined : decodeBlockFile(bytes);
    if (bytes !== undefined && text === undefined) {
      // Marker lines cannot be found in text that is not valid UTF-8 without changing its other bytes.
      return {
        ok: false,
        reason: 'marker',
        message:
          `${absolute(projectDir, target)} is not valid UTF-8, so the frontx:ai-content block in it cannot be written. ` +
          'Nothing was written. Save the file as UTF-8, then run frontx init again.',
      };
    }
    const group: BlockFileGroup = { paths: [target], before: text, running: text };
    groups.set(real, group);
    groupOf.set(target, group);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-validate-markers
    const problem = text === undefined ? undefined : findMarkerProblem(text);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-validate-markers
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-if-marker-malformed
    if (problem !== undefined) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-return-marker-refused
      return {
        ok: false,
        reason: 'marker',
        message:
          `${absolute(projectDir, target)} line ${problem.line}: ${problem.kind} for the frontx:ai-content:${problem.owner} block. ` +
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
    report: { created: [], updated: [], unchanged: [], removed: [] },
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

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-file
  for (const recorded of record?.files ?? []) {
    if (!owners.has(recorded.owner) || pointers.has(recorded.path) || blockPaths.has(recorded.path)) continue;
    if (recorded.path === ROOT_AGENTS_FILE || recorded.path === ROOT_CLAUDE_FILE) continue;
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-file
    plan.removals.push(recorded.path);
    plan.report.removed.push(recorded.path);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-file
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-file

  // Files an earlier run created only to hold a block stay listed while they exist.
  for (const recorded of record?.files ?? []) {
    if (owners.has(recorded.owner) && blockPaths.has(recorded.path) && (await fs.readBytes(absolute(projectDir, recorded.path))) !== undefined) {
      plan.entries.push({ path: recorded.path, owner: recorded.owner });
    }
  }

  // Blocks of one physical file are applied in turn on the file's running text.
  for (const block of planned) {
    const group = groupOf.get(block.path) as BlockFileGroup;
    const applied = applyMarkedBlock(group.running, block.owner, block.text);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-return
    group.running = applied.content;
    // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-return
    // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-record
    plan.blocks.push({ path: block.path, owner: block.owner, begin: beginMarker(block.owner), end: endMarker(block.owner) });
    if (applied.created && !plan.entries.some((e) => e.path === block.path)) plan.entries.push({ path: block.path, owner: block.owner });
    // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-record
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-block
  for (const stale of staleBlocks) {
    const group = groupOf.get(stale.path) as BlockFileGroup;
    const before = group.running;
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-block
    if (before !== undefined && hasBlock(before, stale.owner)) group.running = removeBlockText(before, stale.owner);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-remove-stale-block
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-tool-files:p1:inst-pt-foreach-stale-block

  // A physical file is written once, at the first path asked for; each path asked for is reported with the file's status.
  for (const { paths, before, running: after } of groups.values()) {
    if (after === undefined) continue;
    if (after === before) {
      plan.report.unchanged.push(...paths);
      continue;
    }
    plan.blockFiles.push({ path: paths[0], bytes: encode(after) });
    (before === undefined ? plan.report.created : plan.report.updated).push(...paths);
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
