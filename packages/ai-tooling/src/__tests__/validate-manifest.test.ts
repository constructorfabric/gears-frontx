// @cpt-algo:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1
// @cpt-algo:cpt-frontx-algo-ai-content-packaging-declared-set:p1
import { afterEach, describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateContentManifest } from '../validate-content-manifest.js';
import type { ContentManifest, ContentResource, ResourceBodyReader } from '../types.js';

function resource(overrides: Partial<ContentResource> = {}): ContentResource {
  return {
    id: 'frontx_skill',
    path: 'SKILL.md',
    kind: 'skill',
    entryPoint: false,
    userEditable: false,
    ...overrides,
  };
}

function validManifest(overrides: Partial<ContentManifest> = {}): ContentManifest {
  return { manifestVersion: '1.0', resources: [resource()], ...overrides };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

// Builds a content root holding exactly the given files, each with the given body.
function contentRoot(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-root-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [relative, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    fs.writeFileSync(path.join(dir, relative), body);
  }
  return dir;
}

describe('validateContentManifest', () => {
  // inst-check-required-fields
  it('missing manifestVersion → FAIL required-fields violation', () => {
    const result = validateContentManifest({ resources: [] });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.field === 'manifestVersion')).toBe(true);
  });

  it('empty manifestVersion → FAIL required-fields violation', () => {
    const result = validateContentManifest(validManifest({ manifestVersion: '' }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.field === 'manifestVersion')).toBe(true);
  });

  // inst-check-required-fields — resources field absent
  it('missing resources field → FAIL required-fields violation', () => {
    const result = validateContentManifest({ manifestVersion: '1.0' });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.field === 'resources')).toBe(true);
  });

  it.each([[null], ['text'], [[]], [42]])('a manifest that is not a JSON object (%j) → FAIL', (manifest) => {
    expect(validateContentManifest(manifest).status).toBe('FAIL');
  });

  // inst-check-resources-array
  it('resources that is not an array → FAIL resources-array violation', () => {
    const result = validateContentManifest({ manifestVersion: '1.0', resources: {} });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.field === 'resources')).toBe(true);
  });

  it('empty resources array → FAIL EMPTY_RESOURCES violation', () => {
    const result = validateContentManifest(validManifest({ resources: [] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'EMPTY_RESOURCES')).toBe(true);
  });

  // inst-for-each-entry
  it('a resource entry that is not an object → FAIL INVALID_ENTRY', () => {
    const result = validateContentManifest({ manifestVersion: '1.0', resources: ['frontx_skill'] });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'INVALID_ENTRY' && v.field === 'resources[0]')).toBe(true);
  });

  // inst-check-entry-required
  it.each(['id', 'path', 'kind', 'entryPoint', 'userEditable'])('resource entry missing %s → FAIL entry-required violation', (field) => {
    const entry = resource();
    delete (entry as unknown as Record<string, unknown>)[field];
    const result = validateContentManifest(validManifest({ resources: [entry] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.field === `resources[0].${field}` && v.code === 'MISSING_REQUIRED_FIELD')).toBe(true);
  });

  it.each(['entryPoint', 'userEditable'])('%s that is not a boolean is rejected, never coerced', (field) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ [field]: 'true' } as Partial<ContentResource>)] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.field === `resources[0].${field}`)).toBe(true);
  });

  // inst-check-id-pattern
  it.each(['Frontx_skill', '1skill', 'skill-main', 'skill.main'])('id "%s" off the pattern → FAIL INVALID_ID_PATTERN', (id) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ id })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'INVALID_ID_PATTERN' && v.field === 'resources[0].id')).toBe(true);
  });

  // inst-check-contained-paths / inst-if-path-escapes / inst-record-path-escape
  it.each([
    ['../outside.md'],
    ['nested/../../escape.md'],
    ['/absolute/path.md'],
    ['..\\..\\windows.md'],
    ['\\absolute\\windows.md'],
    ['C:\\drive.md'],
  ])('path "%s" escaping the content root → FAIL PATH_ESCAPES_CONTENT_ROOT', (value) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ path: value })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'PATH_ESCAPES_CONTENT_ROOT' && v.field === 'resources[0].path')).toBe(true);
  });

  it('a path escaping the content root is reported and never probed on disk', () => {
    const root = contentRoot({ 'SKILL.md': '' });
    const result = validateContentManifest(validManifest({ resources: [resource({ path: '../outside.md' })] }), { contentRoot: root });
    expect(result.violations.map((v) => v.code)).not.toContain('PATH_MISSING');
    expect(result.violations.some((v) => v.code === 'PATH_ESCAPES_CONTENT_ROOT')).toBe(true);
  });

  it('a path in a nested subdirectory that stays inside the content root → PASS', () => {
    const result = validateContentManifest(validManifest({ resources: [resource({ path: 'nested/deep/SKILL.md' })] }));
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  // inst-check-public-kind-restricted / inst-if-public-kind-restricted-fail /
  // inst-record-public-kind-violation — AIT-4 admits an entry point only for skill|rule;
  // no bodyReader is passed, so the applicability-metadata check (which requires one) does not fire.
  it.each(['skill', 'rule'])('entryPoint on kind "%s" (no bodyReader) → PASS', (kind) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ kind: kind as ContentResource['kind'], entryPoint: true })] }));
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  it.each(['checklist', 'script', 'data', 'directory'])('entryPoint on kind "%s" → FAIL ENTRY_POINT_KIND_RESTRICTED', (kind) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ kind: kind as ContentResource['kind'], entryPoint: true })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'ENTRY_POINT_KIND_RESTRICTED')).toBe(true);
  });

  it('entryPoint on kind "agent" → FAIL ENTRY_POINT_KIND_RESTRICTED (the content declares no agent-kind resource)', () => {
    const result = validateContentManifest(validManifest({ resources: [resource({ kind: 'agent' as ContentResource['kind'], entryPoint: true })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'ENTRY_POINT_KIND_RESTRICTED')).toBe(true);
  });

  it('a non-entry-point directory resource → PASS (the shipped guidelines shape)', () => {
    const result = validateContentManifest(validManifest({ resources: [resource({ id: 'frontx_guidelines', kind: 'directory', path: 'guidelines/' })] }));
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  // inst-scan-solution-content / inst-if-solution-content / inst-record-solution-violation
  it('resource id naming solution-specific concept → FAIL solution-content violation', () => {
    const result = validateContentManifest(validManifest({ resources: [resource({ id: 'frontx_react_template_skill' })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'SOLUTION_SPECIFIC_CONTENT')).toBe(true);
  });

  // inst-check-applicability-metadata / inst-if-applicability-metadata-fail /
  // inst-record-applicability-violation
  it('entry point whose document has no frontmatter description → FAIL MISSING_APPLICABILITY_METADATA', () => {
    const noDescriptionReader: ResourceBodyReader = { read: () => ['# FrontX Skill\n\nNo frontmatter here at all.'] };
    const result = validateContentManifest(validManifest({ resources: [resource({ entryPoint: true })] }), { bodyReader: noDescriptionReader });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'MISSING_APPLICABILITY_METADATA')).toBe(true);
  });

  it('entry point whose frontmatter description is empty → FAIL MISSING_APPLICABILITY_METADATA', () => {
    const emptyDescriptionReader: ResourceBodyReader = { read: () => ['---\ndescription: ""\n---\n\n# FrontX Skill'] };
    const result = validateContentManifest(validManifest({ resources: [resource({ entryPoint: true })] }), { bodyReader: emptyDescriptionReader });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'MISSING_APPLICABILITY_METADATA')).toBe(true);
  });

  it('entry point whose document carries non-empty frontmatter description → PASS', () => {
    const describedReader: ResourceBodyReader = { read: () => ['---\ndescription: "Applies when working on FrontX skills."\n---\n\n# FrontX Skill'] };
    const result = validateContentManifest(validManifest({ resources: [resource({ entryPoint: true })] }), { bodyReader: describedReader });
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  it('non-entry-point directory resource without any frontmatter → PASS (metadata only required for entry points)', () => {
    const noFrontmatterReader: ResourceBodyReader = { read: () => ['plain guideline content, no frontmatter'] };
    const result = validateContentManifest(
      validManifest({ resources: [resource({ id: 'frontx_guidelines', kind: 'directory', path: 'guidelines/' })] }),
      { bodyReader: noFrontmatterReader },
    );
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  // inst-return-pass
  it('valid manifest → PASS', () => {
    const result = validateContentManifest(validManifest());
    expect(result.status).toBe('PASS');
    expect(result.violations).toHaveLength(0);
  });

  it('multiple valid resources of different kinds → PASS', () => {
    const result = validateContentManifest(
      validManifest({
        resources: [
          resource({ id: 'frontx_skill', kind: 'skill', path: 'SKILL.md', entryPoint: true }),
          resource({ id: 'frontx_agents', kind: 'rule', path: 'AGENTS.md', entryPoint: true }),
          resource({ id: 'frontx_default_source', kind: 'data', path: 'sources/default-source.json', userEditable: true }),
          resource({ id: 'frontx_guidelines', kind: 'directory', path: 'guidelines/' }),
        ],
      }),
    );
    expect(result.status).toBe('PASS');
  });

  // inst-if-violations / inst-return-fail — every violation is reported, not only the first
  it('multiple violations → FAIL with all violations reported', () => {
    const result = validateContentManifest(validManifest({ resources: [resource({ id: 'Bad_id' }), resource({ id: 'Also-bad' })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.filter((v) => v.code === 'INVALID_ID_PATTERN')).toHaveLength(2);
  });

  // The declared-set checks (cpt-frontx-algo-ai-content-packaging-declared-set)
  // inst-ds-check-id-unique / inst-ds-record-id-duplicate
  it('an id declared twice → FAIL DUPLICATE_ID at the second declaration', () => {
    const result = validateContentManifest(validManifest({ resources: [resource(), resource({ path: 'OTHER.md' })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.filter((v) => v.code === 'DUPLICATE_ID').map((v) => v.field)).toEqual(['resources[1].id']);
  });

  // inst-ds-check-kind-enum / inst-ds-record-kind-violation
  it.each(['other', 'template', 'link'])('kind "%s" outside the six admitted kinds → FAIL UNKNOWN_KIND', (kind) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ kind: kind as ContentResource['kind'] })] }));
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'UNKNOWN_KIND' && v.field === 'resources[0].kind')).toBe(true);
  });

  it.each(['skill', 'rule', 'checklist', 'script', 'data', 'directory'])('kind "%s" is admitted', (kind) => {
    const result = validateContentManifest(validManifest({ resources: [resource({ kind: kind as ContentResource['kind'] })] }));
    expect(result.violations).toEqual([]);
  });

  // inst-ds-check-path-exists / inst-ds-record-path-missing / inst-ds-return
  it('a declared path absent from the content root → FAIL PATH_MISSING', () => {
    const root = contentRoot({ 'OTHER.md': '' });
    const result = validateContentManifest(validManifest(), { contentRoot: root });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'PATH_MISSING' && v.field === 'resources[0].path')).toBe(true);
  });

  it('without a content root the file-system checks do not run', () => {
    const result = validateContentManifest(validManifest());
    expect(result.status).toBe('PASS');
  });

  // inst-ds-check-exactly-declared / inst-ds-record-undeclared-file
  it('a file under the content root that no resource declares → FAIL UNDECLARED_FILE', () => {
    const root = contentRoot({ 'SKILL.md': '', 'stray.md': '', 'frontx-content.json': '{}' });
    const result = validateContentManifest(validManifest(), { contentRoot: root });
    expect(result.status).toBe('FAIL');
    expect(result.violations.filter((v) => v.code === 'UNDECLARED_FILE').map((v) => v.message)).toEqual([expect.stringContaining('"stray.md"')]);
  });

  it('the manifest file itself, declared files and files inside a declared directory resource are not undeclared', () => {
    const root = contentRoot({ 'SKILL.md': '', 'guidelines/a.md': '', 'guidelines/deep/b.md': '', 'frontx-content.json': '{}' });
    const result = validateContentManifest(
      validManifest({ resources: [resource(), resource({ id: 'frontx_guidelines', kind: 'directory', path: 'guidelines/' })] }),
      { contentRoot: root },
    );
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  it('a file beside a declared directory with a shared name prefix is undeclared', () => {
    const root = contentRoot({ 'guidelines/a.md': '', 'guidelines-extra/b.md': '' });
    const result = validateContentManifest(
      validManifest({ resources: [resource({ id: 'frontx_guidelines', kind: 'directory', path: 'guidelines/' })] }),
      { contentRoot: root },
    );
    expect(result.violations.map((v) => v.code)).toEqual(['UNDECLARED_FILE']);
  });

  // inst-check-top-level-keys — the manifest object carries exactly manifestVersion and resources
  it('a top-level key other than manifestVersion and resources → FAIL UNKNOWN_KEY naming the key', () => {
    const result = validateContentManifest({ ...validManifest(), extra: true });
    expect(result.status).toBe('FAIL');
    expect(result.violations).toEqual([expect.objectContaining({ field: 'extra', code: 'UNKNOWN_KEY', message: expect.stringContaining('"extra"') })]);
  });

  // inst-check-entry-no-unknown-keys — each resource entry carries exactly the schema fields
  it('a resource entry carrying a leftover key → FAIL UNKNOWN_KEY naming the resource and the key', () => {
    const result = validateContentManifest({ manifestVersion: '1.0', resources: [{ ...resource(), public: true }] });
    expect(result.status).toBe('FAIL');
    expect(result.violations).toEqual([
      expect.objectContaining({ field: 'resources[0].public', code: 'UNKNOWN_KEY', message: expect.stringMatching(/resources\[0\].*frontx_skill.*"public"/) }),
    ]);
  });

  it('two unknown keys in one resource → two violations, in the order the keys appear', () => {
    const entry = { ...resource(), first: 1, second: 2 };
    const result = validateContentManifest(validManifest({ resources: [entry as ContentResource] }));
    expect(result.violations.filter((v) => v.code === 'UNKNOWN_KEY').map((v) => v.field)).toEqual(['resources[0].first', 'resources[0].second']);
  });

  it('an unknown key together with a missing required field → both reported', () => {
    const entry: Record<string, unknown> = { ...resource(), public: true };
    delete entry.userEditable;
    const result = validateContentManifest({ manifestVersion: '1.0', resources: [entry] });
    expect(result.status).toBe('FAIL');
    expect(result.violations.some((v) => v.code === 'UNKNOWN_KEY' && v.field === 'resources[0].public')).toBe(true);
    expect(result.violations.some((v) => v.code === 'MISSING_REQUIRED_FIELD' && v.field === 'resources[0].userEditable')).toBe(true);
  });

  it('an unknown top-level key together with a missing manifestVersion → both reported, top-level key first', () => {
    const result = validateContentManifest({ resources: [resource()], extra: 1 });
    expect(result.violations.map((v) => v.field)).toEqual(['extra', 'manifestVersion']);
  });

  it('the shipped frontx-content.json carries no unknown key and passes validation', () => {
    const shipped: unknown = JSON.parse(fs.readFileSync(new URL('../../frontx-content.json', import.meta.url), 'utf8'));
    const result = validateContentManifest(shipped);
    expect(result.violations.filter((v) => v.code === 'UNKNOWN_KEY')).toEqual([]);
    expect(result.status).toBe('PASS');
  });

  it('an unknown resource key is reported in every validation mode', () => {
    const manifest = { manifestVersion: '1.0', resources: [{ ...resource(), public: true }] };
    const packageRoot = contentRoot({ 'SKILL.md': '' });
    const installedRoot = contentRoot({ 'SKILL.md': '' });
    const modes = [
      validateContentManifest(manifest),
      validateContentManifest(manifest, { contentRoot: packageRoot, contentRootKind: 'package' }),
      validateContentManifest(manifest, { contentRoot: installedRoot, contentRootKind: 'installed' }),
    ];
    for (const result of modes) {
      expect(result.violations.some((v) => v.code === 'UNKNOWN_KEY' && v.field === 'resources[0].public')).toBe(true);
    }
  });
});
