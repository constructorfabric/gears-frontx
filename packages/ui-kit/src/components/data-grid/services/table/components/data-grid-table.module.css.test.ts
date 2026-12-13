import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declarationMap, extractRules, splitConditionalBlocks } from '../../../../../__test-utils__/css-rules';

// jsdom has no layout engine, so the table's width floor is a property of the CSS text alone:
// reading the source is the guard that is reachable here. extractRules drops the at-rule a rule
// sits in, so the @supports block is cut out of the text first and each part is read on its own.
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'data-grid-table.module.css'), 'utf-8').replace(
  /\/\*[\s\S]*?\*\//g,
  ' ',
);
const SUPPORTS = '@supports (-moz-appearance: none)';
const FIXED_FLOOR = 'var(--data-grid-table-min-inline-size, min-content)';

function supportsBlock(): { inside: string; outside: string } {
  const { base, blocks } = splitConditionalBlocks(css);
  const matching = blocks.filter((block) => block.prelude === SUPPORTS);
  if (matching.length !== 1) throw new Error(`expected one "${SUPPORTS}" block, found ${matching.length}`);
  // Every other conditional block counts as outside, as it would in the source text.
  const others = blocks.filter((block) => block !== matching[0]).map((block) => block.inner);
  return { inside: matching[0]?.inner ?? '', outside: [base, ...others].join('\n') };
}

function minInlineSizes(text: string, selector: string): (string | undefined)[] {
  return extractRules(text)
    .filter((rule) => rule.selector === selector)
    .map((rule) => declarationMap(rule.body).get('min-inline-size'));
}

describe('data-grid-table.module.css -- the table width floor', () => {
  it('floors a fixed table at min-content only inside the engine workaround block', () => {
    const { inside, outside } = supportsBlock();
    expect(css.split(SUPPORTS)).toHaveLength(2);
    expect(minInlineSizes(inside, '.table.layoutFixed')).toEqual([FIXED_FLOOR]);
    // Outside the block a fixed table keeps the floor every engine shares, from `.table`.
    expect(minInlineSizes(outside, '.table.layoutFixed')).toEqual([undefined]);
    expect(outside).not.toContain('min-content');
  });

  it('keeps max-content as the floor of every table outside the block', () => {
    const { outside } = supportsBlock();
    expect(minInlineSizes(outside, '.table')).toEqual([
      'var(--data-grid-table-min-inline-size, max-content)',
    ]);
    expect(minInlineSizes(outside, '.table.layoutAuto')).toEqual([undefined]);
  });
});
