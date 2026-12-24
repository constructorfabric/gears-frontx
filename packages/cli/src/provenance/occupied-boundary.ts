// @cpt-algo:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1
import type { OwnershipBoundary, SharedFileEntry } from '../manifest/types';
import { LEGACY_WHOLE_REPOSITORY_BOUNDARY } from './types';

export type OccupiedBoundaryRead =
  | { kind: 'recorded'; boundary: OwnershipBoundary }
  | { kind: 'not-recorded' }
  | { kind: 'invalid'; message: string };

const FIELD = 'occupiedOwnershipBoundary';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isSharedFileEntry(value: unknown): value is SharedFileEntry {
  return (
    isObject(value) &&
    typeof value.path === 'string' &&
    typeof value.mergeStrategy === 'string' &&
    isStringArray(value.ownedRegions)
  );
}

function isBoundary(value: unknown): value is OwnershipBoundary {
  return (
    isObject(value) &&
    isStringArray(value.exclusiveSubtrees) &&
    Array.isArray(value.sharedFiles) &&
    value.sharedFiles.every(isSharedFileEntry)
  );
}

/**
 * Reads a provenance record's occupied ownership boundary: the recorded
 * boundary, "not recorded" (absent field or the legacy whole-repository
 * value `.`), or invalid (anything else that is not a boundary).
 */
export function readOccupiedBoundary(record: { occupiedOwnershipBoundary?: unknown }): OccupiedBoundaryRead {
  const value = record.occupiedOwnershipBoundary;
  // @cpt-begin:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-if-recorded
  if (isBoundary(value)) {
    // @cpt-begin:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-return-recorded
    return { kind: 'recorded', boundary: value };
    // @cpt-end:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-return-recorded
  }
  // @cpt-end:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-if-recorded
  // @cpt-begin:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-if-not-recorded
  if (value === undefined || value === LEGACY_WHOLE_REPOSITORY_BOUNDARY) {
    // @cpt-begin:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-return-not-recorded
    return { kind: 'not-recorded' };
    // @cpt-end:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-return-not-recorded
  }
  // @cpt-end:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-if-not-recorded
  // @cpt-begin:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-return-invalid
  return {
    kind: 'invalid',
    message: `"${FIELD}" is neither an ownership boundary (exclusiveSubtrees and sharedFiles) nor the legacy value "."`,
  };
  // @cpt-end:cpt-frontx-algo-composed-provenance-occupied-boundary-read:p1:inst-ob-return-invalid
}
