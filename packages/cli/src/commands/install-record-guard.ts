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
import { hasBundle } from '../ai-content/bundle-list';
import type { ReadRecordResult } from '../ai-content/install-record';
import type { CompositionEntry } from '../composition/types';
import type { RewriteBundleListResult } from '../ai-content/rewrite-bundle-list';
import type { StagedAssembly } from '../scaffold/types';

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
  /**
   * The AI content installer's bundle-list rewrite for a project. Absent, no
   * rewrite is attempted after an apply.
   */
  rewriteBundleList?(projectDir: string): Promise<RewriteBundleListResult>;
}

/** The paths the record lists: the files `init` wrote and the files holding a block it wrote. */
export interface RecordedPaths {
  files: ReadonlySet<string>;
  blocks: ReadonlySet<string>;
}

export const NOTHING_RECORDED: RecordedPaths = { files: new Set(), blocks: new Set() };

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

/** The outcome of reading what the templates declare against the record: the first recorded path a template declares. */
export type RecordedPathsVerdict = { ok: true } | { ok: false; path: string; template: string };

/**
 * Reads the declared ground of every template in the set against the record.
 * A template that declares any path the record lists, as a shared-file path
 * equal to it or as an exclusive subtree containing it, is refused with that
 * path named; there is no exception.
 */
export function checkDeclaredRecordedPaths(templates: Iterable<CompositionEntry>, recorded: RecordedPaths): RecordedPathsVerdict {
  const recordedPaths = [...new Set([...recorded.files, ...recorded.blocks])];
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
        return { ok: false, path: recordedPath, template: template.identity };
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-declares-recorded
      }
      // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-declares-recorded
    }
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-template
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return
  return { ok: true };
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return
}

/**
 * The refusal text for a verdict, naming what was refused, why and what to do.
 * `verb` is the gerund of the command: `Seeding` or `Adding`.
 */
export function describeRecordedPathRefusal(
  verdict: Extract<RecordedPathsVerdict, { ok: false }>,
  targetDir: string,
  verb: 'Seeding' | 'Adding',
): string {
  return (
    `Apply refused — template "${verdict.template}" declares "${verdict.path}", a path the install record in ` +
    `"${targetDir}" lists as written by frontx init, so no files were written. ${verb} would write over it. ` +
    'Use a template that does not declare ground frontx init owns.'
  );
}

/**
 * Invokes the installer's bundle-list rewrite when a newly applied template has
 * a bundle, and returns the warnings it reports (empty when it was not invoked
 * or had none). Seed and add only add applied templates, so the set of applied
 * templates with a bundle changed exactly when a newly applied one has a
 * bundle, decided from the boundaries its provenance record carries.
 */
export async function rewriteBundleListForApply(
  targetDir: string,
  assembly: StagedAssembly,
  port: InstallRecordPort | undefined,
): Promise<string[]> {
  if (port?.rewriteBundleList === undefined) return [];
  const changed = assembly.contributions.some((contribution) =>
    hasBundle(contribution.templateName, contribution.ownershipBoundaries.exclusiveSubtrees),
  );
  if (!changed) return [];
  try {
    return (await port.rewriteBundleList(targetDir)).warnings;
  } catch (error) {
    // The apply is complete; a rewrite that fails outright is reported, never raised.
    return [`The bundle list was not rewritten: ${error instanceof Error ? error.message : String(error)}`];
  }
}
