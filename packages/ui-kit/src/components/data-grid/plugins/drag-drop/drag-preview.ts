import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import type { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview';

import type { PortalContainer } from '../../../portal-container/portal-container';

import styles from './components/data-grid-drag-drop.module.css';

export function buildClonedRowPreview(row: HTMLElement, className: string): HTMLTableElement {
  const table = document.createElement('table');
  const sourceTable = row.closest('table');
  table.className = [sourceTable?.className, className].filter(Boolean).join(' ');
  table.style.width = `${row.getBoundingClientRect().width}px`;

  const tbody = document.createElement('tbody');
  tbody.appendChild(row.cloneNode(true));
  table.appendChild(tbody);

  return table;
}

/**
 * The node the preview container goes into, for the grid's resolved portal container: the same
 * target the grid's popups portal into. Unset (no `portalContainer`, no provider, or inside a kit
 * popup, whose portal node the grid cannot reach) and a ref that is still empty both give
 * `<body>`, Base UI's own default. An explicit null gives null: the popups wait for the target
 * then, and the drag keeps the browser's own image instead of substituting `<body>`.
 *
 * The resolution runs in one of two forms. With the Popover API the container is returned as
 * resolved: `mountDragPreview` lifts the preview out of it into the top layer, where no ancestor's
 * transform, filter, contain or overflow moves or clips the fixed node. Without the API the node
 * stays a plain fixed child of its parent, so it is built in `<body>`, outside the container and
 * its ancestors, where the document's theme reaches it; a container is not used, whatever it is.
 * An explicit null keeps null in both forms.
 */
export function resolveDragPreviewParent(container: PortalContainer): HTMLElement | ShadowRoot | null {
  if (container === undefined) return document.body;
  if (container === null) return null;
  const target = 'current' in container ? (container.current ?? document.body) : container;
  if (typeof HTMLElement.prototype.showPopover !== 'function') return document.body;
  return target;
}

/*
 * Mirrors the library's private isSafari util (util/is-safari.js in 1.7.7): WebKit that is not
 * Chrome, iOS included. No `Safari/` token is required: a WKWebView host and an iOS home-screen app
 * leave it out of their user agent but run the same WebKit. Under NODE_ENV `test` it answers
 * false, as the library's does, since jsdom's user agent names AppleWebKit too.
 */
function isSafari(): boolean {
  if (process.env.NODE_ENV === 'test') return false;
  const { userAgent } = navigator;
  return userAgent.includes('AppleWebKit') && !userAgent.includes('Chrome');
}

/**
 * Whether the node has a rendered box at the moment of the read: the CSSOM View test for being
 * rendered (at least one client rect, which a node under a `display: none` ancestor or a closed
 * native dialog fails) plus a `visible` computed visibility, which a `visibility: hidden`
 * ancestor defeats while the node has geometry it does not paint. Engines hand a node that fails
 * either read to `setDragImage` all the same, so the caller decides against such a node.
 */
function isRendered(container: HTMLElement): boolean {
  return container.getClientRects().length > 0 && getComputedStyle(container).visibility === 'visible';
}

/*
 * One wording for both failed reads, so a developer whose preview never
 * reaches the browser gets the same hint from either path: the container or
 * an ancestor is not rendered (no client rect, which a `display: none`
 * ancestor or a closed native dialog gives) or is hidden (a `visibility:
 * hidden` ancestor), and the engine takes such a node for the drag image all
 * the same.
 */
function warnUnrendered(atCaptureTime: boolean): void {
  if (process.env.NODE_ENV === 'production') return;
  console.warn(
    `[DataGrid] The drag preview has no rendered box${atCaptureTime ? ' at capture time' : ''}: its portal container or an ancestor is not rendered or is hidden.`,
  );
}

interface MountDragPreviewArgs {
  parent: HTMLElement | ShadowRoot;
  nativeSetDragImage: DataTransfer['setDragImage'] | null;
  getOffset: ReturnType<typeof pointerOutsideOfPreview>;
  /** Fills the container; may return a function that empties it again. */
  render: (container: HTMLElement) => (() => void) | undefined;
}

/**
 * Built here because the library's setCustomNativeDragPreview always appends to document.body (no
 * parent option), so a preview built by it misses the kit's CSS and a scoped theme. Mirrors
 * set-custom-native-drag-preview.js of @atlaskit/pragmatic-drag-and-drop 1.7.7: compare it again
 * when the pinned version changes. The returned cleanup removes the container once; it also runs
 * when the drag starts or ends.
 */
export function mountDragPreview({ parent, nativeSetDragImage, getOffset, render }: MountDragPreviewArgs): () => void {
  const container = document.createElement('div');
  // The class carries the stylesheet's rule that hides the node's backdrop; see its comment in
  // data-grid-drag-drop.module.css. It goes on the node in both forms, so the node has one form:
  // without the Popover API the node is no popover and nothing matches it.
  container.className = styles.dragPreviewTopLayer;
  // Fixed at 0,0 (on screen: Safari cancels a drag whose preview is completely off it), above
  // everything, and out of the way of pointer events.
  Object.assign(container.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    zIndex: '2147483647',
    pointerEvents: 'none',
  });
  // In the top layer no ancestor's transform, filter, contain or overflow can move or clip the
  // node, and it stays in the portal container, so the scope's tokens apply to it. The user-agent
  // [popover] rule would restyle the node; every declaration below undoes one of its effects:
  // right and bottom auto, against inset: 0;
  // margin 0, against the auto margins that centre the node in the viewport;
  // border 0, against the solid border - the offset helper adds the transparent 8 px borders
  //   later, and they overwrite the top and inline-start sides of this;
  // padding 0, against the 0.25em padding;
  // overflow visible, against overflow: auto, which would make the node a scroller;
  // background transparent, against background-color: Canvas;
  // color inherit, against color: CanvasText, which would inherit into the cloned row;
  // backdrop: not undoable inline, since a pseudo-element takes no inline style, so the
  //   stylesheet's .dragPreviewTopLayer::backdrop rule keeps it out of the picture.
  // Without the Popover API the node gets no attribute and no rule applies to it.
  const topLayer = typeof container.showPopover === 'function';
  if (topLayer) {
    container.setAttribute('popover', 'manual');
    Object.assign(container.style, {
      right: 'auto',
      bottom: 'auto',
      margin: '0',
      border: '0',
      padding: '0',
      overflow: 'visible',
      background: 'transparent',
      color: 'inherit',
    });
  }
  parent.append(container);
  // A node out of the document is not opened. A call that throws (a portal container in a
  // document that is not fully active) does not open the node either, and an opening that a
  // `beforetoggle` handler cancels returns with the node closed, which the user-agent [popover]
  // rule then hides. Every failed open takes the same path: the node comes off the document,
  // nothing is rendered into it, and the browser keeps its own drag image. Removing the node at
  // cleanup takes it out of the top layer as well, so no hidePopover call is needed.
  if (topLayer && container.isConnected) {
    let failure: string | null = null;
    try {
      container.showPopover();
      // Read in the same try: an engine that does not know the selector throws on it, and a
      // cancelled opening returns with the node closed.
      if (!container.matches(':popover-open')) {
        failure = '[DataGrid] The drag preview stayed closed: its opening was cancelled.';
      }
    } catch (error) {
      failure = `[DataGrid] The drag preview could not be opened in the top layer: ${String(error)}`;
    }
    if (failure !== null) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(failure);
      }
      container.remove();
      return () => {};
    }
    // A portal container that is not rendered (a closed native dialog, a `display: none`
    // ancestor, a `display: none` child of a shadow root) leaves the open top-layer node without
    // a client rect, and a `visibility: hidden` ancestor leaves it with a box it does not paint.
    // An engine takes such a node for the drag image all the same, and the drag shows nothing.
    // The same failed path a cancelled opening takes applies: the node comes off the document
    // before anything is rendered into it, and the browser keeps its own drag image.
    if (!isRendered(container)) {
      warnUnrendered(false);
      container.remove();
      return () => {};
    }
  }
  const unmount = render(container);

  // A framework may render into the container on the next microtask; this runs after that and
  // before the browser takes its picture of the container. A container out of the document by
  // then (the grid unmounted, or its portal container was removed) is not handed to the browser,
  // and neither is one that lost its rendered box in the same window, which keeps the browser's
  // own drag image; the cleanup runs at once instead of at the drag start.
  queueMicrotask(() => {
    if (!container.isConnected) {
      cleanup();
      return;
    }
    if (!isRendered(container)) {
      // The capture-path counterpart of the mount-time guard: without the
      // Popover API no mount-time read runs, so a container that is itself
      // unrendered or hidden first gets its content here and fails here, and
      // a hidden or unrendered ancestor anywhere above the node defeats the
      // read just as it does at open time.
      warnUnrendered(true);
      cleanup();
      return;
    }
    const offset = getOffset({ container });
    // Safari draws the page behind a translucent drag preview into the preview's image, so the
    // preview goes almost off screen.
    if (isSafari()) {
      const { width } = container.getBoundingClientRect();
      if (width === 0) return;
      container.style.left = `-${width - 0.0001}px`;
    }
    nativeSetDragImage?.(container, offset.x, offset.y);
  });

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    unbindMonitor();
    unmount?.();
    container.remove();
  };
  // Removed when the drag starts, so it is never seen. The library always reports the start before
  // the drop, so the drop (a cancelled drag included) removes it only when the start did not reach
  // this listener: an earlier listener threw.
  const unbindMonitor = monitorForElements({ onDragStart: cleanup, onDrop: cleanup });
  return cleanup;
}
