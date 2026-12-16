// @cpt-flow:cpt-frontx-flow-template-sources-add:p1
// @cpt-flow:cpt-frontx-flow-template-sources-list:p1
// @cpt-flow:cpt-frontx-flow-template-sources-remove:p1
// @cpt-state:cpt-frontx-state-template-sources-registration:p1
// @cpt-algo:cpt-frontx-algo-template-sources-entry-registering-source:p1
// @cpt-algo:cpt-frontx-algo-template-sources-dispatch-commands:p1
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { TemplateInventory } from '../inventory/TemplateInventory';
import { InventoryIndex } from '../inventory/InventoryIndex';
import { InventoryStore } from '../inventory/InventoryStore';
import { SourceRegistry } from '../inventory/SourceRegistry';
import { InventoryState } from '../inventory/types';
import { FsInventoryIndex } from '../adapters/fs-inventory-index';
import { FsSourceRegistry } from '../adapters/fs-source-registry';
import { EXIT_SUCCESS, EXIT_USER_ERROR, parseInvocation, runCommand, usageText } from '../cli';
import type { CliDeps } from '../cli';
import type { FetchFn } from '../resolver/types';

function tmpRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-sources-'));
}

function setup() {
  const inventory = new TemplateInventory(new InventoryIndex(), new InventoryStore());
  const sources = new SourceRegistry();
  const deps = { inventory, sources } as unknown as CliDeps;
  const run = (args: string[]) => runCommand('source', args, deps);
  return { inventory, sources, deps, run };
}

const manifest = (name: string) =>
  JSON.stringify({ name, version: '1.0.0', ownershipBoundaries: { exclusiveSubtrees: [], sharedFiles: [] } });

describe('frontx source add', () => {
  // inst-sadd-invoke, inst-sadd-parse, inst-sadd-identity, inst-sadd-lookup, inst-sadd-record, inst-sadd-return, inst-state-added, inst-disp-source-add
  it('registers a new source with no last resolved commit and says to refresh', async () => {
    const { run, sources } = setup();
    const out = await run(['add', 'github:acme/templates@main']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe(
      'Registered source github:acme/templates at ref main. Run "frontx source refresh" to fetch its templates.',
    );
    expect(sources.all()).toEqual([{ name: 'github:acme/templates', ref: 'main' }]);
  });

  // inst-sadd-registered-check, inst-sadd-repin, inst-sadd-repin-return, inst-state-repin-never
  it('updates the ref of a registered repository and says so', async () => {
    const { run, sources } = setup();
    await run(['add', 'github:acme/templates@main']);
    const out = await run(['add', 'github:acme/templates@v2']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe(
      'Updated source github:acme/templates: ref changed from main to v2. Run "frontx source refresh" to fetch its templates.',
    );
    expect(sources.all()).toEqual([{ name: 'github:acme/templates', ref: 'v2' }]);
  });

  it('accepts a tag and a commit as the ref, keeping one ref for the repository', async () => {
    const { run, sources } = setup();
    await run(['add', 'github:acme/templates@v1.2.0']);
    expect(sources.lookup('github:acme/templates')?.ref).toBe('v1.2.0');
    const commit = 'a'.repeat(40);
    expect((await run(['add', `github:acme/templates@${commit}`])).exitCode).toBe(EXIT_SUCCESS);
    expect(sources.all()).toEqual([{ name: 'github:acme/templates', ref: commit }]);
  });

  // inst-state-repin-refreshed
  it('keeps the last resolved commit when repinning', async () => {
    const { run, sources } = setup();
    sources.record({ name: 'github:acme/templates', ref: 'main', lastResolvedCommit: 'abc1234def' });
    await run(['add', 'github:acme/templates@v3']);
    expect(sources.lookup('github:acme/templates')).toEqual({
      name: 'github:acme/templates',
      ref: 'v3',
      lastResolvedCommit: 'abc1234def',
    });
  });

  // inst-sadd-parse-check, inst-sadd-parse-reject
  it('rejects an address carrying a subtree and records nothing', async () => {
    const { run, sources } = setup();
    const out = await run(['add', 'github:acme/templates//shell@main']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stderr).toContain('carries no subtree');
    expect(sources.all()).toEqual([]);
  });

  // inst-sadd-parse-check, inst-sadd-parse-reject
  it('rejects a malformed address and records nothing', async () => {
    const { run, sources } = setup();
    const out = await run(['add', 'acme/templates']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stderr).toContain('Missing host');
    expect(sources.all()).toEqual([]);
  });

  it('requires exactly one address', async () => {
    const { run } = setup();
    expect((await run(['add'])).exitCode).toBe(EXIT_USER_ERROR);
  });
});

describe('frontx source list', () => {
  // inst-slist-empty-check, inst-slist-empty-return
  it('reports that none is registered, and an empty array with --json', async () => {
    const { run } = setup();
    expect((await run(['list'])).stdout).toBe('No source is registered.');
    const json = await run(['list', '--json']);
    expect(json.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(json.stdout as string)).toEqual([]);
  });

  // inst-slist-read, inst-slist-format, inst-slist-return, inst-disp-source-list
  it('shows identity, ref and last resolved commit or never refreshed', async () => {
    const { run, sources } = setup();
    sources.record({ name: 'github:acme/a', ref: 'main' });
    sources.record({ name: 'github:acme/b', ref: 'v1', lastResolvedCommit: 'abc1234def' });
    const out = await run(['list']);
    expect(out.stdout).toBe(
      'github:acme/a  ref main  never refreshed\ngithub:acme/b  ref v1  last resolved abc1234def',
    );
  });

  // inst-slist-format-machine
  it('emits name, ref and lastResolvedCommit, the key absent when never refreshed', async () => {
    const { run, sources } = setup();
    sources.record({ name: 'github:acme/a', ref: 'main' });
    sources.record({ name: 'github:acme/b', ref: 'v1', lastResolvedCommit: 'abc1234def' });
    const out = await run(['list', '--json']);
    const records = JSON.parse(out.stdout as string);
    expect(records).toEqual([
      { name: 'github:acme/a', ref: 'main' },
      { name: 'github:acme/b', ref: 'v1', lastResolvedCommit: 'abc1234def' },
    ]);
    expect('lastResolvedCommit' in records[0]).toBe(false);
  });
});

describe('frontx source remove', () => {
  // inst-sremove-lookup, inst-sremove-collect, inst-sremove-deregister, inst-sremove-return, inst-state-removed-never, inst-state-removed-refreshed
  it('removes the registration and lists the templates its source registered as kept', async () => {
    const { run, sources, inventory } = setup();
    sources.record({ name: 'github:acme/templates', ref: 'main', lastResolvedCommit: 'abc1234def' });
    sources.record({ name: 'github:acme/other', ref: 'main' });
    const fetch = (name: string): FetchFn => vi.fn().mockResolvedValue(manifest(name));
    await inventory.install('github:acme/templates@main', fetch('alpha'));
    await inventory.install('github:acme/other@main', fetch('beta'));
    await inventory.install('github:acme/direct@main', fetch('gamma'));
    const index = (inventory as unknown as { index: InventoryIndex }).index;
    index.update('alpha', { registeringSource: 'github:acme/templates' });
    index.update('beta', { registeringSource: 'github:acme/other' });

    const out = await run(['remove', 'github:acme/templates']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe('Removed source github:acme/templates. Kept the templates it registered: alpha.');
    expect(sources.lookup('github:acme/templates')).toBeUndefined();
    expect(sources.lookup('github:acme/other')).toBeDefined();
    expect((await inventory.list()).map((e) => e.name).sort()).toEqual(['alpha', 'beta', 'gamma']);
    expect(index.lookup('alpha')?.registeringSource).toBe('github:acme/templates');
  });

  it('removes a source that registered no templates without a kept list', async () => {
    const { run, sources } = setup();
    sources.record({ name: 'github:acme/a', ref: 'main' });
    const out = await run(['remove', 'github:acme/a']);
    expect(out.stdout).toBe('Removed source github:acme/a.');
  });

  // inst-sremove-unknown-check, inst-sremove-unknown
  it('refuses an unknown name and changes nothing', async () => {
    const { run, sources } = setup();
    sources.record({ name: 'github:acme/a', ref: 'main' });
    const out = await run(['remove', 'github:acme/zzz']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stderr).toBe('Unknown source "github:acme/zzz". Run "frontx source list" to see the registered sources.');
    expect(sources.all()).toHaveLength(1);
  });

  // inst-disp-source-remove: an unknown option is refused
  it('rejects an unknown option and changes nothing', async () => {
    const { run, sources } = setup();
    sources.record({ name: 'github:acme/a', ref: 'main' });
    const out = await run(['remove', 'github:acme/a', '--bogus']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stderr).toBe('Usage: frontx source remove <name> [--with-templates]');
    expect(sources.all()).toHaveLength(1);
  });
});

describe('source dispatch and usage', () => {
  // inst-disp-source-add
  it('recognises the source command and rejects an unknown subcommand', async () => {
    expect(parseInvocation(['source', 'list']).unrecognized).toBe(false);
    const { run } = setup();
    expect((await run(['bogus'])).exitCode).toBe(EXIT_USER_ERROR);
    expect((await run([])).exitCode).toBe(EXIT_USER_ERROR);
  });

  // inst-disp-usage-source
  it('names only the implemented source commands in the usage summary', () => {
    const usage = usageText();
    expect(usage).toContain('source add <address>');
    expect(usage).toContain('source list [--json]');
    expect(usage).toContain('source remove <name>');
    expect(usage).toContain('source refresh [name] [--json]');
  });
});

describe('FsSourceRegistry', () => {
  // inst-sadd-record, inst-sremove-deregister
  it('persists registrations in order under the inventory root and removes them', () => {
    const root = tmpRoot();
    const registry = new FsSourceRegistry(root);
    registry.record({ name: 'github:acme/a', ref: 'main' });
    registry.record({ name: 'github:acme/b', ref: 'v1', lastResolvedCommit: 'abc1234def' });
    registry.record({ name: 'github:acme/a', ref: 'v2' });
    const reread = new FsSourceRegistry(root);
    expect(reread.all()).toEqual([
      { name: 'github:acme/a', ref: 'v2' },
      { name: 'github:acme/b', ref: 'v1', lastResolvedCommit: 'abc1234def' },
    ]);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'sources.json'), 'utf-8'))).toHaveLength(2);
    reread.remove('github:acme/a');
    expect(new FsSourceRegistry(root).all().map((r) => r.name)).toEqual(['github:acme/b']);
  });

  it('reads as empty when no file exists', () => {
    expect(new FsSourceRegistry(path.join(tmpRoot(), 'absent')).all()).toEqual([]);
  });

  it('round-trips the members found at the last resolved commit, and loads a record written without them', () => {
    const root = tmpRoot();
    fs.writeFileSync(
      path.join(root, 'sources.json'),
      JSON.stringify([{ name: 'github:acme/old', ref: 'main', lastResolvedCommit: 'abc1234def' }]),
    );
    const registry = new FsSourceRegistry(root);
    expect(registry.lookup('github:acme/old')).toEqual({ name: 'github:acme/old', ref: 'main', lastResolvedCommit: 'abc1234def' });
    registry.record({ name: 'github:acme/old', ref: 'main', lastResolvedCommit: 'abc1234def', lastMembers: ['@acme/a'] });
    expect(new FsSourceRegistry(root).lookup('github:acme/old')?.lastMembers).toEqual(['@acme/a']);
  });
});

describe('registering source on the inventory entry', () => {
  // inst-esrc-none, inst-esrc-date, inst-esrc-persist, inst-esrc-return
  it('a direct install records a registration date and no registering source, persisted in the index', async () => {
    const root = tmpRoot();
    const inv = new TemplateInventory(new FsInventoryIndex(root), new InventoryStore());
    await inv.install('github:acme/direct@v1', vi.fn().mockResolvedValue(manifest('direct-kit')));
    const entry = new FsInventoryIndex(root).lookup('direct-kit');
    expect(entry?.registeringSource).toBeUndefined();
    expect(entry && 'registeringSource' in entry).toBe(false);
    expect(entry?.registeredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  // inst-esrc-set, inst-esrc-persist
  it('round-trips a registering source and date through the index', () => {
    const root = tmpRoot();
    new FsInventoryIndex(root).record({
      name: 'alpha',
      source: 'github:acme/templates',
      ref: 'abc1234',
      status: InventoryState.INSTALLED,
      content: '{}',
      registeringSource: 'github:acme/templates',
      registeredAt: '2026-12-16T10:00:00.000Z',
    });
    const entry = new FsInventoryIndex(root).lookup('alpha');
    expect(entry?.registeringSource).toBe('github:acme/templates');
    expect(entry?.registeredAt).toBe('2026-12-16T10:00:00.000Z');
  });

  it('loads an index file written before the fields existed', () => {
    const root = tmpRoot();
    fs.writeFileSync(
      path.join(root, 'index.json'),
      JSON.stringify({ old: { name: 'old', source: 's', ref: 'r', status: 'INSTALLED', content: '{}' } }),
    );
    const entry = new FsInventoryIndex(root).lookup('old');
    expect(entry?.name).toBe('old');
    expect(entry?.registeringSource).toBeUndefined();
    expect(entry?.registeredAt).toBeUndefined();
  });
});
