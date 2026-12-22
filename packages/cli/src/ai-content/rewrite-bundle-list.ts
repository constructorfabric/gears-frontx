// @cpt-dod:cpt-frontx-dod-ai-content-install-bundle-list:p1
// The AI content installer's entry point for other components: rewrites the
// bundle list in the `agents` block the install record lists in the root
// `AGENTS.md`; a recorded `claude` block in `CLAUDE.md` is left for `frontx init`
// to remove, so `CLAUDE.md` is never written here. It reads the
// install record and the provenance records and writes no record. Seed, add,
// upgrade and rollback call it after the provenance records are written and
// when the set of applied templates with a bundle changed. It has no
// dependency on `commands/`.
import path from 'node:path';

import { composeBlockText, deriveBundleList } from './bundle-list';
import { readInstallRecord } from './install-record';
import { AGENTS_OWNER, ROOT_AGENTS_FILE } from './install-surface';
import { applyMarkedBlock, decodeBlockFile, findMarkerProblem, hasBlock } from './marked-block';
import type { MarkerProblem } from './marked-block';
import type { AiContentFs, ProvenanceReader } from './types';

export interface RewriteBundleListPorts {
  fs: AiContentFs;
  readProvenanceRecords: ProvenanceReader;
}

export interface RewriteBundleListResult {
  /** `AGENTS.md` when the text between its markers was rewritten. */
  rewritten: string[];
  /** One message for each failure that left a file (or every file) unchanged; never fails the caller. */
  warnings: string[];
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Why the markers of a block cannot be found in a file, as the warning that names the file. */
function markersUnusable(absolute: string, owner: string, cause: MarkerProblem | 'not-utf8' | undefined): string {
  if (cause === 'not-utf8') {
    // Text that is not valid UTF-8 cannot be searched for marker lines without changing its other bytes.
    return `${absolute} is not valid UTF-8, so its frontx:ai-content:${owner} block could not be found and the bundle list was not written.`;
  }
  if (cause === undefined) {
    return `${absolute} holds no frontx:ai-content:${owner} block, so the bundle list was not written; run frontx init to restore it.`;
  }
  return `${absolute} line ${cause.line}: ${cause.kind} for the frontx:ai-content:${cause.owner} block, so the bundle list was not written; fix the marker, then run frontx init.`;
}

/**
 * Rewrites only the text between the markers of each block the install record
 * lists. Never throws for the specified failures: each becomes a warning and
 * leaves its file unchanged. Writes no install record and no other file.
 */
// @cpt-algo:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1
export async function rewriteBundleList(projectDir: string, ports: RewriteBundleListPorts): Promise<RewriteBundleListResult> {
  const { fs } = ports;
  const result: RewriteBundleListResult = { rewritten: [], warnings: [] };

  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-read-record
  let read: Awaited<ReturnType<typeof readInstallRecord>>;
  try {
    read = await readInstallRecord(projectDir, fs);
  } catch (error) {
    // A record that cannot be read at all is refused like one its guard refuses.
    read = { ok: false, message: `The bundle list was not rewritten: the install record could not be read (${reasonOf(error)}).` };
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-read-record
  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-record-refused
  if (!read.ok) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-record-refused
    return { rewritten: [], warnings: [read.message] };
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-record-refused
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-record-refused
  const blocks = (read.record?.blocks ?? []).filter((b) => b.owner === AGENTS_OWNER && b.path === ROOT_AGENTS_FILE);
  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-no-block
  if (blocks.length === 0) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-no-block
    return result;
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-no-block
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-no-block

  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-derive
  const derived = await deriveBundleList(projectDir, ports.readProvenanceRecords);
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-derive
  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-provenance-unreadable
  if (!derived.ok) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-provenance-unreadable
    return { rewritten: [], warnings: [`The bundle list was not rewritten: ${derived.message}`] };
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-provenance-unreadable
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-provenance-unreadable
  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-compose
  const blockText = composeBlockText(derived.bundles);
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-compose

  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-foreach-block
  for (const block of blocks) {
    const absolute = path.join(projectDir, ...block.path.split('/'));
    let bytes: Uint8Array | undefined;
    try {
      bytes = await fs.readBytes(absolute);
    } catch (error) {
      // A file that exists and cannot be read (a directory, no permission) is left as it is.
      result.warnings.push(`${absolute} could not be read (${reasonOf(error)}), so the bundle list in its ${block.owner} block was not written.`);
      continue;
    }
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-file-missing
    if (bytes === undefined) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-file-missing
      result.warnings.push(`${absolute} does not exist, so the bundle list in its ${block.owner} block was not written.`);
      // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-file-missing
      continue;
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-file-missing
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-markers-unusable
    const current = decodeBlockFile(bytes);
    const problem = current === undefined ? undefined : findMarkerProblem(current);
    if (current === undefined || problem !== undefined || !hasBlock(current, block.owner)) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-markers-unusable
      result.warnings.push(markersUnusable(absolute, block.owner, current === undefined ? 'not-utf8' : problem));
      // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-markers-unusable
      continue;
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-markers-unusable
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-rewrite
    const rewritten = applyMarkedBlock(current, block.owner, blockText).content;
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-rewrite
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-unchanged
    if (rewritten === current) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-leave-unchanged
      continue;
      // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-leave-unchanged
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-unchanged
    try {
      await fs.writeBytes(absolute, encode(rewritten));
      result.rewritten.push(block.path);
    } catch (error) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-write-failed
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-write-failed
      result.warnings.push(
        `${absolute} could not be written (${reasonOf(error)}), so its bundle list was left as it was.`,
      );
      // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-write-failed
      // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-write-failed
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-foreach-block

  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return
  return result;
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return
}
