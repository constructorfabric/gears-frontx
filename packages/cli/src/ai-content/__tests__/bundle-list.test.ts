// Unit tests of the bundle list: the block text (cpt-frontx-feature-ai-content-install, section 1.7) and
// cpt-frontx-algo-ai-content-install-derive-bundle-list.
import { describe, expect, it } from 'vitest';
import { composeBlockText, deriveBundleList, deriveBundleListFromRecords } from '../bundle-list';
import type { ProvenanceRecord } from '../../provenance/types';

const POINTER = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';
const PROJECT = '/work/project';

const record = (templateIdentity: string, subtrees?: string[] | string): ProvenanceRecord => ({
  templateIdentity,
  scaffoldedFromVersion: '1.0.0',
  sourceSpec: 'github:x/y',
  ...(subtrees === undefined
    ? {}
    : { occupiedOwnershipBoundary: typeof subtrees === 'string' ? subtrees : { exclusiveSubtrees: subtrees, sharedFiles: [] } }),
}) as ProvenanceRecord;

describe('composeBlockText', () => {
  it('is the pointer line alone for no bundle, with no line break after it', () => {
    expect(composeBlockText([])).toBe(POINTER);
  });

  it('adds an empty line, the heading and one item for one bundle', () => {
    expect(composeBlockText(['.frontx/ai/alpha/'])).toBe(
      `${POINTER}\n\nApplied templates keep their guidance for agents in these folders:\n- \`.frontx/ai/alpha/\``,
    );
  });

  it('lists two bundles in the order given, one line each, no trailing line break', () => {
    const text = composeBlockText(['.frontx/ai/alpha/', '.frontx/ai/beta/']);
    expect(text).toBe(
      `${POINTER}\n\nApplied templates keep their guidance for agents in these folders:\n- \`.frontx/ai/alpha/\`\n- \`.frontx/ai/beta/\``,
    );
    expect(text.endsWith('\n')).toBe(false);
    expect(text.split('\n').every((line) => line === line.trimEnd())).toBe(true);
  });
});

describe('deriveBundleListFromRecords (inst-db-foreach-record, inst-db-order)', () => {
  it('lists a template whose boundary holds its bundle subtree, with or without the trailing slash', () => {
    const result = deriveBundleListFromRecords([record('a', ['.frontx/ai/a/']), record('b', ['.frontx/ai/b'])]);
    expect(result).toEqual({ ok: true, bundles: ['.frontx/ai/a/', '.frontx/ai/b/'] });
  });

  it('lists a template whose boundary holds the bundle among other subtrees', () => {
    expect(deriveBundleListFromRecords([record('a', ['src/', '.frontx/ai/a/', 'docs/'])])).toEqual({ ok: true, bundles: ['.frontx/ai/a/'] });
  });

  it('does not count a wider subtree, a longer name, a nested path or another template\'s bundle', () => {
    const result = deriveBundleListFromRecords([
      record('wide', ['.frontx/', '.frontx/ai/']),
      record('extra', ['.frontx/ai/extra-more/']),
      record('nested', ['.frontx/ai/nested/sub/']),
      record('other', ['.frontx/ai/someone-else/']),
    ]);
    expect(result).toEqual({ ok: true, bundles: [] });
  });

  it('gives no bundle to a record whose boundary is the legacy placeholder or absent', () => {
    expect(deriveBundleListFromRecords([record('legacy', '.'), record('absent')])).toEqual({ ok: true, bundles: [] });
  });

  it('fails when a record\'s boundary reads as invalid', () => {
    const result = deriveBundleListFromRecords([record('bad', 'somewhere-else')]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('.frontx/provenance.json');
  });

  it('orders by code point of the identity, not by path or code unit, and keeps each bundle once', () => {
    const result = deriveBundleListFromRecords([
      record('a-b', ['.frontx/ai/a-b/']),
      record('a', ['.frontx/ai/a/']),
      record('\u{1F600}', ['.frontx/ai/\u{1F600}/']),
      record('\uFF5E', ['.frontx/ai/\uFF5E/']),
      record('a', ['.frontx/ai/a/']),
    ]);
    // "a" < "a-b" by identity although ".frontx/ai/a/" > ".frontx/ai/a-b/" by path;
    // U+FF5E < U+1F600 by code point although its code unit sorts after the surrogate pair.
    expect(result).toEqual({
      ok: true,
      bundles: ['.frontx/ai/a/', '.frontx/ai/a-b/', '.frontx/ai/\uFF5E/', '.frontx/ai/\u{1F600}/'],
    });
  });
});

describe('deriveBundleList (cpt-frontx-algo-ai-content-install-derive-bundle-list)', () => {
  it('returns an empty list when there is no provenance file', async () => {
    expect(await deriveBundleList(PROJECT, async () => [])).toEqual({ ok: true, bundles: [] });
  });

  it('reads the records of the project directory it is given', async () => {
    const seen: string[] = [];
    const result = await deriveBundleList(PROJECT, async (dir) => {
      seen.push(dir);
      return [record('a', ['.frontx/ai/a/'])];
    });
    expect(seen).toEqual([PROJECT]);
    expect(result).toEqual({ ok: true, bundles: ['.frontx/ai/a/'] });
  });

  it('fails naming .frontx/provenance.json when the file cannot be read, keeping the cause', async () => {
    const result = await deriveBundleList(PROJECT, async () => {
      throw new Error('unexpected token');
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('.frontx/provenance.json');
      expect(result.message).toContain('unexpected token');
    }
  });
});
