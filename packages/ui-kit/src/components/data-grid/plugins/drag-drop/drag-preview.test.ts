import { beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest';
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
// node was in the document at the call is read there, since the container is removed again
// before the assertions run.
function stubPopoverApi() {
  const openedConnected: boolean[] = [];
  const showPopover: Mock<() => void> = vi.fn<() => void>();
  // The real method receives the node through `this`, and so does the wrapper that
  // records the connectedness the spy cannot read afterwards.
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    openedConnected.push(this.isConnected);
    showPopover();
  };
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  });
  return { showPopover, openedConnected };
}

describe('mountDragPreview', () => {
  // The library hands the offset its own helper computes; these tests use a plain one so the
  // container's inline styles are exactly what the mount wrote.
  const getOffset = () => ({ x: 0, y: 0 });
  const nativeSetDragImage = vi.fn();

  beforeEach(() => {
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

  it('opens in the top layer once, on the connected container, before the browser is handed it', async () => {
    const { showPopover, openedConnected } = stubPopoverApi();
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
    const [setDragImageCall] = nativeSetDragImage.mock.invocationCallOrder;
    expect(showPopover.mock.invocationCallOrder[0]).toBeLessThan(setDragImageCall);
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
    expect(nativeSetDragImage).toHaveBeenCalledOnce();
    cleanup();
  });
});

describe('resolveDragPreviewParent', () => {
  // The two forms the resolution runs in: with the Popover API the resolved container is used,
  // without it the preview goes to <body>; an explicit null keeps the browser's own image in
  // both.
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

  it('keeps an explicit null with and without the Popover API', () => {
    stubPopoverApi();
    expect(resolveDragPreviewParent(null)).toBeNull();
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    expect(resolveDragPreviewParent(null)).toBeNull();
  });
});
