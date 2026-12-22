import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declarationMap, declaredIn, extractRules, splitConditionalBlocks } from '../../__test-utils__/css-rules';
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
  type AttachmentGroupProps,
} from './attachment';
import styles from './attachment.module.css';

afterEach(cleanup);

describe('Attachment', () => {
  it('renders a div with the base class and defaults to done/default/horizontal', () => {
    render(<Attachment data-testid="attachment" />);
    const attachment = screen.getByTestId('attachment');
    expect(attachment.tagName).toBe('DIV');
    expect(attachment.className).toContain(styles.attachment);
    expect(attachment.className).toContain(styles.sizeDefault);
    expect(attachment.className).toContain(styles.orientationHorizontal);
    expect(attachment.getAttribute('data-state')).toBe('done');
    expect(attachment.getAttribute('data-size')).toBe('default');
    expect(attachment.getAttribute('data-orientation')).toBe('horizontal');
  });

  it.each(['idle', 'uploading', 'processing', 'error', 'done'] as const)(
    'reflects state="%s" as a data attribute',
    (state) => {
      render(<Attachment data-testid="attachment" state={state} />);
      expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe(state);
    },
  );

  it.each([
    ['default', styles.sizeDefault],
    ['sm', styles.sizeSm],
    ['xs', styles.sizeXs],
  ] as const)('applies the %s size class', (size, sizeClass) => {
    render(<Attachment data-testid="attachment" size={size} />);
    expect(screen.getByTestId('attachment').className).toContain(sizeClass);
  });

  it.each([
    ['horizontal', styles.orientationHorizontal],
    ['vertical', styles.orientationVertical],
  ] as const)('applies the %s orientation class', (orientation, orientationClass) => {
    render(<Attachment data-testid="attachment" orientation={orientation} />);
    expect(screen.getByTestId('attachment').className).toContain(orientationClass);
  });

  it('merges a consumer className without dropping the kit class', () => {
    render(<Attachment data-testid="attachment" className="consumer" />);
    const attachment = screen.getByTestId('attachment');
    expect(attachment.className).toContain(styles.attachment);
    expect(attachment.className).toContain('consumer');
  });
});

describe('AttachmentTitle shimmer', () => {
  it.each(['uploading', 'processing'] as const)(
    'adds the global shimmer class while state is %s, read from ancestor context',
    (state) => {
      render(
        <Attachment state={state}>
          <AttachmentContent>
            <AttachmentTitle data-testid="title">report.pdf</AttachmentTitle>
          </AttachmentContent>
        </Attachment>,
      );
      expect(screen.getByTestId('title').className).toContain('shimmer');
    },
  );

  it.each(['idle', 'error', 'done'] as const)('does not shimmer while state is %s', (state) => {
    render(
      <Attachment state={state}>
        <AttachmentContent>
          <AttachmentTitle data-testid="title">report.pdf</AttachmentTitle>
        </AttachmentContent>
      </Attachment>,
    );
    expect(screen.getByTestId('title').className).not.toContain('shimmer');
  });

  it('requires no state prop on AttachmentTitle itself, matching upstream', () => {
    render(
      <Attachment state="uploading">
        <AttachmentTitle data-testid="title">report.pdf</AttachmentTitle>
      </Attachment>,
    );
    // No `state` prop was passed to AttachmentTitle — it still shimmers via context.
    expect(screen.getByTestId('title').className).toContain('shimmer');
  });
});

describe('Attachment parts', () => {
  it('renders AttachmentMedia, AttachmentContent, AttachmentDescription, AttachmentActions with their own classes', () => {
    render(
      <Attachment>
        <AttachmentMedia data-testid="media" />
        <AttachmentContent data-testid="content">
          <AttachmentTitle>report.pdf</AttachmentTitle>
          <AttachmentDescription data-testid="description">PDF · 2.4 MB</AttachmentDescription>
        </AttachmentContent>
        <AttachmentActions data-testid="actions">
          <AttachmentAction aria-label="Remove">×</AttachmentAction>
        </AttachmentActions>
      </Attachment>,
    );
    expect(screen.getByTestId('media').className).toContain(styles.attachmentMedia);
    expect(screen.getByTestId('media').getAttribute('data-variant')).toBe('icon');
    expect(screen.getByTestId('content').className).toContain(styles.attachmentContent);
    expect(screen.getByTestId('description').className).toContain(styles.attachmentDescription);
    expect(screen.getByTestId('actions').className).toContain(styles.attachmentActions);
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });

  it('treats an explicit null variant on AttachmentMedia as the icon default, in class and attribute alike', () => {
    render(
      <Attachment>
        <AttachmentMedia data-testid="media" variant={null} />
      </Attachment>,
    );
    const media = screen.getByTestId('media');
    expect(media.className).toContain(styles.variantIcon);
    expect(media.getAttribute('data-variant')).toBe('icon');
  });

  it('renders AttachmentTrigger as a button by default and supports the render prop', () => {
    render(
      <Attachment>
        <AttachmentTrigger aria-label="Open report.pdf" data-testid="trigger" />
      </Attachment>,
    );
    const trigger = screen.getByTestId('trigger');
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.getAttribute('type')).toBe('button');
    expect(trigger.className).toContain(styles.attachmentTrigger);
  });

  it('renders AttachmentTrigger via render as a link', () => {
    render(
      <Attachment>
        <AttachmentTrigger render={<a href="/files/report.pdf" />} aria-label="Open report.pdf" />
      </Attachment>,
    );
    const link = screen.getByRole('link', { name: 'Open report.pdf' });
    expect(link.className).toContain(styles.attachmentTrigger);
  });

  /*
   * The usage doc must show the icon arriving through the `icon` slot, the
   * form that actually squares the button - the children form the doc used
   * to show renders a wide, unsquared button.
   */
  describe('AttachmentAction usage doc', () => {
    const doc = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'attachment.md'),
      'utf8',
    );

    it('shows every AttachmentAction with its glyph in the icon slot and no children', () => {
      /*
       * Brace expressions are collapsed first, so the `/>` of a glyph inside
       * `icon={<XIcon />}` is not read as the end of the action's own tag.
       */
      const collapseBraces = (source: string): string => {
        const next = source.replace(/\{[^{}]*\}/g, '_');
        return next === source ? source : collapseBraces(next);
      };
      const uses = doc
        .split('```')
        .filter((_, index) => index % 2 === 1)
        .flatMap((fence) => collapseBraces(fence).match(/<AttachmentAction\b[^>]*>/g) ?? []);
      expect(uses.length).toBeGreaterThan(0);
      for (const use of uses) {
        expect(use, 'the glyph belongs in the icon slot').toMatch(/\bicon=_/);
        expect(use, 'an example passes content as children').toMatch(/\/>$/);
      }
    });
  });

  describe('AttachmentTrigger button reset', () => {
    const rule = declaredIn(import.meta.url, 'attachment.module.css');
    const declared = (prop: string) => rule('.attachmentTrigger', prop);

    it('erases the paint a bare button carries by default', () => {
      expect(declared('appearance')).toBe('none');
      expect(declared('background-color')).toBe('transparent');
      expect(declared('border')).toBe('0');
      expect(declared('padding')).toBe('0');
      expect(declared('font')).toBe('inherit');
      expect(declared('color')).toBe('inherit');
    });

    it('keeps the pointer cursor the kit buttons draw and the focus handoff to the card', () => {
      expect(declared('cursor')).toBe('pointer');
      // `outline: none` stays: the card's
      // :has(> .attachmentTrigger:focus-visible) ring (see .attachment in
      // the module) is the trigger's keyboard focus indicator, exactly as
      // attachment.contract.yaml's focus-shows-on-the-card invariant
      // states it.
      expect(declared('outline')).toBe('none');
      expect(rule('.attachmentTrigger:disabled', 'cursor')).toBe('default');
    });
  });

  /*
   * The trigger's keyboard focus indicator. WCAG 1.4.11 asks 3:1 against the
   * page: the full `--ring` reaches that, a 50% mix of it does not. It keys
   * on the trigger's :focus-visible, so a mouse press draws nothing, and it
   * has a forced-colors form, which flattens the author colour. The ring is
   * drawn inside the card's bounds, because the group clips what lies
   * outside its cards, and on the card's own ::after overlay as an inset
   * outline, so a media-only card's picture, which paints into the band,
   * cannot cover it while a card with content keeps the outline rendering
   * the card's own box gives the band. jsdom applies no stylesheet, so the
   * module source is read, as for the reset above.
   */
  describe('AttachmentTrigger keyboard focus indicator', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'attachment.module.css'), 'utf8');
    const rules = extractRules(css);
    const forTriggerFocusVisible = rules.filter((rule) =>
      rule.selector.includes('.attachmentTrigger:focus-visible'),
    );

    it('draws the full ring colour for the trigger\'s keyboard focus', () => {
      const ring = forTriggerFocusVisible.flatMap((rule) =>
        [...declarationMap(rule.body)].filter(
          ([prop, value]) =>
            (prop.startsWith('outline') || prop === 'box-shadow') &&
            value.includes('var(--ring)') &&
            !value.includes('color-mix'),
        ),
      );
      expect(ring.length, 'a rule keyed on .attachmentTrigger:focus-visible draws var(--ring)').toBeGreaterThan(0);
    });

    it('has a forced-colors form drawn in Highlight, and only under forced colors', () => {
      // extractRules flattens @media, so the source is split first: the
      // unconditional rules keep the author ring, the forced-colors block
      // alone pins Highlight. The overlay's own selector is matched exactly
      // (the ::after compound), so dropping the pseudo-element from the
      // Highlight rule - which would strand the mode's indicator on the
      // card, where no outline is drawn - fails here.
      const { base, blocks } = splitConditionalBlocks(css);
      const keyed = (rule: { selector: string }) => rule.selector.includes('.attachmentTrigger:focus-visible');
      const unconditional = extractRules(base).filter(keyed);
      expect(unconditional.length).toBeGreaterThan(0);
      expect(
        unconditional.filter((rule) => rule.body.includes('Highlight')).map((rule) => rule.selector),
        'no unconditional rule keyed on .attachmentTrigger:focus-visible uses Highlight',
      ).toEqual([]);
      const forced = blocks
        .filter((block) => /^@media\s*\(forced-colors:\s*active\)$/.test(block.prelude))
        .flatMap((block) => extractRules(block.inner))
        .filter(keyed);
      expect(
        forced.map((rule) => rule.selector),
        'the forced-colors Highlight pin names the overlay the ring is drawn on',
      ).toContain('.attachment:has(> .attachmentTrigger:focus-visible)::after');
      const highlightDeclarations = forced.map((rule) => {
        const declarations = declarationMap(rule.body);
        return declarations.get('outline-color') ?? declarations.get('outline');
      });
      expect(
        highlightDeclarations.some((value) => value?.includes('Highlight')),
        'the forced-colors block pins the card ring to Highlight',
      ).toBe(true);
    });

    it('draws the ring as an inset outline on the card overlay, on the border box', () => {
      // The ring band is the 2px inside the border edge. It is drawn on the
      // card's own ::after as an outline at the negative focus offset: the
      // overlay's box is the card's border box and its radius is the
      // card's, so the outline lands exactly where the card's own outline
      // puts it, corners included, and the overlay paints above the media,
      // so a media-only card's picture cannot cover the inner row of the
      // band.
      const cardRing = rules.find(
        (rule) => rule.selector === '.attachment:has(> .attachmentTrigger:focus-visible)::after',
      );
      expect(cardRing, 'the card draws the ring for the direct-child trigger focus').toBeDefined();
      const declarations = declarationMap(cardRing?.body ?? '');
      // The overlay box only exists because the rule generates it: without
      // `content`, no ::after box is ever painted and no ring is drawn.
      expect(declarations.get('content')).toBe("''");
      expect(declarations.get('outline')).toBe('var(--border-width-focus) solid var(--ring)');
      expect(declarations.get('outline-offset')).toBe('calc(-1 * var(--border-width-focus))');
      expect(declarations.get('position')).toBe('absolute');
      expect(declarations.get('inset')).toBe('calc(-1 * var(--border-width))');
      expect(declarations.get('border-radius')).toBe('inherit');
      // Nothing new intercepts the pointer: the ring overlay is not a
      // target.
      expect(declarations.get('pointer-events')).toBe('none');
    });

    it('declares no padding-inline and no margin-inline on the group', () => {
      // The ring is drawn inside the card, so the group needs no room for it;
      // inline padding or margin moves the cards and the snap positions
      // against the content edge.
      const groupRules = rules.filter((rule) => rule.selector === '.attachmentGroup');
      const declared = groupRules.flatMap((rule) => [...declarationMap(rule.body).keys()]);
      expect(declared).toContain('padding-block');
      expect(declared).not.toContain('padding-inline');
      expect(declared).not.toContain('margin-inline');
    });

    it('drops the group edge mask for the row\'s focus and for a descendant\'s keyboard focus', () => {
      // The mask fades the group's inline edges, and an edge card lies
      // under that fade, so the mask is dropped while anything inside has
      // keyboard focus even though the card ring is inset inside the card.
      const unmaskRule = rules.find(
        (rule) =>
          rule.selector
            .split(',')
            .map((part) => part.trim())
            .includes('.attachmentGroup:has(:focus-visible)') && rule.body.includes('mask-image: none'),
      );
      expect(
        unmaskRule?.selector.split(',').map((part) => part.trim()),
        'the edge mask is dropped for the row\'s own focus and for a descendant\'s keyboard focus',
      ).toEqual(['.attachmentGroup:focus-visible', '.attachmentGroup:has(:focus-visible)']);
    });
  });

  /*
   * The tint rule is one selector list shared by the link and the button
   * selector, and `declaredIn` matches a selector only exactly, so the
   * list is split and matched part by part here.
   */
  describe('Whole-card hover tint', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'attachment.module.css'),
      'utf8',
    );
    const hoverDeclares = (selector: string): string | undefined => {
      const rule = extractRules(css).find((candidate) =>
        candidate
          .selector.split(',')
          .map((part) => part.trim())
          .includes(selector),
      );
      return rule ? declarationMap(rule.body).get('background-color') : undefined;
    };

    it('tints the card only through a link or an enabled button as a direct child', () => {
      const tint = 'color-mix(in oklab, var(--muted) 50%, transparent)';
      expect(hoverDeclares('.attachment:has(> a):hover')).toBe(tint);
      expect(hoverDeclares('.attachment:has(> button:not(:disabled)):hover')).toBe(tint);
      // The unguarded button selector must be gone: a disabled
      // `AttachmentTrigger` is a direct-child button that cannot activate
      // the card, so it must not turn the tint on.
      expect(hoverDeclares('.attachment:has(> button):hover')).toBeUndefined();
    });
  });

  /*
   * The backing band behind a focused action over media. jsdom applies no
   * stylesheet, so the module source is read, as for the trigger ring
   * above.
   */
  describe('AttachmentAction focus band over media', () => {
    const rule = declaredIn(import.meta.url, 'attachment.module.css');

    it('backs the focused action with the page surface in a vertical card', () => {
      // The band is the ring's own offset gap (Button draws its ring as an
      // outline offset 2px, button.module.css), so the ring reads against
      // --background instead of the picture.
      expect(
        rule('.attachment.orientationVertical .attachmentAction:focus-visible', 'box-shadow'),
      ).toBe('0 0 0 2px var(--background)');
    });

    it('backs no action outside the vertical orientation, where the ring reads against the card', () => {
      const css = readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), 'attachment.module.css'),
        'utf8',
      );
      const keyed = extractRules(css)
        .filter((candidate) => candidate.selector.includes('.attachmentAction:focus-visible'))
        .map((candidate) => candidate.selector);
      expect(keyed).toEqual(['.attachment.orientationVertical .attachmentAction:focus-visible']);
    });
  });

  describe('Vertical card actions placement', () => {
    const rule = declaredIn(import.meta.url, 'attachment.module.css');

    it('places the actions of a vertical card on its inline end', () => {
      expect(
        rule('.attachment.orientationVertical .attachmentActions', 'inset-inline-end'),
      ).toBe('var(--space-3)');
      expect(rule('.attachment.orientationVertical .attachmentActions', 'right')).toBeUndefined();
    });
  });
});

describe('AttachmentGroup', () => {
  it('applies the global scroll-fade-x and no-scrollbar utility classes alongside its own layout class', () => {
    render(
      <AttachmentGroup data-testid="group">
        <Attachment />
      </AttachmentGroup>,
    );
    const group = screen.getByTestId('group');
    expect(group.className).toContain(styles.attachmentGroup);
    expect(group.className).toContain('scroll-fade-x');
    expect(group.className).toContain('no-scrollbar');
  });
});

describe('AttachmentGroup keyboard reachability', () => {
  // jsdom lays nothing out, so the row's overflow is stubbed through the two
  // widths the component compares.
  let widths = { scroll: 0, client: 0 };
  const resizeCallbacks: ResizeObserverCallback[] = [];

  beforeEach(() => {
    widths = { scroll: 0, client: 0 };
    resizeCallbacks.length = 0;
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => widths.scroll);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => widths.client);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resizeCallbacks.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function renderGroup(props: Partial<AttachmentGroupProps> = {}) {
    return render(
      <AttachmentGroup data-testid="group" {...props}>
        <Attachment />
        <Attachment />
      </AttachmentGroup>,
    );
  }

  it('is a tab stop while its content overflows', () => {
    widths = { scroll: 600, client: 300 };
    renderGroup();
    expect(screen.getByTestId('group').getAttribute('tabindex')).toBe('0');
  });

  it('gains and drops the tab stop as a resize changes the overflow', () => {
    widths = { scroll: 300, client: 300 };
    renderGroup();
    const group = screen.getByTestId('group');
    expect(group.hasAttribute('tabindex')).toBe(false);

    widths = { scroll: 600, client: 300 };
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(group.getAttribute('tabindex')).toBe('0');

    widths = { scroll: 300, client: 300 };
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(group.hasAttribute('tabindex')).toBe(false);
  });

  it.each([
    ['with ResizeObserver', true],
    ['without ResizeObserver', false],
  ])('re-measures when attachments are added to the row (%s)', async (_name, hasResizeObserver) => {
    if (!hasResizeObserver) vi.stubGlobal('ResizeObserver', undefined);
    widths = { scroll: 300, client: 300 };
    const { rerender } = render(
      <AttachmentGroup data-testid="group">
        <Attachment />
      </AttachmentGroup>,
    );
    const group = screen.getByTestId('group');
    expect(group.hasAttribute('tabindex')).toBe(false);

    widths = { scroll: 900, client: 300 };
    rerender(
      <AttachmentGroup data-testid="group">
        <Attachment />
        <Attachment />
        <Attachment />
      </AttachmentGroup>,
    );
    await waitFor(() => expect(group.getAttribute('tabindex')).toBe('0'));
  });

  it('keeps the tab stop while focused after the row stops overflowing, and drops it on blur', () => {
    widths = { scroll: 600, client: 300 };
    renderGroup();
    const group = screen.getByTestId('group');
    act(() => group.focus());
    expect(document.activeElement).toBe(group);

    widths = { scroll: 300, client: 300 };
    act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    expect(group.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(group);

    act(() => group.blur());
    expect(group.hasAttribute('tabindex')).toBe(false);
  });

  it('keeps a tabIndex the caller passes, overflowing or not', () => {
    widths = { scroll: 600, client: 300 };
    const { unmount } = renderGroup({ tabIndex: -1 });
    expect(screen.getByTestId('group').getAttribute('tabindex')).toBe('-1');
    unmount();

    widths = { scroll: 300, client: 300 };
    renderGroup({ tabIndex: 0 });
    expect(screen.getByTestId('group').getAttribute('tabindex')).toBe('0');
  });

  it('names the row as a group with label, and has no role without it', () => {
    const { unmount } = renderGroup({ label: 'Attached files' });
    expect(screen.getByRole('group', { name: 'Attached files' })).toBe(screen.getByTestId('group'));
    unmount();

    renderGroup();
    const group = screen.getByTestId('group');
    expect(group.hasAttribute('role')).toBe(false);
    expect(group.hasAttribute('aria-label')).toBe(false);
  });

  it('hands the caller ref the group element', () => {
    const ref = createRef<HTMLDivElement>();
    renderGroup({ ref });
    expect(ref.current).toBe(screen.getByTestId('group'));
  });
});

/*
 * The keyboard focus scroll (see scrollFocusedCardToSnapPosition in
 * attachment.tsx). jsdom lays nothing out, so the boxes the computation
 * reads are stubbed to a 560 px row of ten 186 px cards one 12 px gap
 * apart with a 4 px scroll padding, the geometry the browser run measures.
 * jsdom matches :focus-visible for every focus(), pointer or keyboard, so
 * the pointer case stubs the very check the production code reads; that
 * stub is what makes the "no scroll on pointer focus" assertion possible
 * at all in this suite. The global setup ships a matches:false
 * window.matchMedia stub; the reduced-motion test replaces it the way
 * sidebar.test.tsx does. jsdom has no Element.scrollTo, so the tests
 * capture the scroll options the handler passes by assigning the method.
 */
describe('AttachmentGroup keyboard focus snapping', () => {
  const CARD = 186;
  const PITCH = 198; // one card plus the group gap
  const ROW = { left: 32, right: 592, scroll: 1968, client: 560 };

  const rect = (left: number, right: number): DOMRect =>
    ({
      x: left,
      y: 0,
      width: right - left,
      height: 98,
      top: 0,
      right,
      bottom: 98,
      left,
      toJSON: () => {},
    }) as DOMRect;

  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => ROW.scroll);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => ROW.client);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  function renderRow(count: number): HTMLElement {
    render(
      <AttachmentGroup data-testid="group" label="Files">
        {Array.from({ length: count }, (_unused, index) => (
          <Attachment key={index}>
            <AttachmentContent>
              <AttachmentTitle>file-{index}.pdf</AttachmentTitle>
            </AttachmentContent>
            <AttachmentTrigger aria-label={`Open file ${index}`} data-testid={`trigger-${index}`} />
          </Attachment>
        ))}
      </AttachmentGroup>,
    );
    return screen.getByTestId('group');
  }

  const stubReducedMotion = (reduce: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: reduce && query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };

  /*
   * Stubs the row's and the cards' boxes for one direction and captures the
   * scrollTo calls the component makes. Card boxes mirror the measured
   * ones: in LTR card i starts at 32 + i * 198 at scrollLeft 0; in RTL
   * card i ends at 1408 - i * 198. A row that has already scrolled shifts
   * every box and the row's own scrollLeft by the start position, since
   * getBoundingClientRect reads the laid-out boxes. A `scale` option lays
   * the same boxes out under a transformed ancestor: every rectangle is
   * what the ancestor paints, scaled about the row's own start edge, while
   * the row's client size and the scroll paddings stay layout pixels.
   */
  function stubRow(
    group: HTMLElement,
    direction: 'ltr' | 'rtl',
    options: {
      startScrollLeft?: number;
      paddingStart?: string;
      paddingEnd?: string;
      scale?: number;
      borders?: number;
      scrollbar?: number;
      borderBox?: number;
    } = {},
  ): ScrollToOptions[] {
    const {
      startScrollLeft = 0,
      paddingStart = '4px',
      paddingEnd = '4px',
      scale = 1,
      borders = 0,
      scrollbar = 0,
      borderBox = ROW.client,
    } = options;
    const scaled = (x: number) => ROW.left + (x - ROW.left) * scale;
    // The row's rectangle is its visual border box: `borderBox` layout
    // pixels, painted at the ancestor's scale about the row's own start edge.
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(
      rect(scaled(ROW.left), scaled(ROW.left + borderBox)),
    );
    Array.from(group.children).forEach((card, index) => {
      const left = direction === 'rtl' ? ROW.right - index * PITCH - CARD : ROW.left + index * PITCH;
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(
        rect(scaled(left - startScrollLeft), scaled(left + CARD - startScrollLeft)),
      );
    });
    vi.spyOn(group, 'scrollLeft', 'get').mockReturnValue(startScrollLeft);
    // The boxes the scale factor and the snapport read: the layout width is
    // the border box (`offsetWidth`), the client box loses the borders and
    // a classic vertical scrollbar, and the client's start edge is the
    // border.
    Object.defineProperty(group, 'offsetWidth', {
      value: borderBox,
      configurable: true,
    });
    Object.defineProperty(group, 'clientWidth', {
      value: borderBox - borders * 2 - scrollbar,
      configurable: true,
    });
    Object.defineProperty(group, 'clientLeft', { value: borders, configurable: true });
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      () =>
        ({
          direction,
          scrollPaddingInlineStart: paddingStart,
          scrollPaddingInlineEnd: paddingEnd,
          borderLeftWidth: `${borders}px`,
          borderRightWidth: `${borders}px`,
        }) as unknown as CSSStyleDeclaration,
    );
    const calls: ScrollToOptions[] = [];
    group.scrollTo = ((options: ScrollToOptions) => {
      calls.push(options);
    }) as unknown as typeof group.scrollTo;
    return calls;
  }

  const nextFrame = () =>
    act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });

  it('scrolls a keyboard-focused card onto its own snap position', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    act(() => screen.getByTestId('trigger-2').focus());
    // Card 3 sits at 428; its snap position puts its start edge on the
    // scrollport start (32) plus the 4 px scroll padding. Behavior `auto`
    // follows the group's own computed scroll-behavior, which the group
    // declares none of.
    await waitFor(() => expect(calls).toEqual([{ left: 392, top: 0, behavior: 'auto' }]));
  });

  it('does not scroll for a pointer-initiated focus', async () => {
    // jsdom matches :focus-visible for every focus, pointer or keyboard, so
    // the pointer case is testable here only by stubbing the very check the
    // production code reads (`target.matches(':focus-visible')`) to false:
    // what this proves is "no scroll when that check fails", not that a
    // real pointer focus is distinguished from a keyboard one. Whether a
    // browser's own :focus-visible decides the pointer case is a browser
    // measurement, not a jsdom one.
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    const trigger = screen.getByTestId('trigger-2');
    vi.spyOn(trigger, 'matches').mockReturnValue(false);
    act(() => trigger.focus());
    expect(document.activeElement).toBe(trigger);
    await nextFrame();
    expect(calls).toEqual([]);
  });

  it('does not scroll while the focused card is already whole inside the snapport', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    // Card 2's box [230, 416] lies inside the scrollport reduced by the
    // 4 px scroll padding ([36, 588]), so taking it to its snap position
    // (194) would drag card 1 out of view for no visibility gain.
    act(() => screen.getByTestId('trigger-1').focus());
    await nextFrame();
    expect(calls).toEqual([]);
  });

  it('counts an action focused inside a card as focus in that card', async () => {
    render(
      <AttachmentGroup data-testid="group" label="Files">
        <Attachment>
          <AttachmentContent>
            <AttachmentTitle>file-0.pdf</AttachmentTitle>
          </AttachmentContent>
          <AttachmentTrigger aria-label="Open file 0" />
        </Attachment>
        <Attachment>
          <AttachmentContent>
            <AttachmentTitle>file-1.pdf</AttachmentTitle>
          </AttachmentContent>
          <AttachmentTrigger aria-label="Open file 1" />
        </Attachment>
        <Attachment>
          <AttachmentContent>
            <AttachmentTitle>file-2.pdf</AttachmentTitle>
          </AttachmentContent>
          <AttachmentActions>
            <AttachmentAction aria-label="Remove file 2" data-testid="action-2">
              x
            </AttachmentAction>
          </AttachmentActions>
          <AttachmentTrigger aria-label="Open file 2" />
        </Attachment>
      </AttachmentGroup>,
    );
    const calls = stubRow(screen.getByTestId('group'), 'ltr');
    act(() => screen.getByTestId('action-2').focus());
    // Card 3 sits partly outside the scrollport ([428, 614] against the
    // snapport [36, 588]) and its action is the focus target.
    await waitFor(() => expect(calls).toEqual([{ left: 392, top: 0, behavior: 'auto' }]));
  });

  it('keeps the last card whole inside the row when its snap position lies past the end', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    act(() => screen.getByTestId('trigger-9').focus());
    // Card 10's own position (1778) is past the reachable range (the 1408
    // scrollable overflow), so the row stops at its end and the card stays
    // whole inside it.
    await waitFor(() => expect(calls).toEqual([{ left: 1408, top: 0, behavior: 'auto' }]));
  });

  it('keeps the last card whole inside a right-to-left row when its snap position lies past the end', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'rtl');
    act(() => screen.getByTestId('trigger-9').focus());
    // Mirrored: card 10's inline start (its right edge, -1190) puts its own
    // snap position at -1778, past the reachable range (-1408), so the row
    // stops at its end (-1408) instead of overshooting it, and the card
    // stays whole inside it.
    await waitFor(() => expect(calls).toEqual([{ left: -1408, top: 0, behavior: 'auto' }]));
  });

  it('scrolls a keyboard-focused card onto its own snap position from an already scrolled row', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr', { startScrollLeft: 198 });
    // Card 5 sits at 824 - 198 = 626 after the row's own 198 px scroll, past
    // the snapport end (592 - 4), so the row scrolls it back: its distance
    // to the snapport start (32 + 4) is 590, and the destination adds that
    // distance to the row's own scroll position (198 + 590 = 788), not the
    // card's absolute position. At scrollLeft 0 the same card sits at 824,
    // its distance is 788, and the destination is 0 + 788 = 788: the row's
    // scroll and the card's live box move together, so the destination rides
    // on the distance from where the row is.
    act(() => screen.getByTestId('trigger-4').focus());
    await waitFor(() => expect(calls).toEqual([{ left: 788, top: 0, behavior: 'auto' }]));
  });

  it('puts the snapport sides where the scroll padding sides put them', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr', { paddingStart: '4px', paddingEnd: '12px' });
    // The card ends at 586, past the snapport end the 12 px inline-end
    // padding draws (592 - 12 = 580) but whole inside the scrollport the
    // padding-less check would read (592): only the padded bound moves the
    // row, so this test answers for the inline-end padding on its own.
    vi.spyOn(screen.getByTestId('trigger-0').closest(`.${styles.attachment}`) as HTMLElement, 'getBoundingClientRect')
      .mockReturnValue(rect(230, 586));
    act(() => screen.getByTestId('trigger-0').focus());
    // The destination keys on the inline-start padding alone: the card's
    // start (230) goes onto the scrollport start (32) plus the 4 px
    // inline-start padding.
    await waitFor(() => expect(calls).toEqual([{ left: 194, top: 0, behavior: 'auto' }]));
  });

  it('puts the snapport sides where the scroll padding sides put them in a right-to-left row', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'rtl', { paddingStart: '4px', paddingEnd: '12px' });
    // Mirrored: the inline start is the right side and the inline end the
    // left, so the snapport runs from 32 + 12 = 44 to 592 - 4 = 588. The card
    // starts at 38, past the snapport's left side the 12 px inline-end
    // padding draws but inside the 4 px a padding on the wrong side would
    // draw (36), so only the padding read on its own side moves the row.
    vi.spyOn(screen.getByTestId('trigger-0').closest(`.${styles.attachment}`) as HTMLElement, 'getBoundingClientRect')
      .mockReturnValue(rect(38, 394));
    act(() => screen.getByTestId('trigger-0').focus());
    // The card's inline start (its right edge, 394) goes onto the snapport's
    // inline start (588): 394 - 588 = -194.
    await waitFor(() => expect(calls).toEqual([{ left: -194, top: 0, behavior: 'auto' }]));
  });

  it('reads the whole-card check and the delta in layout pixels under a scaled ancestor', async () => {
    // A `scale(.5)` on an ancestor halves what the row's and the cards'
    // rectangles report while the row's client size and the scroll paddings
    // stay layout pixels: card 3 paints at [230, 323], which against the
    // row's own layout bounds (the unscaled [32, 592]) appears whole inside,
    // and only the layout-pixel read puts it outside -- in layout pixels the
    // card sits at [428, 614], past the snapport end, so the row scrolls it
    // to its snap position (428 - 4). The check and the delta both read
    // layout pixels, which is what the scroll offset they drive counts.
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr', { scale: 0.5 });
    act(() => screen.getByTestId('trigger-2').focus());
    await waitFor(() => expect(calls).toEqual([{ left: 392, top: 0, behavior: 'auto' }]));
  });

  it('reads a classic vertical scrollbar as no scale on a bordered row', async () => {
    // The scale factor is the ratio of the row's visual border box to the
    // width its layout reports (`offsetWidth`), so the scrollbar the client
    // box loses is not read as scale: a 600 px border box with 2 px borders
    // and a 16 px scrollbar is an unscaled row, and a card whose layout box
    // ends at 588 -- past the snapport end the borders, the scrollbar and the
    // scroll padding draw (2 + 580 - 4 = 578) -- is taken to its snap
    // position. Off the layout width, the 600/584 ratio the client size plus
    // the borders yields would shrink the card's box to 572.29 and leave the
    // clipped card unscrolled.
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr', { borders: 2, scrollbar: 16, borderBox: 600 });
    vi.spyOn(
      screen.getByTestId('trigger-0').closest(`.${styles.attachment}`) as HTMLElement,
      'getBoundingClientRect',
    ).mockReturnValue(rect(434, 620));
    act(() => screen.getByTestId('trigger-0').focus());
    // The card's layout start (434 - 32 = 402) goes onto the scrollport
    // start (the 2 px border) plus the 4 px scroll padding.
    await waitFor(() => expect(calls).toEqual([{ left: 396, top: 0, behavior: 'auto' }]));
  });

  it('scrolls nothing when the row\'s painted width reads zero', async () => {
    // A row whose painted width reads zero (nothing rendered, or a
    // `scaleX(0)` ancestor, which keeps the layout scrollport) has no scale
    // to convert the cards' rectangles with, so the row scrolls nothing.
    // Card 3's box [428, 614] ends past the snapport end, so a readable row
    // would scroll it.
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(rect(ROW.left, ROW.left));
    act(() => screen.getByTestId('trigger-2').focus());
    await nextFrame();
    expect(calls).toEqual([]);
  });

  it('scrolls nothing when the row\'s layout width reads zero', async () => {
    // As unavailable: `offsetWidth` 0 leaves no layout width to divide the
    // painted one by. Card 3's box [428, 614] would otherwise be scrolled.
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    Object.defineProperty(group, 'offsetWidth', { value: 0, configurable: true });
    act(() => screen.getByTestId('trigger-2').focus());
    await nextFrame();
    expect(calls).toEqual([]);
  });

  it('leaves a card whole inside the row in place under an ancestor scale above 1', async () => {
    // A `scale(2)` doubles what the rectangles report: card 2 paints at
    // [428, 800] against the row's painted [32, 1152]. Divided by the scale
    // its layout box is [198, 384] from the row's start, whole inside the
    // snapport [4, 556], so the row does not move, as the browser's own focus
    // scroll leaves it.
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr', { scale: 2 });
    act(() => screen.getByTestId('trigger-1').focus());
    await nextFrame();
    expect(calls).toEqual([]);
  });

  it('mirrors the destination in a right-to-left row without assuming a scrollLeft sign', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'rtl');
    act(() => screen.getByTestId('trigger-2').focus());
    // Card 3's inline start (its right edge, 196) goes onto the scrollport
    // inline start minus the 4 px scroll padding (588).
    await waitFor(() => expect(calls).toEqual([{ left: -392, top: 0, behavior: 'auto' }]));
  });

  it('does not scroll when the row itself is the focus target', async () => {
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    act(() => group.focus());
    expect(document.activeElement).toBe(group);
    await nextFrame();
    expect(calls).toEqual([]);
  });

  it('scrolls instantly under prefers-reduced-motion: reduce', async () => {
    stubReducedMotion(true);
    const group = renderRow(10);
    const calls = stubRow(group, 'ltr');
    act(() => screen.getByTestId('trigger-2').focus());
    await waitFor(() => expect(calls).toEqual([{ left: 392, top: 0, behavior: 'instant' }]));
  });

  /*
   * Cards with a trailing action each, for the rows below. `placeAt` stubs a
   * box as offsets from the row's start edge (ROW.left).
   */
  function renderActionCards(count: number) {
    render(
      <AttachmentGroup data-testid="group" label="Files">
        {Array.from({ length: count }, (_unused, index) => (
          <Attachment key={index}>
            <AttachmentContent>
              <AttachmentTitle>file-{index}.pdf</AttachmentTitle>
            </AttachmentContent>
            <AttachmentActions>
              <AttachmentAction aria-label={`Remove file ${index}`} data-testid={`action-${index}`}>
                x
              </AttachmentAction>
            </AttachmentActions>
            <AttachmentTrigger aria-label={`Open file ${index}`} data-testid={`trigger-${index}`} />
          </Attachment>
        ))}
      </AttachmentGroup>,
    );
    const group = screen.getByTestId('group');
    return {
      group,
      cards: Array.from(group.children) as HTMLElement[],
      action: (index: number) => screen.getByTestId(`action-${index}`),
      trigger: (index: number) => screen.getByTestId(`trigger-${index}`),
    };
  }

  const placeAt = (element: Element, [start, end]: readonly [number, number]) =>
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect(ROW.left + start, ROW.left + end));

  /*
   * A 150 px row, narrower than a horizontal card's 10rem minimum, holding
   * two 160 px cards 12 px apart: the snapport is [4, 146], 142 px, the
   * content is 332 px wide and the row scrolls at most 182 px. At scroll
   * position s the second card's box is [172 - s, 332 - s] in LTR and, at
   * s from 0 down to -182, [-182 - s, -22 - s] in RTL. Its action ends 8 px
   * before the card's inline end.
   */
  function stubNarrowRow(direction: 'ltr' | 'rtl', scrollLeft: number) {
    const { group, cards, action, trigger } = renderActionCards(2);
    const calls = stubRow(group, direction, { borderBox: 150, startScrollLeft: scrollLeft });
    Object.defineProperty(group, 'scrollWidth', { value: 332, configurable: true });
    const second: readonly [number, number] =
      direction === 'ltr' ? [172 - scrollLeft, 332 - scrollLeft] : [-182 - scrollLeft, -22 - scrollLeft];
    placeAt(cards[1], second);
    return { calls, card: second, action: action(1), trigger: trigger(1) };
  }

  it.each([
    // At 182, the scroll limit, the card is [-10, 150] and its action
    // [118, 142] lies inside the snapport; aligning the card's start would
    // move the row to 168 and push the action to [132, 156].
    ['ltr', 182, [118, 142]],
    // Mirrored at -182: the card is [0, 160], the action at its inline end
    // [8, 32].
    ['rtl', -182, [8, 32]],
  ] as const)(
    'in a %s row narrower than the card, a focused action already inside the snapport keeps the row still',
    async (direction, scrollLeft, actionBox) => {
      const { calls, action } = stubNarrowRow(direction, scrollLeft);
      placeAt(action, actionBox);
      act(() => action.focus());
      await nextFrame();
      expect(calls).toEqual([]);
    },
  );

  it.each([
    // At 176 the card is [-4, 156] and its action [124, 148] overflows the
    // snapport end (146) by 2: the row moves to 178, where aligning the
    // card's start would move it to 168 and leave the action at [132, 156].
    ['ltr', 176, [124, 148], 178],
    // Mirrored at -176: the card is [-6, 154] and its action [2, 26]
    // overflows the snapport start (4) by 2: the row moves to -178, where
    // aligning the card's inline start would move it to -168.
    ['rtl', -176, [2, 26], -178],
  ] as const)(
    'in a %s row narrower than the card, a focused action partly outside the snapport scrolls by the least distance that brings it inside',
    async (direction, scrollLeft, actionBox, left) => {
      const { calls, action } = stubNarrowRow(direction, scrollLeft);
      placeAt(action, actionBox);
      act(() => action.focus());
      await waitFor(() => expect(calls).toEqual([{ left, top: 0, behavior: 'auto' }]));
    },
  );

  it.each([
    // A 96 px card before a 160 px card, 12 px apart, in the 150 px row: at
    // 0 the second card is [108, 268] and its action [130, 162] overflows
    // the snapport end (146) by 16. At 16 the card would not cover the
    // snapport, which is no snap position, so the row moves to 104, the
    // least distance at which the card covers the snapport: the card is then
    // [4, 164] and the action [26, 58], whole inside.
    ['ltr', [0, 96], [108, 268], [130, 162], 104],
    // Mirrored: the second card [-118, 42], its action [-12, 20].
    ['rtl', [54, 150], [-118, 42], [-12, 20], -104],
  ] as const)(
    'in a %s row narrower than the card, the focused action comes inside while the card still covers the snapport',
    async (direction, firstBox, secondBox, actionBox, left) => {
      const { group, cards, action } = renderActionCards(2);
      const calls = stubRow(group, direction, { borderBox: 150 });
      Object.defineProperty(group, 'scrollWidth', { value: 268, configurable: true });
      placeAt(cards[0], firstBox);
      placeAt(cards[1], secondBox);
      placeAt(action(1), actionBox);
      act(() => action(1).focus());
      await waitFor(() => expect(calls).toEqual([{ left, top: 0, behavior: 'auto' }]));
    },
  );

  it.each([
    // At 176 the card is [-4, 156]; the trigger, inside the card's 1 px
    // border, is [-3, 155]. The card's outer start goes onto the snapport
    // start (4): the row moves to 168.
    ['ltr', 176, [-3, 155], 168],
    // Mirrored at -176: the card is [-6, 154] and the trigger [-5, 153]; the
    // card's outer right edge goes onto the snapport end (146): -168.
    ['rtl', -176, [-5, 153], -168],
  ] as const)(
    "in a %s row narrower than the card, the whole-card trigger puts the card's outer inline start on the snapport's",
    async (direction, scrollLeft, triggerBox, left) => {
      const { calls, trigger } = stubNarrowRow(direction, scrollLeft);
      placeAt(trigger, triggerBox);
      act(() => trigger.focus());
      await waitFor(() => expect(calls).toEqual([{ left, top: 0, behavior: 'auto' }]));
    },
  );

  it.each([
    // A 168.375 px row lays out as a 168 px client box, so the snapport
    // reads [4, 164], 160 px, while the 160.375 px card fits the row's own
    // 160.375 px snapport. Two such cards 12 px apart scroll at most 165
    // px. At 162.375 the second card starts 10 px in (9.978 layout px under
    // the 168.375 / 168 scale): it is a fitting card partly outside, so its
    // start goes onto the snapport start, about 5.978 px on, even with its
    // action inside the snapport.
    ['ltr', 162.375, [10, 170.375], [130, 154], 168.353],
    ['rtl', -162.375, [-2, 158.375], [6, 30], -168.353],
  ] as const)(
    'in a %s row of fractional width, a card that fits the snapport goes to its snap position',
    async (direction, scrollLeft, cardBox, actionBox, left) => {
      const { group, cards, action } = renderActionCards(2);
      const calls = stubRow(group, direction, { borderBox: 168, startScrollLeft: scrollLeft });
      vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(rect(ROW.left, ROW.left + 168.375));
      Object.defineProperty(group, 'scrollWidth', { value: 333, configurable: true });
      placeAt(cards[1], cardBox);
      placeAt(action(1), actionBox);
      act(() => action(1).focus());
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0].left).toBeCloseTo(left, 2);
    },
  );

  it.each([
    // A 168.4375 px scrollport inside a 0.125 px border on each side: the
    // border box is 168.6875 px, laid out as 169 px (offsetWidth), and the
    // client box as 168 px, so the snapport reads [4, 164], 160 px, and the
    // 168.6875 / 169 scale reads the 160.4375 px card as about 160.73 px,
    // while the card fits the row's own 160.4375 px snapport exactly. Two
    // such cards 12 px apart; at 162.4375 the second starts 10 px in (its
    // right edge 10 px from the row's right edge in RTL). It is a fitting
    // card partly outside, so its inline start goes onto the snapport's,
    // even with its action inside the snapport.
    ['ltr', 162.4375, [10, 170.4375], [130, 154], 168.456],
    ['rtl', -162.4375, [-1.75, 158.6875], [14.6875, 38.6875], -167.456],
  ] as const)(
    'in a %s row whose integer sizes round both ways, a card that fits the snapport goes to its snap position',
    async (direction, scrollLeft, cardBox, actionBox, left) => {
      const { group, cards, action } = renderActionCards(2);
      const calls = stubRow(group, direction, { borderBox: 169, scrollbar: 1, startScrollLeft: scrollLeft });
      vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(rect(ROW.left, ROW.left + 168.6875));
      Object.defineProperty(group, 'scrollWidth', { value: 333, configurable: true });
      placeAt(cards[1], cardBox);
      placeAt(action(1), actionBox);
      act(() => action(1).focus());
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0].left).toBeCloseTo(left, 2);
    },
  );

  it('in an ordinary row, a card partly outside goes to its snap position wherever its focused action sits', async () => {
    // Card 3 [396, 582] ends past the snapport end (556) and fits the 552 px
    // snapport, so its start goes onto the snapport start (4), even with the
    // focused action itself inside the snapport.
    const { group, action } = renderActionCards(10);
    const calls = stubRow(group, 'ltr');
    placeAt(action(2), [500, 524]);
    act(() => action(2).focus());
    await waitFor(() => expect(calls).toEqual([{ left: 392, top: 0, behavior: 'auto' }]));
  });

  /*
   * The 560 px row with a scroll padding of 10 % on each side: the snapport
   * is [56, 504], the same as with 56 px. Card 3, [396, 582] (mirrored,
   * [-22, 164]), goes onto the snapport's inline start. Read as 10 px, the
   * padding would put the snapport at [10, 550] and the row 46 px further.
   */
  it.each([
    ['10%', 'ltr', 340],
    ['56px', 'ltr', 340],
    ['10%', 'rtl', -340],
    ['56px', 'rtl', -340],
  ] as const)('reads a scroll padding of %s in a %s row as the same snapport', async (padding, direction, left) => {
    const { group, trigger } = renderActionCards(10);
    const calls = stubRow(group, direction, { paddingStart: padding, paddingEnd: padding });
    act(() => trigger(2).focus());
    await waitFor(() => expect(calls).toEqual([{ left, top: 0, behavior: 'auto' }]));
  });

  it('reads a computed scroll padding that is neither px nor a percentage as 0', async () => {
    // A calc() mixing a percentage with a length stays unresolved in the
    // computed style. Read as 0, the snapport is the whole scrollport, so
    // card 3's start (396) goes onto the row's start edge.
    const { group, trigger } = renderActionCards(10);
    const calls = stubRow(group, 'ltr', {
      paddingStart: 'calc(10% + 4px)',
      paddingEnd: 'calc(10% + 4px)',
    });
    act(() => trigger(2).focus());
    await waitFor(() => expect(calls).toEqual([{ left: 396, top: 0, behavior: 'auto' }]));
  });
});
