import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom has no layout engine, so a rendered-component test cannot observe how the measured label's
// box sizes, where the visible label sits in the inline flow, or whether the box renders its label
// as generated content -- all are properties of the CSS text. Reading the source directly is the
// regression guard that's actually reachable.
const here = dirname(fileURLToPath(import.meta.url));

describe('data-grid-header-cell.module.css -- the measured header label box', () => {
  const css = readFileSync(join(here, 'data-grid-header-cell.module.css'), 'utf-8');

  function declarationsOf(className: string): string {
    const match = new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`).exec(css);
    expect(match, `.${className} is declared`).toBeTruthy();
    return match![1];
  }

  it('holds the box out of the row at a zero-size clipped wrapper, so it is not the visible label', () => {
    // The measurement observer watches the box's own size, so the wrapper must neither paint nor
    // take part in the row's flow: an in-flow, painted box here would be a second visible label.
    const rule = declarationsOf('labelMeasure');
    expect(rule).toMatch(/position\s*:\s*absolute/);
    expect(rule).toMatch(/inline-size\s*:\s*0/);
    expect(rule).toMatch(/overflow\s*:\s*hidden/);
    expect(rule).toMatch(/visibility\s*:\s*hidden/);
  });

  it("lays the box out at the label's full max-content width, which the nowrap clamp does not constrain", () => {
    // The box's own size is the label's full laid-out width, so a web font swap that the clamp
    // hides from the wrapper and the content span reports here. Without `max-content` the box
    // shrinks to the available width like any in-flow box and reports the column's width instead
    // of the label's.
    const rule = declarationsOf('labelMeasureBox');
    expect(rule).toMatch(/inline-size\s*:\s*max-content/);
    expect(rule).toMatch(/white-space\s*:\s*nowrap/);
  });

  it('makes the box a block, whose size an inline box never takes or reports', () => {
    // `inline-size` applies to no non-replaced inline box, and a size observer watching one reads
    // an empty content rect from it, so an inline display here would silence the re-measure the
    // box exists for: a late font swap would change the label's width with nothing to report it.
    const rule = declarationsOf('labelMeasureBox');
    expect(rule).toMatch(/display\s*:\s*block/);
  });

  it('renders the measured label as generated content from its attribute, with no text node', () => {
    // The box carries the label in the `data-grid-header-label-measure` attribute and paints it
    // through `content: attr(...)`: generated content has no DOM text node, so the cell's
    // textContent stays the visible label's once. A text-node child in the JSX would put the label
    // into the cell's subtree twice, and a text query over the document would find it twice.
    const ruleMatch = /\.labelMeasureBox::before\s*\{([^}]*)\}/.exec(css);
    expect(ruleMatch, '.labelMeasureBox::before is declared').toBeTruthy();
    expect(ruleMatch![1]).toMatch(
      /content\s*:\s*attr\(\s*data-grid-header-label-measure\s*\)/,
    );
  });

  it('declares no atomic inline box that would carry the visible label under the truncating span', () => {
    // The visible label must stay in the inline flow that the cell's `.content` span truncates:
    // `text-overflow` cuts inline content line by line, but hides an atomic inline box
    // (inline-block and its siblings) whole at the clip edge, which loses the ellipsis for every
    // column narrower than its label. No rule of this stylesheet may turn the label into one.
    expect(css).not.toMatch(/display\s*:\s*inline-(block|flex|grid|table)/);
  });

  it('declares no font or text property the visible label would not share', () => {
    // The generated content inherits its font from `.contentRow`, the same ancestor the visible
    // label inherits it from, only while the box adds no font or text declaration of its own: any
    // one here would lay the measured label out at a width the visible label never takes, and the
    // floor would stand at a width no one renders. `white-space: nowrap` is the exception both
    // sides share -- the visible label takes it from the cell's overflow rule.
    const boxRule = declarationsOf('labelMeasureBox');
    const beforeRule = /\.labelMeasureBox::before\s*\{([^}]*)\}/.exec(css)![1];
    for (const rule of [boxRule, beforeRule]) {
      expect(rule).not.toMatch(/font-/);
      expect(rule).not.toMatch(/letter-spacing|word-spacing|line-height|text-transform/);
    }
  });
});
