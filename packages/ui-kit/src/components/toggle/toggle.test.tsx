import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declarationMap, extractRules, splitConditionalBlocks } from '../../__test-utils__/css-rules';

import { Toggle } from './toggle';
import styles from './toggle.module.css';

afterEach(cleanup);

describe('Toggle', () => {
  it('renders an unpressed toggle with base and default variant/size classes', () => {
    render(<Toggle aria-label="Bold" />);
    const toggle = screen.getByRole('button', { name: 'Bold' });
    expect(toggle.className).toContain(styles.toggle);
    expect(toggle.className).toContain(styles.variantDefault);
    expect(toggle.className).toContain(styles.sizeDefault);
    expect(toggle.hasAttribute('data-pressed')).toBe(false);
  });

  it('toggles on click and reports through onPressedChange', () => {
    const onPressedChange = vi.fn();
    render(<Toggle aria-label="Bold" onPressedChange={onPressedChange} />);
    const toggle = screen.getByRole('button', { name: 'Bold' });
    fireEvent.click(toggle);
    expect(onPressedChange).toHaveBeenCalledTimes(1);
    expect(onPressedChange.mock.calls[0]?.[0]).toBe(true);
    expect(toggle.hasAttribute('data-pressed')).toBe(true);
  });

  it('applies the outline variant and lg size, and merges a consumer className', () => {
    render(
      <Toggle aria-label="Italic" variant="outline" size="lg" className="consumer" />,
    );
    const toggle = screen.getByRole('button', { name: 'Italic' });
    expect(toggle.className).toContain(styles.variantOutline);
    expect(toggle.className).toContain(styles.sizeLg);
    expect(toggle.className).toContain('consumer');
  });

  it('supports an uncontrolled defaultPressed', () => {
    render(<Toggle aria-label="Starred" defaultPressed />);
    expect(screen.getByRole('button', { name: 'Starred' }).hasAttribute('data-pressed')).toBe(
      true,
    );
  });

  it('does not toggle when disabled', () => {
    const onPressedChange = vi.fn();
    render(<Toggle aria-label="Locked" disabled onPressedChange={onPressedChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Locked' }));
    expect(onPressedChange).not.toHaveBeenCalled();
  });
});

/*
 * The drawn steel variant: a hairline over nothing and a --muted hover
 * fill, read off the stylesheet because jsdom computes no paint. Its
 * pressed paint is pinned with the other variants' in the block below.
 */
describe('Toggle steel variant', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'toggle.module.css'), 'utf8'),
  );

  function declared(selector: string, prop: string) {
    const rule = rules.find(
      (candidate) => candidate.selector.replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ').trim() === selector,
    );
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  it('applies the steel class', () => {
    render(
      <Toggle aria-label="Bold" variant="steel">
        B
      </Toggle>,
    );
    expect(screen.getByRole('button', { name: 'Bold' }).className).toContain(styles.variantSteel);
  });

  it('draws a hairline over nothing and fills with --muted on hover', () => {
    expect(declared('.variantSteel', 'border-color')).toBe('var(--border)');
    expect(declared('.variantSteel', 'background-color')).toBe('transparent');
    // The drawn hover fill binds a product-owned neutral this kit excludes
    // by ownership; --muted is the kit-generic role at that value.
    expect(declared('.variantSteel:hover', 'background-color')).toBe('var(--muted)');
  });
});

/*
 * The pressed paint, read off the stylesheet because jsdom computes no
 * paint and the hover precedence is a source-order relationship no rendered
 * assertion reaches. A pressed toggle wears the --primary pair (the checked
 * Checkbox's paint) in all three variants, the pointer does not peel it
 * off (a pressed arm under :hover outweighs the variant's own :hover rule),
 * outline and steel press their border to --primary with the fill, and the
 * focus ring reads --primary-ring rather than the page-wide --ring.
 */
describe('Toggle pressed paint', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'toggle.module.css'), 'utf8'),
  );
  const VARIANTS = ['.toggle', '.variantOutline', '.variantSteel'];

  const partsOf = (selector: string) => selector.split(',').map((part) => part.trim());

  // A rule is found by any one selector of its list, so splitting a list
  // into rules with the same declarations reads the same.
  function declared(selector: string, prop: string) {
    const rule = rules.find((candidate) => partsOf(candidate.selector).includes(selector));
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  // Specificity of the compound selectors this stylesheet uses (classes,
  // attributes and pseudo-classes, no ids or types), as one count. A
  // functional pseudo-class would need its own rule, so it fails loudly.
  function weight(part: string) {
    if (part.includes('(')) throw new Error(`no weight rule for "${part}"`);
    return (part.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) ?? []).length;
  }

  it('paints the pressed state with the --primary pair in all three variants', () => {
    for (const base of VARIANTS) {
      const selector = `${base}[data-pressed]`;
      expect(declared(selector, 'background-color'), selector).toBe('var(--primary)');
      expect(declared(selector, 'color'), selector).toBe('var(--primary-foreground)');
    }
  });

  it('presses the border to --primary on the two bordered variants', () => {
    expect(declared('.variantOutline[data-pressed]', 'border-color')).toBe('var(--primary)');
    expect(declared('.variantSteel[data-pressed]', 'border-color')).toBe('var(--primary)');
  });

  it('keeps the primary fill and label on a hovered pressed toggle in all three variants', () => {
    // The outcome, not one rule shape: for each variant, an arm matching
    // the pressed toggle under the pointer carries the --primary pair at
    // no less than the weight of the variant's own :hover rule, so that
    // rule cannot peel the paint off.
    for (const base of VARIANTS) {
      const hoverWeights = rules
        .flatMap((rule) => partsOf(rule.selector))
        .filter((part) => part.includes(base) && part.endsWith(':hover') && !part.includes('data-pressed'))
        .map(weight);
      expect(hoverWeights.length, `${base}:hover`).toBeGreaterThan(0);
      const pressedHoverArms = rules.flatMap((rule) => {
        const paint = declarationMap(rule.body);
        const paints =
          paint.get('background-color') === 'var(--primary)' &&
          paint.get('color') === 'var(--primary-foreground)';
        return paints
          ? partsOf(rule.selector).filter(
              (part) => part.includes(`${base}[data-pressed]`) && part.includes(':hover'),
            )
          : [];
      });
      expect(
        pressedHoverArms.some((part) => weight(part) >= Math.max(...hoverWeights)),
        `${base}: a pressed :hover arm with the --primary pair outweighs ${base}:hover`,
      ).toBe(true);
    }
  });

  it('reads the focus ring from --primary-ring at the drawn offset', () => {
    expect(declared('.toggle:focus-visible', 'outline')).toBe(
      'var(--border-width-focus) solid var(--primary-ring)',
    );
    expect(declared('.toggle:focus-visible', 'outline-offset')).toBe('2px');
  });

  /*
   * Under forced colors the pressed paint's author colours flatten to one
   * system pair, so pressed and unpressed need a state mark of their own:
   * the inset Highlight outline, the same form Item and Calendar draw for
   * their selected states. :not(:focus-visible) keeps the focus ring the
   * only outline while the toggle holds keyboard focus, so the mode's block
   * must carry both arms - the pressed state's and the focus ring's.
   */
  it('marks the pressed state in forced colors with an inset Highlight outline, under the focus ring', () => {
    expect(declared('.toggle[data-pressed]:not(:focus-visible)', 'outline')).toBe(
      '2px solid Highlight',
    );
    expect(declared('.toggle[data-pressed]:not(:focus-visible)', 'outline-offset')).toBe('-2px');
    // The two forced-colors arms sit in one @media block, so both reach the
    // page together: the focus ring keeps winning while focused. The block
    // is found by its prelude, not by the shape of its closing brace, and
    // read from comment-stripped source, so a reformat cannot hide either
    // arm from this check (splitConditionalBlocks; `declared` alone reads
    // the flattened source and cannot tell a block's rules from base ones).
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'toggle.module.css'),
      'utf8',
    );
    const { blocks } = splitConditionalBlocks(source);
    const forcedRules = blocks
      // Whitespace-normalised: the prelude's own spacing is formatting, not
      // meaning, and must not decide whether the arms are found.
      .filter((block) => block.prelude.replace(/\s+/g, '') === '@media(forced-colors:active)')
      .flatMap((block) => extractRules(block.inner));
    expect(forcedRules.some((rule) => rule.selector === '.toggle[data-pressed]:not(:focus-visible)')).toBe(
      true,
    );
    expect(
      forcedRules.find((rule) => rule.selector === '.toggle:focus-visible')?.body,
    ).toContain('outline-color: Highlight');
  });
});

/*
 * Icon-only, the drawn single-choice switch's box: square at whatever size
 * step is active (32 at `sm`) with an 18 glyph. Pinned against the
 * stylesheet because the kit's CSS-source guards assert token names and
 * cannot see either literal drift - and pinned at all because the 18 sits
 * one step off the icon scale on purpose.
 */
describe('Toggle icon-only', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'toggle.module.css'), 'utf8'),
  );

  function declared(selector: string, prop: string) {
    const rule = rules.find((candidate) => candidate.selector === selector);
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  it('marks the element only when asked', () => {
    render(
      <>
        <Toggle iconOnly aria-label="Grid" />
        <Toggle aria-label="List" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Grid' }).hasAttribute('data-icon-only')).toBe(true);
    expect(screen.getByRole('button', { name: 'List' }).hasAttribute('data-icon-only')).toBe(false);
  });

  it('squares the box off its own size step and draws the glyph at the drawn 18', () => {
    expect(declared('.toggle[data-icon-only]', 'aspect-ratio')).toBe('1');
    expect(declared('.toggle[data-icon-only]', 'padding')).toBe('0');
    expect(declared('.toggle[data-icon-only] svg', 'width')).toBe('18px');
    expect(declared('.toggle[data-icon-only] svg', 'height')).toBe('18px');
    // The step the drawn 32 comes from, so a change to either shows here.
    expect(declared('.sizeSm', 'height')).toBe('var(--control-height-sm)');
  });
});
