import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declarationMap, extractRules, splitConditionalBlocks } from '../__test-utils__/css-rules';

/*
 * Guards the `.shimmer` utility against the shadow-root blind spot: a
 * browser ignores `@property` inside a shadow root, so the registered
 * initial values never apply there. Every custom property `.shimmer` and
 * its variants read must therefore resolve without `@property` at all -
 * a fallback in its `var()`, or a value set in the same rule. The
 * `@property` rules themselves stay: they still serve the light DOM
 * (typing, transitioning, animating the angle).
 */

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'utilities.css'), 'utf8');

const rules = extractRules(css);

// Every rule of the shimmer family, variants included - the class names
// share the `.shimmer` prefix, so a selector match on it finds them all.
const shimmerRules = rules.filter((rule) => rule.selector.includes('.shimmer'));

// The registered initial value of a typed @property, read back from the
// stylesheet so the fallback and the registration cannot drift apart.
function registeredInitialValue(name: string) {
  const rule = rules.find((candidate) => candidate.selector === `@property ${name}`);
  return declarationMap(rule?.body ?? '').get('initial-value');
}

// Names the rule itself declares (e.g. `.shimmer-none` setting
// `--shimmer-image: none`), which resolve like a fallback does.
function namesSetIn(rule: { selector: string; body: string }) {
  return new Set(
    Array.from(rule.body.matchAll(/(--[\w-]+)\s*:/g), (match) => match[1] ?? ''),
  );
}

// Fallback-less reads of any custom property: the shimmer's own variables,
// and the theme's --highlight-* terms, which no theme block reaches where
// the kit CSS sits only inside a shadow root. The regex is the same shape
// tokens.test.ts's undefined-variable guard uses: the `([,)])` capture says
// whether a fallback follows the name.
function missingFallbacks(rule: { selector: string; body: string }) {
  const declared = namesSetIn(rule);
  return Array.from(
    rule.body.matchAll(/var\((--[\w-]+)\s*([,)])/g),
    (match) => ({ name: match[1] ?? '', hasFallback: match[2] === ',' }),
  )
    .filter(({ name, hasFallback }) => !hasFallback && !declared.has(name))
    .map(({ name }) => name);
}

describe('shimmer utility', () => {
  it('finds the shimmer rules to guard', () => {
    expect(shimmerRules.length).toBeGreaterThanOrEqual(4);
  });

  it('gives every read shimmer variable a fallback or a same-rule value', () => {
    for (const rule of shimmerRules) {
      expect(
        missingFallbacks(rule),
        `var() without a fallback in "${rule.selector}" - unset under a shadow root, where @property does not apply`,
      ).toEqual([]);
    }
  });

  it('draws the highlight from currentColor with the theme terms, each falling back to its light value', () => {
    // The shape: a lightness floor over a lifted lightness, and an alpha
    // scaled and lifted, each term read from theme.css with the light
    // theme's value as its fallback. A constant in place of the formula, or
    // a term dropped, fails here.
    const theme = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'theme.css'), 'utf8');
    const light = extractRules(theme).find((rule) => rule.selector.replace(/\s+/g, '') === ":root,[data-theme='light']");
    const term = (name: string) => declarationMap(light?.body ?? '').get(name);
    const [floor, lift, scale, alphaLift] = [
      '--highlight-lightness-floor',
      '--highlight-lightness-lift',
      '--highlight-alpha-scale',
      '--highlight-alpha-lift',
    ].map(term);
    expect([floor, lift, scale, alphaLift].every((value) => value !== undefined)).toBe(true);
    const shimmer = shimmerRules.find((rule) => rule.selector === '.shimmer');
    const highlight = declarationMap(shimmer?.body ?? '')
      .get('--_highlight')
      ?.replace(/\s+/g, ' ')
      .replace(/\(\s/g, '(')
      .replace(/\s\)/g, ')');
    expect(highlight).toBe(
      'var(--shimmer-color, oklch(from currentColor ' +
        `max(var(--highlight-lightness-floor, ${floor}), calc(l + var(--highlight-lightness-lift, ${lift}))) c h / ` +
        `calc(alpha * var(--highlight-alpha-scale, ${scale}) + var(--highlight-alpha-lift, ${alphaLift}))))`,
    );
  });

  it('keeps the angle fallback equal to the registered initial value', () => {
    const shimmer = shimmerRules.find((rule) => rule.selector === '.shimmer');
    expect(shimmer, '.shimmer rule missing from utilities.css').toBeDefined();
    const fallback = (shimmer?.body.match(/var\(--shimmer-angle,\s*([^)]+)\)/) ?? [])[1];
    expect(fallback?.trim()).toBe(registeredInitialValue('--shimmer-angle'));
  });
});

/*
 * Guards the shadow-root resets of the seven `inherits: false` registered
 * properties: inside a shadow root the @property registration is ignored,
 * so the properties become plain, INHERITING custom properties and an
 * ancestor utility's animated edge or mask would leak into a descendant.
 * Every utility family that reads one of the seven must also declare it
 * in an unconditional rule of the same element (a reset in the base rule,
 * or the rule's own value) - the same "fallback or same-rule value" bar the shimmer
 * guard above applies, applied per utility family so a modifier selector
 * (.scroll-fade-s:where([dir='rtl']) ...), which relies on the base rule's
 * reset, is covered too.
 */
describe('shadow-root resets of the non-inherited utility properties', () => {
  // The seven @property registrations with `inherits: false`.
  const NON_INHERITED = [
    '--scroll-fade-t',
    '--scroll-fade-b',
    '--scroll-fade-s',
    '--scroll-fade-e',
    '--scroll-fade-mask',
    '--shimmer-image',
    '--shimmer-text-fill',
  ];

  // Utility families: every rule that styles the same element carries the
  // family's class token. The negative lookahead keeps compound names
  // (.scroll-fade-x, .shimmer-none) out of the base families.
  const FAMILIES: Array<[string, RegExp]> = [
    ['.scroll-fade/.scroll-fade-y', /\.scroll-fade(?![a-z0-9-])/],
    ['.scroll-fade-x', /\.scroll-fade-x(?![a-z0-9-])/],
    ['.scroll-fade-t', /\.scroll-fade-t(?![a-z0-9-])/],
    ['.scroll-fade-b', /\.scroll-fade-b(?![a-z0-9-])/],
    ['.scroll-fade-l', /\.scroll-fade-l(?![a-z0-9-])/],
    ['.scroll-fade-r', /\.scroll-fade-r(?![a-z0-9-])/],
    ['.scroll-fade-s', /\.scroll-fade-s(?![a-z0-9-])/],
    ['.scroll-fade-e', /\.scroll-fade-e(?![a-z0-9-])/],
    ['.shimmer', /\.shimmer(?![a-z0-9-])/],
  ];

  // Reads carry a boundary lookahead so `var(--scroll-fade-size, ...)` is
  // not mistaken for a read of `--scroll-fade-s`, and allow whitespace
  // after the paren (.shimmer wraps its --shimmer-image read onto the next
  // line).
  const READ_PATTERN = new RegExp(
    `var\\(\\s*(${NON_INHERITED.join('|')})(?![a-z0-9-])`,
    'g',
  );
  const namesReadIn = (body: string) =>
    [...new Set(Array.from(body.matchAll(READ_PATTERN), (match) => match[1] ?? ''))];
  // Only a declaration that always applies counts: extractRules flattens
  // the @supports and @media blocks, and each scroll-fade family sets its
  // edge variables again inside `@supports not (animation-timeline: ...)`,
  // which would stand in for a missing reset.
  const unconditionalRules = extractRules(splitConditionalBlocks(css).base);
  const namesSetIn = (body: string) =>
    NON_INHERITED.filter((name) => new RegExp(`${name}\\s*:`).test(body));

  it('has every utility family that reads one of the seven also declare it', () => {
    let readsFound = 0;
    for (const [family, pattern] of FAMILIES) {
      const familyRules = rules.filter((rule) => pattern.test(rule.selector));
      const set = new Set(
        unconditionalRules.filter((rule) => pattern.test(rule.selector)).flatMap((rule) => namesSetIn(rule.body)),
      );
      for (const rule of familyRules) {
        const reads = namesReadIn(rule.body);
        readsFound += reads.length;
        expect(
          reads.filter((name) => !set.has(name)),
          `"${rule.selector}" of the ${family} family reads a non-inherited property no rule of the family declares - it would inherit from an ancestor utility inside a shadow root`,
        ).toEqual([]);
      }
    }
    // The guard must actually see the reads it guards, so a rename of the
    // properties cannot silently empty it.
    expect(readsFound).toBeGreaterThan(0);
  });

  it('does not reset the deliberately inherited configuration properties', () => {
    // Fade sizes, the reveal distance, the shimmer colour, duration,
    // spread and angle are meant to cross an element boundary; a reset
    // would break setting them on a wrapper.
    const INHERITED = [
      '--scroll-fade-size',
      '--scroll-fade-reveal',
      '--shimmer-color',
      '--shimmer-duration',
      '--shimmer-spread',
      '--shimmer-angle',
    ];
    for (const [family, pattern] of FAMILIES) {
      const familyRules = rules.filter((rule) => pattern.test(rule.selector));
      for (const rule of familyRules) {
        const resets = INHERITED.filter((name) =>
          new RegExp(`${name}\\s*:\\s*initial`).test(rule.body),
        );
        expect(
          resets,
          `"${rule.selector}" of the ${family} family resets configuration that is meant to inherit`,
        ).toEqual([]);
      }
    }
  });
});
