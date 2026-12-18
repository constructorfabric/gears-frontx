import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declarationMap, extractRules, splitConditionalBlocks } from '../__test-utils__/css-rules';

/*
 * Comments hold prose, not selectors; a text mentioning the rule would
 * otherwise trip the attribute guard below.
 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/*
 * Guards how kit stylesheets match text direction: a selector may key on
 * the element's OWN direction (`:dir(rtl)`, which follows the used value
 * and stops matching inside a `dir="ltr"` island), never on a `dir`
 * attribute of an ancestor (`[dir='rtl'] *`), which an island inherits
 * from the page around it and which therefore applies the RTL form inside
 * an LTR subtree. Every direction match the kit ships is an own-direction
 * one (utilities.css's scroll fades and shimmer, plus the component
 * chevrons and thumbs), so the source tree must hold no `dir` attribute
 * selector at all.
 */
describe('kit stylesheets match text direction on the element itself', () => {
  const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

  function stylesheets(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return stylesheets(path);
      return entry.name.endsWith('.css') ? [path] : [];
    });
  }

  it('finds the stylesheets to guard', () => {
    expect(stylesheets(srcRoot).length).toBeGreaterThan(50);
  });

  it('holds no selector that reads a dir attribute', () => {
    // Every `dir` attribute selector, whatever its operator (=, ~=, |=, ^=,
    // $=, *=) and whatever the case of the attribute name (HTML attribute
    // names in selectors are case-insensitive, so `[DIR=...]` keys on the
    // same attribute), a bare `[dir]` too, and a namespace-prefixed one
    // (`[*|dir='rtl']`, `[|dir='rtl']`), which keys on the same attribute
    // whatever namespace it names.
    const dirAttribute = /\[\s*(?:[\w*-]*\|)?dir\s*(?:[~|^$*]?=|\])/gi;
    // The guard itself: a prefixed selector keys on `dir` just as the plain
    // one does, so it must match and be reported, and an attribute of
    // another name must not.
    expect('[*|dir="rtl"] *'.match(dirAttribute)).not.toBeNull();
    expect("[|dir='rtl']".match(dirAttribute)).not.toBeNull();
    expect("[data-dir='rtl']".match(dirAttribute)).toBeNull();
    const offenders = stylesheets(srcRoot)
      .map((path) => ({
        path,
        // Comments are stripped first, so prose about the rule itself
        // cannot trip the guard.
        matches: stripComments(readFileSync(path, 'utf8')).match(dirAttribute) ?? [],
      }))
      .filter(({ matches }) => matches.length > 0);
    expect(
      offenders.map(({ path, matches }) => `${path}: ${matches.length}`),
      'an ancestor `[dir=...]` selector applies the RTL form inside an LTR island; key the element with `:dir()` instead',
    ).toEqual([]);
  });

  /*
   * The positive half of the guard: the utilities that mirror on the
   * element's own direction carry their `:dir(rtl)` modifier, named in
   * full, so deleting one or retyping it `:dir(ltr)` fails here rather
   * than leaving a fade or the shimmer unmirrored on a right-to-left page.
   * The three rules are unconditional, so they are read from the source
   * with every conditional block cut out. Each mirrored gradient is
   * asserted against the base gradient of the same utility with its
   * direction reversed, so the pair cannot drift apart without one half
   * of this test failing, and the test quotes no colour of its own.
   */
  it('keys the single-edge fades and the shimmer on the element\'s own direction', () => {
    const utilities = readFileSync(join(srcRoot, 'styles', 'utilities.css'), 'utf8');
    const { base } = splitConditionalBlocks(utilities);
    const rules = extractRules(base);
    const collapsed = (value: string) => value.replace(/\s+/g, '');
    // The mirror of an inline gradient is the same gradient with its
    // direction reversed: whatever the base fades, the RTL form fades from
    // the other side.
    const reversed = (value: string) => value.replace(/\bto right\b/, 'to left');
    const expectMirrored = (selector: string, baseSelector: string, property: string) => {
      const rule = rules.find((candidate) => candidate.selector === selector);
      const baseRule = rules.find((candidate) => candidate.selector === baseSelector);
      expect(
        rule,
        `${selector} exists to mirror the utility on its own direction`,
      ).toBeDefined();
      expect(
        baseRule,
        `${baseSelector} exists for ${selector} to mirror`,
      ).toBeDefined();
      const mirrored = declarationMap(rule?.body ?? '').get(property);
      const baseValue = declarationMap(baseRule?.body ?? '').get(property);
      expect(
        mirrored,
        `${selector} rewrites ${property} for the right-to-left reading direction`,
      ).toBeDefined();
      expect(
        baseValue,
        `${baseSelector} declares ${property} for ${selector} to mirror`,
      ).toBeDefined();
      expect(collapsed(mirrored ?? '')).toBe(collapsed(reversed(baseValue ?? '')));
    };
    for (const selector of [
      '.scroll-fade-s:where(:dir(rtl))',
      '.scroll-fade-e:where(:dir(rtl))',
      '.shimmer:where(:dir(rtl))',
    ]) {
      expect(rules.map((rule) => rule.selector), `${selector} mirrors the utility on its own direction`).toContain(selector);
    }
    expectMirrored('.scroll-fade-s:where(:dir(rtl))', '.scroll-fade-s', '--scroll-fade-mask');
    expectMirrored('.scroll-fade-e:where(:dir(rtl))', '.scroll-fade-e', '--scroll-fade-mask');
    // The shimmer mirrors the sweep's direction, not a gradient: the RTL
    // form reverses the animation the base rule starts.
    const shimmer = rules.find((candidate) => candidate.selector === '.shimmer:where(:dir(rtl))');
    expect(shimmer, '.shimmer:where(:dir(rtl)) exists to mirror the sweep on its own direction').toBeDefined();
    expect(declarationMap(shimmer?.body ?? '').get('animation-direction')).toBe('reverse');
  });
});
