// @cpt-dod:cpt-frontx-dod-template-ai-extensions-contract-conformance:p1
import { describe, it, expect } from 'vitest';
import { isExtensionCategory, validateExtensionEntry } from '../contract.js';
import { EXTENSION_CATEGORIES } from '../types.js';

describe('closed-set extension contract', () => {
  it('exposes exactly four named typed slots: skills, workflows, guidelines, reference_artifacts', () => {
    expect(EXTENSION_CATEGORIES).toEqual(['skills', 'workflows', 'guidelines', 'reference_artifacts']);
  });

  it('recognizes each closed-set category', () => {
    for (const category of EXTENSION_CATEGORIES) {
      expect(isExtensionCategory(category)).toBe(true);
    }
  });

  it('rejects an out-of-set category', () => {
    expect(isExtensionCategory('mocks')).toBe(false);
    expect(isExtensionCategory('random-category')).toBe(false);
  });

  it('a conforming entry validates and is returned as an AiExtensionEntry', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path: 'skills/ext-1.md' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry).toEqual({ id: 'ext-1', category: 'skills', path: 'skills/ext-1.md' });
  });

  it('rejects an entry naming a category outside the closed set', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'mocks', path: 'mocks/ext-1.md' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toMatch(/outside the closed set/);
  });

  it('rejects an entry missing a required structural element (path)', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.slot).toBe('skills');
    expect(result.error.entryId).toBe('ext-1');
  });

  it('rejects an entry missing a required structural element (id)', () => {
    const result = validateExtensionEntry({ category: 'workflows', path: 'workflows/x.md' });
    expect(result.ok).toBe(false);
  });

  it('rejects a non-object entry', () => {
    const result = validateExtensionEntry('not-an-object');
    expect(result.ok).toBe(false);
  });

  it('an entry with a conforming stage validates and is returned with the field', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path: 'skills/ext-1', stage: 'before-build' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry).toEqual({ id: 'ext-1', category: 'skills', path: 'skills/ext-1', stage: 'before-build' });
  });

  it('an entry without the stage field validates and is returned without it', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path: 'skills/ext-1' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry).toEqual({ id: 'ext-1', category: 'skills', path: 'skills/ext-1' });
    expect('stage' in result.entry).toBe(false);
  });

  it('rejects a stage value outside the closed set, naming the closed set', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path: 'skills/ext-1', stage: 'before-launch' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.slot).toBe('skills');
    expect(result.error.entryId).toBe('ext-1');
    expect(result.error.message).toMatch(/outside the closed set \(before-build\)/);
  });

  it('rejects a null stage', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path: 'skills/ext-1', stage: null });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.entryId).toBe('ext-1');
  });

  it('rejects a non-string stage', () => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'workflows', path: 'workflows/ext-1.md', stage: 42 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.slot).toBe('workflows');
    expect(result.error.entryId).toBe('ext-1');
  });

  it('rejects a stage on a guidelines entry, carrying the entry id', () => {
    const result = validateExtensionEntry({
      id: 'guide-1',
      category: 'guidelines',
      path: 'guidelines/guide-1.md',
      stage: 'before-build',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.slot).toBe('guidelines');
    expect(result.error.entryId).toBe('guide-1');
    expect(result.error.message).toMatch(/cannot carry a "stage"/);
  });

  it('rejects a stage on a reference_artifacts entry, carrying the entry id', () => {
    const result = validateExtensionEntry({
      id: 'ref-1',
      category: 'reference_artifacts',
      path: 'reference-artifacts/ref-1.yaml',
      stage: 'before-build',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.slot).toBe('reference_artifacts');
    expect(result.error.entryId).toBe('ref-1');
    expect(result.error.message).toMatch(/cannot carry a "stage"/);
  });

  it('a workflows entry with a conforming stage validates and is returned with the field', () => {
    const result = validateExtensionEntry({ id: 'wf-1', category: 'workflows', path: 'workflows/wf-1.md', stage: 'before-build' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry).toEqual({ id: 'wf-1', category: 'workflows', path: 'workflows/wf-1.md', stage: 'before-build' });
  });

  it('a guidelines entry with an out-of-set stage is rejected for its slot, not for the value', () => {
    const result = validateExtensionEntry({
      id: 'guide-1',
      category: 'guidelines',
      path: 'guidelines/guide-1.md',
      stage: 'before-launch',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toMatch(/cannot carry a "stage"/);
  });

  it('an entry for a slot that cannot carry a stage validates when it declares no stage', () => {
    const result = validateExtensionEntry({ id: 'guide-1', category: 'guidelines', path: 'guidelines/guide-1.md' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry).toEqual({ id: 'guide-1', category: 'guidelines', path: 'guidelines/guide-1.md' });
  });

  it.each([
    ['/abs/x', 'is an absolute path'],
    ['C:/x', 'carries a Windows drive prefix'],
    ['C:x', 'carries a Windows drive prefix'],
    ['a\\b', 'carries a backslash'],
    ['\\\\host\\share', 'carries a backslash'],
    ['a/../b', 'carries a "." or ".." path segment'],
    ['../x', 'carries a "." or ".." path segment'],
    ['..', 'carries a "." or ".." path segment'],
    ['./a', 'carries a "." or ".." path segment'],
    ['a/./b', 'carries a "." or ".." path segment'],
    ['a//b', 'carries an empty path segment'],
    ['a/', 'carries an empty path segment'],
    ['a\0b', 'carries a NUL character'],
    ['a/.. /b', 'carries a path segment ending in "." or a space'],
    ['a/.../b', 'carries a path segment ending in "." or a space'],
    ['a/b.', 'carries a path segment ending in "." or a space'],
    ['a/b ', 'carries a path segment ending in "." or a space'],
    ['skills/x:stream', 'carries a ":" in a path segment'],
  ])('rejects non-canonical or non-relative entry paths: %p', (path, rule) => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.entryId).toBe('ext-1');
    expect(result.error.slot).toBe('skills');
    expect(result.error.message).toMatch(rule);
  });

  it.each([
    ['skills/skill-1'],
    ['skills/a.b/c.md'],
    ['skills/shared skill.md'],
    ['skills/a..b.md'],
    ['skills/.hidden'],
    ['skills/..x'],
  ])('keeps a valid relative path unchanged: %p', (path) => {
    const result = validateExtensionEntry({ id: 'ext-1', category: 'skills', path });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry.path).toBe(path);
  });
});
