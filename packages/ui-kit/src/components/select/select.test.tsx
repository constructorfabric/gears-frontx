import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declarationMap, extractRules } from '../../__test-utils__/css-rules';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';
import styles from './select.module.css';

afterEach(cleanup);

// Parsed once from the raw CSS source (not the hashed `styles` import, which
// has no values left in it) so both the padding-ownership test below and the
// scroll-arrow describe block can read declared property values directly.
const cssPath = join(dirname(fileURLToPath(import.meta.url)), 'select.module.css');
const cssRules = extractRules(readFileSync(cssPath, 'utf8'));

function declaredValue(leadingClass: string, prop: string): string | undefined {
  const rule = cssRules.find((candidate) => candidate.selector.split(',')[0]?.trim() === leadingClass);
  return rule ? declarationMap(rule.body).get(prop) : undefined;
}

const ITEMS = [
  { value: 'eu', label: 'Europe' },
  { value: 'us', label: 'Americas' },
];

function renderSelect(rootProps: Parameters<typeof Select>[0] = {}) {
  return render(
    <Select items={ITEMS} {...rootProps}>
      <SelectTrigger aria-label="Region">
        <SelectValue placeholder="Pick a region" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value="eu">Europe</SelectItem>
          <SelectItem value="us">Americas</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>,
  );
}

describe('Select', () => {
  it('renders a closed trigger with the placeholder and kit classes', () => {
    renderSelect();
    const trigger = screen.getByRole('combobox', { name: 'Region' });
    expect(trigger.className).toContain(styles.trigger);
    expect(trigger.className).toContain(styles.sizeDefault);
    // The negative half of the variant axis: `.variantFilter` overrides
    // `.sizeDefault`'s height by source order, so a regression that applied
    // the class unconditionally would silently shrink every default trigger
    // from 40px to 36px while the positive test below kept passing.
    expect(trigger.className).not.toContain(styles.variantFilter);
    expect(trigger.textContent).toContain('Pick a region');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows options when open and marks items with kit classes', () => {
    renderSelect({ defaultOpen: true });
    expect(screen.getByRole('listbox')).toBeTruthy();
    const option = screen.getByRole('option', { name: 'Europe' });
    expect(option.className).toContain(styles.item);
  });

  it('selects an option and reports through onValueChange', () => {
    const onValueChange = vi.fn();
    renderSelect({ defaultOpen: true, onValueChange });
    const option = screen.getByRole('option', { name: 'Europe' });
    // Base UI commits a mouse selection only when the click started on the
    // item (guards against a stray pointerup landing on an item that wasn't
    // clicked), so the pointerdown must precede the click.
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]?.[0]).toBe('eu');
  });

  it('renders the selected value in the trigger', () => {
    renderSelect({ defaultValue: 'us' });
    expect(screen.getByRole('combobox', { name: 'Region' }).textContent).toContain('Americas');
  });

  it('portals the popup into a provided container', () => {
    const container = document.createElement('div');
    container.id = 'themed-section';
    document.body.appendChild(container);
    render(
      <Select items={ITEMS} defaultOpen>
        <SelectTrigger aria-label="Region">
          <SelectValue placeholder="Pick" />
        </SelectTrigger>
        <SelectContent container={container}>
          <SelectGroup>
            <SelectItem value="eu">Europe</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>,
    );
    const listbox = screen.getByRole('listbox');
    expect(container.contains(listbox)).toBe(true);
    container.remove();
  });

  it('applies the sm trigger size', () => {
    render(
      <Select>
        <SelectTrigger aria-label="Compact" size="sm">
          <SelectValue placeholder="Pick" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="a">A</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>,
    );
    expect(screen.getByRole('combobox', { name: 'Compact' }).className).toContain(styles.sizeSm);
  });

  it('applies the filter trigger variant', () => {
    render(
      <Select>
        <SelectTrigger aria-label="Status filter" variant="filter">
          <SelectValue placeholder="Filter" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="a">A</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Status filter' });
    expect(trigger.className).toContain(styles.variantFilter);
    // The prop is a styling axis, not a DOM attribute.
    expect(trigger.hasAttribute('variant')).toBe(false);
  });

  it('pads the list directly, so items placed without a SelectGroup are still inset', () => {
    render(
      <Select items={ITEMS} defaultOpen>
        <SelectTrigger aria-label="Region">
          <SelectValue placeholder="Pick a region" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="eu">Europe</SelectItem>
          <SelectItem value="us">Americas</SelectItem>
        </SelectContent>
      </Select>,
    );
    const listbox = screen.getByRole('listbox');
    expect(listbox.className).toContain(styles.list);
    // The class assertion above would still pass if `.list` lost its
    // padding — `styles.list` is just a name. Pin the actual behaviour this
    // test is named for: the list owns the dropdown's inset, and .group
    // carries none of it, so a groupless list stays padded either way.
    expect(declaredValue('.list', 'padding'), '.list should own the dropdown padding').toBe(
      'var(--space-1)',
    );
    expect(
      declaredValue('.group', 'padding'),
      '.group should not duplicate the padding .list already owns',
    ).toBeUndefined();
  });

  // The drawn behaviour is the overlay one: the selected item positions
  // over the trigger, which Base UI reports by resolving the side to
  // 'none' rather than to a real edge. jsdom computes no layout, so that
  // resolved side is the one placement outcome the library genuinely
  // computes here, and it is what tells the two modes apart.
  it('positions the selected item over the trigger by default', () => {
    renderSelect({ defaultOpen: true });
    const popup = screen.getByRole('listbox').closest(`.${styles.popup}`);
    expect(popup).not.toBeNull();
    expect(popup?.getAttribute('data-side')).toBe('none');
  });

  it('opens on the requested side once a caller turns the overlay mode off', () => {
    render(
      <Select defaultOpen defaultValue="apple">
        <SelectTrigger aria-label="Fruit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectItem value="apple">Apple</SelectItem>
          <SelectItem value="banana">Banana</SelectItem>
        </SelectContent>
      </Select>,
    );
    const popup = screen.getByRole('listbox').closest(`.${styles.popup}`);
    expect(popup?.getAttribute('data-side')).toBe('bottom');
  });
});

/*
 * jsdom computes no layout, so the scroll-arrow behavior itself (does the
 * list actually scroll and clear the selected item, do the arrows mount at
 * the right edges) can only be verified in a real browser, not here.
 * `.list` and `.scrollArrow` both read a single
 * `--select-scroll-arrow-height` declared once on `.popup` (see
 * select.module.css), so there is no second copy to drift. What IS worth
 * guarding statically, because nothing about it involves layout, is the
 * box-sizing below.
 */
describe('Select scroll-arrow height', () => {
  // Without this, the height above is a content-box size and .scrollArrow's
  // own padding would add on top of it, rendering the arrow taller than the
  // scroll padding .list reserves for it.
  it('keeps .scrollArrow border-box so its height absorbs its own padding', () => {
    expect(declaredValue('.scrollArrow', 'box-sizing')).toBe('border-box');
  });
});

/*
 * The drawn trigger and option geometry. Two of the insets have no step on
 * the spacing scale and are carried as reasoned exceptions in
 * tokens.test.ts's metric guard, so only these cases keep them from
 * drifting off the drawn box.
 */
describe('Select drawn geometry', () => {
  it('insets the trigger by the drawn 10 on the label edge and 8 elsewhere', () => {
    expect(declaredValue('.trigger', 'padding-block')).toBe('var(--space-2)');
    expect(declaredValue('.trigger', 'padding-inline')).toBe('10px var(--space-2)');
  });

  it('puts the two trigger heights on their control steps, with the corner to match', () => {
    // Default at lg (40) lines up with Input and NativeSelect default in a
    // form row; sm takes the next step down (32), NativeSelect sm's pairing.
    expect(declaredValue('.sizeDefault', 'height')).toBe('var(--control-height-lg)');
    expect(declaredValue('.sizeSm', 'height')).toBe('var(--control-height-sm)');
    expect(declaredValue('.trigger', 'border-radius')).toBe('var(--radius-lg)');
    expect(declaredValue('.sizeSm', 'border-radius')).toBe('var(--radius-md)');
  });

  it('keeps the filter variant on the md step and the trigger\'s corner, after both size rules so it wins for either size', () => {
    expect(declaredValue('.variantFilter', 'height')).toBe('var(--control-height-md)');
    const indexOf = (leadingClass: string) =>
      cssRules.findIndex((candidate) => candidate.selector.split(',')[0]?.trim() === leadingClass);
    const filter = indexOf('.variantFilter');
    // The variant ignores the size axis by source order: equal specificity,
    // later rules, so the filter height holds whether size is default or sm.
    expect(filter).toBeGreaterThan(indexOf('.sizeDefault'));
    expect(filter).toBeGreaterThan(indexOf('.sizeSm'));
    // Whatever a size sets, the variant sets too, so no size reaches it: the
    // sm corner step included, which the chip overrides with the trigger's.
    for (const size of ['.sizeDefault', '.sizeSm']) {
      for (const prop of declarationMap(cssRules.find((rule) => rule.selector === size)?.body ?? '').keys()) {
        expect(declaredValue('.variantFilter', prop), `${size} sets ${prop}`).toBeDefined();
      }
    }
    expect(declaredValue('.variantFilter', 'border-radius')).toBe(declaredValue('.trigger', 'border-radius'));
  });

  it('gives the option row the drawn insets and corner', () => {
    expect(declaredValue('.item', 'padding')).toBe(
      'var(--space-1) var(--space-8) var(--space-1) 6px',
    );
    expect(declaredValue('.item', 'border-radius')).toBe('var(--radius-md)');
  });

  it('keeps the popup at the drawn corner and minimum width', () => {
    expect(declaredValue('.popup', 'border-radius')).toBe('var(--radius-lg)');
    // 9rem is the drawn 144 exactly; recorded rather than re-expressed.
    expect(declaredValue('.popup', 'min-width')).toBe('9rem');
  });
});
