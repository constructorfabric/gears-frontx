// Property-based checks (fast-check) for the upgrade change-set engine, run
// against the real compute/apply/rollback and the real seed path over
// in-memory fakes:
//  - seed/upgrade equivalence
//    (cpt-frontx-algo-upgrade-changeset-compute, -apply,
//     cpt-frontx-algo-cli-scaffolding-uniform-apply)
//  - no user edit overwritten, no template change silently forgotten
//    (inst-cmp-check-local-mod, inst-cmp-flag-conflict, inst-cmp-add-clean-entry)
//  - apply is all-or-nothing (inst-app-snapshot, inst-app-restore-on-error,
//    cpt-frontx-algo-upgrade-changeset-rollback)
// @cpt-algo:cpt-frontx-algo-upgrade-changeset-compute:p1
// @cpt-algo:cpt-frontx-algo-upgrade-changeset-apply:p1
// @cpt-algo:cpt-frontx-algo-upgrade-changeset-rollback:p1
// @cpt-algo:cpt-frontx-algo-cli-scaffolding-uniform-apply:p1
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { extractOwnedRegion } from '../scaffold/compose-shared-files';
import { applyChangeSet } from '../upgrade/apply';
import { rollbackChangeSet } from '../upgrade/rollback';
import { upgradeChangeSetReviewApproval } from '../upgrade/flow';
import { readResolvedContentItems } from '../upgrade/resolved-content-items';
import type { OwnershipBoundary } from '../manifest/types';
import {
  IDENTITY,
  PROV_PATH,
  ROOT,
  MemProject,
  applyTo,
  computeFor,
  exclusiveScenario,
  fetchServing,
  fileText,
  firstRecord,
  projectFor,
  seed,
  type ExclusiveScenario,
  type Files,
  type TemplateVersion,
} from './helpers/pbt-upgrade-harness';

// Independent of the production predicate on purpose: it restates the spec's
// "within a declared exclusive subtree" so a regression there is not mirrored here.
function within(path: string, boundary: OwnershipBoundary): boolean {
  return (
    boundary.exclusiveSubtrees.some((sub) => path === sub || path.startsWith(`${sub}/`)) ||
    boundary.sharedFiles.some((shared) => shared.path === path)
  );
}

async function computeOk(s: ExclusiveScenario, project: MemProject) {
  const result = await computeFor(project, [s.baseline, s.target], s.target.version);
  if (!result.ok) throw new Error(`compute refused: ${result.message}`);
  return result;
}

// ---------------------------------------------------------------------------
// 1. Seed / upgrade equivalence
// ---------------------------------------------------------------------------

describe('seeding v1 then upgrading to v2 equals seeding v2 (no local edits)', () => {
  // Same shape of boundary check every property below shares: the engine owns
  // exactly the files seeding would write for the target version.
  async function seedThenUpgrade(v1: TemplateVersion, v2: TemplateVersion) {
    const upgraded = new MemProject();
    await seed(upgraded, v1);
    const afterSeedV1 = upgraded.snapshot();
    const s: ExclusiveScenario = { baseline: v1, target: v2, local: {} };
    const computed = await computeOk(s, upgraded);
    expect(computed.changeSet.conflicts).toEqual([]);
    const applied = await applyTo(upgraded, computed.changeSet, computed.provenance, computed.targetBoundary);
    expect(applied.ok).toBe(true);

    const fresh = new MemProject();
    await seed(fresh, v2);
    return { upgraded, fresh, afterSeedV1 };
  }

  it('leaves every template-owned file equal to a v2 seed and touches nothing outside the boundary', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const { upgraded, fresh, afterSeedV1 } = await seedThenUpgrade(s.baseline, s.target);

        // What a v2 seed writes, plus what only v1 owned: the target no longer
        // declares those paths, so the upgrade leaves them for the developer.
        const expected = new Map(fresh.files);
        for (const [path, content] of afterSeedV1) {
          const relative = path.slice(ROOT.length + 1);
          if (path !== PROV_PATH && !within(relative, s.target.boundary)) expected.set(path, content);
        }
        expect(upgraded.files).toEqual(expected);
      }),
    );
  });

  it('writes and removes only paths inside the target boundary, plus the provenance file', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const project = new MemProject();
        await seed(project, s.baseline);
        const upgrade = { ...s, local: {} };
        const computed = await computeOk(upgrade, project);
        const touchedProject = new MemProject(project.files);
        await applyTo(touchedProject, computed.changeSet, computed.provenance, computed.targetBoundary);
        for (const { path } of touchedProject.mutations) {
          if (path === PROV_PATH) continue;
          expect(within(path.slice(ROOT.length + 1), s.target.boundary)).toBe(true);
        }
      }),
    );
  });
});

// Region-union shared files: seeding keeps only the marker blocks, joined in
// (identity, key) order; the upgrade rewrites blocks in place.
describe('seed/upgrade equivalence for region-union shared files', () => {
  const KEYS = ['s', 'scripts', 'scripts-dev', 'deps'];

  const sharedFileContent = (blocks: Record<string, string | undefined>) =>
    Object.entries(blocks)
      .flatMap(([key, body]) =>
        body === undefined
          ? ['outside line']
          : [`// frontx:region ${IDENTITY}:${key}`, body, `// frontx:endregion ${IDENTITY}:${key}`, 'outside line'],
      )
      .join('\n');

  const versionPair = fc
    .tuple(
      // Declared once for both versions (and in arbitrary order): what varies
      // between versions is which regions have blocks and what is in them.
      fc.shuffledSubarray(KEYS, { minLength: 1 }),
      fc.array(fc.option(fileText, { nil: undefined }), { minLength: 4, maxLength: 4 }),
      fc.array(fc.option(fileText, { nil: undefined }), { minLength: 4, maxLength: 4 }),
    )
    .map(([declared, bodies1, bodies2]) => {
      const boundary: OwnershipBoundary = {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: declared }],
      };
      const make = (version: string, bodies: Array<string | undefined>): TemplateVersion => ({
        version,
        boundary,
        files: { 'package.json': sharedFileContent(Object.fromEntries(KEYS.map((key, i) => [key, bodies[i]]))) },
      });
      return { v1: make('1.0.0', bodies1), v2: make('2.0.0', bodies2) };
    });

  it('the upgraded shared file holds the same regions, with the same bodies, as a v2 seed writes', async () => {
    await fc.assert(
      fc.asyncProperty(versionPair, async ({ v1, v2 }) => {
        const upgraded = new MemProject();
        await seed(upgraded, v1);
        const computed = await computeFor(upgraded, [v1, v2], '2.0.0');
        if (!computed.ok) throw new Error(computed.message);
        expect(computed.changeSet.conflicts).toEqual([]);
        await applyTo(upgraded, computed.changeSet, computed.provenance, computed.targetBoundary);

        const fresh = new MemProject();
        await seed(fresh, v2);
        expect(upgraded.files.get(PROV_PATH)).toBe(fresh.files.get(PROV_PATH));
        const got = upgraded.files.get(`${ROOT}/package.json`) ?? '';
        const want = fresh.files.get(`${ROOT}/package.json`) ?? '';
        for (const key of KEYS) {
          expect(extractOwnedRegion(got, IDENTITY, key)).toBe(extractOwnedRegion(want, IDENTITY, key));
        }
        // Same text up to the order the regions appear in (see the gap below).
        expect(got.split('\n').sort()).toEqual(want.split('\n').sort());
      }),
    );
  });

  // Known failure, tracked in #808 (cpt-frontx-algo-upgrade-changeset-apply,
  // inst-app-apply-entry). Seed writes a shared file's regions in (identity,
  // key) order; an upgrade that introduces a region appends it after the
  // existing ones. Counterexample (shrunk): owned regions ["s","deps"], v1 has
  // only "s", v2 adds "deps" — the upgraded file reads s, deps while a v2 seed
  // writes deps, s. The instruction only promises other regions stay
  // byte-identical, so no edit is lost; the order is undecided. Once #808 is
  // decided: flip to `it` if the upgrade must match the seed's order, or
  // delete this test if appending is accepted.
  it.fails('known failure #808: a region added by the upgrade lands where a v2 seed would put it', async () => {
    const mk = (version: string, bodies: Record<string, string | undefined>): TemplateVersion => ({
      version,
      boundary: {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['s', 'deps'] }],
      },
      files: { 'package.json': sharedFileContent(bodies) },
    });
    const v1 = mk('1.0.0', { s: 'one', deps: undefined });
    const v2 = mk('2.0.0', { s: 'one', deps: 'two' });
    const upgraded = new MemProject();
    await seed(upgraded, v1);
    const computed = await computeFor(upgraded, [v1, v2], '2.0.0');
    if (!computed.ok) throw new Error(computed.message);
    await applyTo(upgraded, computed.changeSet, computed.provenance, computed.targetBoundary);
    const fresh = new MemProject();
    await seed(fresh, v2);
    expect(upgraded.files.get(`${ROOT}/package.json`)).toBe(fresh.files.get(`${ROOT}/package.json`));
  });
});

// ---------------------------------------------------------------------------
// 2. No user edit overwritten, no template change silently forgotten
// ---------------------------------------------------------------------------

describe('change-set classification over any (baseline, target, local)', () => {
  function oracle(s: ExclusiveScenario) {
    const baseline: Files = {};
    for (const [p, c] of Object.entries(s.baseline.files)) {
      if (within(p, s.baseline.boundary) && within(p, s.target.boundary)) baseline[p] = c;
    }
    const target: Files = {};
    for (const [p, c] of Object.entries(s.target.files)) if (within(p, s.target.boundary)) target[p] = c;
    return { baseline, target };
  }

  // A path whose local content already equals the target's (or is absent
  // where the target removes it) has nothing to apply, so it is in neither
  // list (inst-cmp-skip-already-at-target).
  it('puts every path where baseline and target differ, and local is not already at the target, in exactly one of clean/conflicts', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const { changeSet } = await computeOk(s, projectFor(s));
        const { baseline, target } = oracle(s);
        const userDeleted = (p: string) => p in baseline && !(p in s.local);
        const paths = new Set([...Object.keys(baseline), ...Object.keys(target)]);
        for (const p of paths) {
          const differs = baseline[p] !== target[p];
          // Whether a changed file the developer deleted is reported at all,
          // and how, is the open question of #807, covered by the known-failure
          // test below, so this property does not pin today's answer.
          if (differs && userDeleted(p)) continue;
          const atTarget = (s.local[p] ?? null) === (target[p] ?? null);
          const occurrences =
            changeSet.clean.filter((e) => e.path === p).length + changeSet.conflicts.filter((e) => e.path === p).length;
          expect(occurrences).toBe(differs && !atTarget ? 1 : 0);
          if (!differs || atTarget) continue;
          const localSameAsBaseline = (s.local[p] ?? null) === (baseline[p] ?? null);
          const isConflict = changeSet.conflicts.some((e) => e.path === p);
          expect(isConflict).toBe(!localSameAsBaseline);
        }
        // Nothing appears that the oracle does not know about.
        for (const entry of [...changeSet.clean, ...changeSet.conflicts]) expect(paths.has(entry.path)).toBe(true);
      }),
    );
  });

  it('applying the clean entries never writes a path whose local content differs from the baseline, and lands the target', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const project = projectFor(s);
        const before = project.snapshot();
        const { changeSet, provenance, targetBoundary } = await computeOk(s, project);
        const result = await applyTo(project, changeSet, provenance, targetBoundary);
        expect(result.ok).toBe(true);
        const { baseline, target } = oracle(s);

        const mutated = new Set(project.mutations.map((m) => m.path.slice(ROOT.length + 1)));
        for (const p of mutated) {
          if (p === '.frontx/provenance.json') continue;
          const userDeleted = p in baseline && !(p in s.local);
          if (userDeleted) continue; // covered by the known-failure example below
          expect((s.local[p] ?? null) === (baseline[p] ?? null)).toBe(true);
        }
        for (const conflict of changeSet.conflicts) {
          const abs = `${ROOT}/${conflict.path}`;
          expect(project.files.get(abs)).toBe(before.get(abs));
        }
        for (const entry of changeSet.clean) {
          const abs = `${ROOT}/${entry.path}`;
          expect(project.files.get(abs)).toBe(entry.kind === 'remove' ? undefined : target[entry.path]);
        }
      }),
    );
  });

  it('recomputing after a conflict-free apply yields an empty change set', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const project = projectFor(s);
        const first = await computeOk(s, project);
        fc.pre(first.changeSet.conflicts.length === 0);
        await applyTo(project, first.changeSet, first.provenance, first.targetBoundary);
        const again = await computeFor(project, [s.baseline, s.target], s.target.version);
        expect(again.ok && again.changeSet).toMatchObject({ clean: [], conflicts: [] });
      }),
    );
  });

  // Known failure, tracked in #807 (cpt-frontx-algo-upgrade-changeset-compute,
  // inst-cmp-check-local-mod). Counterexample (shrunk): baseline {src/a.ts:
  // "x"}, target {src/a.ts: "y"}, local {} (the developer deleted src/a.ts).
  // The engine reads an absent file as "not modified" and reports a clean
  // modify, so approving the upgrade silently recreates the deleted file. The
  // instruction says "locally modified" without saying whether deletion counts.
  // Flip to `it` once #807 is resolved.
  it.fails('known failure #807: a template file the developer deleted is not recreated by an upgrade', async () => {
    const boundary: OwnershipBoundary = { exclusiveSubtrees: ['src'], sharedFiles: [] };
    const s: ExclusiveScenario = {
      baseline: { version: '1.0.0', boundary, files: { 'src/a.ts': 'x' } },
      target: { version: '2.0.0', boundary, files: { 'src/a.ts': 'y' } },
      local: {},
    };
    const project = projectFor(s);
    const { changeSet, provenance, targetBoundary } = await computeOk(s, project);
    await applyTo(project, changeSet, provenance, targetBoundary);
    expect(project.files.has(`${ROOT}/src/a.ts`)).toBe(false);
  });

  // Fixed in #806 (cpt-frontx-algo-upgrade-changeset-apply,
  // inst-app-record-pending). Counterexample the property found (shrunk):
  // baseline {src/a.ts: ""}, target {src/a.ts: "x"}, local {src/a.ts:
  // "edited:"}. The change set flags src/a.ts as a conflict, the developer
  // approves, and apply skips the file. Provenance moved to 2.0.0 with nothing
  // else, so the next compute reported nothing and the template change was
  // lost. Now the record keeps src/a.ts as a pending conflict, and the next
  // compute offers it again. The tests still accept the other fix #806
  // allowed (refusing approval while conflicts are open).
  const conflictScenario: ExclusiveScenario = {
    baseline: { version: '1.0.0', boundary: { exclusiveSubtrees: ['src'], sharedFiles: [] }, files: { 'src/a.ts': '' } },
    target: { version: '2.0.0', boundary: { exclusiveSubtrees: ['src'], sharedFiles: [] }, files: { 'src/a.ts': 'x' } },
    local: { 'src/a.ts': 'edited:' },
  };

  async function upgradeAcceptingEverything(s: ExclusiveScenario, project: MemProject) {
    return upgradeChangeSetReviewApproval(ROOT, s.target.version, {
      readProvenance: async () => firstRecord(project.files.get(PROV_PATH)),
      fetchFn: fetchServing([s.baseline, s.target]),
      readProjectFile: project.read,
      readContentItems: readResolvedContentItems,
      writeProjectFile: project.write,
      removeProjectFile: project.remove,
      writeProvenance: project.write,
      presentAndGetApproval: async () => 'approved',
    });
  }

  it('#806: a change left as a conflict is not lost by approving the upgrade (example)', async () => {
    const project = projectFor(conflictScenario);
    const applied = await upgradeAcceptingEverything(conflictScenario, project);
    // Fix A: approval refused while conflicts are open. Nothing else to check.
    if (applied.status !== 'applied') return;
    // Fix B: approval goes through, so the change must come back next time.
    expect(project.files.get(`${ROOT}/src/a.ts`)).toBe('edited:');
    const next = await computeFor(project, [conflictScenario.baseline, conflictScenario.target], '2.0.0');
    expect(next.ok && next.changeSet.conflicts.map((c) => c.path)).toEqual(['src/a.ts']);
  });

  // Only conflicts whose local content still differs from the target count: when
  // the developer's file already equals the target, nothing is lost by dropping
  // the conflict. Only ~3% of random scenarios reach a lost change, so the
  // shrunk counterexample stays in `examples` and always runs.
  it('#806: a change left as a conflict is not lost by approving the upgrade (property)', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const { target } = oracle(s);
        const project = projectFor(s);
        const first = await computeOk(s, project);
        const lost = first.changeSet.conflicts.filter((c) => (s.local[c.path] ?? null) !== (target[c.path] ?? null));
        fc.pre(lost.length > 0);
        const applied = await upgradeAcceptingEverything(s, project);
        if (applied.status !== 'applied') return;
        const next = await computeFor(project, [s.baseline, s.target], s.target.version);
        const reported = new Set(next.ok ? next.changeSet.conflicts.map((c) => c.path) : []);
        for (const c of lost) expect(reported.has(c.path)).toBe(true);
      }),
      { examples: [[conflictScenario]] },
    );
  });

  // The #806 rule end to end (inst-app-record-pending,
  // inst-cmp-for-each-pending): the record always moves to the target and keeps
  // each conflict left unresolved, and recomputing offers exactly those again —
  // no clean change already applied, every conflict whose file still differs
  // from the target.
  it('after an approved upgrade, recomputing offers exactly the conflicts still left and nothing already applied', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const { target } = oracle(s);
        const project = projectFor(s);
        const first = await computeOk(s, project);
        const applied = await upgradeAcceptingEverything(s, project);
        expect(applied.status).toBe('applied');
        const left = first.changeSet.conflicts.map((c) => c.path).filter((p) => (s.local[p] ?? null) !== (target[p] ?? null));
        const stored = firstRecord(project.files.get(PROV_PATH));
        expect(stored?.scaffoldedFromVersion).toBe(s.target.version);
        expect((stored?.pendingConflicts ?? []).map((e) => e.path).sort()).toEqual(
          first.changeSet.conflicts.map((c) => c.path).sort(),
        );
        const next = await computeFor(project, [s.baseline, s.target], s.target.version);
        expect(next.ok).toBe(true);
        if (!next.ok) return;
        expect(next.changeSet.clean).toEqual([]);
        expect(next.changeSet.conflicts.map((c) => c.path).sort()).toEqual([...left].sort());
        for (const c of next.changeSet.conflicts) expect(c.pending).toBe(true);
      }),
      { examples: [[conflictScenario]] },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Apply is all-or-nothing
// ---------------------------------------------------------------------------

describe('apply is all-or-nothing', () => {
  it('an injected failure at any mutation index leaves files and provenance byte-identical', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const probe = projectFor(s);
        const { changeSet, provenance, targetBoundary } = await computeOk(s, probe);
        const planned = new MemProject(probe.files);
        await applyTo(planned, changeSet, provenance, targetBoundary);
        const total = planned.mutationTotal;

        for (let failAt = 0; failAt < total; failAt++) {
          const project = projectFor(s);
          const before = project.snapshot();
          project.failAtMutation = failAt;
          const result = await applyTo(project, changeSet, provenance, targetBoundary);
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.unrestoredPaths).toBeUndefined();
          expect(project.files).toEqual(before);
        }
      }),
    );
  });

  it('rollback(apply(S)) restores S exactly', async () => {
    await fc.assert(
      fc.asyncProperty(exclusiveScenario, async (s) => {
        const project = projectFor(s);
        const before = project.snapshot();
        const { changeSet, provenance, targetBoundary } = await computeOk(s, project);
        const applied = await applyTo(project, changeSet, provenance, targetBoundary);
        if (!applied.ok) throw new Error(applied.message);
        const rolledBack = await rollbackChangeSet(applied.snapshot, ROOT, {
          writeProjectFile: project.write,
          removeProjectFile: project.remove,
        });
        expect(rolledBack.ok).toBe(true);
        expect(project.files).toEqual(before);
      }),
    );
  });

  // The spec's failure model covers a failed write; a failed restore must be
  // reported as such, not as restored (inst-app-return-restore-incomplete).
  it('reports unrestored paths when the restore itself fails', async () => {
    const s: ExclusiveScenario = {
      baseline: { version: '1.0.0', boundary: { exclusiveSubtrees: ['src'], sharedFiles: [] }, files: { 'src/a.ts': 'x', 'src/b.ts': 'y' } },
      target: { version: '2.0.0', boundary: { exclusiveSubtrees: ['src'], sharedFiles: [] }, files: { 'src/a.ts': 'x2', 'src/b.ts': 'y2' } },
      local: { 'src/a.ts': 'x', 'src/b.ts': 'y' },
    };
    const project = projectFor(s);
    const { changeSet, provenance, targetBoundary } = await computeOk(s, project);
    let calls = 0;
    const result = await applyChangeSet(changeSet, ROOT, provenance, {
      readProjectFile: project.read,
      writeProjectFile: async (p, c) => {
        calls++;
        // second write (src/b.ts) fails, and so does restoring src/a.ts afterwards
        if (calls === 2 || p === `${ROOT}/src/a.ts` && calls > 2) throw new Error('disk error');
        project.files.set(p, c);
      },
      removeProjectFile: project.remove,
      writeProvenance: project.write,
    }, targetBoundary);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.unrestoredPaths).toEqual([`${ROOT}/src/a.ts`]);
    expect(result.message).not.toMatch(/was restored/);
  });
});
