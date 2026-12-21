import { describe, it, expect, vi } from 'vitest';
// cpt-frontx-algo-upgrade-changeset-apply (inst-app-if-bundle-set-changed,
// inst-app-rewrite-bundle-list, inst-app-keep-bundle-warning, inst-app-return-success),
// cpt-frontx-algo-upgrade-changeset-rollback (inst-rb-if-bundle-set-changed,
// inst-rb-rewrite-bundle-list, inst-rb-keep-bundle-warning, inst-rb-return-success),
// cpt-frontx-flow-upgrade-changeset-review-approval (inst-return-success),
// cpt-frontx-dod-upgrade-changeset-apply, cpt-frontx-dod-upgrade-changeset-rollback
import { upgradeChangeSetReviewApproval } from '../upgrade/flow';
import { rollbackChangeSet } from '../upgrade/rollback';
import { bundleSetChanged } from '../upgrade/bundle-rewrite';
import { upgradeCommand } from '../commands/upgrade';
import {
  BUNDLE_SUBTREE,
  PROJECT_ROOT,
  PROVENANCE_FILE,
  SRC_AND_BUNDLE,
  SRC_ONLY,
  createUpgradeProject,
  record,
  type ServedVersion,
} from './helpers/upgrade-project';

type Rewrite = (projectRoot: string) => Promise<{ rewritten: string[]; warnings: string[] }>;
const rewriteOk = (): ReturnType<typeof vi.fn<Rewrite>> =>
  vi.fn<Rewrite>().mockResolvedValue({ rewritten: ['AGENTS.md'], warnings: [] });

const WITHOUT: ServedVersion = { boundary: SRC_ONLY, files: { 'src/App.tsx': 'x' } };
const WITH: ServedVersion = {
  boundary: SRC_AND_BUNDLE,
  files: { 'src/App.tsx': 'y', [`${BUNDLE_SUBTREE}README.md`]: 'bundle' },
};
const WITH_V2: ServedVersion = { boundary: SRC_AND_BUNDLE, files: { 'src/App.tsx': 'z', [`${BUNDLE_SUBTREE}README.md`]: 'bundle 2' } };

const PROJECT_FILES = {
  [`${PROJECT_ROOT}/src/App.tsx`]: 'x',
  [`${PROJECT_ROOT}/${BUNDLE_SUBTREE}README.md`]: 'bundle',
};

interface Scenario {
  name: string;
  from: ServedVersion;
  to: ServedVersion;
  changed: boolean;
}
const SCENARIOS: Scenario[] = [
  { name: 'the target version adds a .frontx/ai/<identity>/ subtree', from: WITHOUT, to: WITH, changed: true },
  { name: 'the target version removes it', from: WITH, to: WITHOUT, changed: true },
  { name: 'the set is unchanged (the subtree is declared on both sides)', from: WITH, to: WITH_V2, changed: false },
  { name: 'the set is unchanged (no subtree on either side)', from: WITHOUT, to: WITHOUT, changed: false },
];

function projectFor(s: Scenario, rewrite?: Rewrite, extra: { failProvenanceWrite?: boolean } = {}) {
  return createUpgradeProject({
    records: [record('1.0.0', s.from.boundary)],
    versions: { '1.0.0': s.from, '2.0.0': s.to },
    files: PROJECT_FILES,
    rewriteBundleList: rewrite,
    ...extra,
  });
}

describe('an applied upgrade and the bundle list', () => {
  for (const s of SCENARIOS) {
    it(`${s.changed ? 'invokes the rewrite exactly once' : 'does not invoke the rewrite'} when ${s.name}`, async () => {
      const rewrite = rewriteOk();
      const project = projectFor(s, rewrite);
      const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
      expect(result.status).toBe('applied');
      expect(rewrite).toHaveBeenCalledTimes(s.changed ? 1 : 0);
      if (s.changed) expect(rewrite).toHaveBeenCalledWith(PROJECT_ROOT);
    });
  }

  it('invokes the rewrite after the provenance records are written', async () => {
    const seenVersion: string[] = [];
    const project = projectFor(SCENARIOS[0]);
    project.deps.rewriteBundleList = async () => {
      seenVersion.push((project.provenance()[0] as { scaffoldedFromVersion: string }).scaffoldedFromVersion);
      return { rewritten: [], warnings: [] };
    };
    await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(seenVersion).toEqual(['2.0.0']);
  });

  it('carries a warning the rewrite returns in the result, and the upgrade stays applied', async () => {
    const rewrite = vi.fn<Rewrite>().mockResolvedValue({ rewritten: [], warnings: ['AGENTS.md: markers damaged'] });
    const project = projectFor(SCENARIOS[0], rewrite);
    const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(result.status).toBe('applied');
    if (result.status !== 'applied') return;
    expect(result.warnings).toEqual(['AGENTS.md: markers damaged']);
    expect((project.provenance()[0] as { scaffoldedFromVersion: string }).scaffoldedFromVersion).toBe('2.0.0');
    expect(project.files.get(`${PROJECT_ROOT}/src/App.tsx`)).toBe('y');
  });

  it('turns a rewrite that throws into a warning instead of failing the applied upgrade', async () => {
    const project = projectFor(SCENARIOS[0], async () => {
      throw new Error('boom');
    });
    const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(result.status).toBe('applied');
    if (result.status !== 'applied') return;
    expect(result.warnings).toEqual([expect.stringContaining('boom')]);
  });

  it('invokes no rewrite when the apply fails and is restored', async () => {
    const rewrite = rewriteOk();
    const project = projectFor(SCENARIOS[0], rewrite, { failProvenanceWrite: true });
    const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(result.status).toBe('apply-failed');
    expect(rewrite).not.toHaveBeenCalled();
  });

  it('invokes no rewrite when the change set is declined', async () => {
    const rewrite = rewriteOk();
    const project = projectFor(SCENARIOS[0], rewrite);
    project.deps.presentAndGetApproval = async () => 'declined';
    await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(rewrite).not.toHaveBeenCalled();
  });

  it('attempts no rewrite and reports no warnings when no rewrite dependency is supplied', async () => {
    const project = projectFor(SCENARIOS[0]);
    const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(result.status).toBe('applied');
    if (result.status !== 'applied') return;
    expect(result.warnings).toEqual([]);
  });

  it('refuses a provenance set holding an invalid record before any file is written, so no rewrite follows', async () => {
    const rewrite = rewriteOk();
    const project = createUpgradeProject({
      records: [record('1.0.0', SRC_ONLY), record('1.0.0', { exclusiveSubtrees: 7 }, 'broken')],
      versions: { '1.0.0': WITHOUT, '2.0.0': WITHOUT },
      files: PROJECT_FILES,
      rewriteBundleList: rewrite,
    });
    const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(result.status).toBe('apply-failed');
    expect(project.touched).toEqual([]);
    expect(rewrite).not.toHaveBeenCalled();
  });

  it('does not add a root rules file to the approved change set', async () => {
    const project = projectFor(SCENARIOS[0], rewriteOk());
    const presented: string[] = [];
    project.deps.presentAndGetApproval = async (changeSet) => {
      presented.push(...changeSet.clean.map((e) => e.path), ...changeSet.conflicts.map((c) => c.path));
      return 'approved';
    };
    await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(presented.filter((p) => /AGENTS\.md|CLAUDE\.md/.test(p))).toEqual([]);
    expect(project.touched.filter((p) => /AGENTS\.md|CLAUDE\.md/.test(p))).toEqual([]);
  });
});

describe('a rollback and the bundle list', () => {
  async function applyThenRollback(s: Scenario, rewrite?: Rewrite) {
    const project = projectFor(s);
    const applied = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    expect(applied.status).toBe('applied');
    if (applied.status !== 'applied') throw new Error('unreachable');
    const result = await rollbackChangeSet(applied.snapshot, PROJECT_ROOT, {
      readProjectFile: project.deps.readProjectFile,
      writeProjectFile: project.deps.writeProjectFile,
      removeProjectFile: project.deps.removeProjectFile,
      ...(rewrite ? { rewriteBundleList: rewrite } : {}),
    });
    return { project, result };
  }

  for (const s of SCENARIOS) {
    it(`${s.changed ? 'invokes the rewrite exactly once' : 'does not invoke the rewrite'} when ${s.name}`, async () => {
      const rewrite = rewriteOk();
      const { result } = await applyThenRollback(s, rewrite);
      expect(result.ok).toBe(true);
      expect(rewrite).toHaveBeenCalledTimes(s.changed ? 1 : 0);
      if (s.changed) expect(rewrite).toHaveBeenCalledWith(PROJECT_ROOT);
    });
  }

  it('invokes the rewrite after the records are restored', async () => {
    const seen: string[] = [];
    const project = projectFor(SCENARIOS[0]);
    const rewrite: Rewrite = async () => {
      seen.push((project.provenance()[0] as { scaffoldedFromVersion: string }).scaffoldedFromVersion);
      return { rewritten: [], warnings: [] };
    };
    const applied = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
    if (applied.status !== 'applied') throw new Error('unreachable');
    await rollbackChangeSet(applied.snapshot, PROJECT_ROOT, { ...project.deps, rewriteBundleList: rewrite });
    expect(seen).toEqual(['1.0.0']);
  });

  it('carries a warning in the result and the rollback stays complete', async () => {
    const rewrite = vi.fn<Rewrite>().mockResolvedValue({ rewritten: [], warnings: ['CLAUDE.md: unreadable'] });
    const { project, result } = await applyThenRollback(SCENARIOS[0], rewrite);
    expect(result).toEqual({ ok: true, warnings: ['CLAUDE.md: unreadable'] });
    expect(project.files.get(PROVENANCE_FILE)).toBe(JSON.stringify([record('1.0.0', SRC_ONLY)], null, 2));
  });

  it('attempts no rewrite and reports no warnings without the dependency', async () => {
    const { result } = await applyThenRollback(SCENARIOS[0]);
    expect(result).toEqual({ ok: true, warnings: [] });
  });

  it('invokes no rewrite when there is no snapshot to restore', async () => {
    const rewrite = rewriteOk();
    const result = await rollbackChangeSet(null, PROJECT_ROOT, {
      writeProjectFile: async () => undefined,
      removeProjectFile: async () => undefined,
      rewriteBundleList: rewrite,
    });
    expect(result.ok).toBe(false);
    expect(rewrite).not.toHaveBeenCalled();
  });
});

describe('the upgrade command result and warnings', () => {
  it('carries the warnings of an applied upgrade', async () => {
    const rewrite = vi.fn<Rewrite>().mockResolvedValue({ rewritten: [], warnings: ['w1'] });
    const project = projectFor(SCENARIOS[0], rewrite);
    const result = await upgradeCommand(PROJECT_ROOT, '2.0.0', project.deps);
    expect(result).toMatchObject({ ok: true, status: 'applied', warnings: ['w1'] });
  });

  it('carries an empty warnings list for every other outcome', async () => {
    const project = projectFor(SCENARIOS[0], rewriteOk());
    project.deps.presentAndGetApproval = async () => 'declined';
    expect(await upgradeCommand(PROJECT_ROOT, '2.0.0', project.deps)).toMatchObject({ status: 'declined', warnings: [] });
    expect(await upgradeCommand(PROJECT_ROOT, '9.9.9', project.deps)).toMatchObject({ status: 'resolution-failed', warnings: [] });
  });
});

describe('telling whether the set of applied templates with a bundle changed', () => {
  const withBundle = record('1.0.0', SRC_AND_BUNDLE);
  const withoutBundle = record('1.0.0', SRC_ONLY);
  const invalid = record('1.0.0', { exclusiveSubtrees: 7 }, 'broken');

  it('is false for equal sets and true for different ones', () => {
    expect(bundleSetChanged([withBundle], [{ ...withBundle, scaffoldedFromVersion: '2.0.0' }])).toBe(false);
    expect(bundleSetChanged([withoutBundle], [withoutBundle])).toBe(false);
    expect(bundleSetChanged([withoutBundle], [withBundle])).toBe(true);
    expect(bundleSetChanged([withBundle], [withoutBundle])).toBe(true);
  });

  it('counts a set that cannot be read or derived as changed, leaving the rewrite to report it', () => {
    expect(bundleSetChanged(null, [withBundle])).toBe(true);
    expect(bundleSetChanged([withBundle], null)).toBe(true);
    expect(bundleSetChanged([withBundle], [invalid])).toBe(true);
  });
});
