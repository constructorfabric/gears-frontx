// @cpt-dod:cpt-frontx-dod-ai-content-install-init-command:p1
// @cpt-state:cpt-frontx-state-ai-content-install-run:p2
// `frontx init [dir] [--tool <key>]`: installs the AI tooling content bundled
// into the CLI under `<dir>/.frontx/base/` and records what it wrote; run again
// it is the refresh. Reached through the one dispatch path in `cli.ts`.
import path from 'node:path';

import { claudeRulesHint } from '../ai-content/claude-rules-hint';
import { resolvedOutside } from '../ai-content/containment';
import { applyBasePlan, planBaseFiles } from '../ai-content/plan-base-files';
import { buildInstallRecord, readInstallRecord, writeInstallRecord } from '../ai-content/install-record';
import { applyToolPlan, planToolFiles } from '../ai-content/plan-tool-files';
import type { ToolPlan } from '../ai-content/plan-tool-files';
import { readBundledManifest } from '../ai-content/read-bundled-manifest';
import { INSTALL_RECORD_PATH, TOOL_KEYS } from '../ai-content/types';
import type { BasePlan } from '../ai-content/plan-base-files';
import type { InitDeps, InstallRecord, ToolKey } from '../ai-content/types';

const USAGE = 'Usage: frontx init [dir] [--tool <key>]';

export type InitResult =
  | { ok: true; message: string }
  | { ok: false; reason: 'arguments' | 'target' | 'record' | 'plan-refused'; message: string }
  // The bundled manifest and skills are not something the developer can correct.
  | { ok: false; reason: 'manifest-invalid' | 'content-invalid' | 'write-failed'; message: string };

type ArgumentsResult =
  | { ok: true; target: string | undefined; tools: ToolKey[] }
  | { ok: false; message: string };

/** Validates the arguments after `init`. */
// @cpt-algo:cpt-frontx-algo-ai-content-install-validate-arguments:p1
export function validateInitArguments(args: string[]): ArgumentsResult {
  // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-shape
  const positionals: string[] = [];
  const toolValues: (string | undefined)[] = [];
  let shapeInvalid = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--tool') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('-')) {
        toolValues.push(undefined);
      } else {
        toolValues.push(value);
        index += 1;
      }
    } else if (arg.startsWith('-')) {
      shapeInvalid = true;
    } else {
      positionals.push(arg);
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-shape

  // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-if-shape-invalid
  if (shapeInvalid || positionals.length > 1 || toolValues.length > 1 || toolValues.includes(undefined)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-return-shape-refused
    return { ok: false, message: `${USAGE}. Refused: at most one directory and one --tool <key>, and --tool needs a key.` };
    // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-return-shape-refused
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-if-shape-invalid

  const [toolValue] = toolValues;
  // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-if-tool-unknown
  if (toolValue !== undefined && !(TOOL_KEYS as readonly string[]).includes(toolValue)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-return-tool-refused
    return { ok: false, message: `Unknown tool "${toolValue}". --tool takes one of: ${TOOL_KEYS.join(', ')}. ${USAGE}` };
    // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-return-tool-refused
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-if-tool-unknown

  let tools: ToolKey[];
  // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-if-no-tool
  if (toolValue === undefined) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-select-all
    tools = [...TOOL_KEYS];
    // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-select-all
  } else {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-select-one
    tools = [toolValue as ToolKey];
    // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-select-one
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-if-no-tool

  // @cpt-begin:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-return
  return { ok: true, target: positionals[0], tools };
  // @cpt-end:cpt-frontx-algo-ai-content-install-validate-arguments:p1:inst-va-return
}

type TargetResult = { ok: true; projectDir: string } | { ok: false; message: string };

/** Resolves the target to an absolute, existing directory; creates none. */
// @cpt-algo:cpt-frontx-algo-ai-content-install-resolve-target:p1
export async function resolveInitTarget(target: string | undefined, deps: InitDeps): Promise<TargetResult> {
  // @cpt-begin:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-resolve
  const projectDir = path.resolve(deps.cwd, target ?? '.');
  // @cpt-end:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-resolve
  const kind = await deps.fs.pathKind(projectDir);
  // @cpt-begin:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-if-missing
  if (kind === 'missing') {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-return-missing
    return {
      ok: false,
      message: `The target ${projectDir} does not exist. frontx init installs into an existing project directory and creates none.`,
    };
    // @cpt-end:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-return-missing
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-if-missing
  // @cpt-begin:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-if-not-directory
  if (kind === 'file') {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-return-not-directory
    return { ok: false, message: `The target ${projectDir} is a file where a directory was expected.` };
    // @cpt-end:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-return-not-directory
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-if-not-directory
  // @cpt-begin:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-return
  return { ok: true, projectDir };
  // @cpt-end:cpt-frontx-algo-ai-content-install-resolve-target:p1:inst-rt-return
}

/** The first path the plan would write, rewrite, create or remove that resolves outside the project, as a refusal message. */
async function refusalForTargetOutside(projectDir: string, plan: BasePlan, toolPlan: ToolPlan, deps: InitDeps): Promise<string | undefined> {
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-check-targets
  const targets = [
    ...plan.writes.map((w) => w.path),
    ...plan.removals,
    ...toolPlan.writes.map((w) => w.path),
    ...toolPlan.blockFiles.map((w) => w.path),
    ...toolPlan.removals,
    INSTALL_RECORD_PATH,
  ];
  const realProject = await deps.fs.resolveReal(projectDir);
  for (const target of targets) {
    const real = await resolvedOutside(projectDir, realProject, target, deps.fs);
    if (real !== undefined) {
      return (
        `${target} in ${projectDir} resolves to ${real}, outside the project directory, so frontx init would write outside the project. ` +
        'Nothing was written. Replace the link with a file inside the project, or remove it, then run frontx init again.'
      );
    }
  }
  return undefined;
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-check-targets
}

function formatReport(
  projectDir: string,
  plan: BasePlan,
  toolPlan: ToolPlan,
  earlier: InstallRecord | undefined,
  version: string,
  hint: string | undefined,
): string {
  const { report } = plan;
  const lines = [`frontx init: AI tooling content ${version} installed under ${path.join(projectDir, '.frontx', 'base')}`];
  if (earlier !== undefined && earlier.installedVersion !== version) {
    lines.push(`Installed version changed: ${earlier.installedVersion} -> ${version}.`);
  }
  lines.push(
    `Wrote ${report.created.length}, updated ${report.updated.length}, unchanged ${report.unchanged.length}, ` +
      `removed ${plan.removals.length}.`,
  );
  const tools = toolPlan.report;
  lines.push(
    `Tool files: wrote ${tools.created.length}, updated ${tools.updated.length}, unchanged ${tools.unchanged.length}, ` +
      `removed ${tools.removed.length}.`,
  );
  if (toolPlan.leftOut.length > 0) {
    lines.push(`Not supported, no files written: ${toolPlan.leftOut.join(', ')}`);
  }
  lines.push(...tools.notes);
  for (const file of report.leftAlone) {
    lines.push(`Left alone (edited, differs from the bundled content; still listed in the install record): ${file}`);
  }
  for (const file of report.keptEdited) {
    lines.push(`Kept (edited, and the new content no longer declares it; still listed in the install record): ${file}`);
  }
  if (hint !== undefined) lines.push(hint);
  return lines.join('\n');
}

/**
 * Installs or refreshes the bundled AI tooling content in one project.
 * Writes the content under `.frontx/base/`, the skill pointers under the tools'
 * skills folders, and its block in the root `AGENTS.md`; the install record is
 * the last write. It writes no `CLAUDE.md`.
 */
// @cpt-flow:cpt-frontx-flow-ai-content-install-init:p1
export async function initCommand(args: string[], deps: InitDeps): Promise<InitResult> {
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-invoke
  // entry: `runCommand` dispatches `frontx init` here with the arguments after `init`.
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-invoke

  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-validate-arguments
  const parsed = validateInitArguments(args);
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-validate-arguments
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-arguments-refused
  if (!parsed.ok) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-arguments-refused
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-refused
    return { ok: false, reason: 'arguments', message: parsed.message };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-refused
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-arguments-refused
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-arguments-refused

  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-resolve-target
  const resolved = await resolveInitTarget(parsed.target, deps);
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-resolve-target
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-target-refused
  if (!resolved.ok) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-target-refused
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-refused
    return { ok: false, reason: 'target', message: resolved.message };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-refused
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-target-refused
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-target-refused
  const { projectDir } = resolved;

  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-read-manifest
  const manifest = await readBundledManifest(deps.bundledDir, deps.fs, deps.validateManifest);
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-read-manifest
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-manifest-invalid
  if (!manifest.ok) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-manifest-invalid
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-failed
    return {
      ok: false,
      reason: 'manifest-invalid',
      message: `The bundled AI tooling manifest failed validation; nothing was written:\n${manifest.violations.map((v) => `  ${v}`).join('\n')}`,
    };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-failed
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-manifest-invalid
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-manifest-invalid

  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-read-record
  const read = await readInstallRecord(projectDir, deps.fs);
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-read-record
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-record-refused
  if (!read.ok) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-record-refused
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-refused
    return { ok: false, reason: 'record', message: read.message };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-refused
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-record-refused
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-record-refused
  // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-validated
  const earlier = read.record;
  // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-req-validated

  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-plan
  const plan = await planBaseFiles({ files: manifest.files, record: earlier, projectDir, fs: deps.fs });
  const toolResult = await planToolFiles({
    tools: parsed.tools,
    files: manifest.files,
    record: earlier,
    projectDir,
    fs: deps.fs,
    readProvenanceRecords: deps.readProvenanceRecords,
  });
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-plan
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-plan-refused
  if (!toolResult.ok) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-plan-refused
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-validated-refused
    return { ok: false, reason: toolResult.reason === 'content-invalid' ? 'content-invalid' : 'plan-refused', message: toolResult.message };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-validated-refused
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-plan-refused
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-plan-refused
  const toolPlan = toolResult.plan;
  const outside = await refusalForTargetOutside(projectDir, plan, toolPlan, deps);
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-target-outside
  if (outside !== undefined) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-target-outside
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-validated-refused
    return { ok: false, reason: 'plan-refused', message: outside };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-validated-refused
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-target-outside
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-target-outside
  // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-validated-planned
  // every write and removal is planned and the markers of every target file are valid.
  // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-validated-planned

  try {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-apply
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-planned-writing
    await applyBasePlan(plan, projectDir, deps.fs);
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-planned-writing
    await applyToolPlan(toolPlan, projectDir, deps.fs);
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-apply

    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-write-record
    const record = buildInstallRecord({
      earlier,
      baseFiles: plan.entries,
      toolFiles: toolPlan.entries,
      toolBlocks: toolPlan.blocks,
      selectedTools: toolPlan.generatedTools,
      rewrittenOwners: toolPlan.rewrittenOwners,
      version: deps.version,
    });
    await writeInstallRecord(projectDir, record, deps.fs);
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-writing-recorded
    // all base files, pointers, blocks and removals are done and the record has been written last.
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-writing-recorded
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-write-record
  } catch (error) {
    // @cpt-begin:cpt-frontx-state-ai-content-install-run:p1:inst-st-writing-failed
    return {
      ok: false,
      reason: 'write-failed',
      message:
        `A planned write failed: ${error instanceof Error ? error.message : String(error)}. ` +
        'The install record was not rewritten; run frontx init again once the cause is fixed.',
    };
    // @cpt-end:cpt-frontx-state-ai-content-install-run:p1:inst-st-writing-failed
  }

  let hint: string | undefined;
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-claude-rules
  if (toolPlan.generatedTools.includes('claude') && toolPlan.blocks.length > 0) {
    // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-hint-claude-rules
    hint = await claudeRulesHint(projectDir, deps.fs);
    // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-hint-claude-rules
  }
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-if-claude-rules

  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-report
  const message = formatReport(projectDir, plan, toolPlan, earlier, deps.version, hint);
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-report
  // @cpt-begin:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-done
  return { ok: true, message };
  // @cpt-end:cpt-frontx-flow-ai-content-install-init:p1:inst-init-return-done
}
