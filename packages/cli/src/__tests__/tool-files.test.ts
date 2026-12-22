// Unit tests of the per-tool pointers and the marked rules blocks written by `frontx init`
// with injected ports (cpt-frontx-algo-ai-content-install-plan-tool-files,
// cpt-frontx-algo-ai-content-install-apply-marked-block, cpt-frontx-dod-ai-content-install-tool-files).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readInstallRecord } from '../ai-content/install-record';
import { applyMarkedBlock, beginMarker, endMarker } from '../ai-content/marked-block';
import { planToolFiles } from '../ai-content/plan-tool-files';
import { readBundledManifest } from '../ai-content/read-bundled-manifest';
import { parseSkillFrontmatter } from '../ai-content/skill-frontmatter';
import type { InstallSurface } from '../ai-content/install-surface';
import { TOOL_KEYS } from '../ai-content/types';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand } from '../commands/init';
import { MemoryAiContentFs, memoryProvenanceReader } from './helpers/memory-ai-content-fs';

const PROJECT = path.resolve('/work/project');
const BUNDLE = path.resolve('/bundle');

const skillFile = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n`;

interface Content {
  manifest: object;
  files: Record<string, string>;
}

const ALL_SKILLS: Content = {
  manifest: {
    manifestVersion: '1.0',
    resources: [
      { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
      { id: 'frontx_setup', path: 'skills/setup/SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
      { id: 'frontx_other', path: 'skills/other/SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
      { id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
    ],
  },
  files: {
    'SKILL.md': skillFile('ecosystem', 'Routes: a "request" to a capability'),
    'skills/setup/SKILL.md': skillFile('setup', 'Sets up templates'),
    'skills/other/SKILL.md': skillFile('other', 'Does the other thing'),
    'AGENTS.md': 'rules',
  },
};

const WITHOUT_OTHER: Content = {
  manifest: {
    ...ALL_SKILLS.manifest,
    resources: (ALL_SKILLS.manifest as { resources: { id: string }[] }).resources.filter((r) => r.id !== 'frontx_other'),
  },
  files: Object.fromEntries(Object.entries(ALL_SKILLS.files).filter(([k]) => k !== 'skills/other/SKILL.md')),
};

const WITHOUT_RULES: Content = {
  manifest: {
    ...ALL_SKILLS.manifest,
    resources: (ALL_SKILLS.manifest as { resources: { id: string }[] }).resources.filter((r) => r.id !== 'frontx_agents'),
  },
  files: ALL_SKILLS.files,
};

function makeDeps(content: Content = ALL_SKILLS, version = '1.0.0') {
  const fs = new MemoryAiContentFs([PROJECT]);
  setBundle(fs, content);
  const deps: InitDeps = {
    fs,
    cwd: PROJECT,
    version,
    bundledDir: BUNDLE,
    validateManifest: () => ({ status: 'PASS', violations: [] }),
    readProvenanceRecords: memoryProvenanceReader(fs),
  };
  return { fs, deps };
}

function setBundle(fs: MemoryAiContentFs, content: Content): void {
  for (const key of [...fs.files.keys()]) if (key.startsWith(BUNDLE)) fs.files.delete(key);
  fs.put(path.join(BUNDLE, 'frontx-content.json'), JSON.stringify(content.manifest));
  for (const [rel, text] of Object.entries(content.files)) fs.put(path.join(BUNDLE, ...rel.split('/')), text);
}

const abs = (rel: string): string => path.join(PROJECT, ...rel.split('/'));
const record = async (fs: MemoryAiContentFs): Promise<InstallRecord> => {
  const read = await readInstallRecord(PROJECT, fs);
  if (!read.ok || read.record === undefined) throw new Error('no record');
  return read.record;
};
const run = (args: string[], deps: InitDeps) => initCommand(args, deps);
const projectSnapshot = (fs: MemoryAiContentFs): Record<string, string> =>
  Object.fromEntries(Object.entries(fs.snapshot()).filter(([k]) => k.startsWith(PROJECT)));

const POINTER_DIRS = [
  '.claude/skills/frontx-ecosystem',
  '.claude/skills/frontx-setup',
  '.claude/skills/frontx-other',
  '.agents/skills/frontx-ecosystem',
  '.agents/skills/frontx-setup',
  '.agents/skills/frontx-other',
];

describe('first run for every tool', () => {
  it('writes the pointers at the table locations, the one rules block in AGENTS.md and lists every one in the record', async () => {
    const { fs, deps } = makeDeps();
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    for (const dir of POINTER_DIRS) expect(fs.text(abs(`${dir}/SKILL.md`))).toBeDefined();

    const rec = await record(fs);
    const recorded = (owner: string) => rec.files.filter((f) => f.owner === owner).map((f) => f.path).sort();
    expect(recorded('claude')).toEqual(['.claude/skills/frontx-ecosystem/SKILL.md', '.claude/skills/frontx-other/SKILL.md', '.claude/skills/frontx-setup/SKILL.md']);
    expect(recorded('agents')).toEqual(['.agents/skills/frontx-ecosystem/SKILL.md', '.agents/skills/frontx-other/SKILL.md', '.agents/skills/frontx-setup/SKILL.md', 'AGENTS.md']);
    expect(rec.blocks).toEqual([{ path: 'AGENTS.md', owner: 'agents', begin: beginMarker('agents'), end: endMarker('agents') }]);
    expect(rec.tools).toEqual([...TOOL_KEYS]);
    expect(rec.files.every((f) => f.owner === 'base' || ['agents', 'claude'].includes(f.owner))).toBe(true);
  });

  it('writes a pointer holding the name, the unchanged description, the fixed header and the path only', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    expect(fs.text(abs('.agents/skills/frontx-setup/SKILL.md'))).toBe(
      '---\nname: frontx-setup\ndescription: "Sets up templates"\n---\n\n' +
        'Follow the steps in order. Stop where the skill says stop. Load the real skill from `.frontx/base/` and follow it:\n\n' +
        '.frontx/base/skills/setup/SKILL.md\n',
    );
  });

  it('names every pointer after its folder, copies the description unchanged, and has frontx-ecosystem', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    const names: string[] = [];
    for (const dir of POINTER_DIRS) {
      const parsed = parseSkillFrontmatter(fs.text(abs(`${dir}/SKILL.md`)) ?? '');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.name).toBe(path.posix.basename(dir));
        names.push(parsed.name);
        if (parsed.name === 'frontx-ecosystem') expect(parsed.description).toBe('Routes: a "request" to a capability');
      }
    }
    expect(names).toContain('frontx-ecosystem');
  });

  it('creates AGENTS.md holding the block only, pointing at the base rules, and no CLAUDE.md', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    const text = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';
    expect(fs.text(abs('AGENTS.md'))).toBe(`${beginMarker('agents')}\n${text}\n${endMarker('agents')}\n`);
    expect(fs.text(abs('CLAUDE.md'))).toBeUndefined();
    expect(fs.writes.some((w) => w.endsWith('CLAUDE.md'))).toBe(false);
  });

  it('reports the tool files written', async () => {
    const { deps } = makeDeps();
    const result = await run([], deps);
    expect(result.ok && result.message).toContain('Tool files: wrote 7');
  });
});

describe('refresh', () => {
  it('is idempotent: a second run leaves every byte of the project unchanged', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    const first = projectSnapshot(fs);
    const again = await run([], deps);
    expect(again.ok).toBe(true);
    expect(projectSnapshot(fs)).toEqual(first);
  });

  it('keeps user text around a block byte for byte across two runs', async () => {
    const { fs, deps } = makeDeps();
    const top = '# My project\r\n\nrules of mine \u00e9\n';
    const bottom = '\n\nmore of mine, no final newline';
    fs.put(abs('AGENTS.md'), `${top}\n${beginMarker('agents')}\nstale\n${endMarker('agents')}\n${bottom}`);
    fs.put(abs('CLAUDE.md'), '@AGENTS.md\nclaude user text\n');
    await run([], deps);
    await run([], deps);
    const agents = fs.text(abs('AGENTS.md')) ?? '';
    expect(agents.startsWith(`${top}\n${beginMarker('agents')}\n`)).toBe(true);
    expect(agents.endsWith(`${endMarker('agents')}\n${bottom}`)).toBe(true);
    expect(agents).not.toContain('stale');
    expect(fs.text(abs('CLAUDE.md'))).toBe('@AGENTS.md\nclaude user text\n');
    const rec = await record(fs);
    expect(rec.files.some((f) => f.path === 'AGENTS.md')).toBe(false);
    expect(rec.files.some((f) => f.path === 'CLAUDE.md')).toBe(false);
    expect(rec.blocks.map((b) => b.path)).toEqual(['AGENTS.md']);
  });

  it('deletes the pointer of a skill the content no longer has with its folder, and never a file it did not record', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    fs.put(abs('.agents/skills/mine/SKILL.md'), 'user skill');
    fs.put(abs('.claude/skills/frontx-other/notes.md'), 'user note in a pointer folder');
    fs.put(abs('src/app.ts'), 'code');
    setBundle(fs, WITHOUT_OTHER);
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(abs('.agents/skills/frontx-other/SKILL.md'))).toBeUndefined();
    expect(fs.text(abs('.claude/skills/frontx-other/SKILL.md'))).toBeUndefined();
    expect(fs.text(abs('.agents/skills/mine/SKILL.md'))).toBe('user skill');
    expect(fs.text(abs('.claude/skills/frontx-other/notes.md'))).toBe('user note in a pointer folder');
    expect(fs.text(abs('src/app.ts'))).toBe('code');
    expect(fs.removals).toContain(abs('.agents/skills/frontx-other'));
    const rec = await record(fs);
    expect(rec.files.some((f) => f.path.includes('frontx-other'))).toBe(false);
  });

  it('removes the text of a recorded block between its markers only, keeping the file and the user text', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('AGENTS.md'), 'user top\n');
    await run([], deps);
    const before = fs.text(abs('AGENTS.md')) ?? '';
    expect(before).toContain('FrontX rules');
    setBundle(fs, WITHOUT_RULES);
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(abs('AGENTS.md'))).toBe(`user top\n\n${beginMarker('agents')}\n${endMarker('agents')}\n`);
    expect(fs.removals).not.toContain(abs('AGENTS.md'));
    const rec = await record(fs);
    expect(rec.blocks).toEqual([]);
  });

  it('keeps an AGENTS.md init created listed and in place when its block text is removed', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    setBundle(fs, WITHOUT_RULES);
    expect((await run(['--tool', 'cursor'], deps)).ok).toBe(true);
    expect(fs.text(abs('AGENTS.md'))).toBe(`${beginMarker('agents')}\n${endMarker('agents')}\n`);
    const rec = await record(fs);
    expect(rec.blocks).toEqual([]);
    expect(rec.files).toContainEqual({ path: 'AGENTS.md', owner: 'agents' });
  });
});

describe('--tool', () => {
  it('claude alone writes nothing under .agents/skills, writes the AGENTS.md block and no CLAUDE.md', async () => {
    const { fs, deps } = makeDeps();
    const result = await run(['--tool', 'claude'], deps);
    expect(result.ok).toBe(true);
    const files = Object.keys(projectSnapshot(fs));
    expect(files.some((f) => f.includes(`${path.sep}.agents${path.sep}`))).toBe(false);
    expect(files).toContain(abs('AGENTS.md'));
    expect(files).not.toContain(abs('CLAUDE.md'));
    const rec = await record(fs);
    expect(rec.tools).toEqual(['claude']);
    expect(rec.files.filter((f) => f.owner !== 'base').map((f) => `${f.owner}:${f.path}`).sort()).toEqual([
      'agents:AGENTS.md',
      'claude:.claude/skills/frontx-ecosystem/SKILL.md',
      'claude:.claude/skills/frontx-other/SKILL.md',
      'claude:.claude/skills/frontx-setup/SKILL.md',
    ]);
    expect(rec.blocks).toEqual([{ path: 'AGENTS.md', owner: 'agents', begin: beginMarker('agents'), end: endMarker('agents') }]);
  });

  it('claude, then cursor, then every tool: the block is written once and the record settles', async () => {
    const { fs, deps } = makeDeps();
    expect((await run(['--tool', 'claude'], deps)).ok).toBe(true);
    const agentsAfterClaude = fs.text(abs('AGENTS.md'));
    expect(agentsAfterClaude).toContain(beginMarker('agents'));

    fs.writes.length = 0;
    const cursor = await run(['--tool', 'cursor'], deps);
    expect(cursor.ok).toBe(true);
    expect(fs.text(abs('AGENTS.md'))).toBe(agentsAfterClaude);
    expect(fs.writes).not.toContain(abs('AGENTS.md'));
    for (const dir of POINTER_DIRS) expect(fs.text(abs(`${dir}/SKILL.md`))).toBeDefined();
    const afterCursor = await record(fs);
    expect(afterCursor.tools).toEqual(['claude', 'cursor']);
    expect(afterCursor.files.filter((f) => f.owner !== 'base').map((f) => `${f.owner}:${f.path}`).sort()).toEqual([
      'agents:.agents/skills/frontx-ecosystem/SKILL.md',
      'agents:.agents/skills/frontx-other/SKILL.md',
      'agents:.agents/skills/frontx-setup/SKILL.md',
      'agents:AGENTS.md',
      'claude:.claude/skills/frontx-ecosystem/SKILL.md',
      'claude:.claude/skills/frontx-other/SKILL.md',
      'claude:.claude/skills/frontx-setup/SKILL.md',
    ]);
    expect(afterCursor.blocks).toEqual([{ path: 'AGENTS.md', owner: 'agents', begin: beginMarker('agents'), end: endMarker('agents') }]);

    const before = projectSnapshot(fs);
    fs.writes.length = 0;
    const all = await run([], deps);
    expect(all.ok && all.message).toContain('Tool files: wrote 0, updated 0, unchanged 7, removed 0.');
    expect(fs.removals).toEqual([]);
    const afterAll = await record(fs);
    expect(afterAll.tools).toEqual(['claude', 'cursor', 'windsurf', 'copilot', 'openai', 'opencode']);
    expect([...afterAll.files].sort((a, b) => a.path.localeCompare(b.path))).toEqual([...afterCursor.files].sort((a, b) => a.path.localeCompare(b.path)));
    expect(afterAll.blocks).toEqual(afterCursor.blocks);
    const changed = Object.keys(projectSnapshot(fs)).filter((k) => projectSnapshot(fs)[k] !== before[k]);
    expect(changed).toEqual([abs('.frontx/base/install-record.json')]);

    const recordBytes = fs.text(abs('.frontx/base/install-record.json'));
    expect((await run([], deps)).ok).toBe(true);
    expect(fs.text(abs('.frontx/base/install-record.json'))).toBe(recordBytes);
  });

  it('cursor then openai leaves one set of four pointers recorded once', async () => {
    const { fs, deps } = makeDeps();
    await run(['--tool', 'cursor'], deps);
    await run(['--tool', 'openai'], deps);
    const rec = await record(fs);
    const shared = rec.files.filter((f) => f.path.startsWith('.agents/skills/'));
    expect(shared.map((f) => f.path).sort()).toEqual(POINTER_DIRS.filter((d) => d.startsWith('.agents')).map((d) => `${d}/SKILL.md`).sort());
    expect(new Set(rec.files.map((f) => f.path)).size).toBe(rec.files.length);
    expect(rec.tools).toEqual(['cursor', 'openai']);
    expect(rec.blocks.filter((b) => b.owner === 'agents')).toHaveLength(1);
  });

  it('claude on a project initialised for all tools leaves the .agents pointers, AGENTS.md and their entries untouched', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    const before = await record(fs);
    const sharedBefore = Object.fromEntries(
      Object.entries(projectSnapshot(fs)).filter(([k]) => k.includes(`${path.sep}.agents${path.sep}`) || k === abs('AGENTS.md')),
    );
    fs.writes.length = 0;
    const result = await run(['--tool', 'claude'], deps);
    expect(result.ok).toBe(true);
    const sharedAfter = Object.fromEntries(Object.entries(projectSnapshot(fs)).filter(([k]) => k in sharedBefore));
    expect(sharedAfter).toEqual(sharedBefore);
    expect(fs.writes.some((w) => w.includes(`${path.sep}.agents${path.sep}`) || w === abs('AGENTS.md'))).toBe(false);
    expect(fs.removals).toEqual([]);
    const after = await record(fs);
    const byPath = (a: { path: string }, b: { path: string }): number => a.path.localeCompare(b.path);
    expect(after.files.filter((f) => f.owner === 'agents').sort(byPath)).toEqual(before.files.filter((f) => f.owner === 'agents').sort(byPath));
    expect(after.blocks.filter((b) => b.owner === 'agents')).toEqual(before.blocks.filter((b) => b.owner === 'agents'));
    expect(after.tools).toEqual([...TOOL_KEYS]);
    expect(after.files.filter((f) => f.owner === 'claude')).toEqual(before.files.filter((f) => f.owner === 'claude'));
  });

  it('a tool run removes no other owner\'s stale files while it refreshes its own', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    setBundle(fs, WITHOUT_OTHER);
    await run(['--tool', 'claude'], deps);
    expect(fs.text(abs('.claude/skills/frontx-other/SKILL.md'))).toBeUndefined();
    expect(fs.text(abs('.agents/skills/frontx-other/SKILL.md'))).toBeDefined();
    const rec = await record(fs);
    expect(rec.files.some((f) => f.path === '.agents/skills/frontx-other/SKILL.md')).toBe(true);
  });
});

describe('malformed markers', () => {
  it.each([
    ['an unterminated begin marker', 'AGENTS.md', `user\n${beginMarker('agents')}\nnever closed\n`, 'unterminated begin marker', 2],
    ['an orphaned end marker', 'AGENTS.md', `one\ntwo\n${endMarker('agents')}\n`, 'orphaned end marker', 3],
    [
      'a second block of one owner',
      'AGENTS.md',
      `${beginMarker('claude')}\na\n${endMarker('claude')}\n${beginMarker('claude')}\nb\n${endMarker('claude')}\n`,
      'second block of one owner',
      4,
    ],
  ])('refuses the whole run for %s in %s and leaves the project byte-identical', async (_label, file, text, kind, line) => {
    const { fs, deps } = makeDeps();
    await run(['--tool', 'opencode'], deps);
    fs.put(abs(file), text);
    const before = projectSnapshot(fs);
    fs.writes.length = 0;
    fs.removals.length = 0;
    const result = await run([], deps);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('plan-refused');
      expect(result.message).toContain(abs(file));
      expect(result.message).toContain(`line ${line}`);
      expect(result.message).toContain(kind);
    }
    expect(projectSnapshot(fs)).toEqual(before);
    expect(fs.writes).toEqual([]);
    expect(fs.removals).toEqual([]);
  });

  it('writes nothing on a first run in a project whose AGENTS.md is malformed', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('AGENTS.md'), `${beginMarker('agents')}\n`);
    const result = await run([], deps);
    expect(result.ok).toBe(false);
    expect(fs.writes).toEqual([]);
    expect(Object.keys(projectSnapshot(fs))).toEqual([abs('AGENTS.md')]);
  });

  it('does not refuse a run over a CLAUDE.md with a malformed marker, and leaves it byte-identical', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('CLAUDE.md'), `${beginMarker('claude')}\n`);
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(abs('CLAUDE.md'))).toBe(`${beginMarker('claude')}\n`);
    expect(fs.writes).not.toContain(abs('CLAUDE.md'));
  });
});

describe('plan-tool-files with an injected install surface', () => {
  async function plan(surface: InstallSurface, tools: readonly (typeof TOOL_KEYS)[number][], content: Content = ALL_SKILLS) {
    const { fs, deps } = makeDeps(content);
    const manifest = await readBundledManifest(BUNDLE, fs, deps.validateManifest);
    if (!manifest.ok) throw new Error('manifest');
    return planToolFiles({ tools, files: manifest.files, record: undefined, projectDir: PROJECT, fs, surface, readProvenanceRecords: deps.readProvenanceRecords });
  }

  it('reports a tool with no recorded location as left out and writes none of its files', async () => {
    const result = await plan({ cursor: { owner: 'agents', folder: '.agents/skills' } }, ['cursor', 'windsurf']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.leftOut).toEqual(['windsurf']);
      expect(result.plan.generatedTools).toEqual(['cursor']);
      expect(result.plan.writes.every((w) => w.path.startsWith('.agents/skills/'))).toBe(true);
    }
  });

  it('writes no pointer for a run whose tools all have no location, and still plans the AGENTS.md block', async () => {
    const result = await plan({}, ['cursor']);
    expect(result.ok && result.plan.writes).toEqual([]);
    expect(result.ok && result.plan.blockFiles.map((b) => b.path)).toEqual(['AGENTS.md']);
  });

  it('plans the AGENTS.md block, and no CLAUDE.md, for a run selecting claude alone', async () => {
    const result = await plan({ claude: { owner: 'claude', folder: '.claude/skills' } }, ['claude']);
    expect(result.ok && result.plan.blocks.map((b) => `${b.path}:${b.owner}`)).toEqual(['AGENTS.md:agents']);
    expect(result.ok && result.plan.blockFiles.map((b) => b.path)).toEqual(['AGENTS.md']);
    expect(result.ok && result.plan.rewrittenOwners).toEqual(['claude']);
  });

  it('serves every tool by pointers: no rules-file entries are planned for any tool, injected surface or not', async () => {
    const result = await plan({ cursor: { owner: 'agents', folder: '.agents/skills' } }, ['cursor']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.writes.every((w) => w.path.endsWith('/SKILL.md'))).toBe(true);
      expect(result.plan.blocks.map((b) => b.path)).toEqual(['AGENTS.md']);
      expect(result.plan.blockFiles.map((b) => b.path)).toEqual(['AGENTS.md']);
      const text = new TextDecoder().decode(result.plan.blockFiles[0].bytes);
      expect(text).not.toContain('frontx-ecosystem:');
    }
  });

  it('returns an internal error naming the resource when a skill has no description', async () => {
    const broken: Content = { ...ALL_SKILLS, files: { ...ALL_SKILLS.files, 'skills/setup/SKILL.md': '---\nname: setup\n---\n' } };
    const result = await plan({ cursor: { owner: 'agents', folder: '.agents/skills' } }, ['cursor'], broken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('content-invalid');
      expect(result.message).toContain('frontx_setup');
    }
  });

  it('plans no rules block when the content has no rules document', async () => {
    const result = await plan({ claude: { owner: 'claude', folder: '.claude/skills' } }, ['claude'], WITHOUT_RULES);
    expect(result.ok && result.plan.blocks).toEqual([]);
  });
});

describe('invalid bundled skill through init', () => {
  it('exits through the internal-error reason and writes nothing', async () => {
    const broken: Content = { ...ALL_SKILLS, files: { ...ALL_SKILLS.files, 'SKILL.md': 'no frontmatter\n' } };
    const { fs, deps } = makeDeps(broken);
    const result = await run([], deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('content-invalid');
    expect(fs.writes).toEqual([]);
  });

  it('reports a failed planned write and leaves the earlier record in place', async () => {
    const { fs, deps } = makeDeps();
    await run(['--tool', 'claude'], deps);
    const earlier = fs.text(abs('.frontx/base/install-record.json'));
    const original = fs.writeBytes.bind(fs);
    fs.writeBytes = async (p, bytes) => {
      if (p.includes('.agents')) throw new Error('disk full');
      return original(p, bytes);
    };
    const result = await run(['--tool', 'cursor'], deps);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('write-failed');
      expect(result.message).toContain('disk full');
    }
    expect(fs.text(abs('.frontx/base/install-record.json'))).toBe(earlier);
  });
});

const HINT = (files: string): string =>
  `Hint: Claude Code reads ${files} instead of AGENTS.md, which holds the FrontX rules. ` +
  'Add the line @AGENTS.md to CLAUDE.md at the project root so Claude Code also reads them.';

describe('a project that has its own CLAUDE.md (inst-init-if-claude-rules)', () => {
  it('leaves CLAUDE.md byte-identical and reports the hint naming it, exiting successfully', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('CLAUDE.md'), '# My Claude rules\n');
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(abs('CLAUDE.md'))).toBe('# My Claude rules\n');
    expect(fs.writes).not.toContain(abs('CLAUDE.md'));
    expect(result.ok && result.message).toContain(HINT('CLAUDE.md'));
  });

  it('names .claude/CLAUDE.md and CLAUDE.local.md too, in that order', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('.claude/CLAUDE.md'), 'mine\n');
    fs.put(abs('CLAUDE.local.md'), 'mine too\n');
    const result = await run(['--tool', 'claude'], deps);
    expect(result.ok && result.message).toContain(HINT('.claude/CLAUDE.md, CLAUDE.local.md'));
    expect(fs.text(abs('.claude/CLAUDE.md'))).toBe('mine\n');
    expect(fs.text(abs('CLAUDE.local.md'))).toBe('mine too\n');
  });

  it.each([
    ['CLAUDE.md', 'See @AGENTS.md for the rules.\n'],
    ['CLAUDE.md', '@./AGENTS.md\n'],
    ['.claude/CLAUDE.md', '@../AGENTS.md\n'],
    ['CLAUDE.local.md', 'notes\n@AGENTS.md\n'],
  ])('reports no hint when %s already imports AGENTS.md (%j)', async (file, text) => {
    const { fs, deps } = makeDeps();
    fs.put(abs('CLAUDE.md'), 'mine\n');
    fs.put(abs(file), text);
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).not.toContain('Hint:');
  });

  it('reports no hint when Claude Code is not among the generated tools', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('CLAUDE.md'), 'mine\n');
    const result = await run(['--tool', 'cursor'], deps);
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).not.toContain('Hint:');
  });

  it('reports no hint when the project has none of the three files', async () => {
    const { deps } = makeDeps();
    const result = await run([], deps);
    expect(result.ok && result.message).not.toContain('Hint:');
  });

  it('skips a file that cannot be read or is not valid UTF-8, without failing the run', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('CLAUDE.md'), 'unreadable');
    fs.failingReads.add(abs('CLAUDE.md'));
    fs.put(abs('CLAUDE.local.md'), new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).not.toContain('Hint:');
    fs.put(abs('.claude/CLAUDE.md'), 'readable\n');
    const again = await run([], deps);
    expect(again.ok && again.message).toContain(HINT('.claude/CLAUDE.md'));
  });
});

describe('a record listing a claude block in CLAUDE.md (inst-pt-if-claude-block)', () => {
  const POINTER_TEXT = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';

  /** A project as an init that wrote a claude block into CLAUDE.md left it: `created` lists CLAUDE.md in files. */
  async function withClaudeBlock(claudeBytes: string | Uint8Array | undefined, created: boolean) {
    const { fs, deps } = makeDeps();
    expect((await run([], deps)).ok).toBe(true);
    const rec = await record(fs);
    rec.blocks.push({ path: 'CLAUDE.md', owner: 'claude', begin: beginMarker('claude'), end: endMarker('claude') });
    if (created) rec.files.push({ path: 'CLAUDE.md', owner: 'claude' });
    fs.put(abs('.frontx/base/install-record.json'), JSON.stringify(rec, null, 2));
    if (claudeBytes !== undefined) fs.put(abs('CLAUDE.md'), claudeBytes);
    fs.writes.length = 0;
    fs.removals.length = 0;
    return { fs, deps };
  }
  const onlyBlock = applyMarkedBlock(undefined, 'claude', POINTER_TEXT).content;

  it('is accepted by the record guard', async () => {
    const { fs } = await withClaudeBlock(onlyBlock, true);
    const read = await readInstallRecord(PROJECT, fs);
    expect(read.ok).toBe(true);
  });

  it('removes a CLAUDE.md init created that holds only the block, and lists no CLAUDE.md entry', async () => {
    const { fs, deps } = await withClaudeBlock(onlyBlock, true);
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(abs('CLAUDE.md'))).toBeUndefined();
    expect(fs.removals).toContain(abs('CLAUDE.md'));
    expect(result.ok && result.message).toContain('CLAUDE.md: removed the frontx:ai-content:claude block and the file');
    expect(result.ok && result.message).toContain('removed 1.');
    expect(result.ok && result.message).not.toContain('Hint:');
    const rec = await record(fs);
    expect(rec.blocks.map((b) => b.path)).toEqual(['AGENTS.md']);
    expect(rec.files.some((f) => f.path === 'CLAUDE.md')).toBe(false);
  });

  it.each([
    ['text with a final line break', 'mine\n', 'mine\n'],
    ['text without a final line break', 'mine', 'mine\n'],
    ['CRLF text', 'line one\r\nline two\r\n', 'line one\r\nline two\r\n'],
  ])('removes the block and its separating blank line from a person\'s CLAUDE.md holding %s, keeping every other byte', async (_label, own, expected) => {
    const appended = `${applyMarkedBlock(own, 'claude', POINTER_TEXT).content}after the block\n`;
    const { fs, deps } = await withClaudeBlock(appended, false);
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.text(abs('CLAUDE.md'))).toBe(`${expected}after the block\n`);
    expect(result.ok && result.message).toContain('CLAUDE.md: removed the frontx:ai-content:claude block; the rest of the file is unchanged');
    expect(result.ok && result.message).toContain(HINT('CLAUDE.md'));
    const rec = await record(fs);
    expect(rec.blocks.map((b) => b.path)).toEqual(['AGENTS.md']);
    expect(rec.files.some((f) => f.path === 'CLAUDE.md')).toBe(false);
  });

  it('keeps a CLAUDE.md init created once the person added text to it', async () => {
    const { fs, deps } = await withClaudeBlock(`${onlyBlock}my own line\n`, true);
    expect((await run([], deps)).ok).toBe(true);
    expect(fs.text(abs('CLAUDE.md'))).toBe('my own line\n');
    expect((await record(fs)).files.some((f) => f.path === 'CLAUDE.md')).toBe(false);
  });

  it('removes the block in a run for another tool too', async () => {
    const { fs, deps } = await withClaudeBlock(`mine\n\n${onlyBlock}`, false);
    expect((await run(['--tool', 'cursor'], deps)).ok).toBe(true);
    expect(fs.text(abs('CLAUDE.md'))).toBe('mine\n');
    expect((await record(fs)).blocks.map((b) => `${b.path}:${b.owner}`)).toEqual(['AGENTS.md:agents']);
  });

  it.each([
    ['missing', undefined, 'it does not exist'],
    ['not valid UTF-8', new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a, ...new TextEncoder().encode(onlyBlock)]), 'it is not valid UTF-8'],
    ['an unterminated begin marker', `mine\n${beginMarker('claude')}\nno end\n`, 'its markers are malformed (line 2: unterminated begin marker for the frontx:ai-content:claude block)'],
    ['no claude block', 'mine only\n', 'it holds no frontx:ai-content:claude block'],
  ])('leaves a CLAUDE.md that is %s alone, drops it from the record and reports it', async (_label, bytes, reason) => {
    const { fs, deps } = await withClaudeBlock(bytes, true);
    const before = fs.files.get(abs('CLAUDE.md'));
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(fs.files.get(abs('CLAUDE.md'))).toEqual(before);
    expect(fs.writes).not.toContain(abs('CLAUDE.md'));
    expect(fs.removals).not.toContain(abs('CLAUDE.md'));
    expect(result.ok && result.message).toContain(
      `CLAUDE.md: the install record lists a frontx:ai-content:claude block, but ${reason}, so the file was left as it is and dropped from the install record.`,
    );
    const rec = await record(fs);
    expect(rec.blocks.map((b) => b.path)).toEqual(['AGENTS.md']);
    expect(rec.files.some((f) => f.path === 'CLAUDE.md')).toBe(false);
  });

  it('leaves a CLAUDE.md that cannot be read alone and reports why', async () => {
    const { fs, deps } = await withClaudeBlock(onlyBlock, true);
    fs.failingReads.add(abs('CLAUDE.md'));
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).toContain('but it could not be read (EISDIR');
    expect(fs.text(abs('CLAUDE.md'))).toBe(onlyBlock);
  });

  it('settles: the run after the removal changes nothing and writes the same record', async () => {
    const { fs, deps } = await withClaudeBlock(`mine\n\n${onlyBlock}`, false);
    await run([], deps);
    const snapshot = projectSnapshot(fs);
    const again = await run([], deps);
    expect(again.ok && again.message).not.toContain('frontx:ai-content:claude');
    expect(projectSnapshot(fs)).toEqual(snapshot);
  });
});
