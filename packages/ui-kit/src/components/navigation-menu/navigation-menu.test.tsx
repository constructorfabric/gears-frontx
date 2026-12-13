import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { declarationMap, extractRules } from '../../__test-utils__/css-rules';

import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
} from './navigation-menu';
import styles from './navigation-menu.module.css';

afterEach(cleanup);

function renderMenu() {
  return render(
    <NavigationMenu>
      <NavigationMenuList>
        <NavigationMenuItem>
          <NavigationMenuTrigger>Products</NavigationMenuTrigger>
          <NavigationMenuContent>
            <NavigationMenuLink href="#product-a">Product A</NavigationMenuLink>
          </NavigationMenuContent>
        </NavigationMenuItem>
        <NavigationMenuItem>
          <NavigationMenuTrigger>Solutions</NavigationMenuTrigger>
          <NavigationMenuContent>
            <NavigationMenuLink href="#solution-a">Solution A</NavigationMenuLink>
          </NavigationMenuContent>
        </NavigationMenuItem>
        <NavigationMenuItem>
          <NavigationMenuLink href="#pricing">Pricing</NavigationMenuLink>
        </NavigationMenuItem>
      </NavigationMenuList>
    </NavigationMenu>,
  );
}

describe('NavigationMenu', () => {
  it('renders a list of triggers and a plain link, with no content mounted until opened', () => {
    renderMenu();
    expect(screen.getByRole('button', { name: 'Products' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Solutions' })).toBeTruthy();
    // A plain NavigationMenuLink beside the triggers never opens a popup —
    // it renders as a real <a>, not a button, and nothing gets portaled.
    const pricing = screen.getByRole('link', { name: 'Pricing' });
    expect(pricing.className).toContain(styles.link);
    expect(screen.queryByText('Product A')).toBeNull();
  });

  it('opens a trigger and portals its content into the shared viewport', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Products' }));
    const link = await waitFor(() => screen.getByRole('link', { name: 'Product A' }));
    expect(link.className).toContain(styles.link);
  });

  // The distinctive mechanic under test: ONE shared Viewport morphs between
  // items rather than each trigger owning its own independently-sized popup
  // (see navigation-menu.module.css's header comment) — switching triggers
  // must swap what's portaled into it, not stack both.
  it('swaps the viewport content when switching to a different trigger', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Products' }));
    await waitFor(() => screen.getByRole('link', { name: 'Product A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Solutions' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Product A' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Solution A' })).toBeTruthy();
  });

  it('marks the open trigger with data-popup-open', async () => {
    renderMenu();
    const trigger = screen.getByRole('button', { name: 'Products' });
    expect(trigger.getAttribute('data-popup-open')).toBeNull();
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger.getAttribute('data-popup-open')).not.toBeNull());
  });

  it('closes on Escape', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Products' }));
    await waitFor(() => screen.getByRole('link', { name: 'Product A' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Products' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Product A' })).toBeNull());
  });

  // Base UI's List wires its outside-press dismissal with
  // outsidePressEvent: 'intentional' (see NavigationMenuList.mjs) — unlike
  // DropdownMenu's default 'sloppy' behavior, 'intentional' ignores a bare
  // pointerdown/mousedown pair and only reacts to a real 'click' event.
  it('closes on an outside click', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Products' }));
    await waitFor(() => screen.getByRole('link', { name: 'Product A' }));
    fireEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Product A' })).toBeNull());
  });

  it('closes when a link inside the open content is clicked, given closeOnClick', async () => {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuTrigger>Products</NavigationMenuTrigger>
            <NavigationMenuContent>
              <NavigationMenuLink href="#product-a" closeOnClick>
                Product A
              </NavigationMenuLink>
            </NavigationMenuContent>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Products' }));
    const link = await waitFor(() => screen.getByRole('link', { name: 'Product A' }));
    fireEvent.click(link);
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Product A' })).toBeNull());
  });
});

/*
 * The drawn link steps. jsdom computes no layout, so the step, the inset
 * that lands it and the two paints are asserted on the declarations.
 */
describe('NavigationMenuLink size axis', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'navigation-menu.module.css'), 'utf8'),
  );

  // Selector lists keep their source whitespace, so they are matched with
  // it collapsed.
  function declared(selector: string, prop: string) {
    const rule = rules.find(
      (candidate) => candidate.selector.replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ').trim() === selector,
    );
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  }

  it('renders size="default" and an omitted size as the same class list', () => {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuLink href="#a">Omitted</NavigationMenuLink>
            <NavigationMenuLink href="#b" size="default">
              Explicit
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>,
    );
    expect(screen.getByText('Omitted').className).toBe(screen.getByText('Explicit').className);
  });

  it('moves only the step and the block inset between the two', () => {
    expect(declared('.link.sizeDefault', 'min-height')).toBe('var(--control-height-md)');
    expect(declared('.link.sizeDefault', 'padding-block')).toBe('var(--space-2)');
    expect(declared('.link.sizeCompact', 'min-height')).toBe('var(--control-height-xs)');
    expect(declared('.link.sizeCompact', 'padding-block')).toBe('var(--space-1)');
    // Shared by both steps, so they live on the base rule.
    expect(declared('.link', 'padding-inline')).toBe('var(--space-3)');
    expect(declared('.link', 'border-radius')).toBe('var(--radius-md)');
    expect(declared('.link', 'font-size')).toBe('var(--text-body-size)');
    // A floor needs border-box, or the inset would add on top of it.
    expect(declared('.link', 'box-sizing')).toBe('border-box');
  });

  it('separates the hover fill from the current-page one', () => {
    // Whatever the link's own state rules look like, a --muted fill arm
    // exists for the pointer and for focus (which links it scopes to is
    // asserted on rendered links below).
    const mutedStates = rules
      .filter((rule) => declarationMap(rule.body).get('background-color') === 'var(--muted)')
      .flatMap((rule) => rule.selector.split(',').map((part) => part.trim()))
      .filter((part) => part.startsWith('.link'))
      .map((part) => /:(hover|focus)$/.exec(part)?.[0]);
    expect(mutedStates).toEqual(expect.arrayContaining([':hover', ':focus']));
    expect(declared('.link[data-active]', 'background-color')).toBe('var(--secondary)');
    expect(declared('.link[data-active]', 'box-shadow')).toBe(
      'inset 0 0 0 var(--border-width) var(--border)',
    );
  });
});

/*
 * navigationMenuTriggerStyle() on a top-level link: the docs and the link
 * contract promise a link that looks identical to a trigger. The link also
 * carries `.link` and its size class, so which declaration wins is a cascade
 * question jsdom cannot answer (it applies no stylesheet). The module source
 * answers it for the rules made of classes alone (with one optional
 * attribute and one optional state pseudo-class): specificity is the count
 * of classes, attribute and pseudo-class, and a tie goes to the later rule,
 * as in the browser. A rule with anything else in its selector (`:where()`,
 * `:has()`) is skipped by the resolver; a test below matches the
 * link's own `:where()` state rules against rendered links (jsdom matches
 * `:where()` and `:not()`), so a skipped rule that reaches the recipe link
 * fails there. `padding` is read as the block and inline longhands it
 * sets.
 */
describe('navigationMenuTriggerStyle on a link', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'navigation-menu.module.css'), 'utf8'),
  );
  // The module object is a proxy with no keys of its own, so the reverse map
  // is built from the class names the source declares.
  const sourceName = new Map(
    [...new Set(rules.flatMap((rule) => rule.selector.match(/\.[A-Za-z]+/g) ?? []))].map((dotted) => {
      const name = dotted.slice(1);
      return [(styles as Record<string, string>)[name] ?? name, name] as const;
    }),
  );

  function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop !== 'padding') return [[prop, value]];
    const [block, inline = block] = value.split(/\s+(?![^(]*\))/);
    return [
      ['padding-block', block ?? value],
      ['padding-inline', inline],
    ];
  }

  function resolved(classes: string[], prop: string, state = '', attributes: string[] = []) {
    let best: { specificity: number; value: string } | undefined;
    for (const rule of rules) {
      for (const part of rule.selector.split(',').map((piece) => piece.trim())) {
        const match = /^((?:\.[A-Za-z]+)+)(?:\[([a-z-]+)\])?(:[a-z-]+)?$/.exec(part);
        if (!match?.[1] || (match[3] ?? '') !== '' && match[3] !== state) continue;
        if (match[2] && !attributes.includes(match[2])) continue;
        const needed = match[1].slice(1).split('.');
        if (!needed.every((name) => classes.includes(name))) continue;
        const specificity = needed.length + (match[2] ? 1 : 0) + (match[3] ? 1 : 0);
        for (const [declared, raw] of declarationMap(rule.body)) {
          for (const [name, value] of longhands(declared, raw)) {
            if (name === prop && (!best || specificity >= best.specificity)) best = { specificity, value };
          }
        }
      }
    }
    // An undeclared property computes to its initial value, so a rule that
    // states that value outright still compares equal.
    return best?.value ?? ({ 'flex-direction': 'row' } as Record<string, string>)[prop];
  }

  it('gives the link the trigger\'s label, inset, layout, hover fill, focus fill and focus offset', () => {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuTrigger>Products</NavigationMenuTrigger>
          </NavigationMenuItem>
          <NavigationMenuItem>
            <NavigationMenuLink className={navigationMenuTriggerStyle()} href="#pricing">
              Pricing
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>,
    );
    const classesOf = (element: Element) => [...element.classList].map((name) => sourceName.get(name) ?? name);
    const trigger = classesOf(screen.getByRole('button', { name: 'Products' }));
    const link = classesOf(screen.getByRole('link', { name: 'Pricing' }));
    const props = ['font-size', 'line-height', 'letter-spacing', 'padding-inline', 'padding-block', 'display', 'flex-direction', 'gap'];
    expect(Object.fromEntries(props.map((prop) => [prop, resolved(link, prop)]))).toEqual(
      Object.fromEntries(props.map((prop) => [prop, resolved(trigger, prop)])),
    );
    expect(resolved(link, 'background-color', ':hover')).toBe(resolved(trigger, 'background-color', ':hover'));
    // A trigger has no fill while it holds focus, so neither has the link.
    expect(resolved(link, 'background-color', ':focus')).toBe(resolved(trigger, 'background-color', ':focus'));
    expect(resolved(link, 'outline-offset', ':focus-visible')).toBe(resolved(trigger, 'outline-offset', ':focus-visible'));
  });

  it('keeps the link\'s own hover, focus and focus-visible rules off a recipe link and on a plain one', () => {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuLink href="#docs">Docs</NavigationMenuLink>
          </NavigationMenuItem>
          <NavigationMenuItem>
            <NavigationMenuLink className={navigationMenuTriggerStyle()} href="#pricing">
              Pricing
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>,
    );
    const plain = screen.getByRole('link', { name: 'Docs' });
    const recipe = screen.getByRole('link', { name: 'Pricing' });
    const live = (selector: string) =>
      selector.replace(/\.([A-Za-z]+)/g, (_, name: string) => `.${(styles as Record<string, string>)[name] ?? name}`);
    // Each state arm of the link's own scoped rules (a :where() or :not()
    // after .link), with the state cut off: jsdom matches no :hover or
    // :focus, but it matches what scopes the arm.
    const arms = rules
      .flatMap((rule) => rule.selector.split(',').map((part) => part.trim()))
      .filter((part) => /^\.link:(?:where|not)\(/.test(part))
      .map((part) => /^(.*)(:hover|:focus-visible|:focus)$/.exec(part))
      .filter((match): match is RegExpExecArray => match !== null);
    expect(arms.map((match) => match[2]).sort()).toEqual([':focus', ':focus-visible', ':hover']);
    for (const [part, scope] of arms) {
      expect(recipe.matches(live(scope ?? '')), part).toBe(false);
      expect(plain.matches(live(scope ?? '')), part).toBe(true);
    }
  });

  it('keeps the current-page fill of a recipe link under the pointer', () => {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuLink active className={navigationMenuTriggerStyle()} href="#pricing">
              Pricing
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>,
    );
    const element = screen.getByRole('link', { name: 'Pricing' });
    expect(element).toHaveAttribute('data-active');
    // A trigger has no current-page state; the recipe link keeps the link's.
    const link = [...element.classList].map((name) => sourceName.get(name) ?? name);
    expect(resolved(link, 'background-color', '', ['data-active'])).toBe('var(--secondary)');
    expect(resolved(link, 'background-color', ':hover', ['data-active'])).toBe('var(--secondary)');
    expect(resolved(link, 'background-color', ':focus', ['data-active'])).toBe('var(--secondary)');
  });
});

/*
 * A link's icon belongs on its label's line, before it: the doc and the link
 * contract give the link a 16 px icon at both steps and name the steps 36
 * and 28 px, which a link with an icon meets only if the icon does not take
 * a line of its own. A column on the base rule stacks every child, the icon
 * included, so a link whose first element child is an svg is laid out as a
 * two-column grid instead; the base .link keeps its column for the rest.
 * jsdom lays nothing out, but it matches selectors (`:has()` included), so
 * each layout rule's own selector, with the module's class names swapped
 * in, is matched against rendered links.
 */
describe('NavigationMenuLink with an icon', () => {
  const rules = extractRules(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'navigation-menu.module.css'), 'utf8'),
  );
  const live = (selector: string) =>
    selector.replace(/\.([A-Za-z]+)/g, (_, name: string) => `.${(styles as Record<string, string>)[name] ?? name}`);
  const ruleDeclaring = (prop: string, value: string) =>
    rules.find((rule) => rule.selector.includes('.link') && declarationMap(rule.body).get(prop) === value);
  const grid = ruleDeclaring('display', 'grid');
  const icon = ruleDeclaring('grid-column', '1');
  const others = ruleDeclaring('grid-column', '2');
  const matches = (element: Element | null | undefined, rule: typeof grid) =>
    Boolean(element && rule && element.matches(live(rule.selector)));

  function renderLinks() {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuLink href="#lead" data-testid="lead">
              <svg />
              <span>Guides</span>
            </NavigationMenuLink>
          </NavigationMenuItem>
          <NavigationMenuItem>
            <NavigationMenuLink href="#trail" data-testid="trail">
              <span>Guides</span>
              <svg />
            </NavigationMenuLink>
          </NavigationMenuItem>
          <NavigationMenuItem>
            <NavigationMenuLink href="#both" data-testid="both">
              <svg />
              <span>Guides</span>
              <svg />
            </NavigationMenuLink>
          </NavigationMenuItem>
          <NavigationMenuItem>
            <NavigationMenuLink href="#desc" data-testid="desc">
              <svg />
              <span>Release notes</span>
              <p>What changed</p>
            </NavigationMenuLink>
          </NavigationMenuItem>
          <NavigationMenuItem>
            <NavigationMenuLink className={navigationMenuTriggerStyle()} href="#recipe" data-testid="recipe">
              <svg />
              <span>Pricing</span>
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>,
    );
  }

  it('lays a link out as a two-column grid, centred on the block axis, with the leading svg in column 1 row 1', () => {
    const declarations = declarationMap(grid?.body ?? '');
    expect(declarations.get('grid-template-columns')).toBe('auto minmax(0, 1fr)');
    expect(declarations.get('column-gap')).toBe('var(--space-2)');
    // The base link centres its content when it is taller than it (a link
    // stretched by a taller sibling); the grid keeps that.
    expect(declarations.get('align-content')).toBe('center');
    const iconDeclarations = declarationMap(icon?.body ?? '');
    expect(iconDeclarations.get('grid-row')).toBe('1');
    // The icon sits on the label's first line: aligned to the row's start
    // and moved down by half the gap between the line and the icon.
    expect(iconDeclarations.get('align-self')).toBe('start');
    expect(iconDeclarations.get('margin-block-start')?.replace(/\s+/g, ' ')).toBe(
      'calc((var(--text-body-line-height) - var(--icon-size-sm)) / 2)',
    );

    renderLinks();
    const lead = screen.getByTestId('lead');
    expect(matches(lead, grid)).toBe(true);
    expect(matches(lead.querySelector('svg'), icon)).toBe(true);
    expect(matches(lead.querySelector('span'), others)).toBe(true);
    // Every other element child goes to column 2, so a description flows
    // into a second row under the label instead of under the icon.
    expect(matches(screen.getByTestId('desc').querySelector('p'), others)).toBe(true);
  });

  it('keys the grid on a leading svg only, so a trailing icon never shares column 1 with it', () => {
    renderLinks();
    // An icon after the label, with none before it: the base column.
    const trail = screen.getByTestId('trail');
    expect(matches(trail, grid)).toBe(false);
    expect(matches(trail.querySelector('svg'), icon)).toBe(false);

    // Both: the leading icon alone in column 1, the trailing one in column 2.
    const [leading, trailing] = screen.getByTestId('both').querySelectorAll('svg');
    expect(matches(leading, icon)).toBe(true);
    expect(matches(leading, others)).toBe(false);
    expect(matches(trailing, icon)).toBe(false);
    expect(matches(trailing, others)).toBe(true);
  });

  it('leaves a recipe (navigationMenuTriggerStyle) link with an icon on the trigger\'s row, its icon unmoved', () => {
    renderLinks();
    const recipe = screen.getByTestId('recipe');
    const svg = recipe.querySelector('svg');
    // No rule of the icon grid reaches the recipe link or its icon, so the
    // icon centres on the trigger's row as the trigger's own icon does.
    let checked = 0;
    for (const rule of rules.filter((candidate) => {
      const declared = declarationMap(candidate.body);
      return ['display', 'align-self', 'margin-block-start', 'grid-column', 'grid-row'].some((prop) => declared.has(prop));
    })) {
      if (!rule.selector.includes(':has(')) continue;
      expect(matches(recipe, rule), rule.selector).toBe(false);
      expect(matches(svg, rule), rule.selector).toBe(false);
      checked += 1;
    }
    expect(checked, 'the icon grid rules were found').toBeGreaterThan(0);
    const trigger = declarationMap(rules.find((rule) => rule.selector === '.link.trigger')?.body ?? '');
    expect(trigger.get('display')).toBe('inline-flex');
    expect(trigger.get('align-items')).toBe('center');
  });
});
