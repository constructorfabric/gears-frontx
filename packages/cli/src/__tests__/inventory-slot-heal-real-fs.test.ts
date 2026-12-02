// @cpt-algo:cpt-frontx-algo-cli-scaffolding-uniform-apply:p1
//
// An interrupted replace of a shared inventory slot can leave the index naming one
// version while the slot's directory holds half of another (ENOSPC midway), or a
// complete other version (the index write fails). The directory and the index are two
// objects, so `lookup` alone cannot tell; `apply` and `assemble` used to accept the
// slot because its SOURCE equalled the pin and then materialized whatever the
// directory held. These tests drive the BUILT CLI against slots left in exactly those
// states by fault injection at the file-system seam, serve the pinned template through
// the CLI's TEST-ONLY offline hook (`FRONTX_TEST_LOCAL_SOURCE_DIR`), and compare the
// bytes that reach the project, the slot and the index afterwards. Everything lives in
// a scratch sandbox with its own HOME and inventory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FsContentStore } from '../adapters/fs-content-store';
import { FsInventoryIndex } from '../adapters/fs-inventory-index';
import { TemplateInventory } from '../inventory/TemplateInventory';
import { slotHoldsIndexedContent } from '../inventory/same-candidate';
import { BUNDLE_MARKER } from '../bundle/envelope';
import { sandboxEnv } from './support/sandbox-env';

const NAME = 'acme-tpl';
const SPEC = 'github:acme/tpl@v1';
const SPEC_V2 = 'github:acme/tpl@v2';
const packageRoot = path.resolve(__dirname, '..', '..');

let sandbox: string;
let buildDir: string;
let worlds = 0;

beforeAll(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-slot-heal-'));
  fs.mkdirSync(path.join(sandbox, 'home'));
  buildDir = path.join(sandbox, 'build');
  execFileSync(
    process.execPath,
    [createRequire(import.meta.url).resolve('tsup/dist/cli-default.js'), '--no-config', 'src/cli.ts', '--format', 'esm', '--out-dir', buildDir, '--silent'],
    { cwd: packageRoot, stdio: 'pipe' },
  );
}, 180_000);
afterAll(() => {
  if (sandbox !== undefined) fs.rmSync(sandbox, { recursive: true, force: true });
});

// ---------------------------------------------------------------- fixtures

const manifest = (version: string) => JSON.stringify({ name: NAME, version, excludedSubtrees: [], description: 'Slot heal fixture.' });
/** The template's files for one version; the AI bundle is included on request. */
function filesOf(version: string, ai = false): Record<string, string> {
  return {
    'frontx-template.json': manifest(version),
    'a.txt': `a-${version}`,
    'b.txt': `b-${version}`,
    'c.txt': `c-${version}`,
    ...(ai ? { [`.frontx/ai/${NAME}/guide.md`]: `guide-${version}` } : {}),
  };
}
function writeSource(version: string, ai = false): string {
  const dir = path.join(sandbox, `source-${version}-${ai ? 'ai' : 'plain'}`);
  for (const [file, content] of Object.entries(filesOf(version, ai))) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}
const bundleOf = (version: string, ai = false) => JSON.stringify({ [BUNDLE_MARKER]: filesOf(version, ai) });

interface Run { status: number | null; envelope: { ok: boolean; data?: Record<string, unknown>; error?: { code: string; message: string; details?: Record<string, unknown> } } }
function frontx(world: World, args: string[], source: string): Run {
  const result = spawnSync(process.execPath, [path.join(buildDir, 'cli.js'), ...args, '--json'], {
    cwd: world.project,
    encoding: 'utf-8',
    timeout: 60_000,
    env: { PATH: process.env.PATH ?? '', ...sandboxEnv(path.join(sandbox, 'home')), FRONTX_INVENTORY_ROOT: world.inventory, FRONTX_TEST_LOCAL_SOURCE_DIR: source },
  });
  expect(result.error, `spawn failed: ${String(result.error)}`).toBeUndefined();
  return { status: result.status, envelope: JSON.parse(result.stdout.trim()) };
}

interface World { project: string; inventory: string; inv: TemplateInventory; ai: boolean }
const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** A project with the template registered and its slot installed at v1, through the CLI itself. */
function world(ai = false): World {
  const base = path.join(sandbox, `world-${worlds++}`);
  const project = path.join(base, 'project');
  const inventory = path.join(base, 'inventory');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(inventory);
  const w: World = { project, inventory, inv: new TemplateInventory(new FsInventoryIndex(inventory), new FsContentStore(inventory)), ai };
  const registered = frontx(w, ['register', SPEC], writeSource('1', ai));
  expect(registered.envelope.ok, JSON.stringify(registered.envelope)).toBe(true);
  return w;
}

const real = { writeFileSync: fs.writeFileSync, renameSync: fs.renameSync };
/** Replace the v1 slot with v2 while the file system fails, leaving the half-written state behind. */
async function interruptedReplace(w: World, how: 'enospc-midway' | 'index-rename-fails'): Promise<void> {
  const slot = path.join(w.inventory, NAME);
  let writes = 0;
  if (how === 'enospc-midway') {
    fs.writeFileSync = ((file: never, data: never, options: never) => {
      if (String(file).startsWith(slot) && ++writes === 3) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      return (real.writeFileSync as (...a: unknown[]) => void)(file, data, options);
    }) as typeof fs.writeFileSync;
  } else {
    fs.renameSync = ((from: never, to: never) => {
      if (String(to).endsWith('index.json')) throw Object.assign(new Error('EIO: index rename failed'), { code: 'EIO' });
      return (real.renameSync as (...a: unknown[]) => void)(from, to);
    }) as typeof fs.renameSync;
  }
  try {
    await expect(w.inv.install(SPEC_V2, async () => bundleOf('2', w.ai))).rejects.toThrow(/ENOSPC|EIO/);
  } finally {
    Object.assign(fs, real);
  }
}

const batch = JSON.stringify({ templates: { [NAME]: ['app'] } });
const read = (file: string) => fs.readFileSync(file, 'utf-8');
const projectFiles = (w: World) => ['a.txt', 'b.txt', 'c.txt'].map((f) => (fs.existsSync(path.join(w.project, 'app', f)) ? read(path.join(w.project, 'app', f)) : '(absent)'));
const slotFiles = (w: World) => (fs.existsSync(path.join(w.inventory, NAME)) ? fs.readdirSync(path.join(w.inventory, NAME)).sort() : []);
const indexSource = (w: World) => new FsInventoryIndex(w.inventory).lookup(NAME)?.source;
const slotHealthy = (w: World) => slotHoldsIndexedContent(w.inv, w.inv.lookup(NAME)!);

// ---------------------------------------------------------------- the damaged states

describe.each([
  ['S1: ENOSPC midway through the replace (index v1, half-v2 directory)', 'enospc-midway' as const],
  ['S2: directory complete at v2, index write failed (index v1, directory v2)', 'index-rename-fails' as const],
])('%s', (_label, how) => {
  it('is the state the fault left: the index names the pin and the slot does not hold its content', async () => {
    const w = world();
    expect(slotHealthy(w)).toBe(true);
    await interruptedReplace(w, how);
    expect(indexSource(w)).toBe(SPEC);
    expect(slotHealthy(w)).toBe(false);
    if (how === 'enospc-midway') expect(slotFiles(w)).not.toEqual(['a.txt', 'b.txt', 'c.txt', 'frontx-template.json']);
  });

  it('apply materializes the exact pinned bytes into the project and repairs the slot', async () => {
    const w = world();
    await interruptedReplace(w, how);
    const out = frontx(w, ['apply', '--input', batch], writeSource('1'));
    expect(out.envelope.ok, JSON.stringify(out.envelope)).toBe(true);
    expect(projectFiles(w)).toEqual(['a-1', 'b-1', 'c-1']);
    expect(indexSource(w)).toBe(SPEC);
    expect(slotHealthy(w)).toBe(true);
    expect(slotFiles(w)).toEqual(['a.txt', 'b.txt', 'c.txt', 'frontx-template.json']);
    expect(read(path.join(w.inventory, NAME, 'a.txt'))).toBe('a-1');
  });

  it('assemble repairs the slot from the pinned origin and writes nothing to the project', async () => {
    const w = world();
    await interruptedReplace(w, how);
    const out = frontx(w, ['assemble', '--input', batch], writeSource('1'));
    expect(out.envelope.ok, JSON.stringify(out.envelope)).toBe(true);
    expect(slotHealthy(w)).toBe(true);
    expect(read(path.join(w.inventory, NAME, 'b.txt'))).toBe('b-1');
    expect(fs.existsSync(path.join(w.project, 'app'))).toBe(false);
  });

  it('with no way to acquire the pin it refuses with ORIGIN_UNAVAILABLE and leaves the project untouched', async () => {
    const w = world();
    await interruptedReplace(w, how);
    const missing = path.join(sandbox, 'no-such-source');
    const out = frontx(w, ['apply', '--input', batch], missing);
    expect(out.envelope.ok).toBe(false);
    expect(out.envelope.error?.code).toBe('ORIGIN_UNAVAILABLE');
    expect(fs.existsSync(path.join(w.project, 'app'))).toBe(false);
  });

  it('reviews the pinned candidate, not the damaged slot, before replacing a local AI bundle edit', async () => {
    const w = world(true);
    const guide = path.join(w.project, '.frontx', 'ai', NAME, 'guide.md');
    fs.mkdirSync(path.dirname(guide), { recursive: true });
    fs.writeFileSync(guide, 'my local edit');
    await interruptedReplace(w, how);
    const review = frontx(w, ['apply', '--input', batch], writeSource('1', true));
    expect(review.envelope.error?.code).toBe('CONFIRMATION_REQUIRED');
    expect(read(guide)).toBe('my local edit');
    const digest = String(review.envelope.error?.details?.planDigest);
    const confirmed = frontx(w, ['apply', '--input', batch, '--yes', `--plan-digest=${digest}`], writeSource('1', true));
    expect(confirmed.envelope.ok, JSON.stringify(confirmed.envelope)).toBe(true);
    expect(read(guide)).toBe('guide-1');
    expect(projectFiles(w)).toEqual(['a-1', 'b-1', 'c-1']);
    expect(slotHealthy(w)).toBe(true);
  });
});

describe('a healthy slot is reused', () => {
  it('apply and assemble acquire nothing when the slot holds its indexed content, even if the origin now serves other bytes', () => {
    const w = world();
    const before = read(path.join(w.inventory, 'index.json'));
    const offered = writeSource('9'); // a different version: any re-fetch would show up in the slot and the project
    expect(frontx(w, ['assemble', '--input', batch], offered).envelope.ok).toBe(true);
    const out = frontx(w, ['apply', '--input', batch], offered);
    expect(out.envelope.ok, JSON.stringify(out.envelope)).toBe(true);
    expect(projectFiles(w)).toEqual(['a-1', 'b-1', 'c-1']);
    expect(read(path.join(w.inventory, NAME, 'a.txt'))).toBe('a-1');
    expect(read(path.join(w.inventory, 'index.json'))).toBe(before);
  });
});

// ---------------------------------------------------------------- read errors keep their typed refusal

describe('a slot that cannot be read honestly is refused, never reacquired over', () => {
  const refusedAndUntouched = (w: World, out: Run, guard: () => string) => {
    expect(out.envelope.ok).toBe(false);
    expect(out.status).not.toBe(0);
    expect(fs.existsSync(path.join(w.project, 'app'))).toBe(false);
    expect(guard()).toBe(guardBefore);
  };
  let guardBefore = '';

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('an unreadable file inside the slot', () => {
    const w = world();
    const file = path.join(w.inventory, NAME, 'a.txt');
    fs.chmodSync(file, 0o000);
    cleanups.push(() => fs.chmodSync(file, 0o644));
    guardBefore = `${(fs.statSync(file).mode & 0o777).toString(8)}|${read(path.join(w.inventory, 'index.json'))}`;
    const out = frontx(w, ['apply', '--input', batch], writeSource('9'));
    refusedAndUntouched(w, out, () => `${(fs.statSync(file).mode & 0o777).toString(8)}|${read(path.join(w.inventory, 'index.json'))}`);
  });

  it.skipIf(process.platform === 'win32')('a slot that is a link leading out of the inventory', () => {
    const w = world();
    const outside = path.join(path.dirname(w.project), 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'sentinel.txt'), 'outside bytes');
    const slot = path.join(w.inventory, NAME);
    fs.rmSync(slot, { recursive: true, force: true });
    fs.symlinkSync(outside, slot);
    guardBefore = `${fs.readlinkSync(slot)}|${read(path.join(outside, 'sentinel.txt'))}|${fs.readdirSync(outside).join(',')}`;
    const out = frontx(w, ['apply', '--input', batch], writeSource('9'));
    refusedAndUntouched(w, out, () => `${fs.readlinkSync(slot)}|${read(path.join(outside, 'sentinel.txt'))}|${fs.readdirSync(outside).join(',')}`);
  });
});
