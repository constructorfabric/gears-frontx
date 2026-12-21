// @cpt-dod:cpt-frontx-dod-composed-provenance-provenance-at-scaffold:p1

import type { OwnershipBoundary } from '../manifest/types';

// The whole-repository value a CLI that did not record boundaries wrote.
// Read as "boundary not recorded"; never written for a new record.
export const LEGACY_WHOLE_REPOSITORY_BOUNDARY = '.';

// @cpt-begin:cpt-frontx-dod-composed-provenance-provenance-at-scaffold:p1:inst-accept-provenance-inputs
/**
 * A record as stored in `.frontx/provenance.json`
 * (cpt-frontx-contract-project-provenance). The occupied ownership boundary
 * is the declared boundary in the shape the manifest declares it; a record
 * written by an earlier CLI holds the legacy whole-repository value `.` or no
 * field at all, and stays valid (read as "boundary not recorded").
 */
export interface ProvenanceRecord {
  templateIdentity: string;
  scaffoldedFromVersion: string;
  sourceSpec: string;
  occupiedOwnershipBoundary?: OwnershipBoundary | typeof LEGACY_WHOLE_REPOSITORY_BOUNDARY;
}

/**
 * A newly applied template as the provenance writer receives it: its declared
 * ownership boundary is required, so no caller can rely on a placeholder.
 */
export interface AppliedTemplate {
  templateIdentity: string;
  scaffoldedFromVersion: string;
  sourceSpec: string;
  occupiedOwnershipBoundary: OwnershipBoundary;
}
// @cpt-end:cpt-frontx-dod-composed-provenance-provenance-at-scaffold:p1:inst-accept-provenance-inputs

// Injected write function for provenance — same shape as WriteFileFn for symmetry
export type ProvenanceWriteFn = (path: string, content: string) => Promise<void>;
