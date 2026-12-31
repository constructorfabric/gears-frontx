// @cpt-algo:cpt-frontx-algo-cli-scaffolding-conflict-check:p1
// @cpt-dod:cpt-frontx-dod-cli-scaffolding-conflict-check:p1
import { describe, it, expect } from 'vitest';
import { checkAssemblyConflicts } from '../scaffold/conflict';
import type { ContributionEntry, StagedAssembly } from '../scaffold/types';
import type { OccupiedBoundaryEntry } from '../scaffold/state';
import type { OwnershipBoundary } from '../manifest/types';

function contribution(
  templateName: string,
  boundaries: OwnershipBoundary,
): ContributionEntry {
  return { templateName, files: [], ownershipBoundaries: boundaries };
}

function assemblyOf(...contributions: ContributionEntry[]): StagedAssembly {
  return { contributions };
}

const noSharedFiles: OwnershipBoundary['sharedFiles'] = [];

describe('checkAssemblyConflicts — F12 pre-flight assembly conflict check (cpt-frontx-algo-cli-scaffolding-conflict-check)', () => {
  // (a) A non-conflicting assembly PASSES — inst-cc-return-pass.
  it('(a) passes a non-conflicting assembly — disjoint exclusive subtrees, no already-occupied boundaries', () => {
    const assembly = assemblyOf(
      contribution('template-a', { exclusiveSubtrees: ['template-a/'], sharedFiles: noSharedFiles }),
      contribution('template-b', { exclusiveSubtrees: ['template-b/'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(true);
  });

  // (e) Overlapping exclusive subtrees are REFUSED pre-write — preserved
  // inst-cc-if-subtree-clash / inst-cc-record-subtree-conflict / inst-cc-return-conflict.
  it('(e) refuses the whole assembly when two templates claim the same exclusive subtree', () => {
    const assembly = assemblyOf(
      contribution('template-a', { exclusiveSubtrees: ['shared-subtree/'], sharedFiles: noSharedFiles }),
      contribution('template-b', { exclusiveSubtrees: ['shared-subtree/'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'shared-subtree/', contestants: ['template-a', 'template-b'] },
    ]);
  });

  // inst-cc-if-subtree-clash / inst-cc-record-subtree-conflict.
  it('refuses two templates whose exclusive subtrees nest, naming both claims and both templates', () => {
    const assembly = assemblyOf(
      contribution('outer-template', { exclusiveSubtrees: ['src/'], sharedFiles: noSharedFiles }),
      contribution('inner-template', { exclusiveSubtrees: ['src/config/'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'src/ overlaps src/config/', contestants: ['outer-template', 'inner-template'] },
    ]);
  });

  it('refuses the same directory claimed under two spellings — with and without a trailing slash', () => {
    const assembly = assemblyOf(
      contribution('template-a', { exclusiveSubtrees: ['src/'], sharedFiles: noSharedFiles }),
      contribution('template-b', { exclusiveSubtrees: ['src'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'src/ overlaps src', contestants: ['template-a', 'template-b'] },
    ]);
  });

  // The manifest contract now refuses a degenerate claim (issue #546), but the
  // check takes boundaries as given and must stay sane if one reaches it: the
  // assembler hands it no file: `src//` matches no
  // content path. Refusing an assembly over it would be a refusal naming ground
  // that no template can occupy and no developer can vacate — the claim is not
  // a near-miss for `src`, it is a claim on nothing. The two claims here are
  // DISTINCT declarations, which is what the pass is scoped to.
  it('passes a claim that addresses no location, rather than reading it as a near-miss for the subtree it resembles', () => {
    const assembly = assemblyOf(
      contribution('degenerate-template', { exclusiveSubtrees: ['src//'], sharedFiles: noSharedFiles }),
      contribution('real-template', { exclusiveSubtrees: ['src/'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(true);
  });

  // The other side of that scoping, and the reason the degenerate pass cannot be
  // written as "a claim on nothing never contests": one declaration written by
  // two templates is a contest whatever it addresses. Passing it would leave the
  // assembler contributing no file for either template while apply reports
  // success and writes a provenance record per template: ownership recorded
  // over ground the repository never received.
  it('refuses two templates that declare the identical claim, even when that claim addresses no location', () => {
    const assembly = assemblyOf(
      contribution('template-a', { exclusiveSubtrees: ['src//'], sharedFiles: noSharedFiles }),
      contribution('template-b', { exclusiveSubtrees: ['src//'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([{ ground: 'src//', contestants: ['template-a', 'template-b'] }]);
  });

  // The bound on the widened refusal: these assemblies write to no common file.
  it('passes two claims that share a string prefix without sharing a path segment', () => {
    const assembly = assemblyOf(
      contribution('template-a', { exclusiveSubtrees: ['src/', 'lib'], sharedFiles: noSharedFiles }),
      contribution('template-b', { exclusiveSubtrees: ['src-app/', 'library.ts'], sharedFiles: noSharedFiles }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(true);
  });

  // The add flow's whole reason for submitting the occupied set: a new template
  // whose claim swallows an already-applied template's subtree is arbitrated
  // here, before any write, rather than discovered by materialization
  // overwriting the occupant's files.
  it('refuses a staged claim that nests around an exclusive subtree an already-applied template occupies', () => {
    const assembly = assemblyOf(
      contribution('new-template', { exclusiveSubtrees: ['src-app/'], sharedFiles: noSharedFiles }),
    );
    const alreadyOccupied: OccupiedBoundaryEntry[] = [
      {
        templateName: 'existing-template',
        boundary: { exclusiveSubtrees: ['src-app/app/'], sharedFiles: noSharedFiles },
      },
    ];

    const verdict = checkAssemblyConflicts(assembly, alreadyOccupied);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'src-app/ overlaps src-app/app/', contestants: ['new-template', 'existing-template'] },
    ]);
  });

  // (a) Two `exclusive` claims on the same shared-file path are REFUSED —
  // inst-cc-if-exclusive-clash / inst-cc-record-exclusive-conflict.
  it('(a) refuses two exclusive claims on the same shared-file path', () => {
    const assembly = assemblyOf(
      contribution('template-a', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
      contribution('template-b', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'package.json', contestants: ['template-a', 'template-b'] },
    ]);
  });

  // (b) One `exclusive` + one `region-union` claim on the same shared-file
  // path are REFUSED — whole-file ownership cannot be shared —
  // inst-cc-if-exclusive-clash / inst-cc-record-exclusive-conflict.
  it('(b) refuses one exclusive + one region-union claim on the same shared-file path', () => {
    const assembly = assemblyOf(
      contribution('template-a', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'tsconfig.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
      contribution('template-b', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'tsconfig.json', mergeStrategy: 'region-union', ownedRegions: ['compilerOptions.paths'] }],
      }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'tsconfig.json', contestants: ['template-a', 'template-b'] },
    ]);
  });

  // (c) Two `region-union` claims on the same path with the SAME declared
  // region key are REFUSED — inst-cc-if-region-key-clash /
  // inst-cc-record-region-conflict; the ground folds path + region key.
  it('(c) refuses two region-union claims on the same path with the same declared region key', () => {
    const assembly = assemblyOf(
      contribution('template-a', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts.build'] }],
      }),
      contribution('template-b', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts.build'] }],
      }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'package.json#scripts.build', contestants: ['template-a', 'template-b'] },
    ]);
  });

  // (d) Two `region-union` claims on the same path with DISJOINT declared
  // region keys are NOT a clash — inst-cc-return-pass.
  it('(d) accepts two region-union claims on the same path with disjoint declared region keys', () => {
    const assembly = assemblyOf(
      contribution('template-a', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts.build'] }],
      }),
      contribution('template-b', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts.test'] }],
      }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);
    expect(verdict.ok).toBe(true);
  });

  // A staged template clashing with an ALREADY-APPLIED template's occupied
  // boundary is refused too — the check compares the staged assembly against
  // what the repository already holds, not just within the staged set.
  it('refuses a staged template that claims an exclusive subtree an already-applied template occupies', () => {
    const assembly = assemblyOf(
      contribution('new-template', { exclusiveSubtrees: ['already-owned/'], sharedFiles: noSharedFiles }),
    );
    const alreadyOccupied: OccupiedBoundaryEntry[] = [
      { templateName: 'existing-template', boundary: { exclusiveSubtrees: ['already-owned/'], sharedFiles: noSharedFiles } },
    ];

    const verdict = checkAssemblyConflicts(assembly, alreadyOccupied);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual([
      { ground: 'already-owned/', contestants: ['new-template', 'existing-template'] },
    ]);
  });

  // The refusal report NAMES each contested ground and its contesting
  // templates for MULTIPLE simultaneous conflicts — never silently merges.
  it('names every contested ground and its contesting templates when multiple conflicts exist', () => {
    const assembly = assemblyOf(
      contribution('template-a', {
        exclusiveSubtrees: ['dup-subtree/'],
        sharedFiles: [{ path: 'tsconfig.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
      contribution('template-b', {
        exclusiveSubtrees: ['dup-subtree/'],
        sharedFiles: [{ path: 'tsconfig.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
    );

    const verdict = checkAssemblyConflicts(assembly, []);

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.conflicts).toEqual(
      expect.arrayContaining([
        { ground: 'dup-subtree/', contestants: ['template-a', 'template-b'] },
        { ground: 'tsconfig.json', contestants: ['template-a', 'template-b'] },
      ]),
    );
    expect(verdict.conflicts).toHaveLength(2);
  });

  // Issue #546 shape 2 — inst-cc-if-cross-kind-clash / inst-cc-record-cross-kind-conflict.
  // An exclusive subtree admits no other writer at any depth, so a shared file
  // another template declares inside it is contested whatever its strategy.
  it.each(['exclusive', 'region-union'] as const)(
    'refuses a %s shared file declared inside another template\'s exclusive subtree, naming both',
    (mergeStrategy) => {
      const assembly = assemblyOf(
        contribution('owner', { exclusiveSubtrees: ['src/'], sharedFiles: noSharedFiles }),
        contribution('sharer', {
          exclusiveSubtrees: [],
          sharedFiles: [{ path: 'src/config.json', mergeStrategy, ownedRegions: mergeStrategy === 'exclusive' ? [] : ['k'] }],
        }),
      );

      expect(checkAssemblyConflicts(assembly, [])).toEqual({
        ok: false,
        conflicts: [{ ground: 'src/ contains shared file src/config.json', contestants: ['owner', 'sharer'] }],
      });
    },
  );

  it('names the shared file first when the template holding it is listed first', () => {
    const assembly = assemblyOf(
      contribution('sharer', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts'] }],
      }),
      contribution('owner', { exclusiveSubtrees: ['package.json'], sharedFiles: noSharedFiles }),
    );

    expect(checkAssemblyConflicts(assembly, [])).toEqual({
      ok: false,
      conflicts: [{ ground: 'shared file package.json lies inside package.json', contestants: ['sharer', 'owner'] }],
    });
  });

  it('refuses a staged shared file inside an already-applied template\'s exclusive subtree, and the reverse', () => {
    const occupiedOwner: OccupiedBoundaryEntry[] = [
      { templateName: 'applied-owner', boundary: { exclusiveSubtrees: ['cfg'], sharedFiles: noSharedFiles } },
    ];
    const stagedSharer = assemblyOf(
      contribution('new-sharer', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'cfg/app.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
    );
    expect(checkAssemblyConflicts(stagedSharer, occupiedOwner)).toEqual({
      ok: false,
      conflicts: [{ ground: 'shared file cfg/app.json lies inside cfg', contestants: ['new-sharer', 'applied-owner'] }],
    });

    const occupiedSharer: OccupiedBoundaryEntry[] = [
      {
        templateName: 'applied-sharer',
        boundary: { exclusiveSubtrees: [], sharedFiles: [{ path: 'cfg/app.json', mergeStrategy: 'region-union', ownedRegions: ['k'] }] },
      },
    ];
    const stagedOwner = assemblyOf(contribution('new-owner', { exclusiveSubtrees: ['cfg/'], sharedFiles: noSharedFiles }));
    expect(checkAssemblyConflicts(stagedOwner, occupiedSharer)).toEqual({
      ok: false,
      conflicts: [{ ground: 'cfg/ contains shared file cfg/app.json', contestants: ['new-owner', 'applied-sharer'] }],
    });
  });

  it('passes a shared file whose path only shares a string prefix with another template\'s subtree', () => {
    const assembly = assemblyOf(
      contribution('owner', { exclusiveSubtrees: ['src'], sharedFiles: noSharedFiles }),
      contribution('sharer', {
        exclusiveSubtrees: [],
        sharedFiles: [
          { path: 'src-app/config.json', mergeStrategy: 'exclusive', ownedRegions: [] },
          { path: 'srcx.json', mergeStrategy: 'region-union', ownedRegions: ['k'] },
        ],
      }),
    );

    expect(checkAssemblyConflicts(assembly, []).ok).toBe(true);
  });

  // inst-cc-if-cross-kind-clash, ancestor half: a path cannot be a file and the
  // directory holding another template's subtree at once.
  it.each([
    { subtree: 'src/config/', shared: 'src' },
    { subtree: 'src/config/deep', shared: 'src/config' },
  ])('refuses shared file $shared as a parent path of another template\'s subtree $subtree, in both orders', ({ subtree, shared }) => {
    const owner = contribution('owner', { exclusiveSubtrees: [subtree], sharedFiles: noSharedFiles });
    const sharer = contribution('sharer', {
      exclusiveSubtrees: [],
      sharedFiles: [{ path: shared, mergeStrategy: 'exclusive', ownedRegions: [] }],
    });

    expect(checkAssemblyConflicts(assemblyOf(sharer, owner), [])).toEqual({
      ok: false,
      conflicts: [{ ground: `shared file ${shared} is a parent path of ${subtree}`, contestants: ['sharer', 'owner'] }],
    });
    expect(checkAssemblyConflicts(assemblyOf(owner, sharer), [])).toEqual({
      ok: false,
      conflicts: [{ ground: `${subtree} lies under shared file ${shared}`, contestants: ['owner', 'sharer'] }],
    });
  });

  it('passes a shared file that only shares a string prefix with the parent of another template\'s subtree', () => {
    const assembly = assemblyOf(
      contribution('sharer', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'src', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
      contribution('owner', { exclusiveSubtrees: ['src-app/config/'], sharedFiles: noSharedFiles }),
    );

    expect(checkAssemblyConflicts(assembly, []).ok).toBe(true);
  });

  // A record written before manifest validation refused these spellings keeps
  // them. No content path equals or lies under one, so it holds no ground.
  it.each(['src//', 'src/', 'src//config.json', './src/config.json', 'src/./config.json', 'src/../src/config.json'])(
    'passes a staged subtree against a recorded shared-file path %j that addresses no file',
    (path) => {
      const assembly = assemblyOf(contribution('owner', { exclusiveSubtrees: ['src'], sharedFiles: noSharedFiles }));
      const occupied: OccupiedBoundaryEntry[] = [
        {
          templateName: 'legacy',
          boundary: { exclusiveSubtrees: [], sharedFiles: [{ path, mergeStrategy: 'exclusive', ownedRegions: [] }] },
        },
      ];

      expect(checkAssemblyConflicts(assembly, occupied).ok).toBe(true);
    },
  );

  // Manifest validation refuses these spellings today, but on Unix each one
  // names a real file or directory, so an older record still holds its ground.
  it.each(['src/foo:bar', 'src/foo\\bar', 'src/ foo', 'src/foo '])(
    'refuses a staged subtree against a recorded shared-file path %j that can name a real file',
    (path) => {
      const assembly = assemblyOf(contribution('owner', { exclusiveSubtrees: ['src'], sharedFiles: noSharedFiles }));
      const occupied: OccupiedBoundaryEntry[] = [
        {
          templateName: 'legacy',
          boundary: { exclusiveSubtrees: [], sharedFiles: [{ path, mergeStrategy: 'exclusive', ownedRegions: [] }] },
        },
      ];

      expect(checkAssemblyConflicts(assembly, occupied)).toEqual({
        ok: false,
        conflicts: [{ ground: `src contains shared file ${path}`, contestants: ['owner', 'legacy'] }],
      });
    },
  );

  it.each(['src/foo:bar', 'src/foo:bar/'])('refuses a staged shared file against a recorded subtree %j that can name a real directory', (subtree) => {
    const assembly = assemblyOf(
      contribution('sharer', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'src', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
    );
    const occupied: OccupiedBoundaryEntry[] = [
      { templateName: 'legacy', boundary: { exclusiveSubtrees: [subtree], sharedFiles: noSharedFiles } },
    ];

    expect(checkAssemblyConflicts(assembly, occupied)).toEqual({
      ok: false,
      conflicts: [{ ground: `shared file src is a parent path of ${subtree}`, contestants: ['sharer', 'legacy'] }],
    });
  });

  it.each(['src//', 'src//config', 'src/./config', 'src/../src/config'])('passes a staged shared file against a recorded subtree %j that addresses no file', (subtree) => {
    const assembly = assemblyOf(
      contribution('sharer', {
        exclusiveSubtrees: [],
        sharedFiles: [{ path: 'src', mergeStrategy: 'exclusive', ownedRegions: [] }],
      }),
    );
    const occupied: OccupiedBoundaryEntry[] = [
      { templateName: 'legacy', boundary: { exclusiveSubtrees: [subtree], sharedFiles: noSharedFiles } },
    ];

    expect(checkAssemblyConflicts(assembly, occupied).ok).toBe(true);
  });

  // inst-cc-if-shared-file-nesting / inst-cc-record-shared-file-nesting
  it.each(['exclusive', 'region-union'])('refuses two %s shared files that nest, in both orders', (mergeStrategy) => {
    const sharing = (name: string, path: string) =>
      contribution(name, { exclusiveSubtrees: [], sharedFiles: [{ path, mergeStrategy, ownedRegions: [name] }] });
    const outer = sharing('outer', 'src');
    const inner = sharing('inner', 'src/a.json');

    expect(checkAssemblyConflicts(assemblyOf(outer, inner), [])).toEqual({
      ok: false,
      conflicts: [{ ground: 'shared file src is a parent path of shared file src/a.json', contestants: ['outer', 'inner'] }],
    });
    expect(checkAssemblyConflicts(assemblyOf(inner, outer), [])).toEqual({
      ok: false,
      conflicts: [{ ground: 'shared file src/a.json lies under shared file src', contestants: ['inner', 'outer'] }],
    });
  });

  it.each(['src-app/a.json', 'src//a.json', 'src//'])('passes shared file src against a recorded shared file %j', (path) => {
    const sharing = (shared: string): OwnershipBoundary => ({
      exclusiveSubtrees: [],
      sharedFiles: [{ path: shared, mergeStrategy: 'exclusive', ownedRegions: [] }],
    });

    expect(
      checkAssemblyConflicts(assemblyOf(contribution('sharer', sharing('src'))), [{ templateName: 'recorded', boundary: sharing(path) }]).ok,
    ).toBe(true);
  });

  it('refuses BEFORE any file write — the verdict carries no write side-effect and materialization must gate on it', async () => {
    const assembly = assemblyOf(
      contribution('template-a', { exclusiveSubtrees: ['collide/'], sharedFiles: noSharedFiles }),
      contribution('template-b', { exclusiveSubtrees: ['collide/'], sharedFiles: noSharedFiles }),
    );
    const writes: string[] = [];
    const materializeFn = async () => {
      writes.push('materialized');
    };

    const verdict = checkAssemblyConflicts(assembly, []);
    // Simulates the real gate: runAssemblyOp only calls materializeFn when the
    // verdict is ok — a refused verdict must never be followed by a write.
    if (verdict.ok) {
      await materializeFn();
    }

    expect(verdict.ok).toBe(false);
    expect(writes).toHaveLength(0);
  });
});
