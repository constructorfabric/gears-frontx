// @cpt-dod:cpt-frontx-dod-ai-content-install-refresh:p1
import path from 'node:path';

import { sha256Hex } from './install-record';
import { BASE_DIR, INSTALL_RECORD_PATH } from './types';
import type { AiContentFs, BundleFile, InstallRecord, RecordFile } from './types';

export interface BaseWrite {
  /** Relative to the project directory, POSIX separators. */
  path: string;
  bytes: Uint8Array;
}

export interface BasePlan {
  writes: BaseWrite[];
  /** Recorded base files the new content does not have, relative to the project directory. */
  removals: string[];
  /** The record entries of the base files after the run, the record's own entry excluded. */
  entries: RecordFile[];
  report: {
    created: string[];
    updated: string[];
    unchanged: string[];
    /** User-editable files still declared whose content differs from what the CLI wrote. */
    leftAlone: string[];
    /** Recorded user-editable files the new content no longer declares, kept because they differ. */
    keptEdited: string[];
  };
}

export interface PlanBaseFilesInput {
  files: BundleFile[];
  record: InstallRecord | undefined;
  projectDir: string;
  fs: AiContentFs;
}

function absolute(projectDir: string, relativePath: string): string {
  return path.join(projectDir, ...relativePath.split('/'));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** Plans every write, removal and report for the base files; touches nothing on disk. */
// @cpt-algo:cpt-frontx-algo-ai-content-install-plan-base-files:p1
export async function planBaseFiles(input: PlanBaseFilesInput): Promise<BasePlan> {
  const { files, record, projectDir, fs } = input;
  const recordedHash = new Map((record?.files ?? []).filter((f) => f.hash !== undefined).map((f) => [f.path, f.hash]));
  const plan: BasePlan = {
    writes: [],
    removals: [],
    entries: [],
    report: { created: [], updated: [], unchanged: [], leftAlone: [], keptEdited: [] },
  };
  const produced = new Set<string>([INSTALL_RECORD_PATH]);

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-foreach-file
  for (const file of files) {
    const target = `${BASE_DIR}/${file.path}`;
    produced.add(target);
    const onDisk = await fs.readBytes(absolute(projectDir, target));
    const newHash = file.userEditable ? sha256Hex(file.bytes) : undefined;
    const entry = (hash: string | undefined): RecordFile =>
      hash === undefined ? { path: target, owner: 'base' } : { path: target, owner: 'base', hash };

    // The user-editable file the CLI owns again: absent, already holding the bundled bytes, or unedited since the CLI wrote it.
    const recorded = recordedHash.get(target);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-own
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-user-absent
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-user-unedited
    const writable =
      !file.userEditable ||
      onDisk === undefined ||
      sameBytes(onDisk, file.bytes) ||
      (recorded !== undefined && sha256Hex(onDisk) === recorded);
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-user-unedited
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-user-absent
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-own
    if (writable) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-write-own
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-write-user-new
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-write-user-update
      // The bytes on disk already equal the bytes to write: nothing to rewrite.
      if (onDisk !== undefined && sameBytes(onDisk, file.bytes)) {
        plan.report.unchanged.push(target);
      } else {
        plan.writes.push({ path: target, bytes: file.bytes });
        (onDisk === undefined ? plan.report.created : plan.report.updated).push(target);
      }
      plan.entries.push(entry(newHash));
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-write-user-update
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-write-user-new
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-write-own
    } else {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-else-user-edited
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-leave-user-edited
      plan.report.leftAlone.push(target);
      // Listed either way: with the digest the record holds, else with the digest of the bundled bytes, which the file on disk does not match.
      plan.entries.push(entry(recorded ?? newHash));
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-leave-user-edited
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-else-user-edited
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-foreach-file

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-foreach-stale
  for (const recorded of record?.files ?? []) {
    if (recorded.owner !== 'base' || produced.has(recorded.path)) continue;
    const onDisk = await fs.readBytes(absolute(projectDir, recorded.path));
    if (onDisk === undefined) continue;
    // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-stale-edited
    if (recorded.hash !== undefined && sha256Hex(onDisk) !== recorded.hash) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-leave-stale-edited
      plan.report.keptEdited.push(recorded.path);
      plan.entries.push({ path: recorded.path, owner: 'base', hash: recorded.hash });
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-leave-stale-edited
    } else {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-remove-stale
      plan.removals.push(recorded.path);
      // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-remove-stale
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-if-stale-edited
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-foreach-stale

  // @cpt-begin:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-return
  return plan;
  // @cpt-end:cpt-frontx-algo-ai-content-install-plan-base-files:p1:inst-pb-return
}

/**
 * Performs the base writes and removals, then removes each directory a
 * removal left empty, never the base directory itself or anything above it.
 */
export async function applyBasePlan(plan: BasePlan, projectDir: string, fs: AiContentFs): Promise<void> {
  for (const write of plan.writes) {
    await fs.writeBytes(absolute(projectDir, write.path), write.bytes);
  }
  for (const removal of plan.removals) {
    await fs.removeFile(absolute(projectDir, removal));
    let dir = path.posix.dirname(removal);
    while (dir.startsWith(`${BASE_DIR}/`) && (await fs.removeDirIfEmpty(absolute(projectDir, dir)))) {
      dir = path.posix.dirname(dir);
    }
  }
}
