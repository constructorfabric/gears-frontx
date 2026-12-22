// Unit tests of `frontx init` with injected ports (cpt-frontx-feature-ai-content-install).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Hex, readInstallRecord, buildInstallRecord, serializeInstallRecord } from '../ai-content/install-record';
import { planBaseFiles } from '../ai-content/plan-base-files';
import { readBundledManifest } from '../ai-content/read-bundled-manifest';
import { INSTALL_RECORD_PATH, TOOL_KEYS } from '../ai-content/types';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand, resolveInitTarget, validateInitArguments } from '../commands/init';
import { MemoryAiContentFs, memoryProvenanceReader } from './helpers/memory-ai-content-fs';

const PROJECT = path.resolve('/work/project');
const BUNDLE = path.resolve('/bundle');
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

interface Content {
  manifest: object;
  files: Record<string, string>;
}

const V1: Content = {
  manifest: {
    manifestVersion: '1.0',
    resources: [
      { id: 'own_doc', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
      { id: 'user_cfg', path: 'sources/default-source.json', kind: 'data', entryPoint: false, userEditable: true },
      { id: 'guides', path: 'guidelines/', kind: 'directory', entryPoint: false, userEditable: false },
    ],
  },
  files: {
    'AGENTS.md': 'agents v1',
    'sources/default-source.json': '{"v":1}',
    'guidelines/a.md': 'a1',
    'guidelines/deep/b.md': 'b1',
  },
};

function loadBundle(fs: MemoryAiContentFs, content: Content): void {
  for (const key of [...fs.files.keys()]) if (key.startsWith(BUNDLE)) fs.files.delete(key);
  fs.put(path.join(BUNDLE, 'frontx-content.json'), JSON.stringify(content.manifest));
  for (const [rel, text] of Object.entries(content.files)) fs.put(path.join(BUNDLE, ...rel.split('/')), text);
}

function makeDeps(content: Content = V1, version = '1.0.0', cwd = PROJECT) {
  const fs = new MemoryAiContentFs([PROJECT]);
  loadBundle(fs, content);
  const deps: InitDeps = {
    fs,
    cwd,
    version,
    bundledDir: BUNDLE,
    validateManifest: () => ({ status: 'PASS', violations: [] }),
    readProvenanceRecords: memoryProvenanceReader(fs),
  };
  return { fs, deps };
}

const base = (rel: string): string => path.join(PROJECT, '.frontx', 'base', ...rel.split('/'));
const recordPath = base('install-record.json');

describe('validate-arguments (cpt-frontx-algo-ai-content-install-validate-arguments)', () => {
  it('selects all six tools and no target by default', () => {
    expect(validateInitArguments([])).toEqual({ ok: true, target: undefined, tools: [...TOOL_KEYS] });
  });

  it('accepts a directory and one --tool key in either order', () => {
    expect(validateInitArguments(['proj', '--tool', 'claude'])).toEqual({ ok: true, target: 'proj', tools: ['claude'] });
    expect(validateInitArguments(['--tool', 'cursor', 'proj'])).toEqual({ ok: true, target: 'proj', tools: ['cursor'] });
  });

  it.each([
    [['a', 'b']],
    [['--bogus']],
    [['--tool', 'claude', '--tool', 'cursor']],
    [['--tool']],
    [['--tool', '--other']],
  ])('refuses a malformed shape %j with the usage', (args) => {
    const result = validateInitArguments(args);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('Usage: frontx init [dir] [--tool <key>]');
  });

  it('refuses an unknown tool naming the value and the six keys', () => {
    const result = validateInitArguments(['--tool', 'emacs']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('"emacs"');
      for (const key of TOOL_KEYS) expect(result.message).toContain(key);
    }
  });
});

describe('resolve-target (cpt-frontx-algo-ai-content-install-resolve-target)', () => {
  it('resolves a relative target against the working directory', async () => {
    const { deps } = makeDeps();
    expect(await resolveInitTarget('.', deps)).toEqual({ ok: true, projectDir: PROJECT });
    expect(await resolveInitTarget(undefined, deps)).toEqual({ ok: true, projectDir: PROJECT });
  });

  it('refuses a missing directory naming its resolved absolute path', async () => {
    const { deps } = makeDeps();
    const result = await resolveInitTarget('nope/../nowhere', deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(path.join(PROJECT, 'nowhere'));
  });

  it('refuses a file where a directory was expected', async () => {
    const { fs, deps } = makeDeps();
    fs.put(path.join(PROJECT, 'afile'), 'x');
    const result = await resolveInitTarget('afile', deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(path.join(PROJECT, 'afile'));
  });
});

describe('read-manifest (cpt-frontx-algo-ai-content-install-read-manifest)', () => {
  it('returns the files in manifest order, directories expanded, manifest last', async () => {
    const { fs, deps } = makeDeps();
    const result = await readBundledManifest(BUNDLE, fs, deps.validateManifest);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.files.map((f) => f.path)).toEqual([
        'AGENTS.md',
        'sources/default-source.json',
        'guidelines/a.md',
        'guidelines/deep/b.md',
        'frontx-content.json',
      ]);
      expect(result.files.find((f) => f.path === 'sources/default-source.json')?.userEditable).toBe(true);
    }
  });

  it('returns the violations when validation fails', async () => {
    const { fs } = makeDeps();
    const result = await readBundledManifest(BUNDLE, fs, () => ({
      status: 'FAIL',
      violations: [{ field: 'resources', code: 'X', message: 'bad' }],
    }));
    expect(result).toEqual({ ok: false, violations: ['resources: bad'] });
  });

  it('reports a missing or non-JSON manifest as a violation', async () => {
    const fs = new MemoryAiContentFs();
    const ok = () => ({ status: 'PASS' as const, violations: [] as [] });
    expect((await readBundledManifest(BUNDLE, fs, ok)).ok).toBe(false);
    fs.put(path.join(BUNDLE, 'frontx-content.json'), '{not json');
    expect((await readBundledManifest(BUNDLE, fs, ok)).ok).toBe(false);
  });
});

describe('read-record (cpt-frontx-algo-ai-content-install-read-record)', () => {
  const record = (files: InstallRecord['files'], blocks: InstallRecord['blocks'] = []): string =>
    JSON.stringify({ recordVersion: '1', installedVersion: '0.0.1', tools: [], files, blocks });

  it('returns no record when none exists', async () => {
    const { fs } = makeDeps();
    expect(await readInstallRecord(PROJECT, fs)).toEqual({ ok: true, record: undefined });
  });

  it('returns the parsed record', async () => {
    const { fs } = makeDeps();
    fs.put(recordPath, record([{ path: INSTALL_RECORD_PATH, owner: 'base' }]));
    const result = await readInstallRecord(PROJECT, fs);
    expect(result.ok && result.record?.installedVersion).toBe('0.0.1');
  });

  it('refuses a record that is not valid JSON or lacks a field', async () => {
    const { fs } = makeDeps();
    fs.put(recordPath, '{oops');
    expect((await readInstallRecord(PROJECT, fs)).ok).toBe(false);
    fs.put(recordPath, JSON.stringify({ recordVersion: '1' }));
    const result = await readInstallRecord(PROJECT, fs);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(recordPath);
  });

  it.each([
    ['../x', 'holds a ".." segment'],
    ['a\\..\\x', 'holds a ".." segment'],
    ['/etc/passwd', 'is not relative'],
    ['C:\\Windows\\x', 'is not relative'],
    ['.frontx//base/x', 'is not in normalised form'],
    ['./x', 'is not in normalised form'],
    ['package.json', 'lies outside .frontx/base/'],
  ])('refuses the path %s', async (badPath, reason) => {
    const { fs } = makeDeps();
    fs.put(recordPath, record([{ path: badPath, owner: 'base' }]));
    const result = await readInstallRecord(PROJECT, fs);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(`"${badPath}"`);
      expect(result.message).toContain(reason);
    }
  });

  it('guards the paths of blocks too', async () => {
    const { fs } = makeDeps();
    fs.put(recordPath, record([], [{ path: '../AGENTS.md', owner: 'claude', begin: 'b', end: 'e' }]));
    expect((await readInstallRecord(PROJECT, fs)).ok).toBe(false);
  });

  describe('tool-owned entries (inst-rr-if-owner-unknown, inst-rr-if-tool-foreign, inst-rr-if-block-foreign)', () => {
    const block = (p: string, owner: string): InstallRecord['blocks'][number] => ({ path: p, owner, begin: 'b', end: 'e' });
    it.each([
      ['agents owner on README.md', { path: 'README.md', owner: 'agents' }, 'agents'],
      ['claude owner under .agents/skills', { path: '.agents/skills/frontx-x/SKILL.md', owner: 'claude' }, 'claude'],
      ['agents owner under .claude/skills', { path: '.claude/skills/frontx-x/SKILL.md', owner: 'agents' }, 'agents'],
      ['folder without the frontx- prefix', { path: '.claude/skills/other/SKILL.md', owner: 'claude' }, 'claude'],
      ['extra file in a pointer folder', { path: '.claude/skills/frontx-x/extra.md', owner: 'claude' }, 'claude'],
      ['nested pointer folder', { path: '.claude/skills/frontx-x/y/SKILL.md', owner: 'claude' }, 'claude'],
      ['claude owner on AGENTS.md', { path: 'AGENTS.md', owner: 'claude' }, 'claude'],
      ['claude owner on CLAUDE.md', { path: 'CLAUDE.md', owner: 'claude' }, 'claude'],
      ['unknown owner', { path: 'README.md', owner: 'mystery' }, 'mystery'],
    ])('refuses a files entry: %s', async (_name, entry, owner) => {
      const { fs } = makeDeps();
      fs.put(recordPath, record([entry]));
      const result = await readInstallRecord(PROJECT, fs);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message).toContain(`"${entry.path}"`);
        expect(result.message).toContain(`"${owner}"`);
        expect(result.message).toContain('Nothing was deleted or written');
      }
    });

    it.each([
      ['README.md', 'agents'],
      ['AGENTS.md', 'claude'],
      ['CLAUDE.md', 'claude'],
      ['CLAUDE.md', 'agents'],
      ['AGENTS.md', 'mystery'],
    ])('refuses a blocks entry on %s owned by %s', async (p, owner) => {
      const { fs } = makeDeps();
      fs.put(recordPath, record([], [block(p, owner)]));
      const result = await readInstallRecord(PROJECT, fs);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain(`"${p}"`);
    });

    it('passes a full legitimate record and calls no remove or write port on a refusal', async () => {
      const { fs, deps } = makeDeps();
      fs.put(
        recordPath,
        record(
          [
            { path: INSTALL_RECORD_PATH, owner: 'base' },
            { path: '.claude/skills/frontx-setup/SKILL.md', owner: 'claude' },
            { path: '.agents/skills/frontx-setup/SKILL.md', owner: 'agents' },
            { path: 'AGENTS.md', owner: 'agents' },
          ],
          [block('AGENTS.md', 'agents')],
        ),
      );
      expect((await readInstallRecord(PROJECT, fs)).ok).toBe(true);
      fs.put(path.join(PROJECT, 'README.md'), 'keep');
      fs.put(recordPath, record([{ path: 'README.md', owner: 'agents' }]));
      const before = new Map(fs.files);
      const result = await initCommand([], deps);
      expect(result).toMatchObject({ ok: false, reason: 'record' });
      expect(new Map(fs.files)).toEqual(before);
    });
  });

  it('refuses a path that resolves outside the project through a symlink', async () => {
    const { fs } = makeDeps();
    fs.symlinks.set(path.join(PROJECT, '.frontx'), path.resolve('/elsewhere'));
    fs.put(recordPath, record([{ path: '.frontx/base/x.md', owner: 'base' }]));
    const result = await readInstallRecord(PROJECT, fs);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('resolves outside the project directory');
  });
});

describe('plan-base-files (cpt-frontx-algo-ai-content-install-plan-base-files)', () => {
  async function planOver(fs: MemoryAiContentFs, record: InstallRecord | undefined) {
    const manifest = await readBundledManifest(BUNDLE, fs, () => ({ status: 'PASS', violations: [] }));
    if (!manifest.ok) throw new Error('manifest');
    return planBaseFiles({ files: manifest.files, record, projectDir: PROJECT, fs });
  }

  it('writes every file on a first run and hashes only the user-editable one', async () => {
    const { fs } = makeDeps();
    const plan = await planOver(fs, undefined);
    expect(plan.writes.map((w) => w.path)).toHaveLength(5);
    const hashed = plan.entries.filter((e) => e.hash !== undefined);
    expect(hashed).toEqual([
      { path: '.frontx/base/sources/default-source.json', owner: 'base', hash: sha256Hex(enc('{"v":1}')) },
    ]);
  });

  it('leaves an edited user-editable file alone, keeps its recorded hash and reports it', async () => {
    const { fs } = makeDeps();
    const target = '.frontx/base/sources/default-source.json';
    fs.put(base('sources/default-source.json'), 'edited by user');
    const recorded: InstallRecord = {
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: target, owner: 'base', hash: sha256Hex(enc('{"v":0}')) }],
    };
    const plan = await planOver(fs, recorded);
    expect(plan.report.leftAlone).toEqual([target]);
    expect(plan.writes.map((w) => w.path)).not.toContain(target);
    expect(plan.entries.find((e) => e.path === target)?.hash).toBe(sha256Hex(enc('{"v":0}')));
  });

  it('treats a user-editable file the record does not list as edited, listing it with the digest of the bundled bytes', async () => {
    const { fs } = makeDeps();
    fs.put(base('sources/default-source.json'), 'mine');
    const plan = await planOver(fs, undefined);
    expect(plan.report.leftAlone).toEqual(['.frontx/base/sources/default-source.json']);
    expect(plan.entries.find((e) => e.path.endsWith('default-source.json'))?.hash).toBe(sha256Hex(enc('{"v":1}')));
  });

  it('updates an unedited user-editable file and records the new hash', async () => {
    const { fs } = makeDeps({ ...V1, files: { ...V1.files, 'sources/default-source.json': '{"v":2}' } });
    fs.put(base('sources/default-source.json'), '{"v":1}');
    const recorded: InstallRecord = {
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: '.frontx/base/sources/default-source.json', owner: 'base', hash: sha256Hex(enc('{"v":1}')) }],
    };
    const plan = await planOver(fs, recorded);
    expect(plan.report.updated).toContain('.frontx/base/sources/default-source.json');
    expect(plan.entries.find((e) => e.path.endsWith('default-source.json'))?.hash).toBe(sha256Hex(enc('{"v":2}')));
  });

  it('replaces an own file that differs on disk', async () => {
    const { fs } = makeDeps();
    fs.put(base('AGENTS.md'), 'tampered');
    const plan = await planOver(fs, undefined);
    expect(plan.report.updated).toEqual(['.frontx/base/AGENTS.md']);
  });

  it('plans removal of a recorded own file the content no longer has', async () => {
    const { fs } = makeDeps();
    fs.put(base('old/gone.md'), 'x');
    const recorded: InstallRecord = {
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: '.frontx/base/old/gone.md', owner: 'base' }, { path: INSTALL_RECORD_PATH, owner: 'base' }],
    };
    const plan = await planOver(fs, recorded);
    expect(plan.removals).toEqual(['.frontx/base/old/gone.md']);
  });

  it('keeps and reports a stale user-editable file whose hash differs, and keeps it in the record with its recorded hash', async () => {
    const { fs } = makeDeps();
    fs.put(base('old/mine.json'), 'edited');
    const recorded: InstallRecord = {
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: '.frontx/base/old/mine.json', owner: 'base', hash: sha256Hex(enc('orig')) }],
    };
    const plan = await planOver(fs, recorded);
    expect(plan.removals).toEqual([]);
    expect(plan.report.keptEdited).toEqual(['.frontx/base/old/mine.json']);
    expect(plan.entries.find((e) => e.path === '.frontx/base/old/mine.json')).toEqual({
      path: '.frontx/base/old/mine.json',
      owner: 'base',
      hash: sha256Hex(enc('orig')),
    });
  });

  it('removes a stale user-editable file that is unedited', async () => {
    const { fs } = makeDeps();
    fs.put(base('old/mine.json'), 'orig');
    const recorded: InstallRecord = {
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: '.frontx/base/old/mine.json', owner: 'base', hash: sha256Hex(enc('orig')) }],
    };
    expect((await planOver(fs, recorded)).removals).toEqual(['.frontx/base/old/mine.json']);
  });
});

describe('write-record (cpt-frontx-algo-ai-content-install-write-record)', () => {
  const earlier: InstallRecord = {
    recordVersion: '1', installedVersion: '0.9.0', tools: ['cursor', 'claude'],
    files: [
      { path: '.frontx/base/AGENTS.md', owner: 'base' },
      { path: '.cursor/skills/frontx-setup/SKILL.md', owner: 'cursor' },
      { path: '.claude/skills/frontx-setup/SKILL.md', owner: 'claude' },
    ],
    blocks: [{ path: 'AGENTS.md', owner: 'cursor', begin: 'b', end: 'e' }],
  };

  it('keeps the pointer entries of tools not selected, keeps no earlier block or root file entry, and unions the tool keys', () => {
    const withRootFiles: InstallRecord = {
      ...earlier,
      files: [...earlier.files, { path: 'AGENTS.md', owner: 'cursor' }],
    };
    const record = buildInstallRecord({
      earlier: withRootFiles, baseFiles: [{ path: '.frontx/base/AGENTS.md', owner: 'base' }], toolFiles: [], toolBlocks: [],
      selectedTools: ['claude'], version: '1.0.0',
    });
    expect(record.installedVersion).toBe('1.0.0');
    expect(record.tools).toEqual(['cursor', 'claude']);
    expect(record.files.map((f) => f.path)).toEqual([
      '.frontx/base/AGENTS.md',
      INSTALL_RECORD_PATH,
      '.cursor/skills/frontx-setup/SKILL.md',
    ]);
    expect(record.blocks).toEqual([]);
  });

  it('lists the record itself with owner base and serialises with a trailing newline', () => {
    const record = buildInstallRecord({
      earlier: undefined, baseFiles: [], toolFiles: [], toolBlocks: [], selectedTools: ['claude'], version: '1.0.0',
    });
    expect(record.files).toEqual([{ path: INSTALL_RECORD_PATH, owner: 'base' }]);
    expect(serializeInstallRecord(record).endsWith('}\n')).toBe(true);
  });
});

describe('initCommand (cpt-frontx-flow-ai-content-install-init)', () => {
  it('installs on a first run and writes the record last', async () => {
    const { fs, deps } = makeDeps();
    const result = await initCommand([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(base('AGENTS.md'))).toBe('agents v1');
    expect(fs.text(base('guidelines/deep/b.md'))).toBe('b1');
    expect(fs.text(base('frontx-content.json'))).toBeDefined();
    expect(fs.writes[fs.writes.length - 1]).toBe(recordPath);
    const record = JSON.parse(fs.text(recordPath) as string) as InstallRecord;
    expect(record.installedVersion).toBe('1.0.0');
    expect(record.files.map((f) => f.path)).toContain(INSTALL_RECORD_PATH);
    expect(record.tools).toEqual([...TOOL_KEYS]);
  });

  it('writes nothing outside .frontx/base/', async () => {
    const { fs, deps } = makeDeps();
    await initCommand([], deps);
    const outside = fs.writes.filter((w) => !w.startsWith(path.join(PROJECT, '.frontx', 'base') + path.sep));
    expect(outside).toEqual([]);
  });

  it('refuses unknown tools, and bad targets, writing nothing', async () => {
    const { fs, deps } = makeDeps();
    const before = fs.writes.length;
    const tool = await initCommand(['--tool', 'emacs'], deps);
    const target = await initCommand(['missing-dir'], deps);
    expect(tool).toMatchObject({ ok: false, reason: 'arguments' });
    expect(target).toMatchObject({ ok: false, reason: 'target' });
    expect(fs.writes.length).toBe(before);
  });

  it('reports a failing bundled manifest as manifest-invalid and writes nothing', async () => {
    const { fs, deps } = makeDeps();
    const result = await initCommand([], {
      ...deps,
      validateManifest: () => ({ status: 'FAIL', violations: [{ field: 'f', code: 'c', message: 'broken' }] }),
    });
    expect(result).toMatchObject({ ok: false, reason: 'manifest-invalid' });
    expect(fs.writes).toEqual([]);
  });

  it('refuses a record with ../x, deleting and writing nothing', async () => {
    const { fs, deps } = makeDeps();
    fs.put(path.join(PROJECT, 'victim.txt'), 'precious');
    fs.put(recordPath, JSON.stringify({
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: '../x', owner: 'base' }, { path: '.frontx/base/old.md', owner: 'base' }],
    }));
    fs.put(base('old.md'), 'old');
    const result = await initCommand([], deps);
    expect(result).toMatchObject({ ok: false, reason: 'record' });
    if (!result.ok) expect(result.message).toContain('"../x"');
    expect(fs.writes).toEqual([]);
    expect(fs.removals).toEqual([]);
    expect(fs.text(base('old.md'))).toBe('old');
  });

  it('refuses a record with an absolute path, deleting and writing nothing', async () => {
    const { fs, deps } = makeDeps();
    const absolute = path.resolve('/etc/hosts');
    fs.put(absolute, 'hosts');
    fs.put(recordPath, JSON.stringify({
      recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
      files: [{ path: absolute, owner: 'base' }],
    }));
    const result = await initCommand([], deps);
    expect(result).toMatchObject({ ok: false, reason: 'record' });
    if (!result.ok) expect(result.message).toContain(absolute);
    expect(fs.writes).toEqual([]);
    expect(fs.removals).toEqual([]);
    expect(fs.text(absolute)).toBe('hosts');
  });

  it('keeps and reports an edited user-editable file the new content no longer declares', async () => {
    const { fs, deps } = makeDeps();
    fs.put(base('old/mine.json'), 'edited');
    fs.put(recordPath, JSON.stringify({
      recordVersion: '1', installedVersion: '0.5.0', tools: [], blocks: [],
      files: [{ path: '.frontx/base/old/mine.json', owner: 'base', hash: sha256Hex(enc('orig')) }],
    }));
    const result = await initCommand([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(base('old/mine.json'))).toBe('edited');
    expect(fs.removals).toEqual([]);
    if (result.ok) {
      expect(result.message).toContain('.frontx/base/old/mine.json');
      expect(result.message).toContain('0.5.0 -> 1.0.0');
    }
    const record = JSON.parse(fs.text(recordPath) as string) as InstallRecord;
    expect(record.files.find((f) => f.path === '.frontx/base/old/mine.json')?.hash).toBe(sha256Hex(enc('orig')));
  });

  it('merges a --tool run: other tools keep their entries', async () => {
    const { fs, deps } = makeDeps();
    fs.put(recordPath, JSON.stringify({
      recordVersion: '1', installedVersion: '1.0.0', tools: ['cursor'], blocks: [],
      files: [{ path: '.agents/skills/frontx-x/SKILL.md', owner: 'agents' }],
    }));
    const result = await initCommand(['--tool', 'claude'], deps);
    expect(result.ok).toBe(true);
    const record = JSON.parse(fs.text(recordPath) as string) as InstallRecord;
    expect(record.files).toContainEqual({ path: '.agents/skills/frontx-x/SKILL.md', owner: 'agents' });
    expect(record.tools).toEqual(['cursor', 'claude']);
    expect(fs.removals).toEqual([]);
  });

  it('removes the directory a removed file leaves empty, never the base directory', async () => {
    const { fs, deps } = makeDeps();
    fs.dirs.add(path.join(PROJECT, '.frontx', 'base', 'old'));
    fs.put(base('old/gone.md'), 'x');
    fs.put(recordPath, JSON.stringify({
      recordVersion: '1', installedVersion: '1.0.0', tools: [], blocks: [],
      files: [{ path: '.frontx/base/old/gone.md', owner: 'base' }],
    }));
    await initCommand([], deps);
    expect(fs.removals).toEqual([base('old/gone.md'), base('old')]);
  });
});
