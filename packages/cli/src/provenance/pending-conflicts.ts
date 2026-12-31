// @cpt-algo:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1
import { isSafeRelativePath } from '../paths/relative-path';
import type { PendingConflict } from './types';

export type PendingConflictsRead =
  | { kind: 'recorded'; entries: PendingConflict[] }
  | { kind: 'none' }
  | { kind: 'invalid'; message: string };

const FIELD = 'pendingConflicts';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The path is checked here, not only where the upgrade uses it: the record is a
// file in the repository that anyone can edit, and an entry names a file the
// upgrade reads. A path that is absolute, uses a backslash or has an empty, "."
// or ".." segment makes the record invalid rather than reaching a read.
function isPendingConflict(value: unknown): value is PendingConflict {
  return (
    isObject(value) &&
    typeof value.path === 'string' &&
    isSafeRelativePath(value.path) &&
    (value.regionKey === undefined || (typeof value.regionKey === 'string' && value.regionKey.length > 0))
  );
}

/**
 * Reads a provenance record's pending conflicts: the conflicts the template's
 * last applied upgrade left unresolved, which the next upgrade offers again
 * (cpt-frontx-algo-upgrade-changeset-compute, inst-cmp-for-each-pending). A
 * record written before the field existed, or by an upgrade that left no
 * conflict, has none.
 */
export function readPendingConflicts(record: { pendingConflicts?: unknown }): PendingConflictsRead {
  const value = record.pendingConflicts;
  // @cpt-begin:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-if-absent
  if (value === undefined) {
    // @cpt-begin:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-return-none
    return { kind: 'none' };
    // @cpt-end:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-return-none
  }
  // @cpt-end:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-if-absent
  // @cpt-begin:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-if-recorded
  if (Array.isArray(value) && value.every(isPendingConflict)) {
    // @cpt-begin:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-return-recorded
    return { kind: 'recorded', entries: value };
    // @cpt-end:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-return-recorded
  }
  // @cpt-end:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-if-recorded
  // @cpt-begin:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-return-invalid
  return {
    kind: 'invalid',
    message:
      `"${FIELD}" is not a list of entries, each with a safe relative "path" and, for a region, a non-empty "regionKey"`,
  };
  // @cpt-end:cpt-frontx-algo-composed-provenance-pending-conflicts-read:p1:inst-pc-return-invalid
}
