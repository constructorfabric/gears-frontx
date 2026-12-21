// `frontx init` plans the bundle list into each root rules block and refuses on unreadable provenance
// (cpt-frontx-algo-ai-content-install-plan-tool-files, cpt-frontx-dod-ai-content-install-bundle-list).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeBlockText } from '../ai-content/bundle-list';
import { beginMarker, endMarker } from '../ai-content/marked-block';
import type { InitDeps } from '../ai-content/types';
import { initCommand } from '../commands/init';
import { MemoryAiContentFs, memoryProvenanceReader } from './helpers/memory-ai-content-fs';

const PROJECT = path.resolve('/work/project');
const BUNDLE = path.resolve('/bundle');
const abs = (rel: string): string => path.join(PROJECT, ...rel.split('/'));

const MANIFEST = {
  manifestVersion: '1.0',
  resources: [
    { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
    { id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
  ],
};

function makeDeps() {
  const fs = new MemoryAiContentFs([PROJECT]);
  fs.put(path.join(BUNDLE, 'frontx-content.json'), JSON.stringify(MANIFEST));
  fs.put(path.join(BUNDLE, 'SKILL.md'), '---\nname: ecosystem\ndescription: "Routes"\n---\n');
  fs.put(path.join(BUNDLE, 'AGENTS.md'), 'rules');
  const deps: InitDeps = {
    fs,
    cwd: PROJECT,
    version: '1.0.0',
    bundledDir: BUNDLE,
    validateManifest: () => ({ status: 'PASS', violations: [] }),
    readProvenanceRecords: memoryProvenanceReader(fs),
  };
  return { fs, deps };
}

const applied = (id: string, subtrees: string[] | string) =>
  ({
    templateIdentity: id,
    scaffoldedFromVersion: '1.0.0',
    sourceSpec: 'github:x/y',
    occupiedOwnershipBoundary: typeof subtrees === 'string' ? subtrees : { exclusiveSubtrees: subtrees, sharedFiles: [] },
  }) as const;

const blockOf = (owner: string, inner: string): string => `${beginMarker(owner)}\n${inner}\n${endMarker(owner)}\n`;

describe('frontx init and the bundle list', () => {
  it('writes the pointer only into both root rules files with no provenance file', async () => {
    const { fs, deps } = makeDeps();
    expect((await initCommand([], deps)).ok).toBe(true);
    const pointer = composeBlockText([]);
    expect(fs.text(abs('AGENTS.md'))).toBe(blockOf('agents', pointer));
    expect(fs.text(abs('CLAUDE.md'))).toBe(blockOf('claude', pointer));
  });

  it('writes the pointer followed by one item per applied template with a bundle, in identity order, in each block', async () => {
    const { fs, deps } = makeDeps();
    fs.put(
      abs('.frontx/provenance.json'),
      JSON.stringify([
        applied('zeta', ['.frontx/ai/zeta/']),
        applied('alpha', ['src/', '.frontx/ai/alpha']),
        applied('legacy', '.'),
        applied('wide', ['.frontx/']),
        applied('suffixed', ['.frontx/ai/suffixed-extra/']),
      ]),
    );
    // The disk is not probed: a folder that exists decides nothing.
    fs.put(abs('.frontx/ai/legacy/README.md'), 'x');
    expect((await initCommand([], deps)).ok).toBe(true);
    const text = composeBlockText(['.frontx/ai/alpha/', '.frontx/ai/zeta/']);
    expect(fs.text(abs('AGENTS.md'))).toBe(blockOf('agents', text));
    expect(fs.text(abs('CLAUDE.md'))).toBe(blockOf('claude', text));
    expect(text).toContain('- `.frontx/ai/alpha/`\n- `.frontx/ai/zeta/`');
  });

  it('adds the list into an existing block between its markers only', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('AGENTS.md'), `mine\n${blockOf('agents', 'old text')}theirs\n`);
    fs.put(abs('.frontx/provenance.json'), JSON.stringify([applied('alpha', ['.frontx/ai/alpha/'])]));
    await initCommand(['--tool', 'cursor'], deps);
    expect(fs.text(abs('AGENTS.md'))).toBe(`mine\n${blockOf('agents', composeBlockText(['.frontx/ai/alpha/']))}theirs\n`);
  });

  it.each([
    ['not JSON', '{ nope'],
    ['not an array', '{"templateIdentity":"a"}'],
    ['a record missing a field', '[{"templateIdentity":"a"}]'],
    ['a record with an invalid occupied boundary', JSON.stringify([{ ...applied('a', 'elsewhere') }])],
  ])('refuses before any write, naming .frontx/provenance.json, when it is %s', async (_name, content) => {
    const { fs, deps } = makeDeps();
    fs.put(abs('.frontx/provenance.json'), content);
    const before = fs.snapshot();
    const result = await initCommand([], deps);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('plan-refused');
      expect(result.message).toContain('.frontx/provenance.json');
    }
    expect(fs.writes).toEqual([]);
    expect(fs.removals).toEqual([]);
    expect(fs.snapshot()).toEqual(before);
  });

  it('after a warned rewrite, writes the current list once a malformed marker is repaired', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('.frontx/provenance.json'), JSON.stringify([applied('alpha', ['.frontx/ai/alpha/'])]));
    fs.put(abs('AGENTS.md'), `mine\n${beginMarker('agents')}\nstale\n`);
    const refused = await initCommand([], deps);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.message).toContain('line 2');
    fs.put(abs('AGENTS.md'), `mine\n${blockOf('agents', 'stale')}`);
    expect((await initCommand([], deps)).ok).toBe(true);
    expect(fs.text(abs('AGENTS.md'))).toBe(`mine\n${blockOf('agents', composeBlockText(['.frontx/ai/alpha/']))}`);
  });
  it('refuses before any write when a root rules file is not valid UTF-8, naming the file', async () => {
    const { fs, deps } = makeDeps();
    const before = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    fs.put(abs('AGENTS.md'), before);
    const result = await initCommand([], deps);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('plan-refused');
      expect(result.message).toContain(abs('AGENTS.md'));
      expect(result.message).toContain('UTF-8');
    }
    expect(fs.files.get(abs('AGENTS.md'))).toEqual(before);
    expect(fs.writes).toEqual([]);
  });
});
