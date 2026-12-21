// @cpt-dod:cpt-frontx-dod-ai-content-install-bundle-list:p1
// The bundle list of the root rules blocks: which applied templates have a
// `.frontx/ai/<template-identity>/` bundle, and the block text that lists them
// (`cpt-frontx-feature-ai-content-install`, section 1.7). Pure: the provenance
// records arrive through an injected reader and nothing is written.
import { isSafeRelativePath, pathWithinSubtree } from '../paths/relative-path';
import { PROVENANCE_RELATIVE_PATH } from '../provenance/contract';
import { readOccupiedBoundary } from '../provenance/occupied-boundary';
import type { ProvenanceRecord } from '../provenance/types';
import { BASE_DIR } from './types';
import type { ProvenanceReader } from './types';

/** The folder the bundles of applied templates live in, relative to the project directory. */
export const BUNDLE_ROOT = '.frontx/ai';

const LIST_HEADING = 'Applied templates keep their guidance for agents in these folders:';
const POINTER_LINE = `FrontX rules for this project: read \`${BASE_DIR}/AGENTS.md\` and follow it.`;

export type DeriveBundleListResult =
  | { ok: true; bundles: string[] }
  // The provenance file cannot be read as the provenance records; the message names it.
  | { ok: false; message: string };

const bundlePath = (templateIdentity: string): string => `${BUNDLE_ROOT}/${templateIdentity}/`;

const unreadable = (cause: string): DeriveBundleListResult => ({
  ok: false,
  message: `${PROVENANCE_RELATIVE_PATH} cannot be read as the provenance records: ${cause}`,
});

/** Whole-segment equality of two subtree spellings; a trailing slash does not matter. */
const sameSubtree = (a: string, b: string): boolean => pathWithinSubtree(a, b) && pathWithinSubtree(b, a);

/** Whether a template with these declared exclusive subtrees has a bundle: one of them is `.frontx/ai/<template-identity>/` by whole path segments. */
export function hasBundle(templateIdentity: string, exclusiveSubtrees: readonly string[]): boolean {
  // The identity becomes a line of a root rules file. One that is not a safe
  // relative path (a line break, a control character) names no bundle folder a
  // manifest can declare, and must never reach the block text.
  if (!isSafeRelativePath(templateIdentity)) return false;
  const target = bundlePath(templateIdentity);
  return exclusiveSubtrees.some((subtree) => sameSubtree(subtree, target));
}

/** Ascending order by code point (not by UTF-16 code unit). */
function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a, (char) => char.codePointAt(0) ?? 0);
  const right = Array.from(b, (char) => char.codePointAt(0) ?? 0);
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return left.length - right.length;
}

/**
 * The bundle list of records already in hand, for a caller that holds the
 * provenance in memory. Compare two results (before and after) to tell
 * whether the set of applied templates with a bundle changed.
 */
export function deriveBundleListFromRecords(records: readonly ProvenanceRecord[]): DeriveBundleListResult {
  const identities = new Set<string>();
  // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-foreach-record
  for (const record of records) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-unreadable
    const boundary = readOccupiedBoundary(record);
    if (boundary.kind === 'invalid') {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return-unreadable
      return unreadable(`the record of template "${record.templateIdentity}" is invalid: ${boundary.message}`);
      // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return-unreadable
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-unreadable
    // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-bundle
    if (boundary.kind === 'recorded' && hasBundle(record.templateIdentity, boundary.boundary.exclusiveSubtrees)) {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-add-bundle
      identities.add(record.templateIdentity);
      // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-add-bundle
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-bundle
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-foreach-record
  // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-order
  const bundles = [...identities].sort(compareCodePoints).map(bundlePath);
  // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-order
  return { ok: true, bundles };
}

/** Derives the bundle list of a project from its provenance records; writes nothing. */
// @cpt-algo:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1
export async function deriveBundleList(projectDir: string, readRecords: ProvenanceReader): Promise<DeriveBundleListResult> {
  // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-read
  let records: ProvenanceRecord[];
  try {
    records = await readRecords(projectDir);
  } catch (error) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-unreadable
    // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return-unreadable
    return unreadable(error instanceof Error ? error.message : String(error));
    // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return-unreadable
    // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-unreadable
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-read
  // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-absent
  if (records.length === 0) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return-empty
    return { ok: true, bundles: [] };
    // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return-empty
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-if-absent
  // @cpt-begin:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return
  return deriveBundleListFromRecords(records);
  // @cpt-end:cpt-frontx-algo-ai-content-install-derive-bundle-list:p1:inst-db-return
}

/**
 * The text between the markers of a root rules block: the pointer, then when
 * there are bundles an empty line, the list heading and one item per bundle.
 * Lines are joined with `\n` and no line break follows the last line;
 * `applyMarkedBlock` turns the line breaks into the file's own.
 */
export function composeBlockText(bundles: readonly string[]): string {
  const lines = [POINTER_LINE];
  if (bundles.length > 0) lines.push('', LIST_HEADING, ...bundles.map((bundle) => `- \`${bundle}\``));
  return lines.join('\n');
}
