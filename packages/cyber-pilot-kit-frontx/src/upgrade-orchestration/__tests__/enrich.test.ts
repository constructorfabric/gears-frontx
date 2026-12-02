// @cpt-algo:cpt-frontx-algo-ai-upgrade-orchestration-enrich:p1
// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-flow-complete:p1
// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1
//
// PLAN CORRECTION (2026-07-14) — REOPENED: no import from the CLI package.
// `enrichUpgradeChangeSet` is now a pure function over an already-computed
// `ChangeSet` (as received from the `frontx upgrade` command surface); these
// tests exercise it with locally constructed fixtures, never the real engine.
import { describe, it, expect } from 'vitest';
import { enrichUpgradeChangeSet, computeChangeImpact, computeDownstreamEffects } from '../enrich.js';
import type { ChangeSet, SelectedTemplate } from '../types.js';

const SELECTED_TEMPLATE: SelectedTemplate = {
  name: 'my-template',
  origin: 'path:./templates/my-template',
  version: '1.0.0',
  targets: ['apps/web'],
};

const RESOLVED_CHANGESET: ChangeSet = {
  templateIdentity: 'my-template',
  baselineVersion: '1.0.0',
  targetVersion: '2.0.0',
  clean: [{ kind: 'add', path: 'src/new.ts', content: 'x' }],
  conflicts: [
    { path: 'src/App.tsx', templateKind: 'modify', templateContent: 'v2', localContent: 'local-edit' },
  ],
};

const EMPTY_CHANGESET: ChangeSet = {
  templateIdentity: 'my-template',
  baselineVersion: '1.0.0',
  targetVersion: '1.0.0',
  clean: [],
  conflicts: [],
};

describe('computeChangeImpact', () => {
  // inst-impact-analysis
  it('flags conflicts as requiring attention, clean entries as not', () => {
    const impact = computeChangeImpact(RESOLVED_CHANGESET);
    expect(impact.entries).toHaveLength(2);
    expect(impact.entries.find((e) => e.path === 'src/new.ts')?.requiresAttention).toBe(false);
    expect(impact.entries.find((e) => e.path === 'src/App.tsx')?.requiresAttention).toBe(true);
  });
});

describe('computeDownstreamEffects', () => {
  // inst-downstream-assess
  it('surfaces one incompatibility message per conflict', () => {
    const assessment = computeDownstreamEffects(RESOLVED_CHANGESET);
    expect(assessment.incompatibilities).toHaveLength(1);
    expect(assessment.incompatibilities[0]).toContain('src/App.tsx');
  });

  it('reports no incompatibilities when there are no conflicts', () => {
    const changeSet: ChangeSet = { ...RESOLVED_CHANGESET, conflicts: [] };
    expect(computeDownstreamEffects(changeSet).incompatibilities).toHaveLength(0);
  });
});

describe('enrichUpgradeChangeSet (pure enrichment over an already-computed change set)', () => {
  // inst-receive-changeset / inst-combine-results / inst-return-enriched
  it('enriches a resolved, non-empty change set with impact analysis and downstream assessment', () => {
    const result = enrichUpgradeChangeSet(RESOLVED_CHANGESET, SELECTED_TEMPLATE);
    expect(result.status).toBe('enriched');
    if (result.status !== 'enriched') return;
    expect(result.package.changeSet.targetVersion).toBe('2.0.0');
    expect(result.package.impactAnalysis.entries.length).toBeGreaterThan(0);
    expect(result.package.downstreamAssessment).toBeDefined();
  });

  // inst-extract-provenance / inst-combine-results — enrichment reflects the SELECTED template's
  // templates[name] entry (name, origin, version, targets), not any other entry in the document
  it('combines the SELECTED template\'s name, origin, version, and targets into the enriched package', () => {
    const otherSelection: SelectedTemplate = {
      name: 'other-template',
      origin: 'path:./templates/other-template',
      version: '3.4.0',
      targets: ['apps/admin'],
    };
    const result = enrichUpgradeChangeSet(RESOLVED_CHANGESET, otherSelection);
    expect(result.status).toBe('enriched');
    if (result.status !== 'enriched') return;
    expect(result.package.selectedTemplate).toEqual(otherSelection);
  });

  // The AI bundle is overwritten whole: a plan whose only effects are AI changes
  // must still show them, flagged where local bytes are replaced or removed.
  describe('an AI-only plan (no file operations, no conflicts)', () => {
    const AI_ONLY: ChangeSet = {
      templateIdentity: 'my-template', baselineVersion: '1.0.0', targetVersion: '1.0.0', clean: [], conflicts: [],
      plan: {
        name: 'my-template', from: { origin: 'o', version: '1.0.0' }, to: { origin: 'o', version: '1.0.0' }, targets: ['.'],
        operations: [{ target: '.', path: 'a.ts', op: 'UNCHANGED' }], skipped: [],
        ai: {
          destination: '.frontx/ai/my-template',
          changes: [
            { path: 'guide.md', kind: 'replace' }, { path: 'mine.md', kind: 'local-only' }, { path: 'new.md', kind: 'add' },
            { path: 'same.md', kind: 'unchanged' }, { path: 'dir', kind: 'local-only-directory' },
          ],
          files: [], existing: [],
        },
      },
    };

    it('lists the AI changes in the impact analysis, flagging replaced and removed files', () => {
      const entries = computeChangeImpact(AI_ONLY).entries;
      const byPath = Object.fromEntries(entries.map((entry) => [entry.path, entry]));
      expect(byPath['.frontx/ai/my-template/guide.md']).toEqual({ path: '.frontx/ai/my-template/guide.md', kind: 'modify', requiresAttention: true });
      expect(byPath['.frontx/ai/my-template/mine.md']).toMatchObject({ kind: 'remove', requiresAttention: true });
      expect(byPath['.frontx/ai/my-template/dir']).toMatchObject({ kind: 'remove', requiresAttention: true });
      expect(byPath['.frontx/ai/my-template/new.md']).toMatchObject({ kind: 'add', requiresAttention: false });
      expect(byPath['.frontx/ai/my-template/same.md']).toBeUndefined();
    });

    it('states in the downstream assessment which AI files are overwritten or deleted', () => {
      const text = computeDownstreamEffects(AI_ONLY).incompatibilities.join('\n');
      expect(text).toContain('.frontx/ai/my-template/guide.md');
      expect(text).toContain('.frontx/ai/my-template/mine.md');
      expect(text).not.toContain('new.md');
      expect(text).not.toContain('same.md');
    });

    it('delivers a package with the complete plan text, so a presenter cannot show less than the digest covers', () => {
      const result = enrichUpgradeChangeSet(AI_ONLY, SELECTED_TEMPLATE);
      if (result.status !== 'enriched') throw new Error('an AI-only plan must reach review');
      expect(JSON.parse(result.package.reviewText).plan.ai.changes).toHaveLength(5);
    });
  });

  it('always carries reviewText, listing clean and conflicting paths when there is no plan', () => {
    const result = enrichUpgradeChangeSet(RESOLVED_CHANGESET, SELECTED_TEMPLATE);
    if (result.status !== 'enriched') throw new Error('expected enriched');
    expect(JSON.parse(result.package.reviewText)).toEqual({
      clean: [{ kind: 'add', path: 'src/new.ts' }],
      conflicts: [{ kind: 'modify', path: 'src/App.tsx' }],
    });
  });

  // inst-check-empty / inst-empty-signal
  it('returns the empty signal when the change set has no clean/conflict entries', () => {
    const result = enrichUpgradeChangeSet(EMPTY_CHANGESET, SELECTED_TEMPLATE);
    expect(result.status).toBe('empty');
  });
});
