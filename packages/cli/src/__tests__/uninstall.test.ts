// @cpt-flow:cpt-frontx-flow-template-resolution-uninstall:p1
// @cpt-algo:cpt-frontx-algo-template-resolution-uninstall:p1
// @cpt-state:cpt-frontx-state-template-resolution-uninstall-lifecycle:p1
// @cpt-dod:cpt-frontx-dod-template-resolution-uninstall-from-inventory:p1
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { TemplateInventory } from '../inventory/TemplateInventory';
import { InventoryIndex } from '../inventory/InventoryIndex';
import { InventoryStore } from '../inventory/InventoryStore';
import { InventoryState } from '../inventory/types';
import { FsInventoryIndex } from '../adapters/fs-inventory-index';
import { FsContentStore } from '../adapters/fs-content-store';
import { EXIT_SUCCESS, EXIT_USER_ERROR, parseInvocation, runCommand, usageText } from '../cli';
import type { CliDeps } from '../cli';
import { uninstallCommand } from '../commands/uninstall';
import type { FetchFn } from '../resolver/types';
import type { TemplateManifest } from '../manifest/types';

function manifestContent(name: string, referenced: string[] = []): string {
  const manifest: TemplateManifest = {
    name,
    version: '1.0.0',
    ownershipBoundaries: { exclusiveSubtrees: [], sharedFiles: [] },
    ...(referenced.length > 0 ? { referencedTemplates: referenced.map((ref) => ({ ref })) } : {}),
  };
  return JSON.stringify(manifest);
}

const fetchOf = (content: string): FetchFn => vi.fn().mockResolvedValue(content);

async function install(inv: TemplateInventory, repo: string, name: string, referenced: string[] = []) {
  const result = await inv.install(`github:acme/${repo}@v1`, fetchOf(manifestContent(name, referenced)));
  expect(result.ok).toBe(true);
}

function depsFor(inventory: TemplateInventory): CliDeps {
  return { inventory } as unknown as CliDeps;
}

describe('TemplateInventory.uninstall', () => {
  // inst-unin-lookup, inst-unin-index-remove, inst-unin-content-remove, inst-unin-return, inst-state-to-uninstalled
  it('removes the entry and its stored content and returns the removed identity', async () => {
    const index = new InventoryIndex();
    const store = new InventoryStore();
    const inv = new TemplateInventory(index, store);
    await install(inv, 'repo-a', 'alpha-kit');
    const result = await inv.uninstall('alpha-kit');
    expect(result).toEqual({ ok: true, value: { name: 'alpha-kit', referencedBy: [] } });
    expect(inv.lookup('alpha-kit')).toBeUndefined();
    expect(store.has('alpha-kit')).toBe(false);
    expect(inv.getState('alpha-kit')).toBe(InventoryState.UNRESOLVED);
  });

  // inst-unin-absent-check, inst-unin-absent-fail, inst-state-uninstall-unchanged-loop
  it('reports an unknown identity as an error and changes nothing', async () => {
    const inv = new TemplateInventory();
    await install(inv, 'repo-a', 'alpha-kit');
    const result = await inv.uninstall('missing-kit');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe(
      'Template not found in local inventory: "missing-kit". Nothing was uninstalled.',
    );
    expect(inv.lookup('alpha-kit')?.status).toBe(InventoryState.INSTALLED);
    expect(await inv.list()).toHaveLength(1);
  });

  // inst-unin-collect-referrers
  it('names the other installed templates that reference the removed one, and proceeds', async () => {
    const inv = new TemplateInventory();
    await install(inv, 'repo-a', 'alpha-kit');
    await install(inv, 'repo-p', 'preset-one', ['alpha-kit']);
    await install(inv, 'repo-q', 'preset-two', ['github:acme/repo-a@v1']);
    await install(inv, 'repo-r', 'unrelated', ['other-kit']);
    const result = await inv.uninstall('alpha-kit');
    expect(result).toEqual({ ok: true, value: { name: 'alpha-kit', referencedBy: ['preset-one', 'preset-two'] } });
    expect(inv.lookup('alpha-kit')).toBeUndefined();
    expect(inv.lookup('preset-one')).toBeDefined();
  });

  it('does not name the removed template as its own referrer', async () => {
    const inv = new TemplateInventory();
    await install(inv, 'repo-a', 'alpha-kit', ['alpha-kit']);
    const result = await inv.uninstall('alpha-kit');
    expect(result).toEqual({ ok: true, value: { name: 'alpha-kit', referencedBy: [] } });
  });

  it('removes entry and files on the filesystem adapters and leaves other entries', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-uninstall-'));
    try {
      const inv = new TemplateInventory(new FsInventoryIndex(root), new FsContentStore(root));
      await install(inv, 'repo-a', 'alpha-kit');
      await install(inv, 'repo-b', 'beta-kit');
      const store = new FsContentStore(root);
      expect(store.has('alpha-kit')).toBe(true);
      const result = await inv.uninstall('alpha-kit');
      expect(result.ok).toBe(true);
      expect(new FsInventoryIndex(root).lookup('alpha-kit')).toBeUndefined();
      expect(new FsInventoryIndex(root).lookup('beta-kit')).toBeDefined();
      expect(store.has('alpha-kit')).toBe(false);
      expect(store.has('beta-kit')).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  // inst-uninstall-remove: no project or repository is read or written
  it('touches no project: uninstall uses neither the fetch nor any project dependency', async () => {
    const inv = new TemplateInventory();
    const fetch = fetchOf(manifestContent('alpha-kit'));
    await inv.install('github:acme/repo-a@v1', fetch);
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-applied-'));
    try {
      fs.writeFileSync(path.join(project, 'applied.txt'), 'x');
      await inv.uninstall('alpha-kit');
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fs.readdirSync(project)).toEqual(['applied.txt']);
      expect(fs.readFileSync(path.join(project, 'applied.txt'), 'utf-8')).toBe('x');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });
});

describe('uninstallCommand', () => {
  // inst-uninstall-invoke, inst-uninstall-lookup, inst-uninstall-remove, inst-uninstall-success
  it('returns a success message naming the removed identity', async () => {
    const inv = new TemplateInventory();
    await install(inv, 'repo-a', 'alpha-kit');
    expect(await uninstallCommand('alpha-kit', inv)).toEqual({ ok: true, message: 'Uninstalled alpha-kit.' });
  });

  // inst-uninstall-unknown-check, inst-uninstall-unknown-fail
  it('returns the unknown-identity error', async () => {
    const inv = new TemplateInventory();
    expect(await uninstallCommand('nope', inv)).toEqual({
      ok: false,
      message: 'Template not found in local inventory: "nope". Nothing was uninstalled.',
    });
  });

  // inst-uninstall-referrers-check, inst-uninstall-referrers-name
  it('names referencing templates in the success message', async () => {
    const inv = new TemplateInventory();
    await install(inv, 'repo-a', 'alpha-kit');
    await install(inv, 'repo-p', 'preset-one', ['alpha-kit']);
    await install(inv, 'repo-q', 'preset-two', ['alpha-kit']);
    expect(await uninstallCommand('alpha-kit', inv)).toEqual({
      ok: true,
      message:
        'Uninstalled alpha-kit. Installed templates that reference it: preset-one, preset-two. ' +
        'They were left in place.',
    });
  });
});

describe('uninstall dispatch', () => {
  // inst-disp-uninstall
  it('recognizes uninstall as a command', () => {
    expect(parseInvocation(['uninstall', 'alpha-kit']).unrecognized).toBe(false);
  });

  it('exits success with the message on stdout', async () => {
    const inv = new TemplateInventory();
    await install(inv, 'repo-a', 'alpha-kit');
    const outcome = await runCommand('uninstall', ['alpha-kit'], depsFor(inv));
    expect(outcome).toEqual({ exitCode: EXIT_SUCCESS, stdout: 'Uninstalled alpha-kit.' });
  });

  it('exits user-error with the message on stderr for an unknown identity', async () => {
    const outcome = await runCommand('uninstall', ['nope'], depsFor(new TemplateInventory()));
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('Template not found in local inventory: "nope"');
    expect(outcome.stdout).toBeUndefined();
  });

  it('exits user-error when the identity argument is missing or extra arguments are given', async () => {
    const deps = depsFor(new TemplateInventory());
    const missing = await runCommand('uninstall', [], deps);
    expect(missing.exitCode).toBe(EXIT_USER_ERROR);
    expect(missing.stderr).toContain('Usage: frontx uninstall <identity>');
    const extra = await runCommand('uninstall', ['a', 'b'], deps);
    expect(extra.exitCode).toBe(EXIT_USER_ERROR);
  });

  // inst-disp-usage-uninstall
  it('names uninstall in the usage summary', () => {
    expect(usageText()).toMatch(/^ {2}uninstall <identity>\s/m);
  });
});
