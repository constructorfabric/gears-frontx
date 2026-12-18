// @cpt-algo:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1
// @cpt-dod:cpt-frontx-dod-cli-scaffolding-install-record-exemption:p1
// @cpt-dod:cpt-frontx-dod-ai-content-install-seed-add-exemption:p1
/**
 * The seed and add guards' reading of the install record `frontx init` leaves
 * (`cpt-frontx-algo-cli-scaffolding-install-record-guard`).
 *
 * The record is the only identification of the files `init` wrote: what is
 * non-content is exactly what it lists, never what a name or a folder looks
 * like. Everything here is a pure function over injected ports, so neither
 * command touches the filesystem itself.
 *
 * @packageDocumentation
 */
import { pathWithinSubtree } from '../paths/relative-path';
import type { ReadRecordResult } from '../ai-content/install-record';
import type { CompositionEntry } from '../composition/types';

/**
 * What one top-level entry of the target is: a directory with every file
 * beneath it (relative POSIX paths), or anything else — a file or a symlink,
 * which is never followed — reported as a leaf.
 */
export type EntryFiles = { kind: 'leaf' } | { kind: 'directory'; files: string[] };

export type ListEntryFilesFn = (absolutePath: string) => Promise<EntryFiles>;

/**
 * Injected so the guards touch no filesystem. The concrete implementation reads
 * the record with `readInstallRecord` (the record's own path guard) and lists
 * with `createFsListEntryFilesFn` (`adapters/fs-target-dir.ts`).
 */
export interface InstallRecordPort {
  readRecord(targetDir: string): Promise<ReadRecordResult>;
  listEntryFiles: ListEntryFilesFn;
}

/** The paths the record lists: the files `init` wrote and the files holding a block it wrote. */
export interface RecordedPaths {
  files: ReadonlySet<string>;
  blocks: ReadonlySet<string>;
}

const NOTHING_RECORDED: RecordedPaths = { files: new Set(), blocks: new Set() };

export type RecordedPathsResult = { ok: true; recorded: RecordedPaths } | { ok: false; message: string };

/**
 * Reads the record under its path guard. No record, or no port to read one,
 * means nothing is recorded; a record the guard refuses is a refusal carrying
 * the guard's own message, which names the offending path.
 */
export async function readRecordedPaths(
  targetDir: string,
  port: InstallRecordPort | undefined,
): Promise<RecordedPathsResult> {
  if (port === undefined) return { ok: true, recorded: NOTHING_RECORDED };
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-read
  const read = await port.readRecord(targetDir);
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-read
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-refused
  if (!read.ok) {
    // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-refused
    return { ok: false, message: read.message };
    // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-refused
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-refused
  if (read.record === undefined) return { ok: true, recorded: NOTHING_RECORDED };
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-non-content
  const recorded: RecordedPaths = {
    files: new Set(read.record.files.map((file) => file.path)),
    blocks: new Set(read.record.blocks.map((block) => block.path)),
  };
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-non-content
  return { ok: true, recorded };
}

/**
 * The top-level entries that are content: every entry whose name the record
 * does not account for, and every accounted entry that is not wholly listed.
 * A directory entry that holds unlisted files is named together with the first
 * of them, so the refusal says where the stray file is without listing the
 * recorded ones.
 *
 * @param entries - top-level entry names, the closed environment set already removed
 */
export async function findContentEntries(
  targetDir: string,
  entries: readonly string[],
  recorded: RecordedPaths,
  listEntryFiles: ListEntryFilesFn | undefined,
): Promise<string[]> {
  const content: string[] = [];
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-entry
  for (const name of entries) {
    const accounted = [...recorded.files].some((file) => file === name || file.startsWith(`${name}/`));
    if (!accounted || listEntryFiles === undefined) {
      content.push(name);
      continue;
    }
    // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-check-recursive
    const listing = await listEntryFiles(`${targetDir}/${name}`);
    if (listing.kind === 'leaf') {
      if (!recorded.files.has(name)) content.push(name);
      continue;
    }
    const unlisted = listing.files.filter((file) => !recorded.files.has(`${name}/${file}`));
    if (unlisted.length === 0) continue;
    const first = `${name}/${unlisted[0]}`;
    content.push(`${name}/ (holds ${unlisted.length === 1 ? 'unrecorded' : `${unlisted.length} unrecorded files, among them`} ${first})`);
    // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-check-recursive
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-entry
  return content;
}

function withoutTrailingSlash(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}

/** A recorded path a template in the set declares, and the template that declares it. */
export interface DeclaredRecordedPath {
  path: string;
  template: string;
}

/**
 * The first recorded path (a listed file or a file holding a recorded block)
 * that a template declares: as a shared-file path equal to it, or as an
 * exclusive subtree containing it, compared by whole path segments.
 */
export function findDeclaredRecordedPath(
  templates: Iterable<CompositionEntry>,
  recorded: RecordedPaths,
): DeclaredRecordedPath | undefined {
  const recordedPaths = [...recorded.files, ...recorded.blocks];
  if (recordedPaths.length === 0) return undefined;
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-template
  for (const template of templates) {
    const { sharedFiles, exclusiveSubtrees } = template.ownershipBoundaries;
    for (const recordedPath of recordedPaths) {
      // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-declares-recorded
      const declared =
        sharedFiles.some((entry) => withoutTrailingSlash(entry.path) === recordedPath) ||
        exclusiveSubtrees.some((subtree) => pathWithinSubtree(recordedPath, subtree));
      if (declared) {
        // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-declares-recorded
        return { path: recordedPath, template: template.identity };
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-declares-recorded
      }
      // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-declares-recorded
    }
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-template
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return
  return undefined;
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return
}
