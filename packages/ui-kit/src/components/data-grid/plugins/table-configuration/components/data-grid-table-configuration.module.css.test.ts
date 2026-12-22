import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';

import { declarationMap, extractRules, splitConditionalBlocks } from '../../../../../__test-utils__/css-rules';

// jsdom has no layout engine and applies no stylesheet, so what lets the panel fit its popover, be
// sized by a consumer and show its controls is only observable in the CSS text.
const here = dirname(fileURLToPath(import.meta.url));

function declarationsOf(file: string, selector: string) {
  const rule = extractRules(readFileSync(file, 'utf-8')).find(
    (candidate) => candidate.selector === selector,
  );
  if (!rule) throw new Error(`No rule for ${selector} in ${file}`);
  return declarationMap(rule.body);
}

// A value written over several lines, without the whitespace inside its brackets.
function flat(value: string | undefined) {
  return value?.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')');
}

describe('data-grid-table-configuration.module.css', () => {
  const css = join(here, 'data-grid-table-configuration.module.css');
  const rule = (selector: string) => declarationsOf(css, selector);

  it('lets the popup grow to the panel, up to the room there is, instead of keeping the kit width', () => {
    const kitPopup = declarationsOf(
      join(here, '..', '..', '..', '..', 'popover', 'popover.module.css'),
      '.popup',
    );

    expect(kitPopup.get('width')).toBe('18rem');
    expect(rule('.popup.popup').get('width')).toBe('auto');
    // In both directions: a long list scrolls inside the popup rather than running off the screen.
    expect(rule('.popup.popup').get('max-inline-size')).toBe('var(--available-width)');
    expect(rule('.popup.popup').get('max-block-size')).toBe('var(--available-height)');
  });

  it('gives the width floor way to the room, so a narrow screen does not push the switches out', () => {
    expect(flat(rule('.tableConfiguration').get('min-inline-size'))).toBe(
      'min(var(--data-grid-table-configuration-min-inline-size, 304px), calc(var(--available-width, 100vw) - var(--space-6)))',
    );
  });

  it('lets the list shrink and scroll in the room the popup has, without a scrollbar across', () => {
    // The panel is a column, and a column's children only shrink below their content when told to.
    expect(rule('.tableConfiguration').get('display')).toBe('flex');
    expect(rule('.tableConfiguration').get('flex-direction')).toBe('column');
    expect(rule('.tableConfiguration').get('min-block-size')).toBe('0');
    expect(rule('.content').get('min-block-size')).toBe('0');
    expect(rule('.content').get('flex')).toBe('1 1 auto');
    // The kit's separator bleeds past the list's edges; clipped, it is not a horizontal scroll.
    expect(rule('.content').get('overflow')).toBe('hidden auto');
  });

  it('opts the panel back into shrinking, which the kit popover turns off for its direct children', () => {
    // popover.module.css's `.popup > *` keeps children at their size so the panel scrolls
    // content with no inner scroller. This panel has one (see `.content`), so it must shrink to
    // the popup's room: the header stays and the list scrolls. Doubled over that rule so it wins
    // whichever stylesheet loads last.
    expect(rule('.tableConfiguration.tableConfiguration').get('flex-shrink')).toBe('1');
  });

  it('reads both sizes from a hook an ancestor can set, never declares them on the panel itself', () => {
    // A hook declared on the element that reads it cannot be overridden from above.
    const panel = rule('.tableConfiguration');
    const content = rule('.content');

    expect(panel.get('min-inline-size')).toContain('var(--data-grid-table-configuration-min-inline-size, 304px)');
    expect(content.get('max-block-size')).toBe(
      'var(--data-grid-table-configuration-content-max-block-size, 500px)',
    );
    expect([...panel.keys(), ...content.keys()].filter((name) => name.startsWith('--'))).toEqual([]);
  });

  describe('the pin button', () => {
    const opacity = '--_data-grid-table-configuration-pin-button-opacity';

    it('is hidden at rest, and shown on hover, on keyboard focus and while the column is pinned', () => {
      expect(rule('.configurationItem').get(opacity)).toBe('0');
      expect(rule('.configurationItem:hover').get(opacity)).toBe('1');
      expect(rule('.configurationItem:has(:focus-visible)').get(opacity)).toBe('1');
      // Where `:has` is not supported, the fallback is the whole row holding focus.
      expect(rule('.configurationItem:focus-within').get(opacity)).toBe('1');
      expect(rule('.pinButtonVisible').get(opacity)).toBe('1');
    });

    it('reads that state, and falls back to hidden', () => {
      expect(rule('.pinButton').get('opacity')).toBe(`var(${opacity}, 0)`);
    });
  });

  describe('a highlighted row', () => {
    it('takes the kit\'s menu highlight, the accent fill with its own text colour', () => {
      const hover = rule('.configurationItem:hover');

      expect(hover.get('background-color')).toBe('var(--accent)');
      expect(hover.get('color')).toBe('var(--accent-foreground)');
    });

    it('highlights the row that holds the keyboard-focused control like a hovered row', () => {
      // The keyboard path highlights the row through the control it holds, not through the row's
      // own focus, so the fill and the text colour are the hover pair verbatim.
      expect(rule('.configurationItem:has(:focus-visible)').get('background-color')).toBe(
        'var(--accent)',
      );
      expect(rule('.configurationItem:has(:focus-visible)').get('color')).toBe(
        'var(--accent-foreground)',
      );
    });

    it('keeps a switch that is on visible, which in the light theme is the accent fill itself', () => {
      // The ring is in the row's text colour, the one that reads on the fill in both themes.
      expect(
        rule(".configurationItem:is(:hover, :focus, :has(:focus-visible)) [role='switch'][data-checked]").get(
          'box-shadow',
        ),
      ).toBe('0 0 0 var(--border-width) var(--accent-foreground)');
      // An off switch already contrasts with the fill, so it gets no ring.
      expect(() => rule(".configurationItem:is(:hover, :focus, :has(:focus-visible)) [role='switch']")).toThrow();
    });

    it('paints a pressed pin as the row\'s pair inverted, with no box-shadow ring', () => {
      // The pressed Toggle paints the --primary pair (toggle.module.css), and in the light theme
      // --primary equals the row's --accent fill, so on the highlight pressed and unpressed pins
      // would differ by nothing; the pressed pin paints the row's pair inverted instead: fill in
      // the row's text colour, glyph in the fill colour. The Toggle declares no box-shadow of its
      // own, and its focus outline sits 2px outside the box, so nothing draws a ring around the
      // pressed pin on the highlight: the inverted pair already reads against the highlight.
      const pressed = rule('.configurationItem:is(:hover, :focus, :has(:focus-visible)) .pin[data-pressed]');
      expect(pressed.get('background-color')).toBe('var(--accent-foreground)');
      expect(pressed.get('color')).toBe('var(--accent)');
      expect(pressed.get('box-shadow')).toBeUndefined();
      // No rule drawing a pressed pin's paint carries a ring either: the ring is the unpressed
      // hovered pin's boundary (below), not the pressed state's. The guard resolves which rules
      // would apply to a pressed, hovered pin rather than matching selector substrings, so a
      // ring written as `.pin:hover`, `.pin:hover[data-pressed]` or in any other arm order is
      // caught all the same. jsdom cannot switch a real :hover on, so the hover pseudo-class is
      // read as the always-true `[data-hover]` attribute, which every element of the fixture
      // carries.
      const fixture = document.createElement('div');
      fixture.className = 'configurationItem';
      fixture.setAttribute('data-hover', '');
      fixture.innerHTML = '<button class="pin" data-pressed data-hover></button>';
      document.body.appendChild(fixture);
      onTestFinished(() => fixture.remove());
      const pressedPin = fixture.querySelector('.pin') as Element;
      // `:hover` and `:focus` read as the always-true `[data-hover]`
      // attribute, so a rule keyed on the row's hover or the pin's own hover
      // both reach the fixture. `:focus-visible` is read as an active arm
      // too: a rule keyed on the pin's own keyboard focus must not ring a
      // pressed pin, and the fixture's pin carries the attribute the same
      // way. `:has(:focus-visible)` reads as the attribute
      // too, and before the comma split: it is an active arm of the row
      // condition like the bare pseudo-classes, and its `:focus-visible`
      // argument sits a paren level deeper than the split reads, so a
      // fragment cut out of `:is(:hover, :focus, :has(:focus-visible))`
      // would neither parse nor match. The negative lookahead still leaves
      // `:focus-within` alone, which a `[data-hover]` substitution would turn
      // into the invalid `[data-hover]-within` and silently drop from the
      // check. The
      // attribute is appended into every functional pseudo-class's argument
      // list (`:is` and `:where`, not just the first one), and each list is
      // also tried as a whole replaced by the attribute, so both arm orders
      // reach the fixture -- a list whose earlier arms do not match still
      // reaches it through its hover arm. The comma split reads commas that
      // separate selectors, not the ones inside one level of parentheses; a
      // selector nesting a comma deeper than that (a `:is` inside an `:is`)
      // would split wrong, and this stylesheet declares none.
      const asHovered = (selector: string): string[] =>
        selector
          .replace(/:has\(:focus-visible\)/g, '[data-hover]')
          .split(/,(?![^(]*\))/)
          .flatMap((member) => {
            const plain = member
              .trim()
              .replace(/:(?:hover|focus-visible|focus)(?![\w-])/g, '[data-hover]');
            if (!/:(?:is|where)\(/.test(plain)) {
              return [plain];
            }
            return [
              plain.replace(/:(is|where)\(([^()]*)\)/g, (_all: string, fn: string, inner: string) => `:${fn}(${inner}, [data-hover])`),
              plain.replace(/:(?:is|where)\([^()]*\)/g, '[data-hover]'),
            ];
          });
      // A part that fails to parse is collected, not swallowed: a rewritten
      // selector that lands here would drop a ring rule out of the check
      // without a word, so the guard asserts the list stays empty.
      const unparseable: string[] = [];
      const ringedArms = extractRules(readFileSync(css, 'utf-8'))
        .filter((candidate) => candidate.body.includes('box-shadow'))
        .filter((candidate) =>
          asHovered(candidate.selector).some((part) => {
            try {
              return pressedPin.matches(part);
            } catch {
              unparseable.push(part);
              return false;
            }
          }),
        );
      expect(unparseable).toEqual([]);
      expect(ringedArms.map((arm) => arm.selector)).toEqual([]);
    });

    it('rings a hovered unpressed pin in the row\'s text colour, the way the checked switch is ringed', () => {
      // The kit hover fill is within 1.49:1 of the highlight in the dark theme, so the boundary
      // is the same ring the checked switch of the row wears. A pressed pin takes no ring: it
      // keeps its inverted pair under the pointer, the kit Toggle's own pressed-on-hover stance.
      expect(
        rule(
          '.configurationItem:is(:hover, :focus, :has(:focus-visible)) .pin:not([data-pressed]):is(:hover, :focus-visible)',
        ).get('box-shadow'),
      ).toBe('0 0 0 var(--border-width) var(--accent-foreground)');
      // And the pressed rule stays hover-independent: no arm keys on the
      // pressed pin's own hover (the row's hover alone decides its paint).
      // The check reads the exact spelling `.pin[data-pressed]:hover` -- the
      // way the stylesheet writes a pin's own hover elsewhere. A ring on
      // that state is caught in any arm order by the matches-based guard
      // above; this one catches a pressed-hover rule that paints without a
      // box-shadow, which that guard does not look at.
      const pressedHoverArms = extractRules(readFileSync(css, 'utf-8')).filter(
        (candidate) => candidate.selector.includes('.pin[data-pressed]:hover'),
      );
      expect(pressedHoverArms).toEqual([]);
    });

    it('draws a focused control\'s ring in the row\'s text colour on a highlighted row', () => {
      // A focus ring in --ring or --primary-ring sits about 1:1 against the highlight in the light
      // theme, and the 2px gap between a control and its ring is the highlight too, so on a
      // highlighted row the ring takes the row's text colour, the pair of the fill. Forced colours
      // keep the kit's own Highlight ring.
      const selector =
        ".configurationItem:is(:hover, :focus, :has(:focus-visible)) :is([role='switch'], .pin):focus-visible";
      // The override is keyed to the forced-colours media query, so it is read out of that block,
      // not beside the rules that always apply.
      const { base, blocks } = splitConditionalBlocks(readFileSync(css, 'utf-8'));
      expect(extractRules(base).some((candidate) => candidate.selector === selector)).toBe(false);
      const forced = blocks.filter((block) => block.prelude === '@media (forced-colors: none)');
      expect(forced).toHaveLength(1);
      const arm = extractRules(forced[0].inner).find((candidate) => candidate.selector === selector);
      expect(arm && declarationMap(arm.body).get('outline-color')).toBe('var(--accent-foreground)');
    });

    it('keeps the pin icon readable: the row\'s text colour, unless the button has its own fill', () => {
      expect(
        rule(
          '.configurationItem:is(:hover, :focus, :has(:focus-visible)) .pin:not(:hover):not([data-pressed])',
        ).get('color'),
      ).toBe('inherit');
    });
  });
});
