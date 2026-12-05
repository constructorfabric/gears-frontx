// @cpt-algo:cpt-frontx-algo-template-ai-extensions-contract-scan-activate:p1
import { describe, it, expect } from 'vitest';
import { discoverExtensionBundlesFromFs, type BundleFsReader } from '../fs-discovery.js';

/**
 * In-memory `BundleFsReader` for fully deterministic, disk-free scan tests.
 * `listDir` mirrors production `readdirSync` + directory-filter semantics:
 * it returns only DIRECTORY child names, never leaf file names, matching
 * `createFsBundleReader`'s real-fs behavior.
 */
function makeFakeReader(files: Record<string, string>): BundleFsReader {
  const dirChildren = new Map<string, Set<string>>();
  for (const filePath of Object.keys(files)) {
    const parts = filePath.split('/');
    // Every proper ancestor of the file's immediate parent is a directory
    // whose child (the next path segment) is itself also a directory.
    for (let i = 1; i < parts.length - 1; i++) {
      const dir = parts.slice(0, i).join('/');
      const child = parts[i];
      if (!dirChildren.has(dir)) dirChildren.set(dir, new Set());
      dirChildren.get(dir)?.add(child);
    }
  }
  return {
    readFile(path: string): string | undefined {
      return files[path];
    },
    listDir(path: string): string[] | undefined {
      const children = dirChildren.get(path);
      return children ? Array.from(children) : undefined;
    },
  };
}

const PROJECT_ROOT = 'scaffolded-project';
const AI_ROOT = `${PROJECT_ROOT}/.frontx/ai`;

describe('discoverExtensionBundlesFromFs (§1.5 id-scoped AI-Extension Bundle Convention)', () => {
  it('discovers a single id-scoped bundle root and feeds its conforming entries', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/acme-template/extension.json`]: JSON.stringify({
        id: 'acme-template-ai-bundle',
        contractVersion: '1.0.0',
        entries: [
          { id: 'skill-1', category: 'skills', path: 'skills/skill-1' },
          { id: 'workflow-1', category: 'workflows', path: 'workflows/workflow-1.md' },
          { id: 'guideline-1', category: 'guidelines', path: 'guidelines/guideline-1.md' },
          { id: 'ref-1', category: 'reference_artifacts', path: 'reference-artifacts/ref-1.yaml' },
        ],
      }),
      [`${AI_ROOT}/acme-template/skills/skill-1/SKILL.md`]: '# Skill 1',
      [`${AI_ROOT}/acme-template/workflows/workflow-1.md`]: '# Workflow 1',
      [`${AI_ROOT}/acme-template/guidelines/guideline-1.md`]: '# Guideline 1',
      [`${AI_ROOT}/acme-template/reference-artifacts/ref-1.yaml`]: 'key: value',
    });

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);

    expect(bundles).toHaveLength(1);
    expect(bundles[0].identity).toBe('acme-template');
    expect(bundles[0].structuralErrors).toHaveLength(0);
    expect(bundles[0].bundle).toHaveLength(4);
    expect(bundles[0].bundle).toContainEqual({ id: 'skill-1', category: 'skills', path: 'skills/skill-1' });
  });

  it('discovers a scoped npm-style identity (`@scope/name`) bundle root two path segments deep', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/@gears-frontx/template-c/extension.json`]: JSON.stringify({
        id: 'template-c-ai-bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-1', category: 'skills', path: 'skills/skill-1' }],
      }),
      [`${AI_ROOT}/@gears-frontx/template-c/skills/skill-1/SKILL.md`]: '# Skill 1',
    });

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);

    expect(bundles).toHaveLength(1);
    expect(bundles[0].identity).toBe('@gears-frontx/template-c');
    expect(bundles[0].structuralErrors).toHaveLength(0);
    expect(bundles[0].bundle).toContainEqual({ id: 'skill-1', category: 'skills', path: 'skills/skill-1' });
  });

  it('discovers multiple co-applied scoped bundles under the same npm scope independently', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/@gears-frontx/template-a/extension.json`]: JSON.stringify({
        id: 'template-a-bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-a', category: 'skills', path: 'skills/skill-a' }],
      }),
      [`${AI_ROOT}/@gears-frontx/template-a/skills/skill-a/SKILL.md`]: '# Skill A',
      [`${AI_ROOT}/@gears-frontx/template-b/extension.json`]: JSON.stringify({
        id: 'template-b-bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-b', category: 'skills', path: 'skills/skill-b' }],
      }),
      [`${AI_ROOT}/@gears-frontx/template-b/skills/skill-b/SKILL.md`]: '# Skill B',
    });

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    const byIdentity = new Map(bundles.map((b) => [b.identity, b]));

    expect(bundles).toHaveLength(2);
    expect(byIdentity.get('@gears-frontx/template-a')?.structuralErrors).toHaveLength(0);
    expect(byIdentity.get('@gears-frontx/template-b')?.structuralErrors).toHaveLength(0);
  });

  it('an npm scope directory with no nested package name yields a missing-anchor structural error under the scope identity', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/@empty-scope/.keep`]: '',
    });
    // makeFakeReader only registers directories that are proper ancestors of
    // a FILE's parent; give `@empty-scope` itself no listable children by
    // using a reader that reports it as an existing, empty directory.
    const emptyScopeReader: BundleFsReader = {
      readFile: reader.readFile,
      listDir(path: string) {
        if (path === AI_ROOT) return ['@empty-scope'];
        if (path === `${AI_ROOT}/@empty-scope`) return [];
        return reader.listDir(path);
      },
    };

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, emptyScopeReader);

    expect(bundles).toHaveLength(1);
    expect(bundles[0].identity).toBe('@empty-scope');
    expect(bundles[0].structuralErrors[0].message).toMatch(/missing AI-extension bundle anchor/);
  });

  it('discovers multiple disjoint co-located id-scoped bundles independently', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/acme-template/extension.json`]: JSON.stringify({
        id: 'acme-bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'acme-skill', category: 'skills', path: 'skills/acme-skill' }],
      }),
      [`${AI_ROOT}/acme-template/skills/acme-skill/SKILL.md`]: '# Acme Skill',
      [`${AI_ROOT}/other-template/extension.json`]: JSON.stringify({
        id: 'other-bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'other-skill', category: 'skills', path: 'skills/other-skill' }],
      }),
      [`${AI_ROOT}/other-template/skills/other-skill/SKILL.md`]: '# Other Skill',
    });

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);

    expect(bundles).toHaveLength(2);
    const byIdentity = new Map(bundles.map((b) => [b.identity, b]));
    expect(byIdentity.get('acme-template')?.bundle).toContainEqual({
      id: 'acme-skill',
      category: 'skills',
      path: 'skills/acme-skill',
    });
    expect(byIdentity.get('other-template')?.bundle).toContainEqual({
      id: 'other-skill',
      category: 'skills',
      path: 'skills/other-skill',
    });
    expect(byIdentity.get('acme-template')?.structuralErrors).toHaveLength(0);
    expect(byIdentity.get('other-template')?.structuralErrors).toHaveLength(0);
  });

  it('a malformed anchor in one bundle yields a structural error for it while other bundles still discover', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/broken-template/extension.json`]: '{not json',
      [`${AI_ROOT}/good-template/extension.json`]: JSON.stringify({
        id: 'good-bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'good-skill', category: 'skills', path: 'skills/good-skill' }],
      }),
      [`${AI_ROOT}/good-template/skills/good-skill/SKILL.md`]: '# Good Skill',
    });

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    const byIdentity = new Map(bundles.map((b) => [b.identity, b]));

    expect(byIdentity.get('broken-template')?.bundle).toHaveLength(0);
    expect(byIdentity.get('broken-template')?.structuralErrors[0].message).toMatch(/not valid JSON/);
    expect(byIdentity.get('good-template')?.bundle).toHaveLength(1);
    expect(byIdentity.get('good-template')?.structuralErrors).toHaveLength(0);
  });

  it('a bundle with no extension.json anchor yields a structural error and an empty bundle', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/anchorless-template/skills/x/README.md`]: 'no anchor here',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].bundle).toHaveLength(0);
    expect(bundles[0].structuralErrors[0].message).toMatch(/missing AI-extension bundle anchor/);
  });

  it('an identity-less anchor (missing "id") yields a structural error and an empty bundle', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/no-id-template/extension.json`]: JSON.stringify({ contractVersion: '1.0.0', entries: [] }),
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles[0].bundle).toHaveLength(0);
    expect(bundles[0].structuralErrors[0].message).toMatch(/missing a bundle identity/);
  });

  it('a bundle-root subdirectory outside the four-slot closed set yields a "category outside the closed set" structural error, scoped to that bundle', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({ id: 'bundle', contractVersion: '1.0.0', entries: [] }),
      [`${AI_ROOT}/my-template/mocks/oob.md`]: 'oob content',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].structuralErrors).toHaveLength(1);
    expect(bundles[0].structuralErrors[0].message).toMatch(/outside the closed-set/);
  });

  it('a skill entry whose directory is missing SKILL.md is REJECTED, not silently skipped', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'broken-skill', category: 'skills', path: 'skills/broken-skill' }],
      }),
      [`${AI_ROOT}/my-template/skills/broken-skill/README.md`]: 'not a skill file',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles[0].bundle).toHaveLength(0);
    expect(bundles[0].structuralErrors).toHaveLength(1);
    expect(bundles[0].structuralErrors[0].message).toMatch(/missing SKILL\.md/);
  });

  it('a malformed entry does not affect conforming entries from the same bundle', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [
          { id: 'broken-skill', category: 'skills', path: 'skills/broken-skill' },
          { id: 'ok-skill', category: 'skills', path: 'skills/ok-skill' },
        ],
      }),
      [`${AI_ROOT}/my-template/skills/ok-skill/SKILL.md`]: '# OK Skill',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles[0].structuralErrors).toHaveLength(1);
    expect(bundles[0].bundle).toHaveLength(1);
    expect(bundles[0].bundle).toContainEqual({ id: 'ok-skill', category: 'skills', path: 'skills/ok-skill' });
  });

  it('an entry naming a category outside the closed set is a structural error, not a silent skip', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'oob-entry', category: 'mocks', path: 'mocks/oob-entry.md' }],
      }),
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles[0].bundle).toHaveLength(0);
    expect(bundles[0].structuralErrors[0].message).toMatch(/outside the closed set/);
  });

  it('no `.frontx/ai/` directory at all yields no discovered bundles (not an error)', () => {
    const reader = makeFakeReader({});
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles).toHaveLength(0);
  });

  it('an on-disk entry with a conforming stage passes the shape check and reaches the discovered bundle with the field', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [{ id: 'staged-skill', category: 'skills', path: 'skills/staged-skill', stage: 'before-build' }],
      }),
      [`${AI_ROOT}/my-template/skills/staged-skill/SKILL.md`]: '# Staged Skill',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].structuralErrors).toHaveLength(0);
    expect(bundles[0].bundle).toContainEqual({
      id: 'staged-skill',
      category: 'skills',
      path: 'skills/staged-skill',
      stage: 'before-build',
    });
  });

  it('an out-of-set stage yields a structural error scoped to that bundle while its valid sibling entry still reaches discovery', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [
          { id: 'broken-stage', category: 'skills', path: 'skills/broken-stage', stage: 'before-launch' },
          { id: 'ok-skill', category: 'skills', path: 'skills/ok-skill' },
        ],
      }),
      [`${AI_ROOT}/my-template/skills/broken-stage/SKILL.md`]: '# Broken Stage',
      [`${AI_ROOT}/my-template/skills/ok-skill/SKILL.md`]: '# OK Skill',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].structuralErrors).toHaveLength(1);
    expect(bundles[0].structuralErrors[0].entryId).toBe('broken-stage');
    expect(bundles[0].structuralErrors[0].slot).toBe('skills');
    expect(bundles[0].structuralErrors[0].message).toMatch(/outside the closed set/);
    expect(bundles[0].bundle).toHaveLength(1);
    expect(bundles[0].bundle).toContainEqual({ id: 'ok-skill', category: 'skills', path: 'skills/ok-skill' });
  });

  it('rejects an escaping path before reading content and keeps a valid sibling', () => {
    // The escaped locations hold readable content, so only the path rule,
    // not a missing file, can be what rejects the entries. Directories are
    // listed explicitly (a real fs never lists `..` as a directory entry).
    const escapedReadPath = `${AI_ROOT}/my-template/../../secret.md`;
    const prefixedEscapedReadPath = `${AI_ROOT}/my-template/workflows/../../secret.md`;
    const files: Record<string, string> = {
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [
          { id: 'escaped-workflow', category: 'workflows', path: '../../secret.md' },
          { id: 'prefixed-escape', category: 'workflows', path: 'workflows/../../secret.md' },
          { id: 'ok-workflow', category: 'workflows', path: 'workflows/ok.md' },
        ],
      }),
      [escapedReadPath]: 'readable secret content',
      [prefixedEscapedReadPath]: 'readable secret content',
      [`${AI_ROOT}/my-template/workflows/ok.md`]: '# OK Workflow',
    };

    const readPaths: string[] = [];
    const recordingReader: BundleFsReader = {
      readFile(path: string) {
        readPaths.push(path);
        return files[path];
      },
      listDir(path: string): string[] | undefined {
        if (path === AI_ROOT) return ['my-template'];
        if (path === `${AI_ROOT}/my-template`) return ['workflows'];
        return undefined;
      },
    };

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, recordingReader);

    expect(bundles).toHaveLength(1);
    expect(bundles[0].structuralErrors).toHaveLength(2);
    expect(bundles[0].structuralErrors[0].entryId).toBe('escaped-workflow');
    expect(bundles[0].structuralErrors[0].slot).toBe('workflows');
    expect(bundles[0].structuralErrors[0].message).toMatch(/"\." or "\.\." path segment/);
    // `workflows/../../secret.md` starts with the slot subdirectory, so the
    // slot-prefix layout rule passes it; only the lexical path rule rejects it.
    expect(bundles[0].structuralErrors[1].entryId).toBe('prefixed-escape');
    expect(bundles[0].structuralErrors[1].slot).toBe('workflows');
    expect(bundles[0].structuralErrors[1].message).toMatch(/"\." or "\.\." path segment/);
    expect(bundles[0].bundle).toHaveLength(1);
    expect(bundles[0].bundle).toContainEqual({ id: 'ok-workflow', category: 'workflows', path: 'workflows/ok.md' });
    // The escaped paths joined against the bundle root were never read, even
    // though the fake reader holds readable content there.
    expect(readPaths).not.toContain(escapedReadPath);
    expect(readPaths).not.toContain(prefixedEscapedReadPath);
    expect(readPaths).toContain(`${AI_ROOT}/my-template/workflows/ok.md`);
  });

  it('rejects content outside its category\'s slot subdirectory even when readable', () => {
    const reader = makeFakeReader({
      [`${AI_ROOT}/my-template/extension.json`]: JSON.stringify({
        id: 'bundle',
        contractVersion: '1.0.0',
        entries: [
          { id: 'wrong-slot-skill', category: 'skills', path: 'workflows/x' },
          { id: 'other-dir-skill', category: 'skills', path: 'skills-other/x' },
        ],
      }),
      // Both locations hold the full on-disk shape a `skills` entry needs,
      // so only the slot-subdirectory rule can be what rejects them.
      [`${AI_ROOT}/my-template/workflows/x/SKILL.md`]: '# Readable',
      [`${AI_ROOT}/my-template/skills-other/x/SKILL.md`]: '# Readable',
    });
    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);

    expect(bundles).toHaveLength(1);
    expect(bundles[0].bundle).toHaveLength(0);
    const wrongSlot = bundles[0].structuralErrors.find((e) => e.entryId === 'wrong-slot-skill');
    expect(wrongSlot).toBeDefined();
    expect(wrongSlot?.slot).toBe('skills');
    expect(wrongSlot?.message).toMatch(/"workflows\/x" outside its category's slot subdirectory "skills\/"/);
    const otherDir = bundles[0].structuralErrors.find((e) => e.entryId === 'other-dir-skill');
    expect(otherDir).toBeDefined();
    expect(otherDir?.message).toMatch(/"skills-other\/x" outside its category's slot subdirectory "skills\/"/);
  });

  it('orders bundles by code unit of their identity, not by locale collation', () => {
    // The order decides which entry survives an id collision, so it must hold
    // on every machine. These four identities separate under UTF-16 code-unit
    // order (`T` 0x54 < `t` 0x74, `-` 0x2D < `_` 0x5F) but reorder under the
    // machine's locale collation, so the exact sequence pins the comparator.
    const reader = makeFakeReader({
      [`${AI_ROOT}/Template-B/extension.json`]: JSON.stringify({
        id: 'bundle-b',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-b', category: 'skills', path: 'skills/skill-b' }],
      }),
      [`${AI_ROOT}/Template-B/skills/skill-b/SKILL.md`]: '# Skill B',
      [`${AI_ROOT}/template-a/extension.json`]: JSON.stringify({
        id: 'bundle-a',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-a', category: 'skills', path: 'skills/skill-a' }],
      }),
      [`${AI_ROOT}/template-a/skills/skill-a/SKILL.md`]: '# Skill A',
      [`${AI_ROOT}/tpl-a/extension.json`]: JSON.stringify({
        id: 'bundle-tpl-a',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-tpl-a', category: 'skills', path: 'skills/skill-tpl-a' }],
      }),
      [`${AI_ROOT}/tpl-a/skills/skill-tpl-a/SKILL.md`]: '# Skill Tpl A',
      [`${AI_ROOT}/tpl_a/extension.json`]: JSON.stringify({
        id: 'bundle-tpl-underscore',
        contractVersion: '1.0.0',
        entries: [{ id: 'skill-tpl-underscore', category: 'skills', path: 'skills/skill-tpl-underscore' }],
      }),
      [`${AI_ROOT}/tpl_a/skills/skill-tpl-underscore/SKILL.md`]: '# Skill Tpl Underscore',
    });

    const bundles = discoverExtensionBundlesFromFs(PROJECT_ROOT, reader);

    expect(bundles.map((b) => b.identity)).toEqual(['Template-B', 'template-a', 'tpl-a', 'tpl_a']);
  });
});
