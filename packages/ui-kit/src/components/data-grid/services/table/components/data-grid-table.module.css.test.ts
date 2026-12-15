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
const MEASURED = '--_data-grid-measured-min-inline-size';
// The engine workaround block carries no measured floor: it stays the engine's own `min-content`
// behind the hook, so that engine reads nothing the measurement wrote.
const WORKAROUND_FLOOR = 'var(--data-grid-table-min-inline-size, min-content)';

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
    expect(minInlineSizes(inside, '.table.layoutFixed')).toEqual([WORKAROUND_FLOOR]);
    // Outside the block a fixed table keeps the floor every engine shares, from `.table`.
    expect(minInlineSizes(outside, '.table.layoutFixed')).toEqual([undefined]);
    expect(outside).not.toContain('min-content');
  });

  it('keeps the engine workaround block free of the measured floor', () => {
    const { inside } = supportsBlock();
    // The engine the block serves cannot size a fixed table's max-content, so a floor written for
    // the measured labels could stand in nothing real there; the block reads the hook and the
    // engine's own `min-content` and nothing else. `DataGridTable` writes the measured variable on
    // the table for every engine; the block's own rule is simply the one declaration that never
    // reads it, and being the winning declaration there, the common rule's chain below never
    // substitutes in that engine.
    expect(inside).not.toContain(MEASURED);
  });

  it('keeps the engine floor as the last fallback of every table outside the block', () => {
    const { outside } = supportsBlock();
    expect(minInlineSizes(outside, '.table')).toEqual([
      `var(--data-grid-table-min-inline-size, var(${MEASURED}, max-content))`,
    ]);
    expect(minInlineSizes(outside, '.table.layoutAuto')).toEqual([undefined]);
  });

  it('resets the measured floor on every table, which a nested grid would otherwise inherit', () => {
    // The floor is written inline on the element that reads it, and custom properties inherit: a
    // grid nested in another grid's cell or detail row writes no floor of its own while its own
    // measurement has not landed, so without a reset on `.table` itself it reads the outer grid's
    // pixel floor as its own minimum. The inline value wins wherever a floor is written; the
    // reset holds every table without one at the engine's own `max-content`.
    const { outside } = supportsBlock();
    const tableRule = extractRules(outside).find((rule) => rule.selector === '.table');
    expect(tableRule, 'the shared `.table` rule is declared').toBeTruthy();
    expect(declarationMap(tableRule!.body).get(MEASURED)).toBe('max-content');
  });
});
