import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { stubClientRects } from '../../../../__test-utils__/client-rects';
import { render } from '../../../../__test-utils__/render-with-user';
import { Dialog, DialogContent } from '../../../dialog/dialog';
import { PortalContainerProvider } from '../../../portal-container/portal-container';
import { DataGrid } from '../../data-grid';
import type { DataGridLoadResult } from '../../data-grid-types';
import { messages } from '../../messages';
import { useDataGrid } from '../../services/core/data-grid-context';
import type { DataGridTableColumn } from '../../services/table/table-types';
import { DataGridRowClickPlugin } from '../row-click/row-click-plugin';
import { DataGridRowSelectPlugin } from '../row-select/row-select-plugin';
import { DataGridTableTreePlugin } from '../table-tree/table-tree-plugin';
import styles from './components/data-grid-drag-drop.module.css';
import { createDataGridDragDropPlugin, executeHandleDrop } from './drag-drop-plugin';
import type { DataGridDragDropPluginApi, DataGridDropLoadingState } from './drag-drop-types';

vi.stubGlobal(
  'ResizeObserver',
  vi.fn(function () {
    return { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
  }),
);

interface Item {
  id: number;
  name: string;
  parent_id?: number | null;
}

const data: Item[] = [
  { id: 1, name: 'Alpha' },
  { id: 2, name: 'Beta' },
  { id: 3, name: 'Gamma' },
];

const columns: DataGridTableColumn<Item>[] = [{ id: 'name', label: 'Name' }];

function load(): Promise<DataGridLoadResult<Item>> {
  return Promise.resolve({ results: data, total: data.length });
}

// jsdom has no drag and drop and no layout, so a drag is the sequence of events the drag library
// listens for, sent to the element under the "pointer". The library finds that element with
// `document.elementsFromPoint`, which jsdom does not have, and works out the edge of a row from
// `getBoundingClientRect` and the event's `clientY`, so the test supplies each of them.
const rowHeight = 40;

function layOutRows(rows: HTMLElement[]) {
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => new DOMRect(0, index * rowHeight, 300, rowHeight);
  });
}

function createDragSession() {
  // The preview is built, handed to `setDragImage` and torn down within a frame, so it is copied
  // at the moment it is handed over.
  const previews: Node[] = [];
  // Where the preview sat in the document at that moment, and the element itself.
  const previewParents: Array<Node | null> = [];
  const previewElements: Element[] = [];
  const dataTransfer = {
    setDragImage: vi.fn((element: Element) => {
      previews.push(element.cloneNode(true));
      previewParents.push(element.parentNode);
      previewElements.push(element);
    }),
    setData: vi.fn(),
    getData: vi.fn(),
    types: [],
    effectAllowed: 'all',
    dropEffect: 'move',
  };
  let under: Element | null = null;
  let active = false;
  document.elementsFromPoint = () => (under ? [under] : []);

  async function send(type: 'dragStart' | 'dragEnter' | 'dragOver' | 'drop' | 'dragEnd', target: Element, clientY: number) {
    // jsdom has no DragEvent, so the event is a plain one and its coordinates are put on by hand.
    const event = createEvent[type](target, { dataTransfer });
    Object.defineProperties(event, { clientX: { value: 20 }, clientY: { value: clientY } });
    await act(async () => {
      fireEvent(target, event);
      // The library reports the start of a drag and the move over a target on the next frame.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
  }

  return {
    dataTransfer,
    previews,
    previewParents,
    previewElements,
    /** Starts dragging a row, by its handle unless `from` is the element the pointer is on. */
    async start(row: HTMLElement, from: Element | null = row.querySelector('[data-drag-handle]')) {
      under = from;
      active = true;
      await send('dragStart', row, rowHeight / 2);
    },
    /** Moves the pointer over `target`, `clientY` pixels down the page. */
    async over(target: Element, clientY = rowHeight / 2) {
      under = target;
      await send('dragEnter', target, clientY);
      await send('dragOver', target, clientY);
    },
    async drop() {
      if (!under) throw new Error('Nothing is under the pointer to drop on');
      const target = under;
      await send('drop', target, rowHeight / 2);
      active = false;
    },
    /** Ends a drag that was never dropped, so the next test does not start in the middle of one. */
    async end() {
      if (active) await send('dragEnd', document.body, 0);
      active = false;
      under = null;
    },
  };
}

type Session = ReturnType<typeof createDragSession>;

let session: Session;

beforeEach(() => {
  session = createDragSession();
});

afterEach(async () => {
  await session.end();
  Reflect.deleteProperty(document, 'elementsFromPoint');
});

async function bodyRows() {
  const table = await screen.findByRole('table');
  await screen.findByText('Alpha');
  const rows = within(table)
    .getAllByRole('row')
    .filter((row) => row.closest('tbody'));
  layOutRows(rows);
  return rows;
}

function renderGrid(name: string, plugins: ReactNode) {
  return render(
    <DataGrid name={name} persistent="memory" load={load} columns={columns}>
      {plugins}
    </DataGrid>,
  );
}

describe('createDataGridDragDropPlugin', () => {
  describe('the handle', () => {
    it('is the first cell of every body row and makes the row draggable', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_handle', <DragDrop />);
      const rows = await bodyRows();

      expect(rows).toHaveLength(3);
      for (const row of rows) {
        const [first] = within(row).getAllByRole('cell');
        const handle = within(first).getByLabelText(messages.dragDrop.dragHandle);
        expect(handle).toHaveAttribute('data-drag-handle');
        expect(row).toHaveAttribute('draggable', 'true');
      }
    });

    it('comes before the columns the other plugins add at the start', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_handle_order', (
        <>
          <DataGridRowSelectPlugin />
          <DragDrop />
        </>
      ));
      const [row] = await bodyRows();

      const [first, second] = within(row).getAllByRole('cell');
      expect(within(first).getByLabelText(messages.dragDrop.dragHandle)).toBeInTheDocument();
      expect(within(second).getByRole('checkbox')).toBeInTheDocument();
    });

    it('is marked to ignore row clicks, so pressing it does not click a row', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_handle_ignore', <DragDrop />);
      const [row] = await bodyRows();

      expect(within(row).getByLabelText(messages.dragDrop.dragHandle)).toHaveAttribute(
        'data-grid-row-ignore-click',
      );
    });

    it('is the only place a row can be dragged by', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_handle_only', <DragDrop />);
      const [row] = await bodyRows();

      await session.start(row, within(row).getByText('Alpha'));

      expect(row).not.toHaveClass(styles.dragRowDragging);
      expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
    });

    it('lets a pointer press and release on it pass without a drag', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      const { user } = renderGrid('drag_drop_press', <DragDrop />);
      const [row] = await bodyRows();

      await user.pointer({ keys: '[MouseLeft>]', target: within(row).getAllByRole('cell')[0] });
      await user.pointer({ keys: '[/MouseLeft]', target: within(row).getAllByRole('cell')[0] });

      expect(onDrop).not.toHaveBeenCalled();
      expect(row.className).not.toContain(styles.dragRowDragging);
    });
  });

  describe('dragging a row', () => {
    it('tints the dragged row and the row it is over, and marks the edge it was entered by', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_states', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);
      expect(rows[0]).toHaveClass(styles.dragRowDragging);

      // Entered by the upper half of the row, the line is on its top edge.
      await session.over(rows[1], rowHeight + 5);
      expect(rows[1]).toHaveClass(styles.dragRowDropping, styles.dragRowDropIndicatorTop);
      expect(rows[1]).not.toHaveClass(styles.dragRowDropIndicatorBottom);

      // Moving on to another row takes the marks off this one, and this row's line is on its
      // bottom edge when the pointer came in by the lower half.
      await session.over(rows[2], 2 * rowHeight + rowHeight - 5);
      expect(rows[1]).not.toHaveClass(styles.dragRowDropping);
      expect(rows[1]).not.toHaveClass(styles.dragRowDropIndicatorTop);
      expect(rows[2]).toHaveClass(styles.dragRowDropping, styles.dragRowDropIndicatorBottom);
      expect(rows[2]).not.toHaveClass(styles.dragRowDropIndicatorTop);
    });

    it('switches the rows\' hover tint off for as long as a row is dragged', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_hover_off', <DragDrop />);
      const rows = await bodyRows();
      const content = screen.getByRole('table').closest(`.${styles.content}`)!;
      expect(content).not.toHaveClass(styles.contentDragging);

      await session.start(rows[0]);
      expect(content).toHaveClass(styles.contentDragging);

      await session.over(rows[1]);
      await session.drop();
      expect(content).not.toHaveClass(styles.contentDragging);
    });

    it('clears every mark when the drag is dropped', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_clear', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);
      await session.over(rows[1]);
      await session.drop();

      for (const row of rows) {
        expect(row).not.toHaveClass(styles.dragRowDragging);
        expect(row).not.toHaveClass(styles.dragRowDropping);
        expect(row).not.toHaveClass(styles.dragRowDropIndicatorTop);
      }
    });

    it('clears every mark, and still drags the next time, when onDrop throws', async () => {
      // The error is rethrown in a microtask; catch it there rather than let it fail the run.
      const thrown: unknown[] = [];
      const queue = globalThis.queueMicrotask.bind(globalThis);
      const spy = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) =>
        queue(() => {
          try {
            callback();
          } catch (error) {
            thrown.push(error);
          }
        }),
      );
      const onDrop = vi.fn(() => {
        throw new Error('The app failed');
      });
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_throws', <DragDrop />);
      const rows = await bodyRows();

      try {
        await session.start(rows[0]);
        await session.over(rows[1]);
        await session.drop();
        await session.start(rows[0]);
        await session.over(rows[2], 2 * rowHeight + 5);
        await session.drop();
      } finally {
        spy.mockRestore();
      }

      expect(onDrop).toHaveBeenCalledTimes(2);
      expect(thrown).toEqual([new Error('The app failed'), new Error('The app failed')]);
      expect(rows[0]).not.toHaveClass(styles.dragRowDragging);
      expect(rows[0].closest(`.${styles.content}`)).not.toHaveClass(styles.contentDragging);
    });

    it('calls onDrop with the dragged item and the item of the row it was dropped on', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_drop_on_row', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);
      await session.over(rows[2], 2 * rowHeight + 5);
      await session.drop();

      expect(onDrop).toHaveBeenCalledOnce();
      expect(onDrop.mock.calls[0][0]).toMatchObject({ item: data[0], target: data[2] });
    });

    it('hands onDrop the plugin context, so it can refresh the grid', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_context', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);
      await session.over(rows[1]);
      await session.drop();

      expect(onDrop.mock.calls[0][0]).toEqual(
        expect.objectContaining({ refresh: expect.any(Function), triggerLoad: expect.any(Function) }),
      );
    });

    it('calls onDrop with a null target when it is dropped on the grid and not on a row', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_root', <DragDrop />);
      const rows = await bodyRows();
      const content = screen.getByRole('table').closest(`.${styles.content}`)!;

      await session.start(rows[0]);
      // The drag begins over its own row, which is not a target of its own, so the grid is the
      // target from the start and nothing is reported until the pointer goes somewhere else.
      await session.over(rows[1]);
      expect(content).not.toHaveClass(styles.contentRootDropping);
      await session.over(content);
      // The grid outlines itself while it is the target.
      expect(content).toHaveClass(styles.contentRootDropping);
      await session.drop();

      expect(onDrop).toHaveBeenCalledOnce();
      expect(onDrop.mock.calls[0][0]).toMatchObject({ item: data[0], target: null });
      expect(content).not.toHaveClass(styles.contentRootDropping);
    });

    it('does not take a row as its own target: a drop on itself lands on the grid, with a null target', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_self', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[1]);
      await session.over(rows[1], rowHeight + 5);
      expect(rows[1]).not.toHaveClass(styles.dragRowDropping);
      await session.drop();

      // The row refuses itself, but the grid around it does not, so the drop reaches that.
      expect(onDrop).toHaveBeenCalledOnce();
      expect(onDrop.mock.calls[0][0]).toMatchObject({ item: data[1], target: null });
    });

    it('does not call onDrop for a drop outside the grid', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_outside', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);
      await session.over(document.body);
      await session.drop();

      expect(onDrop).not.toHaveBeenCalled();
      expect(rows[0]).not.toHaveClass(styles.dragRowDragging);
    });
  });

  describe('a drop that takes time', () => {
    it('shows a spinner in the dragged row\'s handle until the promise settles', async () => {
      let finish: () => void = () => {};
      const onDrop = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_async', <DragDrop />);
      const rows = await bodyRows();
      const handleOf = (row: HTMLElement) => within(row).getByLabelText(messages.dragDrop.dragHandle);

      await session.start(rows[0]);
      await session.over(rows[1]);
      await session.drop();

      expect(within(handleOf(rows[0])).getByRole('status')).toBeInTheDocument();
      expect(handleOf(rows[0])).toHaveClass(styles.dragHandlerLoading);
      expect(within(handleOf(rows[1])).queryByRole('status')).toBeNull();

      await act(async () => finish());

      await waitFor(() => expect(within(handleOf(rows[0])).queryByRole('status')).toBeNull());
      expect(handleOf(rows[0])).not.toHaveClass(styles.dragHandlerLoading);
    });

    it('shows no spinner when onDrop does not return a promise', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_sync', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);
      await session.over(rows[1]);
      await session.drop();

      expect(within(rows[0]).queryByRole('status')).toBeNull();
    });

    it('stops the spinner when the promise rejects, without an unhandled rejection', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const onDrop = vi.fn(() => Promise.reject(new Error('The server said no')));
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
        renderGrid('drag_drop_rejects', <DragDrop />);
        const rows = await bodyRows();

        await session.start(rows[0]);
        await session.over(rows[1]);
        await session.drop();

        await waitFor(() => expect(within(rows[0]).queryByRole('status')).toBeNull());
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  describe('the drag preview', () => {
    // jsdom has no Popover API. The preview's top-layer branch is the one every browser with the
    // API takes, so these tests stub the two methods of it that branch uses: the open marks the
    // node open, and `matches` answers ':popover-open' from that mark, since jsdom's own
    // `matches` throws a SyntaxError on the unknown pseudo-class. The tests of the path a browser
    // without the API takes delete the stub again.
    let showPopover: Mock<() => void>;
    const openPreviews = new WeakSet<HTMLElement>();
    let realMatches: typeof HTMLElement.prototype.matches;
    // jsdom also lays nothing out, so every element reports an empty client rect list and the
    // preview's rendered-box guard would fire for every node. The stub models a rendered node,
    // the state a browser reaches when the portal container is drawn; the not-rendered test adds
    // its subtree to `notRenderedRoots`, and every node inside one reads as not rendered.
    const notRenderedRoots = new Set<Element>();
    beforeEach(() => {
      showPopover = vi.fn<() => void>();
      realMatches = HTMLElement.prototype.matches;
      HTMLElement.prototype.showPopover = function (this: HTMLElement) {
        showPopover();
        openPreviews.add(this);
      };
      HTMLElement.prototype.matches = function (this: HTMLElement, selectors: string) {
        if (selectors === ':popover-open') return openPreviews.has(this);
        return realMatches.call(this, selectors);
      };
      // jsdom lays nothing out; stubClientRects above models a rendered node.
      stubClientRects((element) => {
        for (const root of notRenderedRoots) {
          if (root.contains(element)) {
            return false;
          }
        }
        return true;
      });
    });
    afterEach(() => {
      // The marked subtree belongs to one test only: a later test reusing a
      // marked node would inherit this state without anyone noticing.
      notRenderedRoots.clear();
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
      // Deleting, not assigning back: a `matches` put on HTMLElement.prototype stays there as an
      // own property that shadows Element.prototype's, so the stub would leak into every file
      // that runs after this one.
      expect(Reflect.deleteProperty(HTMLElement.prototype, 'matches')).toBe(true);
    });

    it('is a copy of the row in a table of its own when no renderer is given', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_default_preview', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);

      expect(session.dataTransfer.setDragImage).toHaveBeenCalledOnce();
      const [container] = session.previews;
      const preview = container instanceof Element ? container.querySelector(`table.${styles.dragPreview}`) : null;
      expect(preview?.textContent).toContain('Alpha');
    });

    it('is what renderDragPreview returns for the dragged item, rendered inside the grid\'s React tree', async () => {
      const renderDragPreview = vi.fn((item: Item) => <b>Moving {item.name}</b>);
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn(), renderDragPreview });
      renderGrid('drag_drop_custom_preview', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[1]);

      const [container] = session.previews;
      expect(container.textContent).toBe('Moving Beta');
      expect(renderDragPreview).toHaveBeenCalledWith(data[1]);
      expect(container instanceof Element && container.querySelector('table')).toBeNull();
    });

    it('is offered to the plugin API for code that wants it', async () => {
      const renderDragPreview = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn(), renderDragPreview });
      let api: DataGridDragDropPluginApi | undefined;
      function Probe() {
        api = useDataGrid().getPlugin<DataGridDragDropPluginApi>('dragDrop');
        return null;
      }
      renderGrid('drag_drop_api', (
        <>
          <DragDrop />
          <Probe />
        </>
      ));
      await bodyRows();

      expect(api?.renderDragPreview).toBe(renderDragPreview);
    });

    it('is left undefined on the plugin API when the option is not given', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      let api: DataGridDragDropPluginApi | undefined;
      function Probe() {
        api = useDataGrid().getPlugin<DataGridDragDropPluginApi>('dragDrop');
        return null;
      }
      renderGrid('drag_drop_api_default', (
        <>
          <DragDrop />
          <Probe />
        </>
      ));
      await bodyRows();

      expect(api).toBeDefined();
      expect(api?.renderDragPreview).toBeUndefined();
    });

    // The preview carries the grid's CSS Module classes, so it has to be built where the grid's
    // popups go: a node inside a shadow root that holds the kit's CSS, or a themed container.
    it('is built inside the grid\'s portalContainer, where the grid\'s popups go', async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      onTestFinished(() => host.remove());
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_preview_container" persistent="memory" load={load} columns={columns} portalContainer={host}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();

      await session.start(rows[0]);

      expect(session.dataTransfer.setDragImage).toHaveBeenCalledOnce();
      const [parent] = session.previewParents;
      expect(host.contains(parent ?? null), 'the preview sits inside portalContainer').toBe(true);
    });

    it('is not handed to the browser when the portal container is not rendered, which keeps the browser\'s own image', async () => {
      // A container under a closed native dialog or a `display: none` subtree gives the open
      // top-layer node no client rect; jsdom gives none to any node, so the state is modelled on
      // the subtree the test marks.
      const wrapper = document.createElement('div');
      wrapper.style.display = 'none';
      const host = document.createElement('div');
      wrapper.appendChild(host);
      document.body.appendChild(wrapper);
      onTestFinished(() => wrapper.remove());
      notRenderedRoots.add(wrapper);
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_preview_unrendered" persistent="memory" load={load} columns={columns} portalContainer={host}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();

      await session.start(rows[0]);

      expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
      // The node came off the document before anything was rendered into
      // it: the portal container the grid was given holds no preview node.
      expect(host.childElementCount, 'no preview node is left in the portal container').toBe(0);
    });

    describe('under a theme scoped to a container', () => {
      // A light-DOM grid under a `data-theme` container that is not <html> or <body>: the preview
      // takes the scope's tokens only if it is built inside the scope.
      function themedScope() {
        const scope = document.createElement('div');
        scope.setAttribute('data-theme', 'dark');
        document.body.appendChild(scope);
        onTestFinished(() => scope.remove());
        return scope;
      }

      it('is built inside the scope given as portalContainer', async () => {
        const scope = themedScope();
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
        render(
          <DataGrid name="drag_drop_scope_prop" persistent="memory" load={load} columns={columns} portalContainer={scope}>
            <DragDrop />
          </DataGrid>,
          { container: scope },
        );
        const rows = await bodyRows();

        await session.start(rows[0]);

        const [parent] = session.previewParents;
        expect(parent).toBe(scope);
      });

      it('is built inside the scope given as the PortalContainerProvider value', async () => {
        const scope = themedScope();
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
        render(
          <PortalContainerProvider value={scope}>
            <DataGrid name="drag_drop_scope_provider" persistent="memory" load={load} columns={columns}>
              <DragDrop />
            </DataGrid>
          </PortalContainerProvider>,
          { container: scope },
        );
        const rows = await bodyRows();

        await session.start(rows[0]);

        const [parent] = session.previewParents;
        expect(parent).toBe(scope);
      });

      it('puts the renderDragPreview preview in the same scope', async () => {
        const scope = themedScope();
        const renderDragPreview = (item: Item) => <b>Moving {item.name}</b>;
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn(), renderDragPreview });
        render(
          <DataGrid name="drag_drop_scope_custom" persistent="memory" load={load} columns={columns} portalContainer={scope}>
            <DragDrop />
          </DataGrid>,
          { container: scope },
        );
        const rows = await bodyRows();

        await session.start(rows[1]);

        const [parent] = session.previewParents;
        expect(parent).toBe(scope);
        expect(session.previews[0].textContent).toBe('Moving Beta');
      });
    });

    it('is built in the body when neither portalContainer nor a provider is set', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_preview_body', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);

      const [parent] = session.previewParents;
      expect(parent).toBe(document.body);
    });

    it('is built in the body for a grid inside a kit Dialog, with no portalContainer and no provider between', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <Dialog open>
          <DialogContent>
            <DataGrid name="drag_drop_preview_dialog" persistent="memory" load={load} columns={columns}>
              <DragDrop />
            </DataGrid>
          </DialogContent>
        </Dialog>,
      );
      const rows = await bodyRows();

      await session.start(rows[0]);

      const [parent] = session.previewParents;
      expect(parent).toBe(document.body);
    });

    it('leaves the browser its own image for an explicit null portalContainer', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_preview_null" persistent="memory" load={load} columns={columns} portalContainer={null}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();

      await session.start(rows[0]);

      // The resolver answers null for an explicit null, and nothing is built then: no node of
      // the kit's goes to setDragImage, so the browser composes its own image of the row.
      expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
      expect(session.previewElements).toHaveLength(0);
    });

    // The prop takes a shadow root too: a grid in the light DOM whose popups and preview belong
    // to a root that holds the kit's CSS. The row a drag starts on is in the light DOM, so the
    // drag starts, and the preview is built inside the root and lifted into the top layer from
    // there.
    it('is built inside a shadow root given as portalContainer, for a grid in the light DOM', async () => {
      const shadowHost = document.createElement('div');
      document.body.appendChild(shadowHost);
      onTestFinished(() => shadowHost.remove());
      const root = shadowHost.attachShadow({ mode: 'open' });
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_preview_shadow" persistent="memory" load={load} columns={columns} portalContainer={root}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();

      await session.start(rows[0]);

      const [parent] = session.previewParents;
      expect(parent).toBe(root);
      expect(showPopover).toHaveBeenCalledOnce();
    });

    it('carries popover="manual" and keeps the offset helper\'s 8 px borders over the reset', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_preview_toplayer', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);

      expect(session.dataTransfer.setDragImage).toHaveBeenCalledOnce();
      const [preview] = session.previewElements;
      expect(preview).toHaveAttribute('popover', 'manual');
      // The reset's own declarations are pinned by drag-preview.test.ts. What this end-to-end run
      // adds is the order against the drag library's offset helper: the top and inline-start
      // borders are the helper's 8 px, written after the reset that sets every side to 0. jsdom
      // keeps the logical shorthand whole instead of splitting it into width sides, so the
      // inline-start border is read through its shorthand here.
      const style = preview instanceof HTMLElement ? preview.style : null;
      expect(style?.borderTopWidth).toBe('8px');
      expect(style?.getPropertyValue('border-inline-start')).toBe('8px solid transparent');
    });

    it('is never opened, and never captured, when the portal container is out of the document', async () => {
      const detached = document.createElement('div');
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_preview_detached" persistent="memory" load={load} columns={columns} portalContainer={detached}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();

      await session.start(rows[0]);

      // showPopover throws on a node out of the document, and the preview inside a detached
      // parent is disconnected when the microtask runs, so the browser keeps its own image.
      expect(showPopover).not.toHaveBeenCalled();
      expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
    });

    // The failed open of a preview whose parent sits in a document that is not fully active
    // throws from inside the drag-start handling: this is the one thing the unit test cannot
    // prove, that the drag itself goes on and the drop is delivered.
    it('keeps the drag going when the preview cannot be opened', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_preview_open_throws', <DragDrop />);
      const rows = await bodyRows();
      HTMLElement.prototype.showPopover = () => {
        throw new DOMException('Not opened: the browsing context is not active.', 'InvalidStateError');
      };
      // The failed open is reported to the console, and here to the test: the warning names the
      // failure of this case, the thrown open, and no other warning prints.
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      onTestFinished(() => warn.mockRestore());

      await session.start(rows[0]);
      await session.over(rows[2], 2 * rowHeight + 5);
      await session.drop();

      expect(warn).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be opened in the top layer'));
      expect(rows[0].isConnected).toBe(true);
      // No node of ours is left in the document either: the failed open removes it, so the
      // browser keeps its own image.
      expect(document.querySelectorAll('[popover]')).toHaveLength(0);
      expect(onDrop.mock.calls[0][0]).toMatchObject({ item: data[0], target: data[2] });
    });

    // The other failed open: an opening that a `beforetoggle` handler cancels does not throw, it
    // returns with the node closed, which the user-agent [popover] rule hides. It ends like a
    // thrown one: no node of the kit's is left, the drag goes on with the browser's own image,
    // and the drop is delivered.
    it('keeps the drag going when the opening of the preview is cancelled', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_preview_open_cancelled', <DragDrop />);
      const rows = await bodyRows();
      HTMLElement.prototype.showPopover = function (this: HTMLElement) {};
      HTMLElement.prototype.matches = function (this: HTMLElement, selectors: string) {
        if (selectors === ':popover-open') return false;
        return realMatches.call(this, selectors);
      };
      // The failed open is reported to the console, and here to the test: the warning names the
      // failure of this case, the cancelled open, and no other warning prints.
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      onTestFinished(() => warn.mockRestore());

      await session.start(rows[0]);
      // The failed open does not stop the drag start: the row carries the dragging class.
      expect(rows[0].className).toContain(styles.dragRowDragging);
      await session.over(rows[2], 2 * rowHeight + 5);
      await session.drop();

      // No node of ours is left in the document, and none reached the browser: it composed its
      // own image of the row. The drag itself runs as usual: the start marks the row dragging and
      // the drop is delivered.
      expect(session.previewElements).toHaveLength(0);
      expect(document.querySelectorAll('[popover]')).toHaveLength(0);
      expect(warn).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith('[DataGrid] The drag preview stayed closed: its opening was cancelled.');
      expect(onDrop.mock.calls[0][0]).toMatchObject({ item: data[0], target: data[2] });
    });

    it('is removed when the drag starts', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_preview_start', <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);

      const [preview] = session.previewElements;
      expect(preview.isConnected).toBe(false);
    });

    // The drag library always reports the start before the drop, so the drop removes the preview
    // only when the start never reached the preview's own listener: an earlier listener threw. The
    // error surfaces as an uncaught one from the animation frame the start is reported in.
    function failAtDragStart() {
      const errors: unknown[] = [];
      const onError = (event: ErrorEvent) => {
        event.preventDefault();
        errors.push(event.error);
      };
      window.addEventListener('error', onError);
      const unbind = monitorForElements({
        onDragStart() {
          throw new Error('A listener failed');
        },
      });
      onTestFinished(() => {
        unbind();
        window.removeEventListener('error', onError);
      });
      return errors;
    }

    it('is removed when the drag is dropped, if the start did not remove it', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid('drag_drop_preview_drop', <DragDrop />);
      const rows = await bodyRows();
      const errors = failAtDragStart();

      await session.start(rows[0]);
      const [preview] = session.previewElements;
      expect(errors).toEqual([new Error('A listener failed')]);
      expect(preview.isConnected, 'still there after the failed start').toBe(true);
      await session.over(rows[2]);
      await session.drop();

      expect(preview.isConnected).toBe(false);
    });

    it('is removed when the drag is cancelled, if the start did not remove it', async () => {
      const onDrop = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop });
      renderGrid('drag_drop_preview_cancel', <DragDrop />);
      const rows = await bodyRows();
      const errors = failAtDragStart();

      await session.start(rows[0]);
      const [preview] = session.previewElements;
      expect(errors).toEqual([new Error('A listener failed')]);
      expect(preview.isConnected, 'still there after the failed start').toBe(true);
      await session.end();

      expect(preview.isConnected).toBe(false);
      expect(onDrop).not.toHaveBeenCalled();
    });

    // Ends the drag a test starts by hand, also when an assertion fails first, so the drag library
    // is idle for the next test.
    function endDragAfterTest() {
      onTestFinished(async () => {
        await act(async () => {
          fireEvent(document.body, createEvent.dragEnd(document.body, { dataTransfer: session.dataTransfer }));
          await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        });
      });
    }

    // The drag library reports the start of a drag a frame after the preview is built, so a grid
    // unmounted in that frame has to remove the preview itself.
    it('is removed when the grid unmounts before the drag library reports the start', async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      onTestFinished(() => host.remove());
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      const { unmount } = render(
        <DataGrid name="drag_drop_preview_unmount" persistent="memory" load={load} columns={columns} portalContainer={host}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();
      document.elementsFromPoint = () => [rows[0].querySelector('[data-drag-handle]')!];

      const dragStart = createEvent.dragStart(rows[0], { dataTransfer: session.dataTransfer });
      Object.defineProperties(dragStart, { clientX: { value: 20 }, clientY: { value: rowHeight / 2 } });
      endDragAfterTest();
      act(() => {
        fireEvent(rows[0], dragStart);
        unmount();
      });
      await act(() => Promise.resolve());

      // The microtask after the unmount finds the preview out of the document and hands the
      // browser nothing: it keeps its own drag image.
      expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
      expect(host.childElementCount).toBe(0);
    });

    // The same frame, with the grid still mounted but its portal container taken out of the
    // document: the preview inside it is disconnected, so it is not captured, and it is removed.
    it('is not captured, and is removed, when the portal container leaves the document before the capture', async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      onTestFinished(() => host.remove());
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_preview_host_removed" persistent="memory" load={load} columns={columns} portalContainer={host}>
          <DragDrop />
        </DataGrid>,
      );
      const rows = await bodyRows();
      document.elementsFromPoint = () => [rows[0].querySelector('[data-drag-handle]')!];

      const dragStart = createEvent.dragStart(rows[0], { dataTransfer: session.dataTransfer });
      Object.defineProperties(dragStart, { clientX: { value: 20 }, clientY: { value: rowHeight / 2 } });
      endDragAfterTest();
      act(() => {
        fireEvent(rows[0], dragStart);
        host.remove();
      });
      await act(() => Promise.resolve());

      expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
      expect(host.childElementCount, 'the pending cleanup removed the preview').toBe(0);
    });

    // Mirrors the drag library's own preview helper, which does this in Safari only: in any WebKit
    // that is not Chrome, with or without a `Safari/` token in the user agent, and never under
    // NODE_ENV `test`.
    async function previewLeft(name: string, userAgentString: string, nodeEnv: string) {
      const userAgent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgentString);
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 608, 49));
      vi.stubEnv('NODE_ENV', nodeEnv);
      onTestFinished(() => {
        userAgent.mockRestore();
        rect.mockRestore();
        vi.unstubAllEnvs();
      });
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      renderGrid(name, <DragDrop />);
      const rows = await bodyRows();

      await session.start(rows[0]);

      const [preview] = session.previews;
      return preview instanceof HTMLElement ? preview.style.left : null;
    }

    const SAFARI =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const WEBVIEW = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    const CHROME =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

    it('is moved almost off screen in Safari, which would otherwise draw what is behind it into it', async () => {
      expect(await previewLeft('drag_drop_preview_safari', SAFARI, 'production')).toBe('-607.9999px');
    });

    it('is moved almost off screen in a WebKit host whose user agent has no Safari token', async () => {
      expect(await previewLeft('drag_drop_preview_webview', WEBVIEW, 'production')).toBe('-607.9999px');
    });

    it('stays at the left edge in Chrome', async () => {
      expect(await previewLeft('drag_drop_preview_chrome', CHROME, 'production')).toBe('0px');
    });

    it('stays at the left edge under NODE_ENV test, even with a Safari user agent', async () => {
      expect(await previewLeft('drag_drop_preview_test_env', SAFARI, 'test')).toBe('0px');
    });

    // The path a browser without the Popover API takes, and jsdom's own once the stubs above
    // are deleted: the preview is built in <body>, whatever the portal container is, where the
    // document's theme reaches it.
    describe('without the Popover API', () => {
      beforeEach(() => {
        Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
        Reflect.deleteProperty(HTMLElement.prototype, 'matches');
      });

      it('is built in the body even when a portalContainer element is given', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        onTestFinished(() => host.remove());
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
        render(
          <DataGrid name="drag_drop_preview_noapi_element" persistent="memory" load={load} columns={columns} portalContainer={host}>
            <DragDrop />
          </DataGrid>,
        );
        const rows = await bodyRows();

        await session.start(rows[0]);

        const [parent] = session.previewParents;
        expect(parent).toBe(document.body);
      });

      it('is built in the body even when a provider scope covers the grid', async () => {
        const scope = document.createElement('div');
        scope.setAttribute('data-theme', 'dark');
        document.body.appendChild(scope);
        onTestFinished(() => scope.remove());
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
        render(
          <PortalContainerProvider value={scope}>
            <DataGrid name="drag_drop_preview_noapi_provider" persistent="memory" load={load} columns={columns}>
              <DragDrop />
            </DataGrid>
          </PortalContainerProvider>,
          { container: scope },
        );
        const rows = await bodyRows();

        await session.start(rows[0]);

        const [parent] = session.previewParents;
        expect(parent).toBe(document.body);
      });

      // A grid in the light DOM whose portalContainer sits inside a connected shadow root (the
      // root itself included) is observable here: the row the drag starts on is in the light
      // DOM, so the drag starts. Without the Popover API the preview leaves the shadow root for
      // <body>, where the document's theme reaches it.
      it('is built in the body even when a shadow root is given as portalContainer', async () => {
        const shadowHost = document.createElement('div');
        document.body.appendChild(shadowHost);
        onTestFinished(() => shadowHost.remove());
        const root = shadowHost.attachShadow({ mode: 'open' });
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
        render(
          <DataGrid name="drag_drop_preview_noapi_shadow" persistent="memory" load={load} columns={columns} portalContainer={root}>
            <DragDrop />
          </DataGrid>,
        );
        const rows = await bodyRows();

        await session.start(rows[0]);

        const [parent] = session.previewParents;
        expect(parent).toBe(document.body);
      });

      it('leaves the browser its own image for an explicit null portalContainer', async () => {
        const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
        render(
          <DataGrid name="drag_drop_preview_noapi_null" persistent="memory" load={load} columns={columns} portalContainer={null}>
            <DragDrop />
          </DataGrid>,
        );

        const rows = await bodyRows();

        await session.start(rows[0]);

        expect(session.dataTransfer.setDragImage).not.toHaveBeenCalled();
        expect(session.previewElements).toHaveLength(0);
      });
    });
  });

  describe('a grid inside a shadow root', () => {
    // A row drag does not start inside a shadow root: the drag library
    // (@atlaskit/pragmatic-drag-and-drop 1.7.7) listens for dragstart on
    // `document` and looks the row up by `event.target`, which there is the
    // shadow host, so it finds no row. `it.fails` keeps this test running:
    // it starts failing the day the drag works there.
    it.fails('starts a drag from a row\'s handle', async () => {
      const shadowHost = document.createElement('div');
      document.body.appendChild(shadowHost);
      onTestFinished(() => shadowHost.remove());
      const mountPoint = document.createElement('div');
      shadowHost.attachShadow({ mode: 'open' }).appendChild(mountPoint);
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      render(
        <DataGrid name="drag_drop_shadow_root" persistent="memory" load={load} columns={columns} portalContainer={mountPoint}>
          <DragDrop />
        </DataGrid>,
        { container: mountPoint },
      );
      const table = await within(mountPoint).findByRole('table');
      await within(mountPoint).findByText('Alpha');
      const rows = within(table)
        .getAllByRole('row')
        .filter((row) => row.closest('tbody'));
      layOutRows(rows);

      await session.start(rows[0]);

      expect(rows[0].className).toContain(styles.dragRowDragging);
      expect(session.dataTransfer.setDragImage).toHaveBeenCalledOnce();
    });
  });

  describe('two grids on a page', () => {
    it('does not mark, or call the onDrop of, another grid that has the plugin', async () => {
      const dropOnFirst = vi.fn();
      const dropOnSecond = vi.fn();
      const First = createDataGridDragDropPlugin<Item>({ onDrop: dropOnFirst });
      const Second = createDataGridDragDropPlugin<Item>({ onDrop: dropOnSecond });
      render(
        <>
          <DataGrid name="drag_drop_first" persistent="memory" load={load} columns={columns}>
            <First />
          </DataGrid>
          <DataGrid name="drag_drop_second" persistent="memory" load={load} columns={columns}>
            <Second />
          </DataGrid>
        </>,
      );
      await waitFor(() => expect(screen.getAllByText('Alpha')).toHaveLength(2));
      const [firstTable, secondTable] = screen.getAllByRole('table');
      const firstRows = within(firstTable).getAllByRole('row').filter((row) => row.closest('tbody'));
      const secondRows = within(secondTable).getAllByRole('row').filter((row) => row.closest('tbody'));
      layOutRows(firstRows);
      layOutRows(secondRows);

      await session.start(firstRows[0]);
      expect(firstRows[0]).toHaveClass(styles.dragRowDragging);
      expect(secondRows[0]).not.toHaveClass(styles.dragRowDragging);

      await session.over(secondRows[1]);
      expect(secondRows[1]).not.toHaveClass(styles.dragRowDropping);
      await session.drop();

      expect(dropOnSecond).not.toHaveBeenCalled();
      // The other grid's row refuses the drag, so it is never what the dragging grid is told it
      // was dropped on.
      for (const [result] of dropOnFirst.mock.calls) expect(result.target).toBeNull();
    });
  });
});

describe('rendering the rows that follow the pointer, with other row renderers', () => {
  const flat: Item[] = [
    { id: 1, name: 'Alpha', parent_id: null },
    { id: 2, name: 'Beta', parent_id: 1 },
  ];

  function renderWith(name: string, plugins: ReactNode) {
    return render(
      <DataGrid
        name={name}
        persistent="memory"
        load={() => Promise.resolve({ results: flat, total: flat.length })}
        columns={columns}
      >
        {plugins}
      </DataGrid>,
    );
  }

  // Row click, the table tree and drag and drop each replace the `row` renderer, and the plugin
  // registered last wins.
  describe('row click', () => {
    it('drags, and does not click, when it is declared after row click', async () => {
      const rowClick = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      const { user } = renderWith('drag_drop_after_click', (
        <>
          <DataGridRowClickPlugin<Item> click={rowClick} />
          <DragDrop />
        </>
      ));
      const rows = await bodyRows();

      expect(rows[0]).toHaveAttribute('draggable', 'true');
      await user.click(within(rows[0]).getByText('Alpha'));
      expect(rowClick).not.toHaveBeenCalled();
    });

    it('clicks, and does not drag, when it is declared before row click', async () => {
      const rowClick = vi.fn();
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      const { user } = renderWith('drag_drop_before_click', (
        <>
          <DragDrop />
          <DataGridRowClickPlugin<Item> click={rowClick} />
        </>
      ));
      await screen.findByText('Alpha');
      const rows = screen.getAllByRole('row').filter((row) => row.closest('tbody'));

      // The handle column is still there, but the row that registers the drag is row click's.
      expect(within(rows[0]).getByLabelText(messages.dragDrop.dragHandle)).toBeInTheDocument();
      expect(rows[0]).not.toHaveAttribute('draggable');
      await user.click(within(rows[0]).getByText('Alpha'));
      expect(rowClick).toHaveBeenCalledWith(flat[0]);
    });
  });

  describe('the table tree', () => {
    it('drags, but shows no children under a row, when it is declared after the tree', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      const { user } = renderWith('drag_drop_after_tree', (
        <>
          <DataGridTableTreePlugin<Item> parentKey="parent_id" />
          <DragDrop />
        </>
      ));
      const rows = await bodyRows();

      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveAttribute('draggable', 'true');

      // The tree's cell still draws the toggle and opens the branch, but the drag row has no
      // place to render what is under it.
      await user.click(within(rows[0]).getByRole('button'));
      expect(screen.queryByText('Beta')).not.toBeInTheDocument();
    });

    it('shows the children, and drags nothing, when it is declared before the tree', async () => {
      const DragDrop = createDataGridDragDropPlugin<Item>({ onDrop: vi.fn() });
      const { user } = renderWith('drag_drop_before_tree', (
        <>
          <DragDrop />
          <DataGridTableTreePlugin<Item> parentKey="parent_id" />
        </>
      ));
      await screen.findByText('Alpha');
      const [row] = screen.getAllByRole('row').filter((candidate) => candidate.closest('tbody'));

      expect(within(row).getByLabelText(messages.dragDrop.dragHandle)).toBeInTheDocument();
      expect(row).not.toHaveAttribute('draggable');
      await user.click(within(row).getByRole('button'));
      expect(await screen.findByText('Beta')).toBeInTheDocument();
    });
  });
});

describe('executeHandleDrop', () => {
  function mockRecord(id: string, name: string) {
    return { id, item: { id, name } };
  }

  function createDropLoadingHelpers() {
    let loading: DataGridDropLoadingState['loading'] = {};
    return {
      loading: () => loading,
      setDropLoading: (id: string | number, value: boolean) => {
        loading = { ...loading, [id]: value };
      },
      clearDropLoading: (id: string | number) => {
        const next = { ...loading };
        delete next[id];
        loading = next;
      },
    };
  }

  it('calls onDrop with item and target', () => {
    const onDrop = vi.fn();
    const sourceRecord = mockRecord('source', 'Source');
    const targetRecord = mockRecord('target', 'Target');

    executeHandleDrop({
      sourceRecord,
      targetRecord,
      onDrop,
      setDropLoading: vi.fn(),
      clearDropLoading: vi.fn(),
    });

    expect(onDrop).toHaveBeenCalledWith(sourceRecord.item, targetRecord.item);
  });

  it('passes null target when dropping on root', () => {
    const onDrop = vi.fn();
    const sourceRecord = mockRecord('source', 'Source');

    executeHandleDrop({
      sourceRecord,
      targetRecord: undefined,
      onDrop,
      setDropLoading: vi.fn(),
      clearDropLoading: vi.fn(),
    });

    expect(onDrop).toHaveBeenCalledWith(sourceRecord.item, null);
  });

  it('tracks loading state when onDrop returns a Promise', async () => {
    const { loading, setDropLoading, clearDropLoading } = createDropLoadingHelpers();

    let resolve: () => void = () => {};
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    const onDrop = vi.fn(() => promise);
    const sourceRecord = mockRecord('source', 'Source');

    executeHandleDrop({
      sourceRecord,
      targetRecord: undefined,
      onDrop,
      setDropLoading,
      clearDropLoading,
    });

    expect(loading().source).toBe(true);

    resolve();
    await promise;
    await new Promise((r) => setTimeout(r, 0));

    expect(loading().source).toBeUndefined();
  });

  it('clears the loading state of a drop that rejects', async () => {
    const { loading, setDropLoading, clearDropLoading } = createDropLoadingHelpers();
    const sourceRecord = mockRecord('source', 'Source');

    executeHandleDrop({
      sourceRecord,
      targetRecord: undefined,
      onDrop: () => Promise.reject(new Error('no')),
      setDropLoading,
      clearDropLoading,
    });
    expect(loading().source).toBe(true);
    await new Promise((r) => setTimeout(r, 0));

    expect(loading().source).toBeUndefined();
  });

  it('does not set loading state for sync onDrop', () => {
    const setDropLoading = vi.fn();
    const sourceRecord = mockRecord('source', 'Source');

    executeHandleDrop({
      sourceRecord,
      targetRecord: undefined,
      onDrop: vi.fn(),
      setDropLoading,
      clearDropLoading: vi.fn(),
    });

    expect(setDropLoading).not.toHaveBeenCalled();
  });
});
