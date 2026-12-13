import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { contrastRatio } from './__test-utils__/contrast';
import { declarationMap, declarations, extractRules } from './__test-utils__/css-rules';

// Guards the theme seam: every CSS variable a component module consumes must
// be defined by theme.css (the single branding surface), except the vars the
// Base UI positioner provides at runtime.

const srcDir = dirname(fileURLToPath(import.meta.url));
const themeCss = readFileSync(join(srcDir, 'styles', 'theme.css'), 'utf8');

const BASE_UI_RUNTIME_VARS = new Set([
  '--anchor-width',
  '--anchor-height',
  '--available-width',
  '--available-height',
  '--transform-origin',
  // Written by Base UI's Toast primitive (index/offset/height/swipe state
  // per toast, frontmost height on the viewport) — the Toast equivalent of
  // the positioner vars above.
  '--toast-index',
  '--toast-offset-y',
  '--toast-height',
  '--toast-swipe-movement-x',
  '--toast-swipe-movement-y',
  '--toast-frontmost-height',
  // Written by Base UI's Collapsible primitive: the panel's measured
  // content height/width, kept in sync while mounted so CSS can animate
  // toward/from an intrinsic (not hand-authored) size — see
  // collapsible.module.css.
  '--collapsible-panel-height',
  '--collapsible-panel-width',
  // Written by Base UI's Accordion primitive: the same measured-height
  // mechanism as Collapsible's panel, one per accordion item — see
  // accordion.module.css.
  '--accordion-panel-height',
  // Written by Base UI's Popover/Menu-family positioner (shared by
  // NavigationMenu's single popup): the positioner's own box size and the
  // currently active item's popup size, kept in sync as NavigationMenu
  // morphs the shared popup/Viewport to each newly active item's measured
  // content — see navigation-menu.module.css.
  '--positioner-width',
  '--positioner-height',
  '--popup-width',
  '--popup-height',
  // Written by Base UI's Drawer primitive during a swipe gesture: progress/
  // strength/movement along the swipe axis, whether a nested drawer is
  // present, and (for snap points) the panel's own height/frontmost-height/
  // active-snap-point offset — see drawer.module.css.
  '--drawer-swipe-progress',
  '--drawer-swipe-strength',
  '--drawer-swipe-movement-x',
  '--drawer-swipe-movement-y',
  '--nested-drawers',
  '--drawer-height',
  '--drawer-frontmost-height',
  '--drawer-snap-point-offset',
  // Written by Base UI's Tabs Indicator: the active tab's measured
  // position and size against the list box, re-measured on every switch so
  // CSS can travel one bar to it - see tabs.module.css.
  '--active-tab-left',
  '--active-tab-right',
  '--active-tab-top',
  '--active-tab-bottom',
  '--active-tab-width',
  '--active-tab-height',
]);

// Strip comments before scanning for declarations: theme.css's prose quotes
// tokens with their values (`--radius: 0.625rem` etc.), and a token that
// only survives inside a comment must read as *removed*, not defined.
const definedTokens = new Set(
  Array.from(
    themeCss.replace(/\/\*[\s\S]*?\*\//g, ' ').matchAll(/(--[a-z0-9_-]+)\s*:/g),
    (match) => match[1],
  ),
);

// The invariants block's own declarations, read at module scope so the
// radius case can assert the derivation EXPRESSIONS, not just that the
// names exist. Same `:root`-exact finder the nested block-sync describe
// uses, for the same reason: the light block's selector contains `:root`
// as a substring, so only an exact match points at the invariants.
const invariantTokens = declarationMap(
  extractRules(themeCss).find((rule) => rule.selector === ':root')?.body ?? '',
);

const componentsDir = join(srcDir, 'components');
// grid-steps.css is not a module stylesheet but the grid's generated global
// stylesheet, so the token-seam guard holds it to the same rule (UIKIT-2).
// The scan matches it by path, so a rename or a move would drop it from the
// guard silently; the constant is what the scan and the presence test below
// both read, and the test fails when they stop meeting.
const GRID_STEPS_CSS = 'grid/grid-steps.css';
const moduleFiles = readdirSync(componentsDir, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.module.css') || file.split(sep).join('/') === GRID_STEPS_CSS)
  .map((file) => join(componentsDir, file));

/*
 * What is left of a metric value once every token reference and the
 * arithmetic around it are removed; anything left is a literal. A consumer
 * hook read with a fallback (`var(--sheet-inset, var(--space-6))`) passes
 * when its fallback does: the hook's own `var(--name,` opener is dropped and
 * the fallback is checked like any other value, so a literal fallback
 * (`var(--sheet-inset, 24px)`) is still caught. An empty fallback keeps its
 * opener, so it is reported as well. `inherit` passes like `auto`: it takes
 * the parent's value, which the guard checks where it is set.
 */
function metricLeftover(value: string): string {
  return value
    .replace(/var\(--[a-z0-9_-]+\s*,(?!\s*\))/g, ' ')
    .replace(/var\(--[a-z0-9_-]+\)/g, ' ')
    .replace(/calc\(|\)|[+*]|-1\b/g, ' ')
    .replace(/\b(?:0|auto|normal|inherit)\b/g, ' ')
    .trim();
}

// The properties the metric-scale guard below polices. Module scope, because
// the guard and its synthetic fixture must test the SAME pattern — two
// copies would let an edit to one keep passing against the other.
const GUARDED_PROP =
  /^(?:padding|margin|scroll-margin)(?:-[a-z]+)*$|^(?:gap|row-gap|column-gap|font-size|line-height|letter-spacing|font-weight|border-spacing)$/;

// The prefixes a module may read without declaring the variable, provided it carries a fallback
// (UIKIT-2, architecture/DESIGN.md). Both are keyed on the COMPONENT's directory, not on the
// reader's filename: a component made of many modules (data-grid is one directory of services,
// plugins and parts) has one namespace, and a variable such as `--data-grid-header-background` is
// read by a different module than the one a consumer would guess from its name.
//   - `--<component>-*`: a consumer-override hook. Public API: the kit never sets one, a consumer
//     class does. `--button-bg` is read by button.module.css and set by the consumer.
//   - `--_<component>-*`: a private variable. Plumbing one stylesheet of the component (or its code,
//     inline) sets and another reads; not API, never documented, free to rename. The leading
//     underscore is the kit's existing private form (utilities.css's `--_scroll-fade-size-*`).
// Only the component's own namespaces match: `--table-*` and `--_table-*` are no variables of a
// data-grid module's to read, whatever the fallback. A component whose name extends another's
// (`input` / `input-group`, `button` / `button-group`) owns the longer namespace, so the shorter
// name's prefix, which also matches it, does not: `input/` may not read `--input-group-*`.
const componentNames = readdirSync(componentsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

function namespacesOf(component: string): string[] {
  return [`--${component}-`, `--_${component}-`];
}

function ownsVariable(file: string, token: string): boolean {
  const component = relative(componentsDir, file).split(sep)[0] ?? '';
  const startsWithNamespaceOf = (name: string) =>
    namespacesOf(name).some((prefix) => token.startsWith(prefix));

  return (
    startsWithNamespaceOf(component) &&
    !componentNames.some((other) => other.startsWith(`${component}-`) && startsWithNamespaceOf(other))
  );
}

describe('theme tokens', () => {
  // The scale is 4 / 6 / 8 / 10 / 12 / 16 on a 10px base, with the base at
  // the lg step. Asserting the derivation rather than the six resolved
  // numbers is what keeps the single-knob rebrand provable: a consumer who
  // overrides --radius alone still moves every step with it, which a table
  // of literal pixel values would not catch if someone hard-coded a step.
  it('defines the radius scale derived from --radius', () => {
    const derivation: Record<string, string> = {
      '--radius': '0.625rem',
      '--radius-xs': 'calc(var(--radius) - 6px)',
      '--radius-sm': 'calc(var(--radius) - 4px)',
      '--radius-md': 'calc(var(--radius) - 2px)',
      '--radius-lg': 'var(--radius)',
      '--radius-xl': 'calc(var(--radius) + 2px)',
      '--radius-2xl': 'calc(var(--radius) + 6px)',
    };
    for (const [token, value] of Object.entries(derivation)) {
      expect(invariantTokens.get(token), `${token} in theme.css`).toBe(value);
    }
  });

  // Policy: every `var(--x)` a component's CSS reads must be themeable
  // (theme.css), written by Base UI at runtime (BASE_UI_RUNTIME_VARS), or
  // locally declared and exempted below by one of two shapes:
  //   - SAME part, own private use — e.g. Toast's stacked-card transform
  //     math (local arithmetic, not a themeable/brandable value), read
  //     from another selector for that same class's states
  //     (`.toast[data-expanded]`, `.toast::after`, ...).
  //   - ANCESTOR part, read by a descendant via `.declarer .reader` — e.g.
  //     Card declares `--card-spacing`/`--card-title-*` on `.card` and
  //     reads them from `.card .cardHeader`, `.card .cardContent`,
  //     `.card .cardTitle`, etc. This is a genuine cross-part read (the
  //     value crosses from Card's root into its Header/Content/Footer/
  //     Title parts) — sanctioned because it's CSS custom-property
  //     inheritance itself doing the work, not a coincidence: prefixing
  //     the reader's selector with the declarer's class is what makes the
  //     value resolve to the *nearest* such ancestor at runtime, which is
  //     also what makes a nested Card size itself independently of an
  //     outer one (see card.module.css).
  // Both shapes are scoped by leading CSS class, not by file: a token
  // declared under `.card` may be read from any selector whose first class
  // is `.card` (`.card .cardHeader`, `.card.sizeSm`, `.card:has(...)`,
  // ...), but not from an unrelated class in the same file — a token must
  // never cross from one component part into another by accident just
  // because a test only checked "declared somewhere in this file".
  //
  // Known blind spot: `leadingClass` reads only the selector's first class
  // token, so it cannot distinguish a descendant combinator (`.card .x`,
  // where inheritance genuinely carries the declared value down) from a
  // sibling one (`.card ~ .x`, `.card + .x`, where it does not — `var()`
  // would resolve to nothing there). Both bucket identically today, so
  // the guard would wave a sibling-combinator reader through too. Nothing
  // in the kit currently reads a local token that way, so it's left
  // unfixed rather than guarded against speculatively — but it means this
  // exemption checks "is the reader prefixed by the declarer's class",
  // not "would inheritance actually deliver the value here", and the two
  // are not the same guarantee.
  //
  // Widening this further should widen the policy statement above, not
  // just the mechanism below.
  function leadingClass(selector: string) {
    return selector.match(/\.[a-z][a-z0-9-]*/i)?.[0];
  }

  // extractRules is imported from __test-utils__/css-rules (shared with
  // button.test.tsx's focus-ring contrast guard, which reads
  // button.module.css the same way this file reads theme.css/every
  // component module) — see that file for the rule-splitter's own
  // comments, including why its body keeps the trailing `}` (the
  // metric-scale guard below relies on that for its `[;}]` terminator).

  // The variables a module reads that nothing defines: not in theme.css, not written by Base UI,
  // not declared by the same part, and not a consumer hook with a fallback. A function of the
  // path and the CSS text, so the namespace rule can be run on a synthetic module below.
  function undefinedVariables(file: string, css: string): string[] {
    const rules = extractRules(css);
    const undefinedTokens: string[] = [];

    // A component's own public override hooks (button.module.css's
    // --button-bg/-fg/-border{,-hover}, see button.md's "Custom colors")
    // are named `--<component>-*` — NOT declared anywhere in the module, by
    // design: the kit never sets them, a consumer class does. Its private
    // variables, `--_<component>-*`, are read the same way. See
    // `ownsVariable` for the two forms.

    // Collect each class's own locally-declared custom properties first...
    const locallyDeclaredByClass = new Map<string, Set<string>>();
    for (const rule of rules) {
      const cls = leadingClass(rule.selector);
      if (!cls) {
        continue;
      }
      const declared = Array.from(
        rule.body.matchAll(/(--[a-z0-9_-]+)\s*:/g),
        (match) => match[1] ?? '',
      );
      const set = locallyDeclaredByClass.get(cls) ?? new Set<string>();
      for (const name of declared) {
        set.add(name);
      }
      locallyDeclaredByClass.set(cls, set);
    }

    // ...then check every rule's usages, including rules with no leading
    // class (e.g. a bare @keyframes step) — those get no local exemption,
    // since there's no "part" to scope one to; they must be a real token.
    for (const rule of rules) {
      const cls = leadingClass(rule.selector);
      // Captures whether a fallback follows the name (`match[2] === ','`)
      // so the loop below can dedup by token+fallback-shape, not token
      // alone — the same token consumed once with a fallback and once
      // without (a bug: the fallback-less usage resolves to nothing at
      // runtime if nobody sets it) must still be flagged for that second
      // usage even though the first is exempt.
      const used = Array.from(
        rule.body.matchAll(/var\((--[a-z0-9_-]+)\s*([,)])/g),
        (match) => ({ token: match[1] ?? '', hasFallback: match[2] === ',' }),
      );
      const seen = new Set<string>();
      for (const { token, hasFallback } of used) {
        const key = `${token}${hasFallback ? ',' : ''}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        if (BASE_UI_RUNTIME_VARS.has(token)) {
          continue;
        }
        if (cls && locallyDeclaredByClass.get(cls)?.has(token)) {
          continue;
        }
        // Consumer-override hook: a `--<component>-*` property consumed
        // WITH a fallback needs no declaration anywhere — the fallback IS
        // the kit default, so the var() resolves by construction whether
        // or not a consumer ever sets the property. This guard exists to
        // catch vars that resolve to nothing; a hook with a fallback
        // never does. The component-name prefix (not "any fallback var is
        // exempt") keeps this from also waving through a typoed theme
        // token that happens to carry a fallback.
        if (hasFallback && ownsVariable(file, token)) {
          continue;
        }
        if (!definedTokens.has(token)) {
          undefinedTokens.push(token);
        }
      }
    }
    return undefinedTokens;
  }

  // The generated global stylesheet joins the scan by path match above, and
  // nothing else would notice it going missing from that list.
  it('scans the grid generated global stylesheet', () => {
    expect(
      moduleFiles.some((file) => file.split(sep).join('/').endsWith(GRID_STEPS_CSS)),
      `${GRID_STEPS_CSS} missing from the token-seam scan`,
    ).toBe(true);
  });

  it.each(moduleFiles)('%s consumes only theme-defined or same-part local variables', (file) => {
    expect(undefinedVariables(file, readFileSync(file, 'utf8'))).toEqual([]);
  });

  // Synthetic modules for the two variable namespaces (see `ownsVariable`), run through the
  // same function the real guard uses. The real modules only exercise the happy path (a variable
  // that IS accepted); nothing in them would notice the rule widening to a prefix it should refuse.
  describe('component variable namespaces', () => {
    const nested = join(componentsDir, 'data-grid', 'services', 'table', 'cell.module.css');

    it('accepts a hook named after the component directory, read with a fallback', () => {
      expect(
        undefinedVariables(nested, '.cell { color: var(--data-grid-header-background, red); }'),
      ).toEqual([]);
    });

    it('requires the fallback of a hook', () => {
      expect(
        undefinedVariables(nested, '.cell { color: var(--data-grid-header-background); }'),
      ).toEqual(['--data-grid-header-background']);
    });

    it("does not accept another component's hook", () => {
      expect(undefinedVariables(nested, '.cell { color: var(--table-header-fill, red); }')).toEqual(
        ['--table-header-fill'],
      );
    });

    it('accepts a private variable of the component, read with a fallback', () => {
      expect(
        undefinedVariables(nested, '.cell { max-inline-size: var(--_data-grid-col-max, none); }'),
      ).toEqual([]);
    });

    it('requires the fallback of a private variable', () => {
      expect(
        undefinedVariables(nested, '.cell { max-inline-size: var(--_data-grid-col-max); }'),
      ).toEqual(['--_data-grid-col-max']);
    });

    it("does not accept another component's private variable", () => {
      expect(undefinedVariables(nested, '.cell { margin: var(--_table-gap, 0); }')).toEqual([
        '--_table-gap',
      ]);
    });

    it("accepts a private variable the part declares itself, even without a fallback", () => {
      expect(
        undefinedVariables(nested, '.cell { --_cell-pad: 0; margin: var(--_cell-pad); }'),
      ).toEqual([]);
    });

    it('no longer takes the reader\'s own filename as a namespace', () => {
      expect(undefinedVariables(nested, '.cell { color: var(--cell-color, red); }')).toEqual([
        '--cell-color',
      ]);
    });

    // Every pair of kit components where one name extends the other. The prefix of the shorter
    // name also matches the longer one's variables, and the longer component owns them. A pair
    // that stops being two directories fails here, so the list cannot go stale unnoticed.
    const siblingPairs = [
      ['alert', 'alert-dialog'],
      ['button', 'button-group'],
      ['input', 'input-group'],
      ['input', 'input-otp'],
      ['message', 'message-scroller'],
      ['toggle', 'toggle-group'],
    ];

    describe.each(siblingPairs)('%s and %s', (shorter, longer) => {
      const shorterModule = join(componentsDir, shorter, `${shorter}.module.css`);
      const longerModule = join(componentsDir, longer, `${longer}.module.css`);

      it("does not let the shorter component read the longer one's hook or private variable", () => {
        expect(
          undefinedVariables(shorterModule, `.x { color: var(--${longer}-fill, red); }`),
        ).toEqual([`--${longer}-fill`]);
        expect(
          undefinedVariables(shorterModule, `.x { gap: var(--_${longer}-gap, 0); }`),
        ).toEqual([`--_${longer}-gap`]);
      });

      it('still lets each read its own', () => {
        expect(
          undefinedVariables(shorterModule, `.x { color: var(--${shorter}-fill, red); }`),
        ).toEqual([]);
        expect(
          undefinedVariables(longerModule, `.x { color: var(--${longer}-fill, red); }`),
        ).toEqual([]);
        expect(undefinedVariables(longerModule, `.x { gap: var(--_${longer}-gap, 0); }`)).toEqual(
          [],
        );
      });
    });

    it('keeps the hook namespace of a top-level module', () => {
      const topLevel = join(componentsDir, 'button', 'button.module.css');
      expect(undefinedVariables(topLevel, '.button { color: var(--button-fg, red); }')).toEqual([]);
    });
  });

  // Policy: the token system wins over hand-set values — spacing sits on
  // the --space-* grid and text metrics on the --text-* ramp, with
  // off-scale drawn values snapped to the nearest step. This guard enforces
  // it: in the guarded properties, every term must be a token reference
  // (var/calc-of-var), 0, auto, or normal.
  // Dimensions (width/height/inset/...) are NOT guarded — components have
  // intrinsic sizes no token names (a 24px badge, a 38x22 switch track).
  // Exceptions carry their reason inline; add one only with a constraint
  // the token system genuinely cannot express.
  //
  // Known blind spot: a literal metric can be laundered through a local
  // custom property. `--foo: 12px` is itself a declaration whose "property"
  // is `--foo`, which GUARDED_PROP never matches, and the `padding:
  // var(--foo)` that reads it strips to nothing. Guarding custom properties
  // directly is not the fix: a local can legitimately hold literal geometry
  // for an UNguarded property, which this guard leaves alone by design
  // (Toast's `--peek` feeds a stacked-card transform, Drawer's `--bleed`
  // and `--stack-step` their own, Sidebar's widths a width). Closing the
  // blind spot takes resolving each local to its value before scanning the
  // property that reads it.
  //
  // Exactly two locals in the kit reach a GUARDED property this way, and
  // both are deliberate:
  //   - Drawer's `--drawer-inset: 0px` feeds `margin`. It is a zero, which
  //     this guard already admits when written out.
  //   - Tabs' `--indicator-gap` and `--indicator-thickness` (3px each) feed
  //     the line list's `padding-block-end`/`padding-inline-end` AND the
  //     filled track's own `padding`. The design spec draws the indicator 3
  //     thick, holds it 3 clear of the trigger, and insets the drawn track
  //     by the same 3; the spacing scale has no 3 step, and rounding any of
  //     them to 4 would be a kit-side correction of a drawn value, which is
  //     the same standing as the reasoned exceptions below. They are locals
  //     rather than repeated literals because the list reserves the band,
  //     the track insets by it and the indicator is drawn at it, so one
  //     source is what keeps all three in step. tabs.test.tsx's "Tabs drawn
  //     geometry" cases pin both values literally, so the laundering cannot
  //     hide a drift this guard does not see through.
  it('keeps spacing and type metrics on the token scales', () => {
    const EXCEPTIONS = new Set([
      // 16px is the iOS Safari floor below which focusing a field zooms
      // the page — a platform constraint, not a type role (the ramp takes
      // over at the desktop breakpoint; see input/textarea.module.css).
      // Its own reason, not the font-size one re-used: the paired 1.5rem
      // line-height is that same 16px at a 1.5x ratio (WCAG 1.4.12's own
      // recommended floor for line spacing) — it shares a numeral with
      // --text-heading-2-line-height by coincidence, not by role.
      'input.module.css|font-size|1rem',
      'input.module.css|line-height|1.5rem',
      'textarea.module.css|font-size|1rem',
      'textarea.module.css|line-height|1.5rem',
      // Position geometry, not an on-grid space — but two INDEPENDENT
      // solutions for the same 2px inset, not one shared with the other:
      // the default size insets its thumb with this margin and travels
      // its own full width (`translateX(100%)`, overridden right below);
      // the small size carries no margin at all and instead gets that
      // same 2px inset from the OTHER thumb rule's `calc(100% - 2px)`
      // checked-state math (see switch.module.css). Both sizes are
      // geometrically correct on their own terms — they just don't share a
      // mechanism.
      'switch.module.css|margin-inline-start|2px',
      // Arithmetic, not a step on the space scale: each is the wrapped
      // control's own line-height subtracted from a drawn group height and
      // halved, so the group lands its step exactly (1px at `sm`'s 28, 3px
      // at `default`'s 32 - see input-group.module.css's `.control` rules
      // for the full sums). Rounding either onto --space-* would break the
      // height it exists to land, and the 1 is not --border-width wearing a
      // literal: it only happens to share that numeral today.
      'input-group.module.css|padding-block|1px',
      'input-group.module.css|padding-block|3px',
      // The drawn compact count badge insets its label by 6px, and the
      // drawn badge box insets its own by 2px on the block axis. The
      // spacing scale has no step between --space-1 (4) and --space-2 (8)
      // and none below 4 at all. Rounding either to avoid a literal would
      // be a kit-side correction of a drawn value, which is exactly what
      // the value rule forbids.
      'badge.module.css|padding-inline|6px',
      'badge.module.css|padding-block|2px',
      // Same badge, same reason on the other axis: the spec draws the micro
      // step in three weights and the type ramp names one weight per role,
      // so --text-micro-weight ships the middle cut (500) and the drawn 600
      // is set at the call site.
      'badge.module.css|font-weight|600',
      // The drawn popover panel insets its content by 10 and sets the same
      // 10 between its stacked regions. The spacing scale has no step
      // between --space-2 (8) and --space-3 (12), and rounding either would
      // be a kit-side correction of a drawn value. popover.test.tsx pins
      // both literals.
      'popover.module.css|padding|10px',
      'popover.module.css|gap|10px',
      // The drawn select trigger insets its label edge by 10 and the drawn
      // option row insets its label edge by 6. The spacing scale carries
      // neither (4, 8, 12 with nothing between), and rounding either would
      // be a kit-side correction. select.test.tsx pins both literals.
      'select.module.css|padding-inline|10px var(--space-2)',
      'select.module.css|padding|var(--space-1) var(--space-8) var(--space-1) 6px',
      // Combobox's select-style trigger is that same drawn trigger, so it
      // carries the same 10 on its label edge for the same reason.
      // combobox.test.tsx pins it equal to select.module.css's own value.
      'combobox.module.css|padding-inline|10px var(--space-2)',
      // The drawn tab trigger insets 2 on the block axis and 6 on the
      // inline one. The spacing scale starts at 4 and steps to 8, so
      // neither has a step and rounding either would change the drawn
      // track height. tabs.test.tsx pins the pair.
      'tabs.module.css|padding|2px 6px',
      // A navigation-menu link icon is inset to the label's first 20px
      // line: half of (one body line minus the icon token), not a step on
      // any scale - the value exists to centre a 16px glyph on one
      // line-height, whatever the tokens resolve to. navigation-menu
      // .test.tsx pins the rule.
      'navigation-menu.module.css|margin-block-start|calc((var(--text-body-line-height) - var(--icon-size-sm)) / 2)',
      // The drawn tooltip plate insets 6 on the block axis and sets the
      // same 6 between its parts. The spacing scale has no step between
      // --space-1 (4) and --space-2 (8); tooltip.test.tsx pins both.
      'tooltip.module.css|padding|6px var(--space-3)',
      'tooltip.module.css|gap|6px',
      // The drawn collection header sets the mono role's 10px size on a 16
      // line, and the role's own line is 14. One consumer is not enough to
      // add a step to a shared role, so the drawn line is literal here and
      // pinned in table.test.tsx.
      'table.module.css|line-height|16px',
      // The drawn inline status sets 6 between its dot and its label. Same
      // scale gap as Tooltip's own 6 above: nothing between --space-1 (4)
      // and --space-2 (8), and rounding either way would be a kit-side
      // correction of a drawn value. status-dot.test.tsx pins the literal.
      'status-dot.module.css|gap|6px',
      // The drawn spinner label is the mono role tracked out by 0.08em -
      // the only place the kit tracks type at all, so the ramp names no
      // token for it and the role's own tracking is 0. spinner.test.tsx
      // pins the literal.
      'spinner.module.css|letter-spacing|0.08em',
      // The drawn Empty title is 18/24, landing between Heading 1 (20/28)
      // and Body (14/20) on both metrics at once - no ramp role covers it.
      // empty.test.tsx pins the pair.
      'empty.module.css|font-size|1.125rem',
      'empty.module.css|line-height|1.5rem',
      // An icon inside a Link is sized in em so it follows whatever line the
      // link sits in (a 14px body line or a 26px display heading), and its
      // gap on each side is a quarter of that same em. A step of the space
      // scale is a fixed rem and would not scale with the text, which is
      // the drawn rule for icons in links. link.test.tsx pins it.
      'link.module.css|margin-inline|0.25em',
      // CodeBlock is a port of shadcn/ui's, which sets three 6px steps
      // (its *-1.5 classes: the gap after a title glyph, the header-side
      // top inset of a small block, and the actions' pull to the edge) and
      // a relaxed 1.625 code line (leading-relaxed). The spacing scale has
      // no step between --space-1 (4) and --space-2 (8) and the type ramp
      // no relaxed line, so the values are written from the scale where
      // they can be and kept as upstream draws them. code-block.test.tsx
      // pins them.
      'code-block.module.css|margin-inline-end|calc(var(--space-1) * 1.5)',
      'code-block.module.css|margin-inline-end|calc(var(--space-1) * -1.5)',
      'code-block.module.css|padding-block-start|calc(var(--space-1) * 1.5)',
      'code-block.module.css|line-height|1.625',
    ]);
    for (const file of moduleFiles) {
      const base = file.slice(file.lastIndexOf('/') + 1);
      for (const rule of extractRules(readFileSync(file, 'utf8'))) {
        for (const { prop, value } of declarations(rule.body)) {
          if (!GUARDED_PROP.test(prop) || EXCEPTIONS.has(`${base}|${prop}|${value}`)) {
            continue;
          }
          const leftover = metricLeftover(value);
          expect(
            leftover,
            `literal metric "${prop}: ${value}" in ${base} — use the token scales (or add a reasoned exception)`,
          ).toBe('');
        }
      }
    }
  });

  // Synthetic fixture for the declaration splitter's `[;}]` terminator: a
  // rule whose LAST declaration has no trailing semicolon is invisible to a
  // `;`-only terminator (no `;` in the source means no match at all),
  // letting a literal metric slip through undetected. Exercises the pieces
  // the guard above is built from — the same `declarations` splitter and the
  // same module-scope GUARDED_PROP, so an edit to either shows up here —
  // rather than the whole test, which reads real component files this
  // fixture is not one of.
  it('does not let a semicolon-less final declaration bypass the metric guard', () => {
    const fixture = '.fixture { color: red; padding: 12px }';
    const [rule] = extractRules(fixture);
    expect(rule, 'fixture failed to parse as a single rule').toBeDefined();
    const literalPadding = declarations(rule?.body ?? '').find(({ prop }) =>
      GUARDED_PROP.test(prop),
    );
    expect(literalPadding, 'the semicolon-less "padding: 12px" declaration was not seen at all').toEqual({
      prop: 'padding',
      value: '12px',
    });
  });

  it('checks the fallback of a consumer hook like any other metric value', () => {
    expect(metricLeftover('var(--sheet-inset, var(--space-6))')).toBe('');
    expect(metricLeftover('var(--sheet-inset , var(--space-6))')).toBe('');
    expect(metricLeftover('var(--sheet-inset, 24px)')).toBe('24px');
    expect(metricLeftover('var(--sheet-inset,)')).toBe('var(--sheet-inset,');
    expect(metricLeftover('inherit')).toBe('');
    expect(metricLeftover('var(--sheet-inset, var(--fallback, 4px))')).toBe('4px');
  });

  // Function notations plus the named colors someone might actually reach
  // for. `white`/`black` need the lookarounds: `white-space` and
  // custom-property names like `--color-black` must not trip this.
  const RAW_COLOR =
    /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|oklab\(|hwb\(|\blab\(|\blch\(|\bcolor\(|(?<![-\w])(?:white|black)(?![-\w])/i;

  // An attribute selector matching a colour is not a colour this kit
  // chooses — it is how a rule FINDS elements a third party has already
  // painted, so it can retint them onto the tokens. chart.module.css needs
  // it to reach Recharts' stock grid/dot strokes, which Recharts writes as
  // literal hex attributes on its own default-drawn SVG. Blanking those
  // fragments before the scan keeps that legal while leaving every place a
  // declaration could actually paint a colour — values, and the prose
  // around them — under the same rule as before. Deliberately narrow: only
  // a quoted `[attr='value']` form is blanked, which no declaration value
  // in this kit takes.
  const ATTRIBUTE_SELECTOR_VALUE = /\[[a-z-]+\s*[~|^$*]?=\s*(['"])[^'"]*\1\]/gi;
  const withoutAttributeSelectorValues = (css: string) =>
    css.replace(ATTRIBUTE_SELECTOR_VALUE, '[]');

  it('keeps raw colors out of component modules', () => {
    for (const file of moduleFiles) {
      const css = withoutAttributeSelectorValues(readFileSync(file, 'utf8'));
      const raw = css.match(RAW_COLOR);
      expect(raw, `raw color "${raw?.[0]}" in ${file}`).toBeNull();
    }
  });

  // Synthetic fixture, in the same spirit as the metric guard's own above:
  // the exemption carved out for attribute selectors is exactly the kind
  // that quietly widens into "hex is fine now", so it is pinned to the two
  // cases that define its edge, using the same regex and the same blanking
  // step the real guard runs.
  it('exempts hex in an attribute selector but not in a declaration value', () => {
    const selectorCase = ".container :global(.recharts-dot[stroke='#fff']) { stroke: transparent; }";
    expect(withoutAttributeSelectorValues(selectorCase).match(RAW_COLOR)).toBeNull();

    const declarationCase = ".container :global(.recharts-dot[stroke='#fff']) { stroke: #ccc; }";
    expect(withoutAttributeSelectorValues(declarationCase).match(RAW_COLOR)?.[0]).toBe('#ccc');
  });

  // A theme reaches a component only through the custom properties the theme
  // blocks of theme.css declare, never through a selector on a theme
  // ancestor. `[data-theme='dark'] .x` cannot cross a shadow boundary, a
  // shadow tree has no `:root`, and a dark ancestor still matches through a
  // nearer `data-theme="light"` scope; an inherited property has none of
  // those faults, because the nearest theme scope re-declares it. So no kit
  // stylesheet other than theme.css may name `[data-theme` or `:root` in a
  // selector. Comments are stripped first: prose may name both. No file is
  // exempt today; one that needs an exemption is listed here with its reason.
  it('keeps theme selectors in theme.css alone', () => {
    const THEME_SELECTOR = /\[data-theme|:root/;
    const cssFiles = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.css'))
      .map((file) => file.split(sep).join('/'))
      .filter((file) => file !== 'styles/theme.css');
    expect(cssFiles).toContain('styles/utilities.css');
    const offenders = cssFiles.filter((file) =>
      THEME_SELECTOR.test(readFileSync(join(srcDir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ')),
    );
    expect(offenders).toEqual([]);
  });

  // The drawn field corner is 10, which --radius-lg carries. Every control
  // that presents as a field binds it: Input, Textarea, Select's trigger,
  // InputGroup's group, NativeSelect, and Combobox's own field, its
  // multi-select chips box and its select-style trigger. This lives
  // here rather than in one component's own suite because it is the one
  // check no single module can make - the whole point is that the family
  // agrees, and a module that quietly drops to another step is exactly what
  // a per-module test cannot see.
  it('binds one corner across every field control', () => {
    const fields: Array<[file: string, selector: string]> = [
      ['input/input.module.css', '.input'],
      ['textarea/textarea.module.css', '.textarea'],
      ['select/select.module.css', '.trigger'],
      ['input-group/input-group.module.css', '.group'],
      ['native-select/native-select.module.css', '.select'],
      ['combobox/combobox.module.css', '.input'],
      ['combobox/combobox.module.css', '.chips'],
      ['combobox/combobox.module.css', '.selectTrigger'],
    ];
    for (const [file, selector] of fields) {
      const rules = extractRules(readFileSync(join(componentsDir, file), 'utf8'));
      const rule = rules.find((candidate) => candidate.selector === selector);
      expect(rule, `${selector} missing from ${file}`).toBeDefined();
      expect(declarationMap(rule?.body ?? '').get('border-radius'), `${selector} in ${file}`).toBe(
        'var(--radius-lg)',
      );
    }
  });

  // Guards the token blocks in theme.css against drift: the dark palette is
  // hand-duplicated between [data-theme='dark'] and the prefers-color-scheme
  // media block (custom properties can't be shared across two selectors any
  // other way), and nothing but this test notices if the two copies diverge,
  // a new light token is added without a dark counterpart, or a
  // theme-invariant token (shape/scrim, not color) drifts into a theme block.
  describe('theme.css token blocks stay in sync', () => {
    const themeRules = extractRules(themeCss);

    // declarationMap, not a custom-property-only scan: the theme blocks also
    // carry `color-scheme`, and it needs the same drift guarantees — the two
    // dark blocks must both say `dark` (identity test), and a light-block
    // declaration must have dark counterparts (parity test). The shared util
    // matches custom properties (leading `--`) and ordinary properties alike,
    // and carries the `[;}]` terminator that catches a block's last
    // declaration when it has no trailing semicolon.

    // Identify each block by selector shape rather than array position, so
    // reordering theme.css doesn't silently break this test. `invariantsBlock`
    // must match `:root` exactly — `lightBlock`'s selector also contains the
    // substring `:root` (it's `:root, [data-theme='light']`), so an exact
    // match is what keeps the two finders pointing at different blocks.
    const invariantsBlock = themeRules.find((rule) => rule.selector === ':root');
    const lightBlock = themeRules.find(
      (rule) =>
        rule.selector.includes(':root') &&
        rule.selector.includes("[data-theme='light']") &&
        !rule.selector.includes(':not('),
    );
    const darkAttrBlock = themeRules.find((rule) => rule.selector === "[data-theme='dark']");
    const darkMediaBlock = themeRules.find((rule) => rule.selector.includes(':root:not('));

    if (!invariantsBlock || !lightBlock || !darkAttrBlock || !darkMediaBlock) {
      throw new Error(
        "theme.css's token block selectors changed shape — update this test's block finders",
      );
    }

    const invariantTokensDeclared = declarationMap(invariantsBlock.body);
    const lightTokens = declarationMap(lightBlock.body);
    const darkAttrTokens = declarationMap(darkAttrBlock.body);
    const darkMediaTokens = declarationMap(darkMediaBlock.body);

    // Shape/scale/scrim, not color: declared once on the invariants block and
    // deliberately never redefined in any theme block, because a theme scope
    // overrides colors, never shape or scale (see the comment on theme.css's
    // `:root` invariants block).
    const THEME_INVARIANT_TOKENS = new Set([
      // The two drawn backdrop scrims and the panel one's blur. Invariant
      // because both inks are fixed: the spec draws the same dark modal
      // scrim in light and in dark, and black at 10 per cent behind a side
      // panel in both. Declaring them once is what keeps the dark scrim
      // from inverting into a light veil, which is what the single
      // role-resolved token they replace did.
      '--overlay-modal',
      '--overlay-panel',
      '--overlay-panel-blur',
      // Popover chrome (ring + drop shadow) shared by every card-like
      // popup, named after the --popover/--popover-foreground pair every
      // consumer already paints with (see theme.css for why not
      // "--overlay-*", which names the backdrop scrims). Both are mixed
      // from --foreground, so the computed value already flips correctly
      // per theme without a separate light/dark declaration.
      '--popover-border',
      '--popover-shadow',
      // Card's panel lift, not popover chrome: mixed from --foreground the
      // same way, so it needs no light/dark declaration of its own.
      '--panel-shadow',
      // Radius scale derived from --radius. Corner shape isn't a light/dark
      // concern — consumers rebrand it by overriding --radius alone, in
      // either theme.
      '--radius',
      '--radius-xs',
      '--radius-sm',
      '--radius-md',
      '--radius-lg',
      '--radius-xl',
      '--radius-2xl',
      // Pill/circle cap. Independent of --radius (fixed 9999px), but the
      // same shape-not-color reasoning as the scale above keeps it here.
      '--radius-full',
      // Spacing scale (Figma space/1–8; step number = value in 4px units,
      // so there is no space/7).
      '--space-1',
      '--space-2',
      '--space-3',
      '--space-4',
      '--space-5',
      '--space-6',
      '--space-8',
      // Control metrics (Figma control/height/*, icon/size/*,
      // border/width/*). Sizes, not colors — never per-theme.
      '--control-height-xs',
      '--control-height-sm',
      '--control-height-md',
      '--control-height-lg',
      '--icon-size-xs',
      '--icon-size-sm',
      '--icon-size-md',
      '--icon-size-lg',
      '--border-width',
      '--border-width-focus',
      // The thickness a focus ring adds inside an existing hairline. A
      // derived width, not a colour, so it belongs with the two it is
      // derived from.
      '--ring-inset',
      // Dim for every disabled control surface. A magnitude, not a color -
      // never per-theme.
      '--opacity-disabled',
      // Motion: four drawn duration steps and the drawn curve. Timing is
      // scale, not colour - never per-theme.
      '--duration-micro',
      '--duration-standard',
      '--duration-panel',
      '--duration-tab',
      '--ease-standard',
      // The four categorical chart hues. The spec declares them once with
      // no per-theme value, so they are invariant by the drawn arrangement
      // rather than by the shape/scale reasoning the rest of this list has.
      '--chart-category-blue',
      '--chart-category-purple',
      '--chart-category-brown',
      '--chart-category-teal',
      // Typography (Figma "Typography / Specimens", frame 175:371):
      // families and the Studio type ramp. Shape and scale, not color —
      // never per-theme.
      '--font-sans',
      // The heading face, declared beside --font-sans as a role of its own.
      '--font-heading',
      '--font-mono',
      '--text-display-size',
      '--text-display-line-height',
      '--text-display-weight',
      '--text-display-tracking',
      '--text-heading-1-size',
      '--text-heading-1-line-height',
      '--text-heading-1-weight',
      '--text-heading-1-tracking',
      '--text-heading-2-size',
      '--text-heading-2-line-height',
      '--text-heading-2-weight',
      '--text-heading-2-tracking',
      '--text-body-size',
      '--text-body-line-height',
      '--text-body-weight',
      '--text-body-tracking',
      '--text-label-size',
      '--text-label-line-height',
      '--text-label-weight',
      '--text-label-tracking',
      '--text-meta-size',
      '--text-meta-line-height',
      '--text-meta-weight',
      '--text-meta-tracking',
      '--text-mono-size',
      '--text-mono-line-height',
      '--text-mono-weight',
      '--text-mono-tracking',
      '--text-micro-size',
      '--text-micro-line-height',
      '--text-micro-weight',
      '--text-micro-tracking',
      '--text-kpi-size',
      '--text-kpi-line-height',
      '--text-kpi-weight',
      '--text-kpi-tracking',
      '--text-kpi-lg-size',
      '--text-kpi-lg-line-height',
      '--text-kpi-lg-weight',
      '--text-kpi-lg-tracking',
    ]);

    it('defines the two dark blocks identically', () => {
      expect(Object.fromEntries(darkAttrTokens)).toEqual(Object.fromEntries(darkMediaTokens));
    });

    it('declares every theme-invariant token on the invariants block', () => {
      for (const token of Array.from(THEME_INVARIANT_TOKENS)) {
        expect(
          invariantTokensDeclared.has(token),
          `${token} is missing from theme.css's :root invariants block`,
        ).toBe(true);
      }
    });

    // A consequence of splitting shape/scrim onto their own :root-only block:
    // the light block holds only what differs between the themes (the color
    // tokens, `color-scheme`, and the theme-dependent recipe terms checked
    // below), so parity with the dark blocks needs no exemption list - every
    // light token must appear in both. Don't reintroduce an exemption here;
    // add a new entry to THEME_INVARIANT_TOKENS (and to theme.css's
    // invariants block) instead.
    it('redefines every light token in both dark blocks', () => {
      for (const token of Array.from(lightTokens.keys())) {
        expect(darkAttrTokens.has(token), `${token} missing from [data-theme='dark']`).toBe(true);
        expect(
          darkMediaTokens.has(token),
          `${token} missing from the prefers-color-scheme block`,
        ).toBe(true);
      }
    });

    // The theme-dependent recipe terms: the numbers and the keyword by which
    // a component recipe differs between the themes, read by the components
    // in place of a `[data-theme='dark'] .x` rule (see "keeps theme selectors
    // in theme.css alone"). Each theme block declares every term, so the
    // nearest theme scope decides it: an inner `data-theme="light"` re-declares
    // the light value under a dark page, and the values inherit through a
    // shadow host. jsdom does not resolve inherited custom properties through
    // the cascade reliably, so the behaviour is proven in a browser; this pins
    // the declarations it rests on, with the values the replaced rules had.
    it('declares every recipe term in each theme block with its value', () => {
      const terms: Record<string, [light: string, dark: string]> = {
        '--destructive-tint': ['10%', '20%'],
        '--primary-tint': ['10%', '40%'],
        '--highlight-lightness-floor': ['0', '0.8'],
        '--highlight-lightness-lift': ['0', '0.4'],
        '--highlight-alpha-scale': ['0.2', '1'],
        '--highlight-alpha-lift': ['0', '0.4'],
        '--hairline-blend': ['darken', 'lighten'],
        '--dark-surface-weight': ['0%', '100%'],
      };
      for (const [name, [light, dark]] of Object.entries(terms)) {
        expect(lightTokens.get(name), `light ${name}`).toBe(light);
        expect(darkAttrTokens.get(name), `[data-theme='dark'] ${name}`).toBe(dark);
        expect(darkMediaTokens.get(name), `prefers-color-scheme ${name}`).toBe(dark);
        expect(THEME_INVARIANT_TOKENS.has(name), `${name} is theme-dependent`).toBe(false);
        expect(invariantTokensDeclared.has(name), `${name} on the invariants block`).toBe(false);
      }
    });

    it('never redefines the theme-invariant tokens in any theme block', () => {
      for (const token of Array.from(THEME_INVARIANT_TOKENS)) {
        expect(
          lightTokens.has(token),
          `${token} is theme-invariant but redefined in the light block`,
        ).toBe(false);
        expect(
          darkAttrTokens.has(token),
          `${token} is theme-invariant but redefined in [data-theme='dark']`,
        ).toBe(false);
        expect(
          darkMediaTokens.has(token),
          `${token} is theme-invariant but redefined in the prefers-color-scheme block`,
        ).toBe(false);
      }
    });

    // WCAG contrast guard for the theme-level pairs whose colors are picked
    // for a measured floor rather than taken from the mockups (link text,
    // the table header) — parses the SAME lightTokens/darkAttrTokens maps
    // above, live off theme.css, so a token drifting back under its floor
    // fails this test instead of shipping a color no one re-measured.
    // Button's OWN focus-ring cases live in button.test.tsx instead: they
    // need to read button.module.css's actual --button-focus-ring
    // declaration (a single tone drawn outside the button via outline +
    // outline-offset), which makes them a Button-specific guard, not a
    // theme-level one — see that file for why, and for the shared
    // contrastRatio/extractRules utilities both files import.
    //
    // Every case below reads a token's LITERAL hex out of theme.css via
    // `token()` — never a var() reference — so a guarded token can't be
    // "fixed" by aliasing it to another token's `var(--x)` instead of
    // carrying its own measured value; contrastRatio has no way to resolve
    // that alias and the parse would produce garbage input, which is the
    // point (see contrast.ts's own comment, and light --link-foreground in
    // theme.css, which duplicates --primary-hover's hex as a literal for
    // exactly this reason rather than referencing it).
    describe('WCAG contrast floors', () => {
      function token(tokens: Map<string, string>, name: string) {
        const value = tokens.get(name);
        expect(value, `${name} missing from the theme block being checked`).toBeDefined();
        return value as string;
      }

      const themes: Array<[string, Map<string, string>]> = [
        ['light', lightTokens],
        ['dark', darkAttrTokens],
      ];

      // Button's link variant text against --background specifically — the
      // page background the borderless variant actually sits on. Not
      // verified against --card/--surface (a Link button drawn on a raised
      // panel instead of the bare page): scoped to the one backdrop this
      // variant is documented to sit on, not widened into a full
      // every-surface matrix no drawn spec asks for.
      it('link button text clears 4.5:1 against the page background', () => {
        for (const [themeName, tokens] of themes) {
          expect(
            contrastRatio(token(tokens, '--link-foreground'), token(tokens, '--background')),
            themeName,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });

      // The status text tokens are what Badge, StatusDot and the soft
      // Avatar tones write a status label in: on the tone's own -soft fill
      // (Badge, Avatar) and on the page and card surfaces (StatusDot).
      it('status text tokens clear 4.5:1 on their soft fill, the page and a card', () => {
        for (const [themeName, tokens] of themes) {
          for (const tone of ['success', 'warning', 'danger']) {
            const text = token(tokens, `--${tone}-foreground`);
            for (const backdrop of [`--${tone}-soft`, '--background', '--card']) {
              expect(
                contrastRatio(text, token(tokens, backdrop)),
                `${themeName} --${tone}-foreground on ${backdrop}`,
              ).toBeGreaterThanOrEqual(4.5);
            }
          }
        }
      });

      // A selected row and a secondary button paint the
      // --secondary pair (the pressed Toggle paints the --primary pair,
      // see toggle.module.css): its text must read on it, and in dark the
      // fill must differ from the page it sits on, or the selection shows
      // only through its text tone.
      it('secondary text clears 4.5:1 on the secondary fill, which differs from the page', () => {
        for (const [themeName, tokens] of themes) {
          expect(
            contrastRatio(token(tokens, '--secondary-foreground'), token(tokens, '--secondary')),
            themeName,
          ).toBeGreaterThanOrEqual(4.5);
          // Dark only: the light fill sits a hair off the light page by
          // design (1.03:1) and separates by the component's hairline. In
          // dark the fill was the page value itself; slate-800 on the
          // slate-900 page is 1.22:1, and 1.15 keeps a slide back toward the
          // page from passing.
          if (themeName === 'dark') {
            expect(
              contrastRatio(token(tokens, '--secondary'), token(tokens, '--background')),
              'dark --secondary against the page',
            ).toBeGreaterThanOrEqual(1.15);
          }
          // The round icon chip's glyph on its --secondary tile (1.4.11).
          expect(
            contrastRatio(token(tokens, '--link-foreground'), token(tokens, '--secondary')),
            `${themeName} chip glyph`,
          ).toBeGreaterThanOrEqual(3);
        }
      });

      // The table header label against the header bar's own fill
      // (--surface, not --background — see table.module.css).
      it('table header text clears 4.5:1 against the header bar fill', () => {
        for (const [themeName, tokens] of themes) {
          expect(
            contrastRatio(token(tokens, '--subtle-foreground'), token(tokens, '--surface')),
            themeName,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });

      // The status tokens are the design spec's own values, and this case
      // exists to keep them that way. It replaces a contrast floor that
      // used to run --success/--warning/--danger/--info against their -soft
      // fills and every panel they sit on: three of the four drawn values
      // do not clear 4.5:1 as 12px label text, and the kit used to carry a
      // corrected hex for each. The ruling now is the opposite one: a
      // contrast finding is raised with the designer and the drawn value
      // ships, so the guard that belongs here is the one that fails when
      // somebody re-corrects a hex in code instead of in the spec.
      it('the status tokens carry the drawn values in both themes', () => {
        const drawn: Record<string, [light: string, dark: string]> = {
          '--success': ['#059669', '#34d399'],
          '--warning': ['#f59e0b', '#f6c453'],
          '--danger': ['#e11d48', '#fb7185'],
          '--info': ['#2563eb', '#60a5fa'],
          // The fill role beside --danger's text role. Both names carry the
          // same drawn hex per theme and both stay: the split is a naming
          // decision, so pinning only one would let the other drift off it.
          '--destructive': ['#e11d48', '#fb7185'],
        };
        for (const [name, [light, dark]] of Object.entries(drawn)) {
          expect(token(lightTokens, name), `light ${name}`).toBe(light);
          expect(token(darkAttrTokens, name), `dark ${name}`).toBe(dark);
        }
      });

      // The brand-tinted pair: menus' hover/active rows, Badge's accent
      // tone and Bubble all paint --accent-foreground as label text over
      // the --accent fill.
      it('accent-foreground clears 4.5:1 on the accent fill', () => {
        for (const [themeName, tokens] of themes) {
          expect(
            contrastRatio(token(tokens, '--accent-foreground'), token(tokens, '--accent')),
            themeName,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });

      // Solid-fill on-colors, at rest AND on the hover fills: a solid
      // --primary button or badge keeps the same fixed label while
      // swapping the fill under it on hover, so the hover fill needs the
      // same 4.5:1 the resting fill does.
      //
      // The destructive pair used to ride here too and no longer can: the
      // design spec draws a light rose in dark, and white on it measures
      // about 2.7:1. Lowering the floor or nudging the hex would be a
      // kit-side correction of a drawn value, so the pair moved to the
      // literal pin below and the contrast finding goes to the designer.
      it('solid-fill labels clear 4.5:1 at rest and on the hover fills', () => {
        const fills = ['--primary', '--primary-hover'];
        for (const [themeName, tokens] of themes) {
          for (const fill of fills) {
            expect(
              contrastRatio(token(tokens, '--primary-foreground'), token(tokens, fill)),
              `${themeName} --primary-foreground on ${fill}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      // Link text away from the bare page: FieldDescription, EmptyDescription
      // and ItemDescription links (and Badge's link variant on a card) sit on
      // --surface/--card rather than --background, which the link-button case
      // above already covers. Widened deliberately when those consumers moved
      // off --primary (whose dark value fails AA as text) onto
      // --link-foreground (design-notes.md's "Post-review contrast pass") —
      // the button-only scoping note on that case still holds for BUTTON,
      // but the token now has seats on every panel fill.
      it('link text clears 4.5:1 against surface and card', () => {
        for (const [themeName, tokens] of themes) {
          for (const backdrop of ['--surface', '--card']) {
            expect(
              contrastRatio(token(tokens, '--link-foreground'), token(tokens, backdrop)),
              `${themeName} --link-foreground on ${backdrop}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      // --muted has no separation floor of its own: the design spec draws
      // it AT the light page value and AT the dark card value, so it sits
      // flush with its own backdrop by design and any floor above ~1.0
      // would be a kit-side correction of a drawn value. What is pinned
      // instead is the pair of hexes, for the same reason the status case
      // above pins its four.
      // The motion steps are the design spec's own, in the same shape as
      // the status pin above: they are theme-invariant, so they are read
      // off the invariants block rather than a theme one.
      it('carries the drawn duration and easing values', () => {
        const drawn: Record<string, string> = {
          '--duration-micro': '120ms',
          '--duration-standard': '180ms',
          '--duration-panel': '220ms',
          '--duration-tab': '240ms',
          '--ease-standard': 'cubic-bezier(0.2, 0, 0, 1)',
        };
        for (const [name, value] of Object.entries(drawn)) {
          expect(invariantTokens.get(name), name).toBe(value);
        }
      });

      // The chart palette, in the same shape as the status pin: five
      // ordered series steps that change with the theme, and four
      // categorical hues that do not.
      it('the chart palette carries the drawn values', () => {
        const series: Record<string, [light: string, dark: string]> = {
          '--chart-1': ['#e11d48', '#fb7185'],
          '--chart-2': ['#059669', '#34d399'],
          '--chart-3': ['#4e79a7', '#0065e3'],
          '--chart-4': ['#f59e0b', '#f6c453'],
          '--chart-5': ['#2563eb', '#60a5fa'],
        };
        for (const [name, [light, dark]] of Object.entries(series)) {
          expect(token(lightTokens, name), `light ${name}`).toBe(light);
          expect(token(darkAttrTokens, name), `dark ${name}`).toBe(dark);
        }
        const categorical: Record<string, string> = {
          '--chart-category-blue': '#4e79a7',
          '--chart-category-purple': '#b07aa1',
          '--chart-category-brown': '#9c755f',
          '--chart-category-teal': '#499894',
        };
        for (const [name, value] of Object.entries(categorical)) {
          expect(invariantTokens.get(name), name).toBe(value);
        }
      });

      // The chart paints its own chrome (grid, axis, legend) in
      // --muted-foreground, so a series equal to it would be invisible
      // against the chart's own furniture.
      it('keeps the chart chrome colour out of the series palette', () => {
        for (const [themeName, tokens] of themes) {
          const chrome = token(tokens, '--muted-foreground');
          for (const step of ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5']) {
            expect(token(tokens, step), `${themeName} ${step}`).not.toBe(chrome);
          }
        }
      });

      it('the muted fill carries the drawn value in both themes', () => {
        expect(token(lightTokens, '--muted'), 'light --muted').toBe('#f1f5f9');
        expect(token(darkAttrTokens, '--muted'), 'dark --muted').toBe('#0f172a');
      });

      // The sidebar panel, its hairline and its text tone are the design
      // spec's own values in both themes, and this case exists to keep
      // them that way. It replaces a separation floor that required the
      // hairline to stand a measurable step off the panel: the drawn light
      // pair sits at about 1.07:1, and stepping the hairline off the panel
      // to satisfy a floor is exactly the kit-side correction the value
      // rule forbids. What this case now prevents is the opposite of what
      // the retired one enforced.
      it('the sidebar roles carry the drawn values in both themes', () => {
        const drawn: Record<string, [light: string, dark: string]> = {
          '--sidebar': ['#f1f5f9', '#0f172a'],
          '--sidebar-border': ['#e2e8f0', '#334155'],
          '--sidebar-foreground': ['#0f172a', '#ffffff'],
        };
        for (const [name, [light, dark]] of Object.entries(drawn)) {
          expect(token(lightTokens, name), `light ${name}`).toBe(light);
          expect(token(darkAttrTokens, name), `dark ${name}`).toBe(dark);
        }
      });
    });
  });
});
