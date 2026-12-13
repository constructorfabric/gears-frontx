import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * A lightweight rule splitter, not a real CSS parser — shared by every test
 * that reads selector/declaration pairs out of a stylesheet (tokens.test.ts's
 * token-scale and theme-sync guards, button.test.tsx's focus-ring contrast
 * guard). Matches each innermost `selector { declarations-without-nested-braces }`
 * pair. An @media/@keyframes wrapper's own `{` never closes before hitting
 * the nested rule's `{`, so `[^{}]*` fails to match it and the wrapper is
 * skipped on its own — only real declaration blocks come out of this.
 * Comments are stripped first: otherwise the "selector" capture (which runs
 * back to the previous `}`) swallows whatever comment precedes the rule, and
 * prose mentioning a dotted filename (`theme.css`, `tokens.test.ts`) parses
 * as a bogus leading class.
 */

export interface CssRule {
  selector: string;
  body: string;
}

export function extractRules(css: string): CssRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  return Array.from(withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
    selector: (match[1] ?? '').trim(),
    // The trailing `}` the outer match consumes is put back onto the end
    // of `body` (not just left out) so a declaration-scanning regex can
    // use `[;}]` as its terminator and still catch a rule's LAST
    // declaration when it has no trailing semicolon (`padding: 12px }` —
    // valid CSS, invisible to a `;`-only terminator; see
    // tokens.test.ts's metric-scale guard, the case this was fixed for).
    body: `${match[2] ?? ''}}`,
  }));
}

export interface CssDeclaration {
  prop: string;
  value: string;
}

/*
 * Every declaration in a rule's body, in source order — custom properties
 * (`--foo: ...`, `--_foo: ...`) and ordinary properties (`color: ...`) alike, since
 * `[a-z-]` as the first character class matches both a letter and the
 * leading `-` of `--foo`, and `_` is in the rest of it for the private
 * form `--_foo`.
 *
 * `[;}]` as the terminator, not `;` alone: a rule's last declaration is
 * valid CSS without a trailing semicolon (`padding: 12px }`), and a
 * `;`-only terminator never matches that declaration at all — silently
 * exempting it from whatever the caller checks. `body` always ends in `}`
 * (see extractRules), so this terminator always finds the end of the last
 * declaration whether or not the source had a semicolon there. The value
 * capture excludes both terminators so a `}`-terminated value doesn't carry
 * the brace along.
 *
 * The array is the primitive, not the map below: a guard scanning for a
 * banned value has to see BOTH declarations of a twice-declared property,
 * since collapsing to the winning one would hide the loser from the scan.
 */
export function declarations(body: string): CssDeclaration[] {
  return Array.from(body.matchAll(/([a-z-][a-z0-9_-]*)\s*:\s*([^;}]+)[;}]/g), (match) => ({
    prop: match[1] ?? '',
    value: (match[2] ?? '').trim(),
  }));
}

/*
 * The same declarations as a name->value map, for callers comparing two
 * blocks token by token. Last declaration of a given name wins, matching
 * how the cascade would resolve two declarations of one property in a rule.
 */
export function declarationMap(body: string): Map<string, string> {
  return new Map(declarations(body).map(({ prop, value }) => [prop, value]));
}

/*
 * Reads one stylesheet and answers "what does this exact selector declare
 * for this property". For the tests that pin a drawn value jsdom cannot
 * compute (no layout). The FIRST rule with the selector is read, so a
 * selector repeated inside an @media block resolves to its plain copy.
 */
export function declaredIn(
  moduleUrl: string,
  file: string,
): (selector: string, prop: string) => string | undefined {
  // `moduleUrl` is the calling test's `import.meta.url`, and `file` sits
  // beside it. Not `new URL(file, import.meta.url)`: Vite rewrites that
  // pattern into an asset URL, which is no file path.
  const rules = extractRules(readFileSync(join(dirname(fileURLToPath(moduleUrl)), file), 'utf8'));
  return (selector, prop) => {
    const rule = rules.find((candidate) => candidate.selector === selector);
    return rule ? declarationMap(rule.body).get(prop) : undefined;
  };
}

export interface AtRuleBlock {
  /** The at-rule's prelude, e.g. `@media (forced-colors: active)`. */
  prelude: string;
  /** The text between the block's braces. */
  inner: string;
}

/*
 * extractRules flattens nesting, so a rule inside `@media` or `@supports`
 * comes out beside the unconditional ones. A guard that has to tell them
 * apart splits the source here first: `base` is the source with every
 * `@media`, `@supports` and `@container` block cut out wherever it sits (at
 * the top level or inside another at-rule such as `@layer`; a conditional
 * block inside another one stays in the outer block's `inner`), comments
 * removed, and `blocks` holds each cut block, so extractRules(base) sees
 * only the rules that always apply and extractRules(block.inner) the ones
 * under a condition. Other at-rules (`@property`, `@keyframes`, `@layer`)
 * stay in `base`.
 */
export function splitConditionalBlocks(css: string): { base: string; blocks: AtRuleBlock[] } {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const blocks: AtRuleBlock[] = [];
  let base = '';
  let index = 0;
  const opening = /@(?:media|supports|container)\b[^{]*\{/g;
  for (let match = opening.exec(source); match; match = opening.exec(source)) {
    let depth = 1;
    let end = opening.lastIndex;
    while (depth > 0 && end < source.length) {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}') depth -= 1;
      end += 1;
    }
    base += source.slice(index, match.index);
    blocks.push({ prelude: match[0].slice(0, -1).trim(), inner: source.slice(opening.lastIndex, end - 1) });
    index = end;
    opening.lastIndex = end;
  }
  base += source.slice(index);
  return { base, blocks };
}
