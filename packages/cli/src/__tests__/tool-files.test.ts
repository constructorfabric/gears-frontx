// Unit tests of the per-tool pointers and the marked rules blocks written by `frontx init`
// with injected ports (cpt-frontx-algo-ai-content-install-plan-tool-files,
// cpt-frontx-algo-ai-content-install-apply-marked-block, cpt-frontx-dod-ai-content-install-tool-files).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readInstallRecord } from '../ai-content/install-record';
import { beginMarker, endMarker } from '../ai-content/marked-block';
import { planToolFiles } from '../ai-content/plan-tool-files';
import { readBundledManifest } from '../ai-content/read-bundled-manifest';
import { parseSkillFrontmatter } from '../ai-content/skill-frontmatter';
import type { InstallSurface } from '../ai-content/install-surface';
import { TOOL_KEYS } from '../ai-content/types';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand } from '../commands/init';
import { MemoryAiContentFs } from './helpers/memory-ai-content-fs';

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
  const deps: InitDeps = { fs, cwd: PROJECT, version, bundledDir: BUNDLE, validateManifest: () => ({ status: 'PASS', violations: [] }) };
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
  it('writes the pointers at the table locations, the two rules blocks and lists every one in the record', async () => {
    const { fs, deps } = makeDeps();
    const result = await run([], deps);
    expect(result.ok).toBe(true);
    for (const dir of POINTER_DIRS) expect(fs.text(abs(`${dir}/SKILL.md`))).toBeDefined();

    const rec = await record(fs);
    const recorded = (owner: string) => rec.files.filter((f) => f.owner === owner).map((f) => f.path).sort();
    expect(recorded('claude')).toEqual(['.claude/skills/frontx-ecosystem/SKILL.md', '.claude/skills/frontx-other/SKILL.md', '.claude/skills/frontx-setup/SKILL.md', 'CLAUDE.md']);
    expect(recorded('agents')).toEqual(['.agents/skills/frontx-ecosystem/SKILL.md', '.agents/skills/frontx-other/SKILL.md', '.agents/skills/frontx-setup/SKILL.md', 'AGENTS.md']);
    expect(rec.blocks).toEqual([
      { path: 'AGENTS.md', owner: 'agents', begin: beginMarker('agents'), end: endMarker('agents') },
      { path: 'CLAUDE.md', owner: 'claude', begin: beginMarker('claude'), end: endMarker('claude') },
    ]);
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

  it('creates AGENTS.md and CLAUDE.md holding the block only, pointing at the base rules', async () => {
    const { fs, deps } = makeDeps();
    await run([], deps);
    const text = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';
    expect(fs.text(abs('AGENTS.md'))).toBe(`${beginMarker('agents')}\n${text}\n${endMarker('agents')}\n`);
    expect(fs.text(abs('CLAUDE.md'))).toBe(`${beginMarker('claude')}\n${text}\n${endMarker('claude')}\n`);
  });

  it('reports the tool files written', async () => {
    const { deps } = makeDeps();
    const result = await run([], deps);
    expect(result.ok && result.message).toContain('Tool files: wrote 8');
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
    fs.put(abs('CLAUDE.md'), 'claude user text\n');
    await run([], deps);
    await run([], deps);
    const agents = fs.text(abs('AGENTS.md')) ?? '';
    expect(agents.startsWith(`${top}\n${beginMarker('agents')}\n`)).toBe(true);
    expect(agents.endsWith(`${endMarker('agents')}\n${bottom}`)).toBe(true);
    expect(agents).not.toContain('stale');
    expect((fs.text(abs('CLAUDE.md')) ?? '').startsWith('claude user text\n\n')).toBe(true);
    const rec = await record(fs);
    expect(rec.files.some((f) => f.path === 'AGENTS.md')).toBe(false);
    expect(rec.files.some((f) => f.path === 'CLAUDE.md')).toBe(false);
    expect(rec.blocks.map((b) => b.path)).toEqual(['AGENTS.md', 'CLAUDE.md']);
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
    // CLAUDE.md was created by init; the file stays too.
    expect(fs.text(abs('CLAUDE.md'))).toBe(`${beginMarker('claude')}\n${endMarker('claude')}\n`);
    const rec = await record(fs);
    expect(rec.blocks).toEqual([]);
    expect(rec.files.some((f) => f.path === 'CLAUDE.md')).toBe(true);
  });
});

describe('--tool', () => {
  it('claude alone writes nothing under .agents/skills, no AGENTS.md and only the claude entries', async () => {
    const { fs, deps } = makeDeps();
    const result = await run(['--tool', 'claude'], deps);
    expect(result.ok).toBe(true);
    const files = Object.keys(projectSnapshot(fs));
    expect(files.some((f) => f.includes(`${path.sep}.agents${path.sep}`))).toBe(false);
    expect(files).not.toContain(abs('AGENTS.md'));
    expect(files).toContain(abs('CLAUDE.md'));
    const rec = await record(fs);
    expect(rec.tools).toEqual(['claude']);
    expect(rec.files.filter((f) => f.owner !== 'base').every((f) => f.owner === 'claude')).toBe(true);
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
    expect(after.files.filter((f) => f.owner === 'agents')).toEqual(before.files.filter((f) => f.owner === 'agents'));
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
    ['an unterminated begin marker', 'CLAUDE.md', `user\n${beginMarker('claude')}\nnever closed\n`, 'unterminated begin marker', 2],
    ['an orphaned end marker', 'AGENTS.md', `one\ntwo\n${endMarker('agents')}\n`, 'orphaned end marker', 3],
    [
      'a second block of one owner',
      'CLAUDE.md',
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

  it('writes nothing on a first run in a project whose CLAUDE.md is malformed', async () => {
    const { fs, deps } = makeDeps();
    fs.put(abs('CLAUDE.md'), `${beginMarker('claude')}\n`);
    const result = await run([], deps);
    expect(result.ok).toBe(false);
    expect(fs.writes).toEqual([]);
    expect(Object.keys(projectSnapshot(fs))).toEqual([abs('CLAUDE.md')]);
  });
});

describe('plan-tool-files with an injected install surface', () => {
  async function plan(surface: InstallSurface, tools: readonly (typeof TOOL_KEYS)[number][], content: Content = ALL_SKILLS) {
    const { fs, deps } = makeDeps(content);
    const manifest = await readBundledManifest(BUNDLE, fs, deps.validateManifest);
    if (!manifest.ok) throw new Error('manifest');
    return planToolFiles({ tools, files: manifest.files, record: undefined, projectDir: PROJECT, fs, surface });
  }

  it('reports a tool with no recorded location as left out and writes none of its files', async () => {
    const result = await plan({ cursor: { form: 'skills', owner: 'agents', folder: '.agents/skills' } }, ['cursor', 'windsurf']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.leftOut).toEqual(['windsurf']);
      expect(result.plan.generatedTools).toEqual(['cursor']);
      expect(result.plan.writes.every((w) => w.path.startsWith('.agents/skills/'))).toBe(true);
    }
  });

  it('writes nothing for a run whose tools all have no location', async () => {
    const result = await plan({}, ['cursor']);
    expect(result.ok && result.plan.writes).toEqual([]);
    expect(result.ok && result.plan.blockFiles).toEqual([]);
  });

  it('plans one entry per skill inside the tool\'s marked block for a tool without native skills', async () => {
    const result = await plan({ cursor: { form: 'rules-file', owner: 'cursor', file: '.cursorrules' } }, ['cursor']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.writes).toEqual([]);
      expect(result.plan.blocks).toEqual([{ path: '.cursorrules', owner: 'cursor', begin: beginMarker('cursor'), end: endMarker('cursor') }]);
      const text = new TextDecoder().decode(result.plan.blockFiles[0].bytes);
      expect(text).toContain('frontx-ecosystem: Routes: a "request" to a capability');
      expect(text).toContain('.frontx/base/skills/setup/SKILL.md');
      expect(result.plan.entries).toEqual([{ path: '.cursorrules', owner: 'cursor' }]);
    }
  });

  it('returns an internal error naming the resource when a skill has no description', async () => {
    const broken: Content = { ...ALL_SKILLS, files: { ...ALL_SKILLS.files, 'skills/setup/SKILL.md': '---\nname: setup\n---\n' } };
    const result = await plan({ cursor: { form: 'skills', owner: 'agents', folder: '.agents/skills' } }, ['cursor'], broken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('content-invalid');
      expect(result.message).toContain('frontx_setup');
    }
  });

  it('plans no rules block when the content has no rules document', async () => {
    const result = await plan({ claude: { form: 'skills', owner: 'claude', folder: '.claude/skills' } }, ['claude'], WITHOUT_RULES);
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
