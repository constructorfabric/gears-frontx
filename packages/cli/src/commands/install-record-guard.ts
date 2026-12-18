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
import { ROOT_RULES_FILE_OWNERS } from '../ai-content/install-surface';
import { applyMarkedBlock, beginMarker, endMarker, findMarkerProblem, readBlock, removeBlockText } from '../ai-content/marked-block';
import type { ReadRecordResult } from '../ai-content/install-record';
import type { CompositionEntry } from '../composition/types';
import type { ReadProjectFileFn, StagedAssembly, WriteFileFn } from '../scaffold/types';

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
  /** The text of a file in the project, `null` when it does not exist. */
  readProjectFile: ReadProjectFileFn;
}

/** The paths the record lists: the files `init` wrote and the files holding a block it wrote. */
export interface RecordedPaths {
  files: ReadonlySet<string>;
  blocks: ReadonlySet<string>;
  /** The owner of the block the record lists for each file holding one. */
  blockOwners: ReadonlyMap<string, string>;
}

export const NOTHING_RECORDED: RecordedPaths = { files: new Set(), blocks: new Set(), blockOwners: new Map() };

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
    blockOwners: new Map(read.record.blocks.map((block) => [block.path, block.owner])),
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

/** A root rules file a template declares whose recorded block is re-applied after the template's content is written. */
export interface CarriedBlock {
  path: string;
  owner: string;
  /** The text between the block's markers, without the line break before the end marker. */
  blockText: string;
}

/**
 * The outcome of reading what the templates declare against the record:
 * `declared` is a recorded path no exception covers, `outside-block-text` a
 * root rules file `init` created that a person added text to, `template-marker`
 * a template whose own content for a carried file holds a marker of the block.
 */
export type RecordedPathsVerdict =
  | { ok: true; carried: CarriedBlock[] }
  | { ok: false; kind: 'declared' | 'outside-block-text' | 'template-marker'; path: string; template: string };

// The text between a block's markers as `applyMarkedBlock` takes it: the inner
// text read from the file ends with the line break before the end marker.
function blockTextOf(text: string, owner: string): string | undefined {
  const inner = readBlock(text, owner);
  if (inner === undefined) return undefined;
  return inner.endsWith('\r\n') ? inner.slice(0, -2) : inner.endsWith('\n') ? inner.slice(0, -1) : inner;
}

/**
 * Reads the declared ground of every template in the set against the record.
 * A recorded path is refused, except a root rules file of a tool owner that the
 * record lists a block for and that holds nothing but that block and
 * whitespace: such a file is carried, its block re-applied after the template's
 * content is written. A file `init` created that holds other text is refused as
 * holding text outside the block; any other recorded path is `declared`.
 */
export async function checkDeclaredRecordedPaths(
  templates: Iterable<CompositionEntry>,
  recorded: RecordedPaths,
  targetDir: string,
  readProjectFile: ReadProjectFileFn | undefined,
): Promise<RecordedPathsVerdict> {
  const recordedPaths = [...new Set([...recorded.files, ...recorded.blocks])];
  const carried: CarriedBlock[] = [];
  if (recordedPaths.length === 0) return { ok: true, carried };
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-template
  for (const template of templates) {
    const { sharedFiles, exclusiveSubtrees } = template.ownershipBoundaries;
    for (const recordedPath of recordedPaths) {
      // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-declares-recorded
      const declared =
        sharedFiles.some((entry) => withoutTrailingSlash(entry.path) === recordedPath) ||
        exclusiveSubtrees.some((subtree) => pathWithinSubtree(recordedPath, subtree));
      if (!declared) continue;
      const refusal = (kind: 'declared' | 'outside-block-text'): RecordedPathsVerdict => ({
        ok: false,
        kind,
        path: recordedPath,
        template: template.identity,
      });
      const owner = ROOT_RULES_FILE_OWNERS.get(recordedPath);
      if (owner === undefined || recorded.blockOwners.get(recordedPath) !== owner || readProjectFile === undefined) {
        // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-declares-recorded
        return refusal('declared');
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-declares-recorded
      }
      // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-block-only
      const text = await readProjectFile(`${targetDir}/${recordedPath}`);
      const blockText = text === null || findMarkerProblem(text) !== undefined ? undefined : blockTextOf(text, owner);
      if (text === null || blockText === undefined) return refusal('declared');
      const outside = removeBlockText(text, owner).replace(beginMarker(owner), '').replace(endMarker(owner), '');
      if (outside.trim() === '') {
        // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-carry-block
        if (!carried.some((block) => block.path === recordedPath)) carried.push({ path: recordedPath, owner, blockText });
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-carry-block
        continue;
      }
      // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-block-only
      // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-outside-text
      if (recorded.files.has(recordedPath)) {
        // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-outside-text
        return refusal('outside-block-text');
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-outside-text
      }
      // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-outside-text
      return refusal('declared');
      // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-declares-recorded
    }
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-foreach-template
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return
  return { ok: true, carried };
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return
}

/**
 * Refuses a staged assembly in which a template's own content for a carried
 * file already holds the begin or end marker of the block to re-apply: the
 * file would hold two blocks of one owner, so it is malformed for this purpose.
 */
export function findTemplateMarker(assembly: StagedAssembly, carried: readonly CarriedBlock[]): RecordedPathsVerdict {
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-template-marker
  for (const contribution of assembly.contributions) {
    for (const file of contribution.files) {
      const block = carried.find((entry) => entry.path === file.path);
      if (block !== undefined && (file.content.includes(beginMarker(block.owner)) || file.content.includes(endMarker(block.owner)))) {
        // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-template-marker
        return { ok: false, kind: 'template-marker', path: block.path, template: contribution.templateName };
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-return-template-marker
      }
    }
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-if-template-marker
  return { ok: true, carried: [...carried] };
}

/**
 * A write function that, for a carried file, writes the template's content and
 * the recorded block in one write: the block is placed as `applyMarkedBlock`
 * places a block in an existing file that has none.
 */
export function withCarriedBlocks(writeFileFn: WriteFileFn, targetDir: string, carried: readonly CarriedBlock[]): WriteFileFn {
  if (carried.length === 0) return writeFileFn;
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-write-then-reapply
  return (destPath, content) => {
    const block = carried.find((entry) => destPath === `${targetDir}/${entry.path}`);
    return writeFileFn(destPath, block === undefined ? content : applyMarkedBlock(content, block.owner, block.blockText).content);
  };
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-install-record-guard:p1:inst-ir-write-then-reapply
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
  if (verdict.kind === 'outside-block-text') {
    return (
      `Apply refused — template "${verdict.template}" declares "${verdict.path}" in "${targetDir}", and that file holds ` +
      `text outside the block frontx init wrote, so no files were written. ${verb} would replace the file and lose that text. ` +
      'Move your text out of the file, or use a template that does not declare it.'
    );
  }
  if (verdict.kind === 'template-marker') {
    return (
      `Apply refused — template "${verdict.template}" ships "${verdict.path}" with a frontx marker line of the block ` +
      `frontx init recorded in "${targetDir}", so the block cannot be re-applied and no files were written. ` +
      'Remove the marker lines from the template\'s file, or use a template that does not carry them.'
    );
  }
  return (
    `Apply refused — template "${verdict.template}" declares "${verdict.path}", a path the install record in ` +
    `"${targetDir}" lists as written by frontx init, so no files were written. ${verb} would write over it. ` +
    'Use a template that does not declare ground frontx init owns.'
  );
}
