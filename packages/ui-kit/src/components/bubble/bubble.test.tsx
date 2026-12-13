import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { declaredIn } from '../../__test-utils__/css-rules';
import { Bubble, BubbleContent, BubbleGroup, BubbleReactions } from './bubble';
import styles from './bubble.module.css';

afterEach(cleanup);

describe('Bubble', () => {
  it('renders a div with the base class and defaults to the default variant and start alignment', () => {
    render(<Bubble data-testid="bubble">Hi</Bubble>);
    const bubble = screen.getByTestId('bubble');
    expect(bubble.tagName).toBe('DIV');
    expect(bubble.className).toContain(styles.bubble);
    expect(bubble.className).toContain(styles.variantDefault);
    expect(bubble.getAttribute('data-variant')).toBe('default');
    expect(bubble.getAttribute('data-align')).toBe('start');
  });

  it.each([
    ['default', styles.variantDefault],
    ['secondary', styles.variantSecondary],
    ['muted', styles.variantMuted],
    ['tinted', styles.variantTinted],
    ['outline', styles.variantOutline],
    ['ghost', styles.variantGhost],
    ['destructive', styles.variantDestructive],
  ] as const)('applies the %s variant class and data attribute', (variant, variantClass) => {
    render(
      <Bubble data-testid="bubble" variant={variant}>
        Hi
      </Bubble>,
    );
    const bubble = screen.getByTestId('bubble');
    expect(bubble.className).toContain(variantClass);
    expect(bubble.getAttribute('data-variant')).toBe(variant);
  });

  it('treats an explicit null variant as the default, in class and attribute alike', () => {
    render(
      <Bubble data-testid="bubble" variant={null}>
        Hi
      </Bubble>,
    );
    const bubble = screen.getByTestId('bubble');
    expect(bubble.className).toContain(styles.variantDefault);
    expect(bubble.getAttribute('data-variant')).toBe('default');
  });

  it('reflects align="end" as a data attribute', () => {
    render(
      <Bubble data-testid="bubble" align="end">
        Hi
      </Bubble>,
    );
    expect(screen.getByTestId('bubble').getAttribute('data-align')).toBe('end');
  });

  it('merges a consumer className without dropping the kit class', () => {
    render(
      <Bubble data-testid="bubble" className="consumer">
        Hi
      </Bubble>,
    );
    const bubble = screen.getByTestId('bubble');
    expect(bubble.className).toContain(styles.bubble);
    expect(bubble.className).toContain('consumer');
  });
});

describe('BubbleContent', () => {
  it('renders a div with the content class by default', () => {
    render(<BubbleContent data-testid="content">Hi</BubbleContent>);
    const content = screen.getByTestId('content');
    expect(content.tagName).toBe('DIV');
    expect(content.className).toContain(styles.bubbleContent);
  });

  it('renders as a different element via the render prop, keeping the kit class', () => {
    render(<BubbleContent render={<button type="button" onClick={() => {}} />}>Click here</BubbleContent>);
    const button = screen.getByRole('button', { name: 'Click here' });
    expect(button.className).toContain(styles.bubbleContent);
  });
});

describe('BubbleGroup', () => {
  it('renders a div with the group class', () => {
    render(
      <BubbleGroup data-testid="group">
        <Bubble>One</Bubble>
        <Bubble>Two</Bubble>
      </BubbleGroup>,
    );
    expect(screen.getByTestId('group').className).toContain(styles.bubbleGroup);
  });
});

describe('BubbleReactions', () => {
  it('defaults to side="bottom" and align="end"', () => {
    render(<BubbleReactions data-testid="reactions">👍</BubbleReactions>);
    const reactions = screen.getByTestId('reactions');
    expect(reactions.className).toContain(styles.bubbleReactions);
    expect(reactions.className).toContain(styles.sideBottom);
    expect(reactions.className).toContain(styles.alignEnd);
    expect(reactions.getAttribute('data-side')).toBe('bottom');
    expect(reactions.getAttribute('data-align')).toBe('end');
  });

  it.each([
    ['top', styles.sideTop],
    ['bottom', styles.sideBottom],
  ] as const)('applies the %s side class', (side, sideClass) => {
    render(
      <BubbleReactions data-testid="reactions" side={side}>
        👍
      </BubbleReactions>,
    );
    expect(screen.getByTestId('reactions').className).toContain(sideClass);
  });

  it.each([
    ['start', styles.alignStart],
    ['end', styles.alignEnd],
  ] as const)('applies the %s align class', (align, alignClass) => {
    render(
      <BubbleReactions data-testid="reactions" align={align}>
        👍
      </BubbleReactions>,
    );
    expect(screen.getByTestId('reactions').className).toContain(alignClass);
  });
});

/*
 * The fills that differ between the themes read the theme's recipe terms
 * (--dark-surface-weight: 0% light, 100% dark; --destructive-tint: 10%
 * light, 20% dark; both pinned per theme block in tokens.test.ts) instead
 * of a `[data-theme='dark']` rule, which a shadow root or a nested light
 * scope would not follow. Light: outline and ghost hover --muted, the
 * destructive tint 10% (hover 20%). Dark: outline hover --input at 30%,
 * ghost hover --muted at 50%, destructive 20% (hover 30%).
 */
describe('Bubble theme-dependent fills', () => {
  const declared = declaredIn(import.meta.url, 'bubble.module.css');
  const fill = (selector: string) => declared(selector, 'background-color')?.replace(/\s+/g, ' ');

  it('reads the theme terms in the hover and destructive recipes', () => {
    expect(fill('.bubble.variantOutline > .bubbleContent:is(button, a):hover')).toBe(
      'color-mix( in oklab, color-mix(in oklab, var(--input) var(--dark-surface-weight), var(--muted)) calc(100% - var(--dark-surface-weight) * 0.7), transparent )',
    );
    expect(fill('.bubble.variantGhost > .bubbleContent:is(button, a):hover')).toBe(
      'color-mix(in oklab, var(--muted) calc(100% - var(--dark-surface-weight) * 0.5), transparent)',
    );
    expect(fill('.bubble.variantDestructive > .bubbleContent')).toBe(
      'color-mix(in oklab, var(--destructive) var(--destructive-tint), transparent)',
    );
    expect(fill('.bubble.variantDestructive > .bubbleContent:is(button, a):hover')).toBe(
      'color-mix(in oklab, var(--destructive) calc(var(--destructive-tint) + 10%), transparent)',
    );
  });
});
