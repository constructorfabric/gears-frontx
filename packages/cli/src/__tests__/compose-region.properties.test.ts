// Property-based checks (fast-check) for the shared-file region machinery:
//  - region frame property of applying a region-scoped entry
//    (cpt-frontx-algo-upgrade-changeset-apply, inst-app-apply-entry), and
//  - pre-flight completeness: a passing conflict check means compose never
//    reaches its "the pre-flight check should have refused this" refusals
//    (cpt-frontx-algo-cli-scaffolding-conflict-check,
//    cpt-frontx-algo-cli-scaffolding-compose-shared-files).
// @cpt-algo:cpt-frontx-algo-upgrade-changeset-apply:p1
// @cpt-algo:cpt-frontx-algo-cli-scaffolding-compose-shared-files:p1
// @cpt-algo:cpt-frontx-algo-cli-scaffolding-conflict-check:p1
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { extractOwnedRegion, composeSharedFiles } from '../scaffold/compose-shared-files';
import { checkAssemblyConflicts } from '../scaffold/conflict';
import { isWithinDeclaredBoundaries } from '../scaffold/assembler';
import type { OwnershipBoundary } from '../manifest/types';
import type { ContributionEntry, StagedAssembly } from '../scaffold/types';
import type { OccupiedBoundaryEntry } from '../scaffold/state';
import type { ChangeSet, ProvenanceRecord } from '../upgrade/types';
import { IDENTITY, MemProject, PROV_PATH, ROOT, applyTo, provenanceJson } from './helpers/pbt-upgrade-harness';

// ---------------------------------------------------------------------------
// Property 4 — region frame
// ---------------------------------------------------------------------------

// Identities and keys prefix each other on purpose ("scripts"/"scripts-dev",
// "my-template"/"my-template-b"), and one key carries a colon.
const IDENTITIES = [IDENTITY, 'my-template-b', 'other'];
const KEYS = ['s', 'sc', 'scripts', 'scripts-dev', 'a:b'];
const STYLES = [
  { open: '// ', close: '' },
  { open: '# ', close: '' },
  { open: '<!-- ', close: ' -->' },
] as const;

const filler = fc.constantFrom('', 'plain', '{"k": 1}', 'frontx:regional note', 'see frontx:endregionally', '  indented');

interface Block {
  identity: string;
  key: string;
  body: string[];
  style: (typeof STYLES)[number];
}

function blockLines(block: Block): string[] {
  const { open, close } = block.style;
  return [
    `${open}frontx:region ${block.identity}:${block.key}${close}`,
    ...block.body,
    `${open}frontx:endregion ${block.identity}:${block.key}${close}`,
  ];
}

interface Layout {
  content: string;
  eol: string;
  // 0-based line index of each block's begin and end marker, by "identity|key"
  spans: Map<string, { begin: number; end: number }>;
  blocks: Block[];
}

const blockArb = (identity: string, key: string): fc.Arbitrary<Block> =>
  fc.record({
    identity: fc.constant(identity),
    key: fc.constant(key),
    body: fc.array(filler, { maxLength: 3 }),
    style: fc.constantFrom(...STYLES),
  });

const layoutArb: fc.Arbitrary<Layout> = fc
  .tuple(
    fc.subarray(IDENTITIES.flatMap((id) => KEYS.map((key) => [id, key] as const))),
    fc.constantFrom('\n', '\r\n'),
    fc.boolean(),
  )
  .chain(([pairs, eol, trailingEol]) =>
    fc
      .tuple(
        fc.tuple(...pairs.map(([id, key]) => blockArb(id, key))),
        fc.array(fc.array(filler, { maxLength: 2 }), { minLength: pairs.length + 1, maxLength: pairs.length + 1 }),
      )
      .map(([blocks, gaps]): Layout => {
        const lines: string[] = [];
        const spans = new Map<string, { begin: number; end: number }>();
        const blockList: Block[] = [...blocks];
        blockList.forEach((block, index) => {
          lines.push(...gaps[index]);
          const begin = lines.length;
          lines.push(...blockLines(block));
          spans.set(`${block.identity}|${block.key}`, { begin, end: lines.length - 1 });
        });
        lines.push(...gaps[blockList.length]);
        // Every line but the last keeps the file's own line terminator, so a
        // CRLF file has a "\r" at the end of each line a "\n" split leaves.
        const content = lines.join(eol) + (trailingEol && lines.length > 0 ? eol : '');
        return { content, eol, spans, blocks: blockList };
      }),
  );

describe('region-scoped apply keeps the frame of the file (inst-app-apply-entry)', () => {
  async function applyRegion(content: string | null, key: string, block: string | undefined) {
    const project = new MemProject();
    project.files.set(PROV_PATH, provenanceJson('1.0.0'));
    if (content !== null) project.files.set(`${ROOT}/cfg.txt`, content);
    const changeSet: ChangeSet = {
      templateIdentity: IDENTITY,
      baselineVersion: '1.0.0',
      targetVersion: '2.0.0',
      clean: [
        block === undefined
          ? { kind: 'remove', path: 'cfg.txt', regionKey: key }
          : { kind: 'modify', path: 'cfg.txt', content: block, regionKey: key },
      ],
      conflicts: [],
    };
    const provenance: ProvenanceRecord = { templateIdentity: IDENTITY, scaffoldedFromVersion: '1.0.0', sourceSpec: 'x' };
    const result = await applyTo(project, changeSet, provenance);
    expect(result.ok).toBe(true);
    return project.files.get(`${ROOT}/cfg.txt`);
  }

  it('replaces only the lines of the (identity, key) span, whatever the line endings or key prefixes', async () => {
    await fc.assert(
      fc.asyncProperty(
        layoutArb,
        fc.constantFrom(...KEYS),
        fc.array(filler, { maxLength: 3 }),
        fc.constantFrom(...STYLES),
        async (layout, key, newBody, style) => {
          const newBlock = blockLines({ identity: IDENTITY, key, body: newBody, style }).join(layout.eol);
          const result = await applyRegion(layout.content, key, newBlock);
          expect(result).toBeDefined();
          const out = result as string;

          const oldLines = layout.content.split('\n');
          const outLines = out.split('\n');
          const span = layout.spans.get(`${IDENTITY}|${key}`);

          if (span) {
            const before = oldLines.slice(0, span.begin);
            const after = oldLines.slice(span.end + 1);
            expect(outLines.slice(0, before.length)).toEqual(before);
            expect(outLines.slice(outLines.length - after.length)).toEqual(after);
          } else {
            // Region absent: nothing existing may change; the block is appended.
            expect(out.startsWith(layout.content)).toBe(true);
          }

          // extract(replace(c, id, k, b), id, k) = b
          expect(extractOwnedRegion(out, IDENTITY, key)).toBe(newBlock);

          // No other (identity, key) region is touched, prefix-related ones included.
          for (const other of layout.blocks) {
            if (other.identity === IDENTITY && other.key === key) continue;
            expect(extractOwnedRegion(out, other.identity, other.key)).toBe(
              extractOwnedRegion(layout.content, other.identity, other.key),
            );
          }
        },
      ),
    );
  });

  it('removing a region deletes exactly its span lines', async () => {
    await fc.assert(
      fc.asyncProperty(layoutArb, fc.constantFrom(...KEYS), async (layout, key) => {
        const span = layout.spans.get(`${IDENTITY}|${key}`);
        fc.pre(span !== undefined);
        const out = (await applyRegion(layout.content, key, undefined)) as string;
        const oldLines = layout.content.split('\n');
        const expected = [...oldLines.slice(0, span!.begin), ...oldLines.slice(span!.end + 1)].join('\n');
        expect(out).toBe(expected);
        expect(extractOwnedRegion(out, IDENTITY, key)).toBeUndefined();
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Property 5 — pre-flight completeness
// ---------------------------------------------------------------------------

const TEMPLATES = ['tpl-a', 'tpl-b', 'tpl-c'];
const SHARED_PATHS = ['package.json', 'tsconfig.json'];
const REGION_KEYS = ['s', 'scripts', 'scripts-dev', 'deps', 'extra'];
// Disjoint key pools, one per template: two templates can then share a path
// with region-union without the check refusing a key clash. Those are the only
// inputs that can reach compose's `key-collision` / `carried-key-collision`
// refusals, so the biased generator below leans on them.
const KEY_POOLS: Record<string, readonly string[]> = {
  'tpl-a': ['s', 'scripts'],
  'tpl-b': ['scripts-dev'],
  'tpl-c': ['deps'],
  'tpl-occupied': ['extra'],
};

const sharedEntryArb = (sharedPaths: readonly string[], keys: readonly string[], strategies: readonly ('exclusive' | 'region-union')[]) =>
  fc.record({
    path: fc.constantFrom(...sharedPaths),
    mergeStrategy: fc.constantFrom(...strategies),
    ownedRegions: fc.subarray([...keys], { minLength: 1 }),
  });

function boundaryArb(
  subtrees: readonly string[],
  sharedPaths: readonly string[],
  { keys = REGION_KEYS, biased = false }: { keys?: readonly string[]; biased?: boolean } = {},
): fc.Arbitrary<OwnershipBoundary> {
  return fc.record({
    exclusiveSubtrees: fc.subarray([...subtrees]),
    sharedFiles: fc.uniqueArray(
      sharedEntryArb(sharedPaths, keys, biased ? ['region-union'] : ['exclusive', 'region-union', 'region-union']),
      { selector: (entry) => entry.path, minLength: biased ? 1 : 0, maxLength: 2 },
    ),
  });
}

function contentFor(identity: string, boundary: OwnershipBoundary, path: string): string {
  const shared = boundary.sharedFiles.find((entry) => entry.path === path);
  if (!shared) return `${identity} owns ${path}`;
  if (shared.mergeStrategy !== 'region-union') return `${identity} whole ${path}`;
  return shared.ownedRegions
    .flatMap((key) => [`// frontx:region ${identity}:${key}`, `${identity} ${key}`, `// frontx:endregion ${identity}:${key}`])
    .join('\n');
}

function contributionOf(identity: string, boundary: OwnershipBoundary, extraPaths: string[]): ContributionEntry {
  const candidates = [...new Set([...boundary.sharedFiles.map((entry) => entry.path), ...extraPaths])];
  const files = candidates
    .map((path) => ({ path, content: contentFor(identity, boundary, path) }))
    .filter((item) => isWithinDeclaredBoundaries(item, boundary));
  return { templateName: identity, files, ownershipBoundaries: boundary };
}

interface PreflightScenario {
  assembly: StagedAssembly;
  occupied: OccupiedBoundaryEntry[];
  onDisk: Map<string, string>;
  existing: ProvenanceRecord[];
}

function scenarioOf(
  staged: Array<readonly [string, OwnershipBoundary]>,
  occupiedBoundary: OwnershipBoundary | undefined,
  extraPaths: string[],
): PreflightScenario {
  const assembly: StagedAssembly = {
    contributions: staged.map(([name, boundary]) => contributionOf(name, boundary, extraPaths)),
  };
  const occupied: OccupiedBoundaryEntry[] = [];
  const onDisk = new Map<string, string>();
  const existing: ProvenanceRecord[] = [];
  if (occupiedBoundary) {
    // An applied template outside this assembly whose region blocks are on
    // disk exactly where its boundary says they are.
    occupied.push({ templateName: 'tpl-occupied', boundary: occupiedBoundary });
    existing.push({ templateIdentity: 'tpl-occupied', scaffoldedFromVersion: '1', sourceSpec: 'local:a/b' });
    for (const entry of occupiedBoundary.sharedFiles) {
      if (entry.mergeStrategy === 'region-union') {
        onDisk.set(`${ROOT}/${entry.path}`, contentFor('tpl-occupied', occupiedBoundary, entry.path));
      }
    }
  }
  return { assembly, occupied, onDisk, existing };
}

// `subtrees` decides whether an exclusive subtree may contain another template's
// shared-file path: with the shared paths outside every subtree the check's two
// loops (subtree/subtree, shared/shared) judge every collision there is.
function freePreflightArb(subtrees: readonly string[], sharedPaths: readonly string[], extraPaths: string[]): fc.Arbitrary<PreflightScenario> {
  return fc
    .tuple(
      fc.uniqueArray(fc.tuple(fc.constantFrom(...TEMPLATES), boundaryArb(subtrees, sharedPaths)), {
        selector: ([name]) => name,
        minLength: 1,
        maxLength: 3,
      }),
      fc.option(boundaryArb(subtrees, sharedPaths), { nil: undefined }),
    )
    .map(([staged, occupiedBoundary]) => scenarioOf(staged, occupiedBoundary, extraPaths));
}

// Every staged template and the occupied one draw region keys from their own
// pool and only ever declare region-union, so the check passes for most
// scenarios and many put two staged contributors, or a staged contributor and
// carried on-disk blocks, on one path.
function biasedPreflightArb(subtrees: readonly string[], sharedPaths: readonly string[], extraPaths: string[]): fc.Arbitrary<PreflightScenario> {
  const boundaryFor = (name: string) => boundaryArb(subtrees, sharedPaths, { keys: KEY_POOLS[name], biased: true });
  return fc
    .tuple(
      fc.uniqueArray(
        fc.constantFrom(...TEMPLATES).chain((name) => boundaryFor(name).map((boundary) => [name, boundary] as const)),
        { selector: ([name]) => name, minLength: 2, maxLength: 3 },
      ),
      fc.option(boundaryFor('tpl-occupied'), { nil: undefined, freq: 2 }),
    )
    .map(([staged, occupiedBoundary]) => scenarioOf(staged, occupiedBoundary, extraPaths));
}

// Mostly the biased shape, with the free shape kept so the check's refusals and
// the exclusive paths still get exercised.
function preflightArb(subtrees: readonly string[], sharedPaths: readonly string[], extraPaths: string[]): fc.Arbitrary<PreflightScenario> {
  return fc.oneof(
    { arbitrary: biasedPreflightArb(subtrees, sharedPaths, extraPaths), weight: 3 },
    { arbitrary: freePreflightArb(subtrees, sharedPaths, extraPaths), weight: 1 },
  );
}

async function composeOf(s: PreflightScenario) {
  return composeSharedFiles(
    s.assembly,
    ROOT,
    async () => undefined,
    async (p) => s.onDisk.get(p) ?? null,
    s.existing,
  );
}

// True when the scenario can reach compose's key-collision or
// carried-key-collision refusals: two staged region-union contributors on one
// path, or carried on-disk blocks on a path a staged contributor also writes.
function reachesCollisionPaths(s: PreflightScenario): boolean {
  const regionUnionByPath = new Map<string, number>();
  for (const contribution of s.assembly.contributions) {
    for (const shared of contribution.ownershipBoundaries.sharedFiles) {
      if (shared.mergeStrategy === 'region-union') regionUnionByPath.set(shared.path, (regionUnionByPath.get(shared.path) ?? 0) + 1);
    }
  }
  for (const [path, count] of regionUnionByPath) {
    if (count > 1 || s.onDisk.has(`${ROOT}/${path}`)) return true;
  }
  return false;
}

const MATERIALIZATION_INVARIANTS = ['exclusive-contested', 'key-collision', 'carried-key-collision'];

describe('a passing conflict check means compose never reaches its invariant refusals', () => {
  // Guards the two properties below against going vacuous: without the bias
  // ~1% of generated scenarios could reach key-collision / carried-key-collision.
  it('the generator keeps a substantial share of check-passing scenarios on collision-capable inputs', () => {
    const sampled = fc
      .sample(preflightArb(['src', 'docs'], SHARED_PATHS, ['src/a.ts', 'docs/b.ts']), { numRuns: 500, seed: 5 })
      .filter((s) => checkAssemblyConflicts(s.assembly, s.occupied).ok);
    expect(sampled.length).toBeGreaterThan(100);
    expect(sampled.filter(reachesCollisionPaths).length / sampled.length).toBeGreaterThan(0.4);
  });

  it('holds when no exclusive subtree contains another claim\'s shared-file path', async () => {
    await fc.assert(
      fc.asyncProperty(preflightArb(['src', 'docs'], SHARED_PATHS, ['src/a.ts', 'docs/b.ts']), async (s) => {
        // Refused inputs are not the subject here; fc.pre keeps them out of the run count.
        fc.pre(checkAssemblyConflicts(s.assembly, s.occupied).ok);
        const result = await composeOf(s);
        if (!result.ok) expect(MATERIALIZATION_INVARIANTS).not.toContain(result.reason);
      }),
    );
  });

  it('writes every path the staged assembly carries once the check and compose pass', async () => {
    await fc.assert(
      fc.asyncProperty(preflightArb(['src', 'docs'], SHARED_PATHS, ['src/a.ts', 'docs/b.ts']), async (s) => {
        fc.pre(checkAssemblyConflicts(s.assembly, s.occupied).ok);
        const result = await composeOf(s);
        fc.pre(result.ok);
        if (!result.ok) return;
        const staged = new Set(s.assembly.contributions.flatMap((c) => c.files.map((f) => f.path)));
        expect(new Set(result.files.map((f) => f.path))).toEqual(staged);
      }),
    );
  });

  // The #546 gap: tpl-a claims subtree `src`, tpl-b declares `src/x` as a
  // shared file, and the check compares subtree-to-subtree and
  // shared-to-shared only.
  const crossKind = (strategy: 'exclusive' | 'region-union'): StagedAssembly => {
    const owner: OwnershipBoundary = { exclusiveSubtrees: ['src'], sharedFiles: [] };
    const sharer: OwnershipBoundary = {
      exclusiveSubtrees: [],
      sharedFiles: [{ path: 'src/x', mergeStrategy: strategy, ownedRegions: strategy === 'exclusive' ? [] : ['k'] }],
    };
    return {
      contributions: [
        { templateName: 'tpl-a', ownershipBoundaries: owner, files: [{ path: 'src/x', content: 'from a' }] },
        {
          templateName: 'tpl-b',
          ownershipBoundaries: sharer,
          files: [
            {
              path: 'src/x',
              content: strategy === 'exclusive' ? 'from b' : '// frontx:region tpl-b:k\nb\n// frontx:endregion tpl-b:k',
            },
          ],
        },
      ],
    };
  };

  // Known failure, tracked in #546 (cpt-frontx-algo-cli-scaffolding-conflict-check,
  // inst-cc-foreach-pair: the check is the sole arbiter and refuses before any
  // file is written). The check waves through a template whose exclusive subtree
  // contains another template's declared shared-file path; compose then refuses
  // it (`exclusive-contested`) or drops the file without a word. Only ~3% of
  // random scenarios reach this, so a fixed seed plus the shrunk scenario as an
  // example keep `it.fails` deterministic. Flip to `it` once #546 is resolved:
  // the check then refuses and fc.pre skips the example.
  it.fails('known failure #546: also holds when a subtree contains another claim\'s shared-file path', async () => {
    const shared = SHARED_PATHS.map((p) => `cfg/${p}`);
    await fc.assert(
      fc.asyncProperty(
        // Shared files live under `cfg/`, which a template may also claim whole.
        preflightArb(['cfg'], shared, shared),
        async (s) => {
          fc.pre(checkAssemblyConflicts(s.assembly, s.occupied).ok);
          const result = await composeOf(s);
          if (!result.ok) expect(MATERIALIZATION_INVARIANTS).not.toContain(result.reason);
          else {
            const staged = new Set(s.assembly.contributions.flatMap((c) => c.files.map((f) => f.path)));
            expect(new Set(result.files.map((f) => f.path))).toEqual(staged);
          }
        },
      ),
      {
        seed: 546,
        examples: [[{ assembly: crossKind('region-union'), occupied: [], onDisk: new Map(), existing: [] }]],
      },
    );
  });

  // The two examples below fail while #546 is open (cpt-frontx-algo-cli-scaffolding-conflict-check,
  // inst-cc-foreach-pair). They assert only the outcome the spec wants: the
  // check refuses, or compose neither returns an invariant reason nor loses the
  // file. They hold after a fix whichever of the two the fix picks, so flip
  // them to `it` then.
  it.fails('known failure #546 (example): subtree `src` plus region-union `src/x` passes the check, compose refuses', async () => {
    const assembly = crossKind('region-union');
    if (!checkAssemblyConflicts(assembly, []).ok) return;
    const result = await composeSharedFiles(assembly, ROOT, async () => undefined, async () => null);
    // Actual today: the check passes and compose returns reason "exclusive-contested".
    expect(result.ok || !MATERIALIZATION_INVARIANTS.includes(result.reason)).toBe(true);
  });

  it.fails('known failure #546 (example): subtree `src` plus exclusive shared `src/x` passes the check, file silently unwritten', async () => {
    const assembly = crossKind('exclusive');
    if (!checkAssemblyConflicts(assembly, []).ok) return;
    const result = await composeSharedFiles(assembly, ROOT, async () => undefined, async () => null);
    // Actual today: ok:true with `files` lacking `src/x` — neither owner's content is written.
    expect(result.ok && result.files.some((f) => f.path === 'src/x')).toBe(true);
  });
});
