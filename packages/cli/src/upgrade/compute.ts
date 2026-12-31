// @cpt-algo:cpt-frontx-algo-upgrade-changeset-compute:p1
// @cpt-dod:cpt-frontx-dod-upgrade-changeset-computation:p1
import { readManifestFromContent } from '../manifest/validate-contract';
import { isSafeRelativePath } from '../paths/relative-path';
import { isWithinDeclaredBoundaries } from '../scaffold/assembler';
import { extractOwnedRegion } from '../scaffold/compose-shared-files';
import { readPendingConflicts } from '../provenance/pending-conflicts';
import { resolveTemplateAtVersion } from './resolve-template';
import { verifyTemplateIdentity } from './verify-identity';
import type { ContentItem, ReadContentItemsFn } from '../scaffold/types';
import type { OwnershipBoundary } from '../manifest/types';
import type {
  ChangeSet,
  CleanEntry,
  ConflictEntry,
  ProvenanceRecord,
  ReadProvenanceFn,
  ReadProjectFileFn,
  FetchFn,
} from './types';

export type ComputeResult =
  // `targetBoundary`: the target version's declared ownership boundary, the one
  // the diff was scoped to; the apply writes it into the template's record.
  | { ok: true; changeSet: ChangeSet; provenance: ProvenanceRecord; targetBoundary: OwnershipBoundary }
  | {
      ok: false;
      reason:
        | 'no-provenance'
        | 'baseline-not-found'
        | 'target-not-found'
        // The address no longer serves one template across the two versions,
        // or the record names a template neither version declares — see
        // verify-identity.ts for why these are two distinguishable refusals.
        | 'identity-drift-between-versions'
        | 'record-identity-unrecognized'
        // The record's pending conflicts are not a list of safe entries.
        | 'invalid-provenance'
        | 'manifest-error';
      message: string;
    };

// Resolves ONE path's declared ownership from the manifest's ownership
// boundaries — mirrors the same resolution scaffold/compose-shared-files.ts
// applies at compose time (`resolvePathContribution`): a whole-file
// `exclusive` claim when no shared-file entry declares the path, otherwise
// the declared merge strategy and owned region keys.
function ownershipForPath(
  path: string,
  boundary: OwnershipBoundary,
): { mergeStrategy: string; ownedRegions: string[] } {
  const sharedEntry = boundary.sharedFiles.find((entry) => entry.path === path);
  if (!sharedEntry) {
    return { mergeStrategy: 'exclusive', ownedRegions: [] };
  }
  return { mergeStrategy: sharedEntry.mergeStrategy, ownedRegions: sharedEntry.ownedRegions };
}

// Whether the project already holds what the target version wants at a path:
// the same bytes, or no file where the target removes it. Such a path has
// nothing to apply and nothing for the developer to resolve, so it is neither a
// clean entry nor a conflict. The same test clears a pending conflict an
// earlier upgrade left (inst-cmp-pending-resolved): taking the template's
// content is how the developer resolves one.
function alreadyAtTarget(localContent: string | null, targetContent: string | undefined): boolean {
  return (localContent ?? undefined) === targetContent;
}

// @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-read-provenance
export async function computeChangeSet(
  projectRoot: string,
  targetVersion: string,
  deps: {
    readProvenance: ReadProvenanceFn;
    fetchFn: FetchFn;
    readProjectFile: ReadProjectFileFn;
    readContentItems: ReadContentItemsFn;
  },
): Promise<ComputeResult> {
  const provenance = await deps.readProvenance(projectRoot);
  if (!provenance) {
    return {
      ok: false,
      reason: 'no-provenance',
      message: 'No provenance record found in project — cannot compute upgrade.',
    };
  }
  // A library caller's reader may hand over a record nobody validated; the
  // pending entries name files this compute reads, so a malformed list is
  // refused before anything is resolved or read.
  const pendingRead = readPendingConflicts(provenance);
  if (pendingRead.kind === 'invalid') {
    return {
      ok: false,
      reason: 'invalid-provenance',
      message: `Provenance record for "${provenance.templateIdentity}" is invalid: ${pendingRead.message}.`,
    };
  }
  const pendingConflicts = pendingRead.kind === 'recorded' ? pendingRead.entries : [];
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-read-provenance

  const { templateIdentity, scaffoldedFromVersion, sourceSpec } = provenance;

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-resolve-baseline
  // Re-resolve the BASELINE version's content through the shared resolver using
  // the provenance record's source-spec — NEVER from the single-entry local
  // inventory, which retains only one version per entry and cannot supply an
  // older baseline once a newer version has replaced it there.
  const baselineResolved = await resolveTemplateAtVersion(sourceSpec, scaffoldedFromVersion, deps.fetchFn);
  if (!baselineResolved.ok) {
    return {
      ok: false,
      reason: 'baseline-not-found',
      message:
        `Baseline template "${templateIdentity}@${scaffoldedFromVersion}" could not be re-resolved ` +
        `via the shared resolver from source-spec "${sourceSpec}": ${baselineResolved.message}`,
    };
  }
  const baselineEntry = baselineResolved.entry;
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-resolve-baseline

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-resolve-target
  // Resolve the TARGET version through the SAME shared resolver / same
  // source-spec, only the requested version differs.
  const targetResolved = await resolveTemplateAtVersion(sourceSpec, targetVersion, deps.fetchFn);
  if (!targetResolved.ok) {
    return {
      ok: false,
      reason: 'target-not-found',
      message:
        `Target template "${templateIdentity}@${targetVersion}" could not be resolved ` +
        `via the shared resolver from source-spec "${sourceSpec}": ${targetResolved.message}`,
    };
  }
  const targetEntry = targetResolved.entry;
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-resolve-target

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-verify-identity
  // Each entry's `name` is the identity that version's OWN manifest declares:
  // `resolveToInventory` reads it there and refuses content whose manifest is
  // unreadable, so a resolved entry always carries a declared identity and the
  // unreadable case never reaches this comparison as a match.
  //
  // Placed before `readContentItems` below so a refused pair costs no content
  // read, and before the diff so no change set is ever built from boundaries
  // and markers belonging to a different template than the content.
  const identityVerdict = verifyTemplateIdentity({
    recordedIdentity: templateIdentity,
    sourceSpec,
    baselineIdentity: baselineEntry.name,
    baselineVersion: scaffoldedFromVersion,
    targetIdentity: targetEntry.name,
    targetVersion,
  });
  if (!identityVerdict.ok) {
    return { ok: false, reason: identityVerdict.reason, message: identityVerdict.message };
  }
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-verify-identity

  // A record admitted on the pre-manifest-identity tolerance names an identity
  // the resolved content's region markers do not carry, so every owned-region
  // lookup below is answered from the wrong key. What the region diff would
  // report for such a record is not a weaker result but a wrong one, which is
  // why the flag exists rather than being inferred from an empty region.
  const recordPredatesManifestIdentity = identityVerdict.legacyRecord === true;

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-diff-files
  // Manifests are still read to confirm each is well-formed and to obtain the
  // declared ownership boundary before diffing; they carry no content.
  // Content items come from `readContentItems`, which must read each entry's
  // OWN resolved content (upgrade/resolved-content-items.ts). Both entries
  // carry the same name, so a reader keyed by name alone, such as the local
  // inventory's installed content path, returns one set of files for both
  // versions and the diff comes out empty (#700).
  const baselineResult = readManifestFromContent(baselineEntry.content);
  const targetResult = readManifestFromContent(targetEntry.content);

  if (!baselineResult.ok || !targetResult.ok) {
    return { ok: false, reason: 'manifest-error', message: 'Failed to parse template manifest.' };
  }

  // Ownership boundary the diff is scoped to — the target manifest's declared
  // boundary (the version the project is moving TO governs what this template
  // owns going forward).
  const ownershipBoundary = targetResult.manifest.ownershipBoundaries;

  const baselineItems = await deps.readContentItems(baselineEntry);
  const targetItems = await deps.readContentItems(targetEntry);
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-diff-files

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-scope-to-boundaries
  // A template's content also carries files it does not own in a project:
  // its own manifest, a README, anything else outside the declared
  // boundaries, `.git/` included, which no manifest may declare. Seeding never
  // writes those (scaffold/assembler.ts), so the diff leaves them out of both
  // versions. A file the target version no longer declares is therefore left
  // where it is for the developer, never removed.
  //
  // The baseline stands for what seeding wrote, within the baseline's own
  // boundaries, so it keeps a file only when both versions declare it. A file
  // the baseline's content carried but only the target declares never reached
  // the project: the target adds it, and a target that drops it removes
  // nothing.
  //
  // A path that is not a safe relative path (absolute, a backslash, or an
  // empty, "." or ".." segment) is inside no boundary. `pathWithinSubtree`
  // compares by prefix, so `src/../../outside.txt` would pass a claim on `src`
  // and become a write outside the project. The disk reader seeding uses lists
  // real files and never yields one, but a fetched bundle's keys are whatever
  // the source served.
  const withinBoundary = (item: ContentItem, boundary: OwnershipBoundary) =>
    isSafeRelativePath(item.path) && isWithinDeclaredBoundaries(item, boundary);
  const baselineBoundary = baselineResult.manifest.ownershipBoundaries;
  const baselineFiles = new Map<string, string>(
    baselineItems
      .filter((item) => withinBoundary(item, baselineBoundary) && withinBoundary(item, ownershipBoundary))
      .map((f) => [f.path, f.content]),
  );
  const targetFiles = new Map<string, string>(
    targetItems.filter((item) => withinBoundary(item, ownershipBoundary)).map((f) => [f.path, f.content]),
  );
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-scope-to-boundaries

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-diff-files
  const allPaths = new Set<string>([...baselineFiles.keys(), ...targetFiles.keys()]);
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-diff-files

  const clean: CleanEntry[] = [];
  const conflicts: ConflictEntry[] = [];

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-for-each-file
  for (const filePath of allPaths) {
    const { mergeStrategy, ownedRegions } = ownershipForPath(filePath, ownershipBoundary);
    const baselineContent = baselineFiles.get(filePath);
    const targetContent = targetFiles.get(filePath);
    const absolutePath = `${projectRoot}/${filePath}`;

    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-diff-files
    if (mergeStrategy === 'region-union') {
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-region-union-legacy
      // Leaving the file out entirely is the only outcome that cannot be
      // wrong for a pre-manifest-identity record: its identity matches no
      // marker in the content, so a comparison here reads one side's region as
      // absent and reports a region the template still owns as added or
      // removed. An empty change set asks the developer to migrate the
      // record's identity; a remove-only one deletes the region on approval.
      if (recordPredatesManifestIdentity) continue;
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-region-union-legacy

      // `region-union` shared file — diff ONLY within this template's owned
      // marker-delimited region(s); co-owning templates' regions are never
      // compared or touched.
      for (const regionKey of ownedRegions) {
        const baselineRegion =
          baselineContent !== undefined ? extractOwnedRegion(baselineContent, templateIdentity, regionKey) : undefined;
        const targetRegion =
          targetContent !== undefined ? extractOwnedRegion(targetContent, templateIdentity, regionKey) : undefined;

        if (baselineRegion === targetRegion) continue; // this template's region did not change

        const regionChangeKind = targetRegion === undefined ? 'remove' : baselineRegion === undefined ? 'add' : 'modify';

        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
        const localFileContent = await deps.readProjectFile(absolutePath);
        const localRegion =
          localFileContent !== null ? extractOwnedRegion(localFileContent, templateIdentity, regionKey) : undefined;
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod

        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
        if (localRegion === targetRegion) continue;
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target

        if (localFileContent !== null && localRegion !== baselineRegion) {
          // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
          // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
          conflicts.push({
            path: filePath,
            templateKind: regionChangeKind,
            templateContent: targetRegion,
            localContent: localFileContent,
            regionKey,
          });
          // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
          // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
        } else {
          // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
          // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
          clean.push({ kind: regionChangeKind, path: filePath, content: targetRegion, regionKey });
          // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
          // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
        }
      }
      continue;
    }
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-diff-files

    // Exclusive subtree — diff the whole file.
    if (baselineContent === undefined && targetContent !== undefined) {
      // File added in target — check if project already has it (would be a conflict)
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
      const localContent = await deps.readProjectFile(absolutePath);
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
      if (alreadyAtTarget(localContent, targetContent)) continue;
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
      if (localContent !== null) {
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
        conflicts.push({ path: filePath, templateKind: 'add', templateContent: targetContent, localContent });
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
      } else {
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
        clean.push({ kind: 'add', path: filePath, content: targetContent });
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
      }
    } else if (
      baselineContent !== undefined &&
      targetContent !== undefined &&
      baselineContent !== targetContent
    ) {
      // File content changed in target — check for local developer modification
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
      const localContent = await deps.readProjectFile(absolutePath);
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
      if (alreadyAtTarget(localContent, targetContent)) continue;
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
      if (localContent !== null && localContent !== baselineContent) {
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
        conflicts.push({ path: filePath, templateKind: 'modify', templateContent: targetContent, localContent });
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
      } else {
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
        clean.push({ kind: 'modify', path: filePath, content: targetContent });
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
      }
    } else if (baselineContent !== undefined && targetContent === undefined) {
      // File removed in target version
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
      const localContent = await deps.readProjectFile(absolutePath);
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-check-local-mod
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
      if (alreadyAtTarget(localContent, targetContent)) continue;
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-skip-already-at-target
      if (localContent !== null && localContent !== baselineContent) {
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
        conflicts.push({ path: filePath, templateKind: 'remove', localContent });
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-flag-conflict
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-if-conflict
      } else {
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
        // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
        clean.push({ kind: 'remove', path: filePath });
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-add-clean-entry
        // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-else-clean
      }
    }
  }
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-for-each-file

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-for-each-pending
  // Conflicts the last applied upgrade left unresolved (#806). The record has
  // moved to that upgrade's target, so the diff above no longer sees them
  // unless this target changes the path again; each is offered again here
  // until it is resolved or the template gives the ground up.
  for (const pending of pendingConflicts) {
    const { path: filePath, regionKey } = pending;
    const samePlace = (entry: { path: string; regionKey?: string }) =>
      entry.path === filePath && entry.regionKey === regionKey;

    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-superseded
    // The diff already compares the project with this target at this place: a
    // conflict there is the same conflict, against the newer content, and a
    // clean entry means the file holds what the template last wrote, so the
    // developer took it. A pending entry is never offered twice.
    if (clean.some(samePlace) || conflicts.some(samePlace)) continue;
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-superseded

    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-released
    // The target no longer owns this place: the path is outside its declared
    // boundaries, or a region entry's path is no longer a region-union file
    // owning that region (or a whole-file entry's path has become one). The
    // file is the developer's from now on. A pre-manifest-identity record's
    // region entries go too, for the reason inst-cmp-skip-region-union-legacy gives.
    const { mergeStrategy, ownedRegions } = ownershipForPath(filePath, ownershipBoundary);
    const regionOwned = regionKey !== undefined && mergeStrategy === 'region-union' && ownedRegions.includes(regionKey);
    const wholeFileOwned = regionKey === undefined && mergeStrategy !== 'region-union';
    if (
      !withinBoundary({ path: filePath, content: '' }, ownershipBoundary) ||
      !(regionOwned || wholeFileOwned) ||
      (regionKey !== undefined && recordPredatesManifestIdentity)
    ) {
      continue;
    }
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-released

    const targetContent = targetFiles.get(filePath);
    const localFileContent = await deps.readProjectFile(`${projectRoot}/${filePath}`);
    const targetPart =
      regionKey !== undefined && targetContent !== undefined
        ? extractOwnedRegion(targetContent, templateIdentity, regionKey)
        : regionKey !== undefined
          ? undefined
          : targetContent;
    const localPart =
      regionKey !== undefined && localFileContent !== null
        ? extractOwnedRegion(localFileContent, templateIdentity, regionKey)
        : regionKey !== undefined
          ? undefined
          : (localFileContent ?? undefined);

    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-resolved
    // Resolved: the project holds the target's content here, or the developer
    // removed the file or the region, which is theirs to decide.
    if (localPart === targetPart || localPart === undefined || localFileContent === null) continue;
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-resolved

    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-reoffer
    conflicts.push({
      path: filePath,
      templateKind: targetPart === undefined ? 'remove' : 'modify',
      ...(targetPart !== undefined ? { templateContent: targetPart } : {}),
      localContent: localFileContent,
      ...(regionKey !== undefined ? { regionKey } : {}),
      pending: true,
    });
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-pending-reoffer
  }
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-for-each-pending

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-return-changeset
  return {
    ok: true,
    provenance,
    targetBoundary: ownershipBoundary,
    changeSet: {
      templateIdentity,
      baselineVersion: scaffoldedFromVersion,
      targetVersion,
      clean,
      conflicts,
    },
  };
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-compute:p1:inst-cmp-return-changeset
}
