import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import type { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview';

import type { PortalContainer } from '../../../portal-container/portal-container';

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
 */
export function resolveDragPreviewParent(container: PortalContainer): HTMLElement | ShadowRoot | null {
  if (container === undefined) return document.body;
  if (container === null) return null;
  return 'current' in container ? (container.current ?? document.body) : container;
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
  // Fixed at 0,0 (on screen: Safari cancels a drag whose preview is completely off it), above
  // everything, and out of the way of pointer events.
  Object.assign(container.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    zIndex: '2147483647',
    pointerEvents: 'none',
  });
  parent.append(container);
  const unmount = render(container);

  // A framework may render into the container on the next microtask; this runs after that and
  // before the browser takes its picture of the container. A container out of the document by
  // then (the grid unmounted, or its portal container was removed) is not handed to the browser,
  // which keeps its own drag image, and the cleanup runs now instead of at the drag start.
  queueMicrotask(() => {
    if (!container.isConnected) {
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
