import type { OwnershipBoundary } from '../manifest/types';
import { canAddressContent, pathsNest, pathWithinSubtree } from '../paths/relative-path';
import type { StagedAssembly } from './types';
import type { BoundaryConflictEntry, ConflictVerdict, OccupiedBoundaryEntry } from './state';

// A single boundary claim tagged with its owning template identity — the
// comparison unit inst-cc-combine builds by combining the staged assembly's
// declared boundaries with the boundaries already occupied in the target
// repository.
//
// `staged` separates the two halves because only pairs involving a staged claim
// are judged (inst-cc-foreach-pair). Carried on the claim rather than inferred
// from its position so the narrowing does not silently depend on staged claims
// being built first.
interface BoundaryClaim {
  templateName: string;
  boundary: OwnershipBoundary;
  staged: boolean;
}

// @cpt-dod:cpt-frontx-dod-cli-scaffolding-conflict-check:p1
// @cpt-algo:cpt-frontx-algo-cli-scaffolding-conflict-check:p1
/**
 * The F12 pre-flight assembly conflict checker (Option C) realizing
 * `cpt-frontx-algo-cli-scaffolding-conflict-check`. Combines the STAGED
 * assembly's declared ownership boundaries with the boundaries already
 * occupied by the repository's applied templates, compares every pair of
 * boundary claims in which at least one side is staged, and detects five clash
 * kinds: an exclusive-subtree clash
 * (two templates claiming overlapping exclusive subtrees — the same subtree,
 * the same directory under two spellings, or one nested inside the other), a
 * cross-kind clash (one template's exclusive subtree containing a shared-file
 * path another template declares — an exclusive subtree admits no other writer
 * at any depth, whatever merge strategy the other declares — or lying under one,
 * since a path cannot be both a file and a directory), a shared-file nesting
 * clash (one template's shared file being a parent path of another's), an
 * exclusive shared-file clash (two templates claiming the same shared-file path
 * where either both declare merge strategy `exclusive`, or one declares
 * `exclusive` while the other declares `region-union` — whole-file ownership of
 * a shared file cannot be shared), and a region-key clash (two templates
 * declaring merge strategy `region-union` on the same shared-file path and
 * claiming the same declared region key). When any conflict is found the whole
 * assembly is REFUSED — the report names each contested ground, both claims
 * when the two spellings differ, and the contesting templates, before any file
 * is written; conflicting claims are never silently merged. On no conflict,
 * returns a pass so the P14 uniform-apply core can proceed.
 *
 * This is the SOLE authority for boundary-collision arbitration over the shapes
 * it judges - the A2 reframe relocated arbitration OUT of composed-provenance
 * recursive resolution (`cpt-frontx-algo-composed-provenance-recursive-resolution`)
 * INTO this check, and nothing downstream re-examines what it waves through. The
 * shapes are exclusive subtree against exclusive subtree, exclusive subtree
 * against shared file, and shared file against shared file. Without the
 * cross-kind pairing a shared file inside another template's subtree reached
 * composition unarbitrated, which then refused it mid-way (`region-union`) or
 * dropped the file with neither template's content written (`exclusive`)
 * (issue #546).
 */
export function checkAssemblyConflicts(
  assembly: StagedAssembly,
  alreadyOccupiedBoundaries: OccupiedBoundaryEntry[],
): ConflictVerdict {
  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-combine
  // Combine the staged assembly's declared boundaries with the boundaries
  // already occupied in the target repository into one comparison set, each
  // entry tagged with its owning template identity.
  const claims: BoundaryClaim[] = [
    ...assembly.contributions.map((contribution) => ({
      templateName: contribution.templateName,
      boundary: contribution.ownershipBoundaries,
      staged: true,
    })),
    ...alreadyOccupiedBoundaries.map((occupied) => ({
      templateName: occupied.templateName,
      boundary: occupied.boundary,
      staged: false,
    })),
  ];
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-combine

  const conflicts: BoundaryConflictEntry[] = [];

  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-foreach-pair
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const claimA = claims[i];
      const claimB = claims[j];

      // Every pair judged here has a staged claim in it. Two claims already
      // recorded in the target repository describe what it holds, not what this
      // operation would do to it: an inconsistency between them is one this add
      // did not create, and refusing an unrelated add cannot repair it. Without
      // the narrowing, one such pair would make every later operation on that
      // repository impossible for a reason no later operation introduced.
      //
      // The cost is that an occupied-occupied overlap is never surfaced at add
      // time. A record that holds no boundary has none frozen when its template was applied:
      // `occupiedBoundariesFromProvenance` reads a record that holds no boundary
      // from the matched installed template's CURRENT manifest, so a `frontx
      // install` or `update-local` that widens one manifest can leave two
      // occupied claims overlapping, or even equal, after both were admitted,
      // and this check stays silent about it.
      // The developer does have moves there (roll the widened install back, or
      // relocate one of the templates); what they do not get from here is a
      // report telling them to.
      if (!claimA.staged && !claimB.staged) continue;

      // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-subtree-clash
      // Overlap (`pathsNest`), not string equality: nothing downstream
      // arbitrates a claim this check waves through, so admitting only
      // identical spellings would leave a nested pair unarbitrated
      // (`cpt-frontx-dod-cli-scaffolding-conflict-check`).
      for (const subtreeA of claimA.boundary.exclusiveSubtrees) {
        for (const subtreeB of claimB.boundary.exclusiveSubtrees) {
          if (!pathsNest(subtreeA, subtreeB)) continue;
          // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-subtree-clash

          // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-subtree-conflict
          // Record the exclusive-subtree conflict — the contested ground and
          // the two contesting template identities.
          conflicts.push({
            ground: contestedSubtreeGround(subtreeA, subtreeB),
            contestants: [claimA.templateName, claimB.templateName],
          });
          // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-subtree-conflict
        }
      }
      // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-cross-kind-clash
      // One template's exclusive subtree and a shared-file path the other
      // declares nest, whichever of the two contains the other and whichever
      // template is listed first.
      const crossKind = [
        ...claimA.boundary.exclusiveSubtrees.flatMap((subtree) =>
          claimB.boundary.sharedFiles.map((shared) => crossKindGround(subtree, shared.path, true)),
        ),
        ...claimB.boundary.exclusiveSubtrees.flatMap((subtree) =>
          claimA.boundary.sharedFiles.map((shared) => crossKindGround(subtree, shared.path, false)),
        ),
      ].filter((ground): ground is string => ground !== undefined);
      // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-cross-kind-clash
      for (const ground of crossKind) {
        // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-cross-kind-conflict
        // The ground names the subtree and the shared file in the order
        // `contestants` names their templates.
        conflicts.push({ ground, contestants: [claimA.templateName, claimB.templateName] });
        // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-cross-kind-conflict
      }
      for (const sharedA of claimA.boundary.sharedFiles) {
        for (const sharedB of claimB.boundary.sharedFiles) {
          // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-shared-file-nesting
          // One shared file is a parent path of the other, so it would have to be
          // a file and a directory at once, whatever the merge strategies.
          const nesting = nestedSharedFilesGround(sharedA.path, sharedB.path);
          if (nesting !== undefined) {
            // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-shared-file-nesting

            // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-shared-file-nesting
            conflicts.push({ ground: nesting, contestants: [claimA.templateName, claimB.templateName] });
            // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-shared-file-nesting
          }
          if (sharedA.path !== sharedB.path) continue;

          // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-exclusive-clash
          // Both templates claim the same shared-file path AND either both
          // declare merge strategy `exclusive` for it, or one declares
          // `exclusive` while the other declares `region-union` — whole-file
          // ownership of a shared file cannot be shared.
          const eitherExclusive = sharedA.mergeStrategy === 'exclusive' || sharedB.mergeStrategy === 'exclusive';
          if (eitherExclusive) {
            // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-exclusive-clash

            // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-exclusive-conflict
            // Record a conflict entry naming the contested file path and the
            // two contesting template identities.
            conflicts.push({ ground: sharedA.path, contestants: [claimA.templateName, claimB.templateName] });
            // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-exclusive-conflict
            continue;
          }

          // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-region-key-clash
          // Both templates declare merge strategy `region-union` on the same
          // shared-file path AND claim the same declared region key.
          const sharedRegionKeys = sharedA.ownedRegions.filter((region) => sharedB.ownedRegions.includes(region));
          for (const regionKey of sharedRegionKeys) {
            // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-region-key-clash

            // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-region-conflict
            // Record a conflict entry naming the contested file path, the
            // contested region key (folded into the ground as
            // `${path}#${regionKey}`), and the two contesting template
            // identities.
            conflicts.push({
              ground: `${sharedA.path}#${regionKey}`,
              contestants: [claimA.templateName, claimB.templateName],
            });
            // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-record-region-conflict
          }
        }
      }
    }
  }
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-foreach-pair

  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-any-conflict
  if (conflicts.length > 0) {
    // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-if-any-conflict

    // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-return-conflict
    // Refuse the whole assembly and return the conflict report — naming every
    // contested ground and its contesting templates — BEFORE any file is
    // written. Never silently merged.
    return { ok: false, conflicts };
    // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-return-conflict
  }

  // @cpt-begin:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-return-pass
  // No intersecting boundary claim — pass, so the P14 uniform-apply core can
  // proceed to materialize the assembly.
  return { ok: true };
  // @cpt-end:cpt-frontx-algo-cli-scaffolding-conflict-check:p1:inst-cc-return-pass
}

// The contested ground two overlapping exclusive-subtree claims are reported as.
// Two identical spellings name the one string both templates wrote; any other
// overlap names BOTH claims, in the order `contestants` names their templates,
// because either claim alone identifies only one of the two declarations the
// developer has to reconcile.
function contestedSubtreeGround(subtreeA: string, subtreeB: string): string {
  return subtreeA === subtreeB ? subtreeA : `${subtreeA} overlaps ${subtreeB}`;
}

// The contested ground of an exclusive subtree and a shared file that nest, or
// `undefined` when they do not. Compared by whole path segments, so `src` nests
// with `src/config.json` but not with `src-app/config.json`. The two directions
// are different impossibilities: a shared file inside the subtree is a second
// writer there, and a shared file that is a parent of the subtree would have to
// be a file and a directory at once, which fails part-way through writing.
//
// A recorded claim can predate the manifest rule and carry a spelling it now
// refuses. One that can match no content path, such as `src//`, is skipped
// rather than normalized into ground its template never held. One that can still
// name a real file, such as `src/foo:bar`, is compared like any other.
function crossKindGround(subtree: string, sharedPath: string, subtreeFirst: boolean): string | undefined {
  if (!canAddressContent(subtree, { asSubtree: true }) || !canAddressContent(sharedPath, { asSubtree: false })) return undefined;
  if (pathWithinSubtree(sharedPath, subtree)) {
    return subtreeFirst ? `${subtree} contains shared file ${sharedPath}` : `shared file ${sharedPath} lies inside ${subtree}`;
  }
  if (pathWithinSubtree(subtree, sharedPath)) {
    return subtreeFirst
      ? `${subtree} lies under shared file ${sharedPath}`
      : `shared file ${sharedPath} is a parent path of ${subtree}`;
  }
  return undefined;
}

// The contested ground of two shared files where one is a parent path of the
// other, or `undefined` when neither is. The paths are named in the order
// `contestants` names their templates. A recorded path that can match no content
// path is skipped, as in `crossKindGround`.
function nestedSharedFilesGround(pathA: string, pathB: string): string | undefined {
  if (pathA === pathB) return undefined;
  if (![pathA, pathB].every((path) => canAddressContent(path, { asSubtree: false }))) return undefined;
  if (pathWithinSubtree(pathB, pathA)) return `shared file ${pathA} is a parent path of shared file ${pathB}`;
  if (pathWithinSubtree(pathA, pathB)) return `shared file ${pathA} lies under shared file ${pathB}`;
  return undefined;
}
