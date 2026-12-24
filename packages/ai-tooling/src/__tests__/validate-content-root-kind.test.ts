// @cpt-algo:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1
// @cpt-algo:cpt-frontx-algo-ai-content-packaging-declared-set:p1
import { afterEach, describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENVIRONMENT_ENTRY_NAMES, validateContentManifest } from '../validate-content-manifest.js';
import type { ContentManifest, ContentResource } from '../types.js';

const KINDS = ['package', 'installed'] as const;

function resource(overrides: Partial<ContentResource> = {}): ContentResource {
  return { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: false, userEditable: false, ...overrides };
}

function manifestOf(...resources: ContentResource[]): ContentManifest {
  return { manifestVersion: '1.0', resources };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function contentRoot(files: Record<string, string>): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'content-root-kind-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [relative, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    fs.writeFileSync(path.join(dir, relative), body);
  }
  return dir;
}

const codes = (result: { violations: { code: string }[] }): string[] => result.violations.map((v) => v.code);

describe('content root kinds', () => {
  // inst-ds-check-exactly-declared
  it('package root: an undeclared file → UNDECLARED_FILE', () => {
    const root = contentRoot({ 'SKILL.md': '', 'stray.md': '' });
    const result = validateContentManifest(manifestOf(resource()), { contentRoot: root, contentRootKind: 'package' });
    expect(codes(result)).toEqual(['UNDECLARED_FILE']);
  });

  it('a content root without a kind is a package content root', () => {
    const root = contentRoot({ 'SKILL.md': '', 'stray.md': '' });
    expect(codes(validateContentManifest(manifestOf(resource()), { contentRoot: root }))).toEqual(['UNDECLARED_FILE']);
  });

  // inst-ds-installed-skip-undeclared
  it('installed root: an undeclared file is not a violation', () => {
    const root = contentRoot({ 'SKILL.md': '', 'stray.md': '', 'deep/other.txt': '' });
    const result = validateContentManifest(manifestOf(resource()), { contentRoot: root, contentRootKind: 'installed' });
    expect(result).toEqual({ status: 'PASS', violations: [] });
  });

  // inst-ds-check-path-exists
  it.each(KINDS)('%s root: a declared path that is missing → PATH_MISSING', (kind) => {
    const root = contentRoot({ 'OTHER.md': '' });
    const result = validateContentManifest(manifestOf(resource()), { contentRoot: root, contentRootKind: kind });
    expect(codes(result)).toContain('PATH_MISSING');
  });

  // inst-ds-ignore-environment-entries
  it('the closed environment set is exactly .git, .DS_Store and Thumbs.db', () => {
    expect([...ENVIRONMENT_ENTRY_NAMES].sort()).toEqual(['.DS_Store', '.git', 'Thumbs.db']);
  });

  it.each(KINDS)('%s root: environment entries at the root and nested are never undeclared', (kind) => {
    const root = contentRoot({
      'SKILL.md': '',
      '.DS_Store': '',
      'Thumbs.db': '',
      '.git/HEAD': '',
      '.git/objects/ab/cd': '',
      'guidelines/a.md': '',
      'guidelines/.DS_Store': '',
      'guidelines/deep/Thumbs.db': '',
      'guidelines/.git/config': '',
    });
    const manifest = manifestOf(resource(), resource({ id: 'frontx_guidelines', path: 'guidelines/', kind: 'directory' }));
    expect(validateContentManifest(manifest, { contentRoot: root, contentRootKind: kind })).toEqual({ status: 'PASS', violations: [] });
  });

  it('package root: environment entries beside a real undeclared file still report only that file', () => {
    const root = contentRoot({ 'SKILL.md': '', '.DS_Store': '', 'sub/.git/HEAD': '', 'sub/stray.md': '' });
    const result = validateContentManifest(manifestOf(resource()), { contentRoot: root, contentRootKind: 'package' });
    expect(result.violations.map((v) => v.message)).toEqual([expect.stringContaining('"sub/stray.md"')]);
  });

  // inst-check-resources-array
  it('no content root: the manifest alone is validated', () => {
    expect(validateContentManifest(manifestOf(resource()), { contentRootKind: 'package' })).toEqual({ status: 'PASS', violations: [] });
  });
});
