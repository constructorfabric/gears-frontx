import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declarationMap, extractRules } from '../__test-utils__/css-rules';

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
    Array.from(rule.body.matchAll(/(--shimmer-[a-z0-9-]+)\s*:/g), (match) => match[1] ?? ''),
  );
}

// Fallback-less reads of a shimmer variable. The regex is the same shape
// tokens.test.ts's undefined-variable guard uses: the `([,)])` capture says
// whether a fallback follows the name.
function missingFallbacks(rule: { selector: string; body: string }) {
  const declared = namesSetIn(rule);
  return Array.from(
    rule.body.matchAll(/var\((--shimmer-[a-z0-9-]+)\s*([,)])/g),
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

  it('keeps the angle fallback equal to the registered initial value', () => {
    const shimmer = shimmerRules.find((rule) => rule.selector === '.shimmer');
    expect(shimmer, '.shimmer rule missing from utilities.css').toBeDefined();
    const fallback = (shimmer?.body.match(/var\(--shimmer-angle,\s*([^)]+)\)/) ?? [])[1];
    expect(fallback?.trim()).toBe(registeredInitialValue('--shimmer-angle'));
  });
});
