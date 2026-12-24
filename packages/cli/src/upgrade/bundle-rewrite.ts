// The two steps the apply and the rollback share around the AI content
// installer's bundle-list rewrite: telling whether the set of applied
// templates with a bundle changed between two provenance record sets, and
// running the injected rewrite without letting it undo the outcome.
import { deriveBundleListFromRecords } from '../ai-content/bundle-list';
import type { ProvenanceRecord, RewriteBundleListFn } from './types';

/**
 * Whether the bundle list derived from `before` differs from the one derived
 * from `after`. A record set that cannot be derived (an invalid record) counts
 * as changed: the rewrite then reports its own warning about it.
 */
export function bundleSetChanged(before: readonly ProvenanceRecord[] | null, after: readonly ProvenanceRecord[] | null): boolean {
  if (before === null || after === null) return true;
  const derivedBefore = deriveBundleListFromRecords(before);
  const derivedAfter = deriveBundleListFromRecords(after);
  if (!derivedBefore.ok || !derivedAfter.ok) return true;
  return derivedBefore.bundles.join('\n') !== derivedAfter.bundles.join('\n');
}

/** Runs the rewrite and returns its warnings; a rewrite that throws becomes a warning. */
export async function runBundleRewrite(rewrite: RewriteBundleListFn, projectRoot: string): Promise<string[]> {
  try {
    return (await rewrite(projectRoot)).warnings;
  } catch (err) {
    return [`The bundle list was not rewritten: ${err instanceof Error ? err.message : String(err)}`];
  }
}
