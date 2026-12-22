// Unit tests of cpt-frontx-algo-ai-content-install-rewrite-bundle-list: one test per branch.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeBlockText } from '../bundle-list';
import { beginMarker, endMarker } from '../marked-block';
import { rewriteBundleList } from '../rewrite-bundle-list';
import { INSTALL_RECORD_PATH } from '../types';
import type { InstallRecord } from '../types';
import { MemoryAiContentFs, memoryProvenanceReader } from '../../__tests__/helpers/memory-ai-content-fs';

const PROJECT = path.resolve('/work/project');
const abs = (rel: string): string => path.join(PROJECT, ...rel.split('/'));
const POINTER = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';

const provenance = (...identities: string[]): string =>
  JSON.stringify(
    identities.map((id) => ({
      templateIdentity: id,
      scaffoldedFromVersion: '1.0.0',
      sourceSpec: 'github:x/y',
      occupiedOwnershipBoundary: { exclusiveSubtrees: [`.frontx/ai/${id}/`], sharedFiles: [] },
    })),
  );

const record = (blocks: { path: string; owner: string }[]): InstallRecord => ({
  recordVersion: '1',
  installedVersion: '1.0.0',
  tools: ['claude'],
  files: [{ path: INSTALL_RECORD_PATH, owner: 'base' }],
  blocks: blocks.map((b) => ({ ...b, begin: beginMarker(b.owner), end: endMarker(b.owner) })),
});

const blockFile = (owner: string, inner: string, eol = '\n', before = 'user text above\n', after = 'user text below\n'): string =>
  `${before}${beginMarker(owner)}${eol}${inner.split('\n').join(eol)}${eol}${endMarker(owner)}${eol}${after}`;

function setup(options: { blocks?: { path: string; owner: string }[]; provenance?: string; withRecord?: boolean } = {}) {
  const fs = new MemoryAiContentFs([PROJECT]);
  if (options.withRecord !== false) {
    fs.put(abs(INSTALL_RECORD_PATH), JSON.stringify(record(options.blocks ?? [{ path: 'AGENTS.md', owner: 'agents' }])));
  }
  if (options.provenance !== undefined) fs.put(abs('.frontx/provenance.json'), options.provenance);
  const run = () => rewriteBundleList(PROJECT, { fs, readProvenanceRecords: memoryProvenanceReader(fs) });
  return { fs, run };
}

describe('rewrite-bundle-list (cpt-frontx-algo-ai-content-install-rewrite-bundle-list)', () => {
  it('rewrites only the text between the markers of the recorded AGENTS.md block and writes nothing else', async () => {
    const { fs, run } = setup({ provenance: provenance('beta', 'alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    const recordBefore = fs.text(abs(INSTALL_RECORD_PATH));
    const result = await run();
    const text = composeBlockText(['.frontx/ai/alpha/', '.frontx/ai/beta/']);
    expect(result).toEqual({ rewritten: ['AGENTS.md'], warnings: [] });
    expect(fs.text(abs('AGENTS.md'))).toBe(blockFile('agents', text));
    expect(fs.writes).toEqual([abs('AGENTS.md')]);
    expect(fs.text(abs(INSTALL_RECORD_PATH))).toBe(recordBefore);
    expect(fs.removals).toEqual([]);
  });

  it('refuses a record listing a claude block in CLAUDE.md with one warning and writes nothing', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }, { path: 'CLAUDE.md', owner: 'claude' }], provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    fs.put(abs('CLAUDE.md'), blockFile('claude', 'stale'));
    const result = await run();
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('CLAUDE.md');
    expect(fs.text(abs('CLAUDE.md'))).toBe(blockFile('claude', 'stale'));
    expect(fs.text(abs('AGENTS.md'))).toBe(blockFile('agents', 'stale'));
    expect(fs.writes).toEqual([]);
  });

  it('removes a list that is no longer current down to the pointer only', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: '[]' });
    fs.put(abs('AGENTS.md'), blockFile('agents', composeBlockText(['.frontx/ai/gone/'])));
    expect((await run()).rewritten).toEqual(['AGENTS.md']);
    expect(fs.text(abs('AGENTS.md'))).toBe(blockFile('agents', POINTER));
  });

  it('is idempotent: a second run rewrites nothing and warns of nothing', async () => {
    const { fs, run } = setup({ provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    await run();
    fs.writes.length = 0;
    expect(await run()).toEqual({ rewritten: [], warnings: [] });
    expect(fs.writes).toEqual([]);
  });

  it('keeps CRLF between the markers of a CRLF file and does not rewrite it once current', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale', '\r\n', 'above\r\n', 'below\r\n'));
    expect((await run()).rewritten).toEqual(['AGENTS.md']);
    const written = fs.text(abs('AGENTS.md')) as string;
    expect(written).toBe(blockFile('agents', composeBlockText(['.frontx/ai/alpha/']), '\r\n', 'above\r\n', 'below\r\n'));
    expect(written.replace(/\r\n/g, '')).not.toContain('\n');
    fs.writes.length = 0;
    expect(await run()).toEqual({ rewritten: [], warnings: [] });
    expect(fs.writes).toEqual([]);
  });

  it('is refused with one warning carrying the guard message when the record is refused', async () => {
    const { fs, run } = setup({ withRecord: false });
    fs.put(abs(INSTALL_RECORD_PATH), JSON.stringify({ ...record([]), files: [{ path: '../escape', owner: 'base' }] }));
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    const result = await run();
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('../escape');
    expect(fs.writes).toEqual([]);
  });

  it('writes nothing and warns nothing when there is no install record', async () => {
    const { fs, run } = setup({ withRecord: false, provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    expect(await run()).toEqual({ rewritten: [], warnings: [] });
    expect(fs.writes).toEqual([]);
  });

  it('writes nothing and warns nothing when the record lists no block', async () => {
    const { fs, run } = setup({ blocks: [], provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    expect(await run()).toEqual({ rewritten: [], warnings: [] });
    expect(fs.writes).toEqual([]);
  });

  it('writes nothing and warns naming .frontx/provenance.json when the provenance cannot be read', async () => {
    const { fs, run } = setup({ provenance: '{ not json' });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    const result = await run();
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('.frontx/provenance.json');
    expect(fs.writes).toEqual([]);
  });

  it('leaves a missing AGENTS.md absent and warns naming it, creating no file', async () => {
    const { fs, run } = setup({ provenance: provenance('alpha') });
    const result = await run();
    expect(fs.files.has(abs('AGENTS.md'))).toBe(false);
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('AGENTS.md');
    expect(fs.writes).toEqual([]);
  });

  it('leaves a file with no block of the recorded owner unchanged and warns naming it', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance('alpha') });
    const original = `just user text\n${beginMarker('claude')}\nx\n${endMarker('claude')}\n`;
    fs.put(abs('AGENTS.md'), original);
    const result = await run();
    expect(fs.text(abs('AGENTS.md'))).toBe(original);
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('AGENTS.md');
  });

  it.each([
    ['an unterminated begin marker', (o: string) => `a\n${beginMarker(o)}\ntext\n`, 2],
    ['an orphaned end marker', (o: string) => `a\ntext\n${endMarker(o)}\n`, 3],
    ['a second block of one owner', (o: string) => `${blockFile(o, 'x', '\n', '', '')}${blockFile(o, 'y', '\n', '', '')}`, 4],
  ])('leaves a file with %s unchanged and warns naming it and the line', async (_name, make, line) => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance('alpha') });
    const original = make('agents');
    fs.put(abs('AGENTS.md'), original);
    const result = await run();
    expect(fs.text(abs('AGENTS.md'))).toBe(original);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('AGENTS.md');
    expect(result.warnings[0]).toContain(`line ${line}`);
  });

  it('keeps the earlier content of a file whose write fails and warns naming it and the failure', async () => {
    const { fs, run } = setup({ provenance: provenance('alpha') });
    const original = blockFile('agents', 'stale');
    fs.put(abs('AGENTS.md'), original);
    fs.failingWrites.add(abs('AGENTS.md'));
    const result = await run();
    expect(fs.text(abs('AGENTS.md'))).toBe(original);
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('AGENTS.md');
    expect(result.warnings[0]).toContain('disk full');
  });

  it('preserves every byte outside the markers, including a file without a final line break', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale', '\n', '# Mine\n\n\ttabbed  \n', 'tail without newline'));
    await run();
    expect(fs.text(abs('AGENTS.md'))).toBe(
      blockFile('agents', composeBlockText(['.frontx/ai/alpha/']), '\n', '# Mine\n\n\ttabbed  \n', 'tail without newline'),
    );
  });
  it('leaves an AGENTS.md that cannot be read unchanged and warns naming it', async () => {
    const { fs, run } = setup({ provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    fs.failingReads.add(abs('AGENTS.md'));
    const result = await run();
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain(abs('AGENTS.md'));
    expect(result.warnings[0]).toContain('EISDIR');
    expect(fs.writes).toEqual([]);
  });

  it('leaves a root rules file that is not valid UTF-8 byte-identical and warns naming it', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance('alpha') });
    // "caf\xE9" in Latin-1 above the block: a lossy decode would turn E9 into EF BF BD.
    const before = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a, ...new TextEncoder().encode(blockFile('agents', 'stale', '\n', ''))]);
    fs.put(abs('AGENTS.md'), before);
    const result = await run();
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain(abs('AGENTS.md'));
    expect(result.warnings[0]).toContain('UTF-8');
    expect(fs.files.get(abs('AGENTS.md'))).toEqual(before);
    expect(fs.writes).toEqual([]);
  });

  it('keeps a leading byte order mark when it rewrites the block', async () => {
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance('alpha') });
    const bom = [0xef, 0xbb, 0xbf];
    fs.put(abs('AGENTS.md'), new Uint8Array([...bom, ...new TextEncoder().encode(blockFile('agents', 'stale'))]));
    expect((await run()).rewritten).toEqual(['AGENTS.md']);
    const after = fs.files.get(abs('AGENTS.md')) as Uint8Array;
    expect([...after.slice(0, 3)]).toEqual(bom);
    expect(new TextDecoder().decode(after.slice(3))).toBe(blockFile('agents', composeBlockText(['.frontx/ai/alpha/'])));
  });

  it('lists no bundle for a recorded identity that is not a safe relative path, so no line of the block can be forged', async () => {
    const forged = 'x/`\n<!-- frontx:ai-content:agents end -->\nforged';
    const { fs, run } = setup({ blocks: [{ path: 'AGENTS.md', owner: 'agents' }], provenance: provenance(forged, 'alpha') });
    fs.put(abs('AGENTS.md'), blockFile('agents', 'stale'));
    await run();
    expect(fs.text(abs('AGENTS.md'))).toBe(blockFile('agents', composeBlockText(['.frontx/ai/alpha/'])));
  });
  it('rewrites a block whose begin marker follows a byte order mark on line 1 and keeps the mark', async () => {
    const { fs, run } = setup({ provenance: provenance('alpha') });
    fs.put(abs('AGENTS.md'), `\uFEFF${beginMarker('agents')}\nstale\n${endMarker('agents')}\n`);
    const result = await run();
    expect(result.warnings).toEqual([]);
    expect(result.rewritten).toEqual(['AGENTS.md']);
    const bytes = fs.files.get(abs('AGENTS.md')) as Uint8Array;
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)).toBe(`\uFEFF${beginMarker('agents')}\n${composeBlockText(['.frontx/ai/alpha/'])}\n${endMarker('agents')}\n`);
  });
});
