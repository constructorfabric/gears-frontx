// @cpt-dod:cpt-frontx-dod-ai-content-install-record-path-guard:p1
// The install record: the only identification of the files `frontx init` wrote.
import { createHash } from 'node:crypto';
import path from 'node:path';

import { resolvedOutside } from './containment';
import { INSTALL_SURFACE, RECORDED_ROOT_FILES } from './install-surface';
import { BASE_DIR, INSTALL_RECORD_PATH, INSTALL_RECORD_VERSION } from './types';
import type { AiContentFs, InstallRecord, RecordBlock, RecordFile } from './types';

/** SHA-256 of the bytes, lowercase hexadecimal. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export type ReadRecordResult =
  | { ok: true; record: InstallRecord | undefined }
  | { ok: false; message: string };

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isRecordFile(value: unknown): value is RecordFile {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return isString(v.path) && isString(v.owner) && (v.hash === undefined || isString(v.hash));
}

function isRecordBlock(value: unknown): value is RecordBlock {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return isString(v.path) && isString(v.owner) && isString(v.begin) && isString(v.end);
}

function isInstallRecord(value: unknown): value is InstallRecord {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isString(v.recordVersion) &&
    isString(v.installedVersion) &&
    Array.isArray(v.tools) &&
    v.tools.every(isString) &&
    Array.isArray(v.files) &&
    v.files.every(isRecordFile) &&
    Array.isArray(v.blocks) &&
    v.blocks.every(isRecordBlock)
  );
}

/** Why a recorded path is unsafe on its face, or `undefined` when its form is acceptable. */
function unsafeForm(recordedPath: string): string | undefined {
  if (recordedPath === '' || recordedPath.includes('\0')) return 'is empty or holds a NUL character';
  if (path.posix.isAbsolute(recordedPath) || path.win32.isAbsolute(recordedPath)) return 'is not relative';
  if (recordedPath.split(/[\\/]/).includes('..')) return 'holds a ".." segment';
  if (path.posix.normalize(recordedPath) !== recordedPath) return 'is not in normalised form';
  return undefined;
}

/**
 * The skills folder of each tool owner the install surface table names, and the
 * root file a record may list for that owner: `AGENTS.md` for `agents`, which
 * every run writes its block into, and `CLAUDE.md` for `claude`, which a run
 * only removes a recorded block from.
 */
function toolOwnerLocations(): Map<string, { folder: string | undefined; rootFile: string | undefined }> {
  const owners = new Map<string, { folder: string | undefined; rootFile: string | undefined }>();
  for (const entry of Object.values(INSTALL_SURFACE)) {
    owners.set(entry.owner, { folder: entry.folder, rootFile: undefined });
  }
  for (const [owner, rootFile] of RECORDED_ROOT_FILES) {
    const known = owners.get(owner);
    if (known !== undefined) known.rootFile = rootFile;
  }
  return owners;
}

/** Whether the path is `<folder>/frontx-<name>/SKILL.md` exactly. */
function isPointerPath(folder: string, recordedPath: string): boolean {
  const prefix = `${folder}/frontx-`;
  const suffix = '/SKILL.md';
  if (!recordedPath.startsWith(prefix) || !recordedPath.endsWith(suffix)) return false;
  const name = recordedPath.slice(prefix.length, recordedPath.length - suffix.length);
  return name !== '' && !name.includes('/');
}

/**
 * The first path of the record that fails the guard, with the reason, or
 * `undefined` when every path passes. Resolution follows symlinks, so a path
 * that reaches outside the project through one is refused too.
 */
async function firstUnsafePath(
  record: InstallRecord,
  projectDir: string,
  fs: AiContentFs,
): Promise<{ path: string; reason: string } | undefined> {
  const realProject = await fs.resolveReal(projectDir);
  const entries: { path: string; owner: string; kind: 'file' | 'block' }[] = [
    ...record.files.map((f) => ({ ...f, kind: 'file' as const })),
    ...record.blocks.map((b) => ({ ...b, kind: 'block' as const })),
  ];
  const locations = toolOwnerLocations();
  for (const entry of entries) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-path-unsafe
    const form = unsafeForm(entry.path);
    if (form !== undefined) return { path: entry.path, reason: form };
    if ((await resolvedOutside(projectDir, realProject, entry.path, fs)) !== undefined) {
      return { path: entry.path, reason: 'resolves outside the project directory' };
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-path-unsafe
    // The CLI removes a base-owned file by this path, and writes only under the base directory.
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-base-outside
    if (entry.owner === 'base' && !entry.path.startsWith(`${BASE_DIR}/`)) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-base-refused
      return { path: entry.path, reason: `is owned by the base content but lies outside ${BASE_DIR}/` };
      // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-base-refused
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-base-outside
    const location = locations.get(entry.owner);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-owner-unknown
    if (entry.kind === 'file' && entry.owner !== 'base' && location === undefined) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-owner-refused
      return { path: entry.path, reason: `is listed with the owner "${entry.owner}", which names no files the CLI writes` };
      // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-owner-refused
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-owner-unknown
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-tool-foreign
    if (entry.kind === 'file' && location !== undefined) {
      const own =
        (location.folder !== undefined && isPointerPath(location.folder, entry.path)) || entry.path === location.rootFile;
      if (!own) {
        // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-tool-refused
        return { path: entry.path, reason: `is owned by "${entry.owner}" but is not one of the files that owner writes` };
        // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-tool-refused
      }
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-tool-foreign
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-block-foreign
    if (entry.kind === 'block' && (location === undefined || entry.path !== location.rootFile)) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-block-refused
      return { path: entry.path, reason: `is a block owned by "${entry.owner}" but is not that owner's root rules file` };
      // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-block-refused
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-block-foreign
  }
  return undefined;
}

/**
 * Reads `.frontx/base/install-record.json` and guards every path in it before
 * the caller deletes or writes anything.
 */
// @cpt-algo:cpt-frontx-algo-ai-content-install-read-record:p1
export async function readInstallRecord(projectDir: string, fs: AiContentFs): Promise<ReadRecordResult> {
  const recordAbsolute = path.join(projectDir, ...INSTALL_RECORD_PATH.split('/'));
  const unreadable = (why: string): ReadRecordResult => ({
    ok: false,
    message:
      `The install record ${recordAbsolute} cannot be read (${why}). Nothing was deleted or written. ` +
      'Repair or delete the record, then run frontx init again.',
  });

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-absent
  const bytes = await fs.readBytes(recordAbsolute);
  if (bytes === undefined) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-none
    return { ok: true, record: undefined };
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-none
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-absent

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-parse
  let parsed: unknown;
  let parseFailure: string | undefined;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    parseFailure = error instanceof Error ? error.message : String(error);
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-parse

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-unreadable
  if (parseFailure !== undefined) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-unreadable
    return unreadable(`not valid JSON: ${parseFailure}`);
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-unreadable
  }
  if (!isInstallRecord(parsed)) {
    return unreadable('it lacks a field of the record schema');
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-if-unreadable

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-foreach-path
  const unsafe = await firstUnsafePath(parsed, projectDir, fs);
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-foreach-path
  if (unsafe !== undefined) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-path-refused
    return {
      ok: false,
      message:
        `The install record ${recordAbsolute} lists the path "${unsafe.path}", which ${unsafe.reason}. ` +
        'Nothing was deleted or written. Repair or delete the record, then run frontx init again.',
    };
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return-path-refused
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return
  return { ok: true, record: parsed };
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-record:p1:inst-rr-return
}

export interface BuildRecordInput {
  /** The record read at the start of the run, or none. */
  earlier: InstallRecord | undefined;
  /** The base entries produced by this run, the record's own entry excluded. */
  baseFiles: RecordFile[];
  /** The selected tools' pointer entries, and `AGENTS.md` when `frontx init` created it, produced by this run. */
  toolFiles: RecordFile[];
  /** The blocks of this run; no earlier block is kept, since every run plans the block whatever the selection. */
  toolBlocks: RecordBlock[];
  selectedTools: readonly string[];
  /** The owners whose earlier pointer entries this run replaces; defaults to the selected tools. */
  rewrittenOwners?: readonly string[];
  version: string;
}

/** Builds the record this run leaves behind, merged with the tools this run did not select. */
// @cpt-algo:cpt-frontx-algo-ai-content-install-write-record:p1
export function buildInstallRecord(input: BuildRecordInput): InstallRecord {
  const { earlier, selectedTools } = input;
  const rewritten = input.rewrittenOwners ?? selectedTools;
  const rootFiles = new Set(RECORDED_ROOT_FILES.values());

  // @cpt-begin:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-build
  const files: RecordFile[] = [
    ...input.baseFiles,
    { path: INSTALL_RECORD_PATH, owner: 'base' },
    ...input.toolFiles,
  ];
  const blocks: RecordBlock[] = [...input.toolBlocks];
  // @cpt-end:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-build

  // @cpt-begin:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-merge
  // Root file entries and blocks belong to every run, so only other owners' pointer entries are kept.
  files.push(...(earlier?.files ?? []).filter((f) => f.owner !== 'base' && !rewritten.includes(f.owner) && !rootFiles.has(f.path)));
  // @cpt-end:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-merge

  // @cpt-begin:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-version
  const tools = [...new Set([...(earlier?.tools ?? []), ...selectedTools])];
  const record: InstallRecord = {
    recordVersion: INSTALL_RECORD_VERSION,
    installedVersion: input.version,
    tools,
    files,
    blocks,
  };
  // @cpt-end:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-version
  // @cpt-begin:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-return
  return record;
  // @cpt-end:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-return
}

/** The record's file text: stable key order, so an unchanged install writes identical bytes. */
export function serializeInstallRecord(record: InstallRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/**
 * Writes the record. The caller invokes this as the last write of a run, so a
 * run that failed earlier leaves the earlier record, which still describes
 * what is on disk, in place.
 */
export async function writeInstallRecord(projectDir: string, record: InstallRecord, fs: AiContentFs): Promise<void> {
  // @cpt-begin:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-last
  const recordAbsolute = path.join(projectDir, ...INSTALL_RECORD_PATH.split('/'));
  await fs.writeBytes(recordAbsolute, new TextEncoder().encode(serializeInstallRecord(record)));
  // @cpt-end:cpt-frontx-algo-ai-content-install-write-record:p1:inst-wr-last
}
