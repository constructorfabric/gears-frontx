import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest';
import { stubClientRects } from '../../../../__test-utils__/client-rects';
import { declarationMap, extractRules, splitConditionalBlocks } from '../../../../__test-utils__/css-rules';
import styles from './components/data-grid-drag-drop.module.css';
import { buildClonedRowPreview, mountDragPreview, resolveDragPreviewParent } from './drag-preview';

function createRow(): HTMLTableRowElement {
  const table = document.createElement('table');
  const tbody = document.createElement('tbody');
  const row = document.createElement('tr');
  row.innerHTML = '<td>Department</td><td>String</td>';
  tbody.appendChild(row);
  table.appendChild(tbody);
  document.body.appendChild(table);
  onTestFinished(() => table.remove());
  return row;
}

describe('buildClonedRowPreview', () => {
  it('wraps a clone of the row in a table with the given class', () => {
    const row = createRow();

    const preview = buildClonedRowPreview(row, 'preview-class');

    expect(preview.tagName).toBe('TABLE');
    expect(preview.className).toBe('preview-class');
    const clonedRow = preview.querySelector('tbody > tr');
    expect(clonedRow).not.toBeNull();
    expect(clonedRow?.innerHTML).toBe(row.innerHTML);
  });

  it("carries over the source table's classes so size/border styles match", () => {
    const row = createRow();
    row.closest('table')!.className = 'table sizeM';

    const preview = buildClonedRowPreview(row, 'preview-class');

    expect(preview.classList.contains('table')).toBe(true);
    expect(preview.classList.contains('sizeM')).toBe(true);
    expect(preview.classList.contains('preview-class')).toBe(true);
  });

  it('clones the row rather than moving the original', () => {
    const row = createRow();

    const preview = buildClonedRowPreview(row, 'preview-class');

    // The source row stays in its original table.
    expect(row.isConnected).toBe(true);
    expect(preview.querySelector('tr')).not.toBe(row);
  });

  it('pins the preview width to the source row', () => {
    const row = createRow();
    // jsdom does not lay out elements, so stub the measured width.
    row.getBoundingClientRect = () => new DOMRect(0, 0, 250, 40);

    const preview = buildClonedRowPreview(row, 'preview-class');

    expect(preview.style.width).toBe('250px');
  });
});

// jsdom has no Popover API. The stub stands in for a browser that has it, so the preview's
// top-layer branch - the branch such a browser takes - is the branch under test. Whether the
// node is in the document, and what `popover` attribute it carries at the call, is read there,
// since the container is removed again before the assertions run. The stub also models the open
// state, since mountDragPreview reads it back through `matches`: jsdom's own `matches` throws a
// SyntaxError on the unknown pseudo-class ':popover-open'.
function stubPopoverApi() {
  const open = new WeakSet<HTMLElement>();
  const openedConnected: boolean[] = [];
  const openedPopoverAttr: Array<string | null> = [];
  const showPopover: Mock<() => void> = vi.fn<() => void>();
  const realMatches = HTMLElement.prototype.matches;
  // The real method receives the node through `this`, and so does the wrapper that
  // records the connectedness the spy cannot read afterwards.
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    openedConnected.push(this.isConnected);
    openedPopoverAttr.push(this.getAttribute('popover'));
    showPopover();
    open.add(this);
  };
  HTMLElement.prototype.matches = function (this: HTMLElement, selectors: string) {
    if (selectors === ':popover-open') return open.has(this);
    return realMatches.call(this, selectors);
  };
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    Reflect.deleteProperty(HTMLElement.prototype, 'matches');
  });
  return { showPopover, openedConnected, openedPopoverAttr };
}

describe('mountDragPreview', () => {
  // The library hands the offset its own helper computes; these tests use a plain one so the
  // container's inline styles are exactly what the mount wrote.
  const getOffset = () => ({ x: 0, y: 0 });
  const nativeSetDragImage = vi.fn();

  // jsdom lays nothing out, so every element reports an empty client rect
  // list, and the mount's rendered-box guard would fire for every node (see
  // the shared stubClientRects). The stub models a rendered node, the state
  // a browser reaches when the portal container is drawn; a test whose
  // container is not rendered narrows it with `renderedAnswer`.
  let renderedAnswer: (element: HTMLElement) => boolean = () => true;
  beforeEach(() => {
    renderedAnswer = () => true;
    stubClientRects((element) => renderedAnswer(element));
    nativeSetDragImage.mockClear();
  });

  it('lifts the container into the top layer with the popover rule a browser adds undone', () => {
    const { showPopover } = stubPopoverApi();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render: () => undefined,
    });

    const container = parent.firstElementChild;
    expect(container).toHaveAttribute('popover', 'manual');
    // Each declaration undoes one effect of the user-agent [popover] rule: the auto right and
    // bottom of inset: 0, the centring margins, the solid border, the 0.25em padding, the
    // scrollable overflow, the Canvas background and the CanvasText colour.
    const style = container instanceof HTMLElement ? container.style : null;
    expect(style?.right).toBe('auto');
    expect(style?.bottom).toBe('auto');
    expect(style?.margin).toBe('0px');
    expect(style?.borderWidth).toBe('0px');
    expect(style?.padding).toBe('0px');
    expect(style?.overflow).toBe('visible');
    expect(style?.backgroundColor).toBe('transparent');
    expect(style?.color).toBe('inherit');
    expect(showPopover).toHaveBeenCalledOnce();
    cleanup();
  });

  it('carries the class whose stylesheet rule hides its backdrop', () => {
    stubPopoverApi();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render: () => undefined,
    });
    const container = parent.firstElementChild;
    cleanup();

    expect(container).toHaveClass(styles.dragPreviewTopLayer);
  });

  it('opens in the top layer once, on the connected container, before the browser is handed it', async () => {
    const { showPopover, openedConnected, openedPopoverAttr } = stubPopoverApi();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render: () => undefined,
    });
    // The cleanup unbinds the drag monitor and removes the container: it must not stay bound
    // into the tests that run after this one.
    onTestFinished(cleanup);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(showPopover).toHaveBeenCalledOnce();
    expect(openedConnected).toEqual([true]);
    // A browser throws on an open of a node with no `popover` attribute, so the attribute has to
    // be on the node before the call reads it.
    expect(openedPopoverAttr).toEqual(['manual']);
    const [setDragImageCall] = nativeSetDragImage.mock.invocationCallOrder;
    expect(showPopover.mock.invocationCallOrder[0]).toBeLessThan(setDragImageCall);
  });

  // An opening that is cancelled does not throw: showPopover returns and the node stays closed,
  // which the user-agent [popover] rule hides. It has to end like an open that throws. The open
  // state is read back through `matches`: after a cancelled opening it answers false, and an
  // engine that does not know the selector throws a SyntaxError on it. `answerPopoverOpen`
  // stands for either.
  function stubFailedOpenRead(answerPopoverOpen: () => boolean) {
    const showPopover = vi.fn(function (this: HTMLElement) {});
    HTMLElement.prototype.showPopover = showPopover as unknown as typeof HTMLElement.prototype.showPopover;
    const realMatches = HTMLElement.prototype.matches;
    HTMLElement.prototype.matches = function (this: HTMLElement, selectors: string) {
      if (selectors === ':popover-open') return answerPopoverOpen();
      return realMatches.call(this, selectors);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
      Reflect.deleteProperty(HTMLElement.prototype, 'matches');
    });
    return showPopover;
  }

  it('is removed, and not rendered into, when the open returns with the node closed: the browser keeps its own image', async () => {
    const showPopover = stubFailedOpenRead(() => false);
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());
    const render = vi.fn(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render,
    });
    // The failed open removes the node before the mount returns, not on a later task.
    expect(parent.childElementCount).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(showPopover).toHaveBeenCalledOnce();
    // Nothing is rendered into a hidden node, the node is off the document, and the microtask
    // hands the browser nothing, which keeps its own drag image.
    expect(render).not.toHaveBeenCalled();
    expect(parent.childElementCount).toBe(0);
    expect(nativeSetDragImage).not.toHaveBeenCalled();
    // The returned cleanup of a failed mount is safe to call, twice included.
    expect(() => {
      cleanup();
      cleanup();
    }).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('[DataGrid] The drag preview stayed closed: its opening was cancelled.');
  });

  it('takes the same failed path when the engine does not know the open-state selector', async () => {
    // An engine without the selector in its CSS support throws a SyntaxError on the read, after
    // a successful open: that read must not throw out of the mount either.
    const showPopover = stubFailedOpenRead(() => {
      throw new DOMException("unknown pseudo-class selector ':popover-open'", 'SyntaxError');
    });
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());
    const render = vi.fn(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render,
    });
    // The failed open removes the node before the mount returns, not on a later task.
    expect(parent.childElementCount).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(showPopover).toHaveBeenCalledOnce();
    expect(render).not.toHaveBeenCalled();
    expect(parent.childElementCount).toBe(0);
    expect(nativeSetDragImage).not.toHaveBeenCalled();
    expect(() => {
      cleanup();
      cleanup();
    }).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be opened in the top layer'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('SyntaxError'));
  });

  it('is removed, and not rendered into, when the container gives the node no client rects: the browser keeps its own image', async () => {
    stubPopoverApi();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());
    // What a container under a closed native dialog or a `display: none` ancestor gives the node:
    // an open top-layer node with no client rect. The stub answers that for the mount's node,
    // which sits directly in the test's parent.
    renderedAnswer = (element) => element.parentElement !== parent;
    const render = vi.fn(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render,
    });
    // The node without a box comes off the document before the mount returns, the same path a
    // cancelled open takes, so nothing is rendered into it and nothing is handed over.
    expect(parent.childElementCount).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(render).not.toHaveBeenCalled();
    expect(parent.childElementCount).toBe(0);
    expect(nativeSetDragImage).not.toHaveBeenCalled();
    expect(() => {
      cleanup();
      cleanup();
    }).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    // The mount path reports the failure the same way the capture path does:
    // the container or an ancestor above it is not rendered or is hidden, so
    // a container under a `visibility: hidden` ancestor is named right too.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no rendered box'));
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('its portal container or an ancestor is not rendered or is hidden'),
    );
  });

  it('is not handed to the browser when it computes hidden at capture time, without the Popover API', async () => {
    // A `visibility: hidden` ancestor leaves the node with geometry but nothing painted, and an
    // engine takes it for the drag image all the same. Without the Popover API the node is a plain
    // child of the body path's parent, so the read that catches it is the capture microtask's.
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());
    const render = vi.fn(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    const realGetComputedStyle = getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      if (element instanceof HTMLElement && element.parentElement === parent) {
        return { visibility: 'hidden' } as unknown as CSSStyleDeclaration;
      }
      return realGetComputedStyle(element as Element, pseudo);
    });
    onTestFinished(() => spy.mockRestore());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The node is rendered into, and dropped again at capture, so the browser keeps its own
    // image and nothing is left behind.
    expect(render).toHaveBeenCalledOnce();
    expect(nativeSetDragImage).not.toHaveBeenCalled();
    expect(parent.childElementCount).toBe(0);
    // The capture path reports the failure the same way the mount path does.
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('no rendered box at capture time'),
    );
    expect(() => cleanup()).not.toThrow();
  });

  it('stays in its parent, is rendered into, and is handed to the browser, when the open leaves it open', async () => {
    stubPopoverApi();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());
    const render = vi.fn(() => undefined);

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render,
    });
    onTestFinished(cleanup);
    const container = parent.firstElementChild;
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The counterpart of the failed opens: an open that leaves the node open keeps the node in
    // its parent, and the mount renders into it and hands it to the browser.
    expect(container?.isConnected).toBe(true);
    expect(render).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledWith(container);
    expect(nativeSetDragImage).toHaveBeenCalledOnce();
    expect(nativeSetDragImage).toHaveBeenCalledWith(container, 0, 0);
    cleanup();
  });

  it('is not opened, and not handed to the browser, when the parent is out of the document', async () => {
    const { showPopover } = stubPopoverApi();
    const detached = document.createElement('div');

    mountDragPreview({
      parent: detached,
      nativeSetDragImage,
      getOffset,
      render: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    // showPopover throws on a node out of the document, and the container in a detached parent
    // is disconnected when the microtask runs, so the browser keeps its own drag image.
    expect(showPopover).not.toHaveBeenCalled();
    expect(nativeSetDragImage).not.toHaveBeenCalled();
    expect(detached.childElementCount).toBe(0);
  });

  it('is removed, and not rendered into, when the open throws: the browser keeps its own image', async () => {
    // A connected node can fail to open anyway: a portal container in a document that is not
    // fully active (a ref left pointing at the body of an iframe that has since navigated) is
    // connected to its own inactive document, and showPopover throws InvalidStateError there.
    const showPopover = vi.fn(() => {
      throw new DOMException('Not opened: the browsing context is not active.', 'InvalidStateError');
    });
    HTMLElement.prototype.showPopover =
      showPopover as unknown as typeof HTMLElement.prototype.showPopover;
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    });
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());
    const render = vi.fn(() => undefined);

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render,
    });
    // The failed open removes the node before the mount returns, not on a later task.
    expect(parent.childElementCount).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(showPopover).toHaveBeenCalledOnce();
    // Nothing is rendered into a node that will never be shown, the node is off the document,
    // and the microtask hands the browser nothing, which keeps its own drag image.
    expect(render).not.toHaveBeenCalled();
    expect(parent.childElementCount).toBe(0);
    expect(nativeSetDragImage).not.toHaveBeenCalled();
    // The returned cleanup of a failed mount is safe to call, twice included.
    expect(() => {
      cleanup();
      cleanup();
    }).not.toThrow();
  });

  it('is removed by the cleanup, which leaves the top layer with it', () => {
    stubPopoverApi();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render: () => undefined,
    });
    const container = parent.firstElementChild;
    expect(container).not.toBeNull();

    cleanup();

    expect(container?.isConnected).toBe(false);
    expect(parent.childElementCount).toBe(0);
  });

  it('is a plain child of its parent, with no popover attribute, without the Popover API', async () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    onTestFinished(() => parent.remove());

    const cleanup = mountDragPreview({
      parent,
      nativeSetDragImage,
      getOffset,
      render: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const container = parent.firstElementChild;
    expect(container).not.toHaveAttribute('popover');
    // The node keeps one form in both branches, so the class is on it here too, where no
    // stylesheet rule matches it.
    expect(container).toHaveClass(styles.dragPreviewTopLayer);
    expect(nativeSetDragImage).toHaveBeenCalledOnce();
    cleanup();
  });
});

describe('resolveDragPreviewParent', () => {
  // The outcome table of the resolver, one case per input, in both forms: with the Popover API
  // the resolved container is used as it is, without it every container gives way to <body>.
  // An explicit null keeps null in both, so the drag keeps the browser's own image.
  it('uses the container the grid resolves, with the Popover API', () => {
    stubPopoverApi();
    const element = document.createElement('div');
    const root = document.createElement('div').attachShadow({ mode: 'open' });
    expect(resolveDragPreviewParent(element)).toBe(element);
    expect(resolveDragPreviewParent({ current: element })).toBe(element);
    expect(resolveDragPreviewParent(root)).toBe(root);
  });

  it('sends the preview to the body for every container, with the Popover API absent', () => {
    const element = document.createElement('div');
    const root = document.createElement('div').attachShadow({ mode: 'open' });
    expect(resolveDragPreviewParent(element)).toBe(document.body);
    expect(resolveDragPreviewParent({ current: element })).toBe(document.body);
    expect(resolveDragPreviewParent(root)).toBe(document.body);
  });

  it('gives the body for an unset container, with and without the Popover API', () => {
    stubPopoverApi();
    expect(resolveDragPreviewParent(undefined)).toBe(document.body);
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    expect(resolveDragPreviewParent(undefined)).toBe(document.body);
  });

  it('gives the body for an empty ref, whose target is not there yet, in both branches', () => {
    stubPopoverApi();
    expect(resolveDragPreviewParent({ current: null })).toBe(document.body);
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    expect(resolveDragPreviewParent({ current: null })).toBe(document.body);
  });

  it('keeps an explicit null with and without the Popover API', () => {
    stubPopoverApi();
    expect(resolveDragPreviewParent(null)).toBeNull();
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    expect(resolveDragPreviewParent(null)).toBeNull();
  });
});

/*
 * The rule of the drag and drop stylesheet that hides the preview node's backdrop. Read from the
 * source the way popover.test.tsx reads its module: jsdom computes no cascade, so the drawn
 * effect is provable only against the declared rule. The selector is spelled out in the source's
 * local name, which the module's build hashes in tests and in a build alike.
 */
describe('the drag and drop stylesheet', () => {
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'components/data-grid-drag-drop.module.css'),
    'utf8',
  );
  const rules = extractRules(source);

  it('hides the backdrop of the preview node', () => {
    // What links the rule to the node is the local name: the class test above checks that the
    // node carries `styles.dragPreviewTopLayer`, and this test looks the same local name up in
    // the stylesheet source. extractRules flattens conditional blocks, so the lookup runs on the
    // unconditional part of the source: the rule has to stand outside every @media, @supports
    // and @container block for the kit to hide the backdrop in every medium.
    const { base } = splitConditionalBlocks(source);
    const backdrop = extractRules(base).find(
      (rule) => rule.selector === '.dragPreviewTopLayer::backdrop',
    );
    expect(backdrop).toBeDefined();
    expect(backdrop ? declarationMap(backdrop.body).get('display') : undefined).toBe('none');
  });

  it("targets no backdrop but a class compound's, the preview node's among them", () => {
    const backdropSelectors = rules
      .filter((rule) => rule.selector.includes('::backdrop'))
      .map((rule) => rule.selector);
    // The strict shape checks that every backdrop rule of this module is scoped to a single
    // class of the module, so none reaches a backdrop the kit does not own (an application's
    // dialog or popover).
    for (const selector of backdropSelectors) {
      expect(selector).toMatch(/^\.[A-Za-z][\w-]*::backdrop$/);
    }
    expect(backdropSelectors).toContain('.dragPreviewTopLayer::backdrop');
  });
});
