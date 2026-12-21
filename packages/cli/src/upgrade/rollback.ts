// @cpt-algo:cpt-frontx-algo-upgrade-changeset-rollback:p1
// @cpt-dod:cpt-frontx-dod-upgrade-changeset-rollback:p1
import { provenancePath } from '../provenance/contract';
import { parseProvenanceRecordSet } from './apply';
import { bundleSetChanged, runBundleRewrite } from './bundle-rewrite';
import { ChangeSetLifecycleState } from './state';
import type {
  ProjectSnapshot,
  ProvenanceRecord,
  ReadProjectFileFn,
  RemoveProjectFileFn,
  RewriteBundleListFn,
  WriteProjectFileFn,
} from './types';

// `warnings`: what the bundle-list rewrite returned, or nothing when it was not invoked.
export type RollbackResult = { ok: true; warnings: string[] } | { ok: false; message: string };

// The provenance record set as `raw` holds it; null when it cannot be read,
// which the caller treats as a changed bundle set.
function recordsOf(raw: string | null | undefined, projectRoot: string): ProvenanceRecord[] | null {
  try {
    return parseProvenanceRecordSet(raw ?? null, provenancePath(projectRoot));
  } catch {
    return null;
  }
}

// @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-if-no-snapshot
export async function rollbackChangeSet(
  snapshot: ProjectSnapshot | null,
  projectRoot: string,
  deps: {
    writeProjectFile: WriteProjectFileFn;
    removeProjectFile: RemoveProjectFileFn;
    // Both are needed for the bundle-list rewrite, and neither is required
    // without it: the records the rollback replaces are read before the restore.
    readProjectFile?: ReadProjectFileFn;
    rewriteBundleList?: RewriteBundleListFn;
  },
): Promise<RollbackResult> {
  if (!snapshot) {
    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-no-snapshot
    return { ok: false, message: 'Rollback not available — no retained pre-upgrade snapshot.' };
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-no-snapshot
  }
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-if-no-snapshot

  // The records the rollback replaces, read before the restore overwrites them.
  const replacedRaw = deps.rewriteBundleList && deps.readProjectFile
    ? await deps.readProjectFile(provenancePath(projectRoot))
    : undefined;

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-for-each
  for (const [filePath, originalContent] of snapshot.files) {
    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-restore-file
    // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-restore-provenance
    if (originalContent === null) {
      try {
        await deps.removeProjectFile(filePath);
      } catch {
        // File may not exist if apply added it and a later apply step failed — safe to ignore
      }
    } else {
      await deps.writeProjectFile(filePath, originalContent);
    }
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-restore-provenance
    // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-restore-file
  }
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-for-each

  // The bundle list is regenerated from the restored records, never restored from the snapshot.
  const warnings: string[] = [];
  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-if-bundle-set-changed
  if (deps.rewriteBundleList) {
    const replaced = deps.readProjectFile ? recordsOf(replacedRaw, projectRoot) : null;
    const restored = recordsOf(snapshot.files.get(provenancePath(projectRoot)), projectRoot);
    if (bundleSetChanged(replaced, restored)) {
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-rewrite-bundle-list
      // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-keep-bundle-warning
      warnings.push(...(await runBundleRewrite(deps.rewriteBundleList, projectRoot)));
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-keep-bundle-warning
      // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-rewrite-bundle-list
    }
  }
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-if-bundle-set-changed

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-release-snapshot
  // Snapshot reference is held by the caller; they should clear it after this call returns.
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-release-snapshot

  // @cpt-begin:cpt-frontx-state-upgrade-changeset-lifecycle:p1:inst-st-applied-to-rolledback
  void ChangeSetLifecycleState.ROLLED_BACK; // FROM APPLIED TO ROLLED_BACK — triggered by successful rollback
  // @cpt-end:cpt-frontx-state-upgrade-changeset-lifecycle:p1:inst-st-applied-to-rolledback

  // @cpt-begin:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-return-success
  return { ok: true, warnings };
  // @cpt-end:cpt-frontx-algo-upgrade-changeset-rollback:p1:inst-rb-return-success
}
