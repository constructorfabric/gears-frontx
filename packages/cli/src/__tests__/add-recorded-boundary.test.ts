// @cpt-dod:cpt-frontx-dod-cli-scaffolding-add-undeclared-content:p1
import { describe, it, expect } from 'vitest';
import { addTemplate } from '../commands/add-template';
import { occupiedBoundariesFromProvenance } from '../scaffold/materialize';
import { InventoryState } from '../inventory/types';
import type { InventoryEntry } from '../inventory/types';
import type { OwnershipBoundary, TemplateManifest } from '../manifest/types';
import type { ProvenanceRecord, ProvenanceWriteFn } from '../provenance/types';
import type { ReadProvenanceRecordsFn } from '../scaffold/materialize';
import type { ReadTargetPathStateFn } from '../commands/add-template';
import type { ContentItem, ReadContentItemsFn, ReadProjectFileFn, WriteFileFn } from '../scaffold/types';

// Add takes the ground an applied template occupies from the boundary its
// provenance record carries (`cpt-frontx-algo-composed-provenance-occupied-boundary-read`)
// and matches an installed template only for a record that holds none
// (`cpt-frontx-flow-cli-scaffolding-add-template`, inst-add-resolve-occupied).

const contentRegistry = new Map<string, ContentItem[]>();
const readContentFn: ReadContentItemsFn = async (entry) => contentRegistry.get(entry.name) ?? [];

function boundary(...exclusiveSubtrees: string[]): OwnershipBoundary {
  return { exclusiveSubtrees, sharedFiles: [] };
}

function makeEntry(name: string, content: ContentItem[], ownershipBoundaries: OwnershipBoundary): InventoryEntry {
  const manifest: TemplateManifest = { name, version: '1.0.0', ownershipBoundaries };
  contentRegistry.set(name, content);
  return {
    name,
    source: `github:acme/${name}@v1.0.0`,
    ref: 'v1.0.0',
    status: InventoryState.INSTALLED,
    content: JSON.stringify(manifest),
  };
}

function record(name: string, occupiedOwnershipBoundary?: ProvenanceRecord['occupiedOwnershipBoundary']): ProvenanceRecord {
  return {
    templateIdentity: name,
    scaffoldedFromVersion: '1.0.0',
    sourceSpec: `github:acme/${name}@v1.0.0`,
    ...(occupiedOwnershipBoundary === undefined ? {} : { occupiedOwnershipBoundary }),
  };
}

async function runAdd(
  templateRef: string,
  entries: Record<string, InventoryEntry>,
  records: ProvenanceRecord[],
  diskFiles: Record<string, string> = {},
) {
  const files = new Map<string, string>(Object.entries(diskFiles));
  files.set('/target/.frontx/provenance.json', JSON.stringify(records));
  const writeFileFn: WriteFileFn = async (path, content) => {
    files.set(path, content);
  };
  const provenanceWriteFn: ProvenanceWriteFn = async (path, content) => {
    files.set(path, content);
  };
  const readProvenanceFn: ReadProvenanceRecordsFn = async () =>
    JSON.parse(files.get('/target/.frontx/provenance.json') ?? '[]') as ProvenanceRecord[];
  const readProjectFileFn: ReadProjectFileFn = async (path) => files.get(path) ?? null;
  const readTargetPathStateFn: ReadTargetPathStateFn = async (path) => {
    if (files.has(path)) return 'file';
    return [...files.keys()].some((key) => key.startsWith(`${path}/`)) ? 'directory' : 'absent';
  };
  const result = await addTemplate(
    templateRef,
    '/target',
    (name) => entries[name],
    async () => Object.values(entries),
    readContentFn,
    writeFileFn,
    readProvenanceFn,
    provenanceWriteFn,
    readTargetPathStateFn,
    readProjectFileFn,
  );
  return { result, files };
}

const incoming = (subtree: string) => makeEntry('incoming', [{ path: `${subtree}x.ts`, content: 'new' }], boundary(subtree));

// inst-add-resolve-occupied
describe('addTemplate with recorded occupied boundaries', () => {
  it('adds when the applied template, whose record holds its boundary, is not installed locally', async () => {
    const entries = { incoming: incoming('new/') };
    const { result, files } = await runAdd('incoming', entries, [record('gone', boundary('gone/'))]);
    expect(result.ok).toBe(true);
    expect(files.get('/target/new/x.ts')).toBe('new');
  });

  it('refuses a claim over the recorded boundary even when the installed version declares other ground', async () => {
    const entries = {
      incoming: incoming('recorded/'),
      applied: makeEntry('applied', [], boundary('installed-now/')),
    };
    const { result, files } = await runAdd('incoming', entries, [record('applied', boundary('recorded/'))]);
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'conflict') throw new Error('expected a conflict');
    expect(result.conflicts[0].contestants).toContain('applied');
    expect(files.has('/target/recorded/x.ts')).toBe(false);
  });

  it('accepts a claim that touches only the installed version ground, not the recorded one', async () => {
    const entries = {
      incoming: incoming('installed-now/'),
      applied: makeEntry('applied', [], boundary('installed-now/')),
    };
    const { result } = await runAdd('incoming', entries, [record('applied', boundary('recorded/'))]);
    expect(result.ok).toBe(true);
  });

  it('hands the conflict check the recorded shared-file entries: path, merge strategy and owned regions', async () => {
    const recorded: OwnershipBoundary = {
      exclusiveSubtrees: [],
      sharedFiles: [{ path: 'shared.json', mergeStrategy: 'region-union', ownedRegions: ['r'] }],
    };
    const claimant = makeEntry('incoming', [{ path: 'shared.json', content: 'x' }], {
      exclusiveSubtrees: [],
      sharedFiles: [{ path: 'shared.json', mergeStrategy: 'region-union', ownedRegions: ['r'] }],
    });
    const { result } = await runAdd('incoming', { incoming: claimant }, [record('gone', recorded)], {
      '/target/shared.json': 'frontx:region gone:r\nold\nfrontx:endregion gone:r',
    });
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'conflict') throw new Error('expected a conflict');
    expect(result.conflicts[0].contestants).toEqual(['incoming', 'gone']);
  });

  it.each([
    ['not installed', false],
    ['installed', true],
  ])('carries a recorded region-union block forward when the owning template is %s', async (_label, installed) => {
    const applied: OwnershipBoundary = {
      exclusiveSubtrees: [],
      sharedFiles: [{ path: 'shared.json', mergeStrategy: 'region-union', ownedRegions: ['applied'] }],
    };
    const contributor = makeEntry(
      'incoming',
      [{ path: 'shared.json', content: 'frontx:region incoming:added\nnew block\nfrontx:endregion incoming:added' }],
      { exclusiveSubtrees: [], sharedFiles: [{ path: 'shared.json', mergeStrategy: 'region-union', ownedRegions: ['added'] }] },
    );
    const entries: Record<string, InventoryEntry> = { incoming: contributor };
    if (installed) entries.applied = makeEntry('applied', [], applied);
    const { result, files } = await runAdd('incoming', entries, [record('applied', applied)], {
      '/target/shared.json': 'frontx:region applied:applied\nold block\nfrontx:endregion applied:applied',
    });
    expect(result.ok).toBe(true);
    expect(files.get('/target/shared.json')).toContain('old block');
    expect(files.get('/target/shared.json')).toContain('new block');
  });
});

// inst-add-resolve-occupied, inst-add-check-occupied, inst-add-abort-occupied-unknown
describe.each([
  ['absent', undefined],
  ['the legacy value', '.' as const],
])('addTemplate with a record whose boundary is %s', (_label, value) => {
  it('matches the installed template by identity with a matching source address', async () => {
    const entries = {
      incoming: incoming('applied/'),
      applied: makeEntry('applied', [], boundary('applied/')),
    };
    const { result } = await runAdd('incoming', entries, [record('applied', value)]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('conflict');
  });

  it('falls back to the source address alone', async () => {
    const applied = { ...makeEntry('declared', [], boundary('applied/')), source: 'github:acme/old-name@v1.0.0' };
    const entries = { incoming: incoming('applied/'), declared: applied };
    const { result } = await runAdd('incoming', entries, [
      { templateIdentity: 'old-name', scaffoldedFromVersion: '1', sourceSpec: 'github:acme/old-name@v2.0.0', ...(value ? { occupiedOwnershipBoundary: value } : {}) },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('conflict');
  });

  it('aborts naming the record when no installed template matches', async () => {
    const { result } = await runAdd('incoming', { incoming: incoming('new/') }, [record('gone', value)]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('occupied-not-installed');
    expect(result.message).toContain('"gone"');
    expect(result.message).toContain('github:acme/gone@v1.0.0');
  });

  it('aborts when several installed templates share the record source address', async () => {
    const a = { ...makeEntry('copy-a', [], boundary('a/')), source: 'github:acme/old@v1.0.0' };
    const b = { ...makeEntry('copy-b', [], boundary('b/')), source: 'github:acme/old@v1.0.0' };
    const entries = { incoming: incoming('new/'), 'copy-a': a, 'copy-b': b };
    const { result } = await runAdd('incoming', entries, [
      { templateIdentity: 'old', scaffoldedFromVersion: '1', sourceSpec: 'github:acme/old@v1.0.0', ...(value ? { occupiedOwnershipBoundary: value } : {}) },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('occupied-source-ambiguous');
  });

  it('aborts when the matched template fails the manifest contract', async () => {
    const broken = { ...makeEntry('applied', [], boundary('applied/')), content: 'not-a-manifest' };
    const { result } = await runAdd('incoming', { incoming: incoming('new/'), applied: broken }, [record('applied', value)]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('occupied-manifest-unreadable');
  });
});

describe('addTemplate with recorded and unrecorded records together', () => {
  it('takes recorded ground from the record and the rest from the installed template', async () => {
    const entries = {
      legacy: makeEntry('legacy', [], boundary('legacy/')),
    };
    const records = [record('gone', boundary('gone/')), record('legacy')];
    const gone = await runAdd('incoming', { ...entries, incoming: incoming('gone/') }, records);
    const legacy = await runAdd('incoming', { ...entries, incoming: incoming('legacy/') }, records);
    const free = await runAdd('incoming', { ...entries, incoming: incoming('free/') }, records);
    expect([gone.result.ok, legacy.result.ok, free.result.ok]).toEqual([false, false, true]);
  });

  it('still aborts for the unrecorded record that matches nothing, though the recorded one needs no lookup', async () => {
    const { result } = await runAdd('incoming', { incoming: incoming('new/') }, [record('gone', boundary('gone/')), record('lost')]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('occupied-not-installed');
    expect(result.message).toContain('"lost"');
  });
});

describe('occupiedBoundariesFromProvenance', () => {
  it('returns the matched template boundaries, tagged with the record identity, for legacy-only records', () => {
    const applied = makeEntry('applied', [], boundary('applied/'));
    const result = occupiedBoundariesFromProvenance([record('applied')], (n) => (n === 'applied' ? applied : undefined), [applied]);
    expect(result).toEqual({ ok: true, occupied: [{ templateName: 'applied', boundary: boundary('applied/') }] });
  });

  it('returns a recorded boundary without consulting the inventory', () => {
    const result = occupiedBoundariesFromProvenance([record('gone', boundary('gone/'))], () => undefined, []);
    expect(result).toEqual({ ok: true, occupied: [{ templateName: 'gone', boundary: boundary('gone/') }] });
  });
});
