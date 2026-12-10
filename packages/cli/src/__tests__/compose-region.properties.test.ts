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
const REGION_KEYS = ['s', 'scripts', 'scripts-dev', 'deps'];

const sharedEntryArb = (sharedPaths: readonly string[]) => fc.record({
  path: fc.constantFrom(...sharedPaths),
  mergeStrategy: fc.constantFrom('exclusive', 'region-union', 'region-union'),
  ownedRegions: fc.subarray(REGION_KEYS, { minLength: 1 }),
});

function boundaryArb(subtrees: readonly string[], sharedPaths: readonly string[]): fc.Arbitrary<OwnershipBoundary> {
  return fc.record({
    exclusiveSubtrees: fc.subarray([...subtrees]),
    sharedFiles: fc.uniqueArray(sharedEntryArb(sharedPaths), { selector: (entry) => entry.path, maxLength: 2 }),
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

// `subtrees` decides whether an exclusive subtree may contain another template's
// shared-file path: with the shared paths outside every subtree the check's two
// loops (subtree/subtree, shared/shared) judge every collision there is.
function preflightArb(subtrees: readonly string[], sharedPaths: readonly string[], extraPaths: string[]): fc.Arbitrary<PreflightScenario> {
  return fc
    .tuple(
      fc.uniqueArray(fc.tuple(fc.constantFrom(...TEMPLATES), boundaryArb(subtrees, sharedPaths)), {
        selector: ([name]) => name,
        minLength: 1,
        maxLength: 3,
      }),
      fc.option(boundaryArb(subtrees, sharedPaths), { nil: undefined }),
    )
    .map(([staged, occupiedBoundary]): PreflightScenario => {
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
    });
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

const MATERIALIZATION_INVARIANTS = ['exclusive-contested', 'key-collision', 'carried-key-collision'];

describe('a passing conflict check means compose never reaches its invariant refusals', () => {
  it('holds when no exclusive subtree contains another claim\'s shared-file path', async () => {
    await fc.assert(
      fc.asyncProperty(preflightArb(['src', 'docs'], SHARED_PATHS, ['src/a.ts', 'docs/b.ts']), async (s) => {
        if (!checkAssemblyConflicts(s.assembly, s.occupied).ok) return;
        const result = await composeOf(s);
        if (!result.ok) expect(MATERIALIZATION_INVARIANTS).not.toContain(result.reason);
      }),
    );
  });

  it('writes every path the staged assembly carries once the check and compose pass', async () => {
    await fc.assert(
      fc.asyncProperty(preflightArb(['src', 'docs'], SHARED_PATHS, ['src/a.ts', 'docs/b.ts']), async (s) => {
        if (!checkAssemblyConflicts(s.assembly, s.occupied).ok) return;
        const result = await composeOf(s);
        if (!result.ok) return;
        const staged = new Set(s.assembly.contributions.flatMap((c) => c.files.map((f) => f.path)));
        expect(new Set(result.files.map((f) => f.path))).toEqual(staged);
      }),
    );
  });

  // Issue #546: the check compares subtree-to-subtree and shared-to-shared, so a
  // template whose exclusive subtree contains another template's declared
  // shared-file path is waved through; compose then refuses it
  // (`exclusive-contested`) or drops the file without a word. Violates
  // cpt-frontx-algo-cli-scaffolding-conflict-check (sole arbiter, refusal
  // before any file is written). The plain example below is the shrunk shape.
  it.fails('known failure #546: also holds when a subtree contains another claim\'s shared-file path', async () => {
    const shared = SHARED_PATHS.map((p) => `cfg/${p}`);
    await fc.assert(
      fc.asyncProperty(
        // Shared files live under `cfg/`, which a template may also claim whole.
        preflightArb(['cfg'], shared, shared),
        async (s) => {
          if (!checkAssemblyConflicts(s.assembly, s.occupied).ok) return;
          const result = await composeOf(s);
          if (!result.ok) expect(MATERIALIZATION_INVARIANTS).not.toContain(result.reason);
          else {
            const staged = new Set(s.assembly.contributions.flatMap((c) => c.files.map((f) => f.path)));
            expect(new Set(result.files.map((f) => f.path))).toEqual(staged);
          }
        },
      ),
    );
  });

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

  it.fails('known failure #546 (example): subtree `src` plus region-union `src/x` passes the check, compose refuses', async () => {
    const assembly = crossKind('region-union');
    expect(checkAssemblyConflicts(assembly, []).ok).toBe(true);
    const result = await composeSharedFiles(assembly, ROOT, async () => undefined, async () => null);
    // Expected by the spec: the check refuses before compose is reached. Actual:
    // the check passes and compose returns reason "exclusive-contested".
    expect(result.ok || !MATERIALIZATION_INVARIANTS.includes(result.reason)).toBe(true);
  });

  it.fails('known failure #546 (example): subtree `src` plus exclusive shared `src/x` passes the check, file silently unwritten', async () => {
    const assembly = crossKind('exclusive');
    expect(checkAssemblyConflicts(assembly, []).ok).toBe(true);
    const result = await composeSharedFiles(assembly, ROOT, async () => undefined, async () => null);
    // Actual: ok:true with `files` lacking `src/x` — neither owner's content is written.
    expect(result.ok && result.files.some((f) => f.path === 'src/x')).toBe(true);
  });
});
