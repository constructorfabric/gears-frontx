// @cpt-dod:cpt-frontx-dod-ai-content-install-bundle-list:p1
// The AI content installer's entry point for other components: rewrites the
// bundle list in the root rules blocks the install record lists. It reads the
// install record and the provenance records and writes no record. Seed, add,
// upgrade and rollback call it after the provenance records are written and
// when the set of applied templates with a bundle changed. It has no
// dependency on `commands/`.
import path from 'node:path';

import { composeBlockText, deriveBundleList } from './bundle-list';
import { readInstallRecord } from './install-record';
import { applyMarkedBlock, findMarkerProblem, hasBlock } from './marked-block';
import type { AiContentFs, ProvenanceReader } from './types';

export interface RewriteBundleListPorts {
  fs: AiContentFs;
  readProvenanceRecords: ProvenanceReader;
}

export interface RewriteBundleListResult {
  /** The root rules files whose text between the markers was rewritten, in the record's order. */
  rewritten: string[];
  /** One message for each failure that left a file (or every file) unchanged; never fails the caller. */
  warnings: string[];
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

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
  const read = await readInstallRecord(projectDir, fs);
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-read-record
  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-record-refused
  if (!read.ok) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-record-refused
    return { rewritten: [], warnings: [read.message] };
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-return-record-refused
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-record-refused
  // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-no-block
  if (read.record === undefined || read.record.blocks.length === 0) {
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
  for (const block of read.record.blocks) {
    const absolute = path.join(projectDir, ...block.path.split('/'));
    const bytes = await fs.readBytes(absolute);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-file-missing
    if (bytes === undefined) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-file-missing
      result.warnings.push(`${absolute} does not exist, so the bundle list in its ${block.owner} block was not written.`);
      // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-file-missing
      continue;
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-file-missing
    const current = decode(bytes);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-if-markers-unusable
    const problem = findMarkerProblem(current);
    if (problem !== undefined || !hasBlock(current, block.owner)) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-rewrite-bundle-list:p1:inst-rb-warn-markers-unusable
      result.warnings.push(
        problem === undefined
          ? `${absolute} holds no frontx:ai-content:${block.owner} block, so the bundle list was not written; run frontx init to restore it.`
          : `${absolute} line ${problem.line}: ${problem.kind} for the frontx:ai-content:${problem.owner} block, so the bundle list was not written; fix the marker, then run frontx init.`,
      );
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
        `${absolute} could not be written (${error instanceof Error ? error.message : String(error)}), so its bundle list was left as it was.`,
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
