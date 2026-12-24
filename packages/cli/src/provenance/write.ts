// @cpt-algo:cpt-frontx-algo-composed-provenance-provenance-write:p1
// @cpt-dod:cpt-frontx-dod-composed-provenance-provenance-at-scaffold:p1
import type { OwnershipBoundary } from '../manifest/types';
import { provenancePath } from './contract';
import type { AppliedTemplate, ProvenanceRecord, ProvenanceWriteFn } from './types';

export type WriteProvenanceResult =
  | { ok: true; location: string }
  | { ok: false; message: string };

// The declared boundary as applied, in the manifest's own shape and declared
// order, so the serialized file is byte-deterministic for the same inputs.
export function declaredBoundary(template: Pick<AppliedTemplate, 'occupiedOwnershipBoundary'>): OwnershipBoundary {
  const { exclusiveSubtrees, sharedFiles } = template.occupiedOwnershipBoundary;
  return {
    exclusiveSubtrees: [...exclusiveSubtrees],
    sharedFiles: sharedFiles.map(({ path, mergeStrategy, ownedRegions }) => ({
      path,
      mergeStrategy,
      // The manifest contract requires ownedRegions only for region-union, so
      // an exclusive entry may reach here without the field.
      ownedRegions: Array.isArray(ownedRegions) ? [...ownedRegions] : [],
    })),
  };
}

// @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-accept-provenance-inputs
/**
 * Writes ONE in-repository provenance record PER applied template — a SET of
 * records, never a single whole-repository origin record
 * (cpt-frontx-contract-project-provenance). Accepts either a single applied
 * template or the full set — callers with exactly one applied template may
 * pass it directly; it is normalized into the set this algorithm iterates.
 * Each applied template carries its declared ownership boundary; for an add,
 * `existingRecords` are the repository's records, written back exactly as
 * read ahead of the new ones.
 */
export async function writeProvenance(
  applied: AppliedTemplate | AppliedTemplate[],
  projectRoot: string,
  writeFn: ProvenanceWriteFn,
  existingRecords: ProvenanceRecord[] = [],
): Promise<WriteProvenanceResult> {
  const appliedTemplates = Array.isArray(applied) ? applied : [applied];
  // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-accept-provenance-inputs

  // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-determine-storage-location
  const location = provenancePath(projectRoot);
  // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-determine-storage-location

  const records: ProvenanceRecord[] = [...existingRecords];

  // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-foreach-applied
  for (const template of appliedTemplates) {
    // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-construct-provenance
    const record: ProvenanceRecord = {
      templateIdentity: template.templateIdentity,
      scaffoldedFromVersion: template.scaffoldedFromVersion,
      sourceSpec: template.sourceSpec,
      occupiedOwnershipBoundary: declaredBoundary(template),
    };
    records.push(record);
    // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-construct-provenance

    // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-write-record
    try {
      // Re-write the durable, human-readable provenance SET after each
      // constructed record so the store never contains a partial template's
      // record without the ones already accumulated before it.
      await writeFn(location, JSON.stringify(records, null, 2));
    } catch (err) {
      // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-check-write-fail
      // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-return-write-error
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        message: `Failed to write provenance record for "${template.templateIdentity}": ${message}`,
      };
      // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-return-write-error
      // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-check-write-fail
    }
    // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-write-record
  }
  // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-foreach-applied

  // @cpt-begin:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-return-provenance-location
  return { ok: true, location };
  // @cpt-end:cpt-frontx-algo-composed-provenance-provenance-write:p1:inst-return-provenance-location
}
