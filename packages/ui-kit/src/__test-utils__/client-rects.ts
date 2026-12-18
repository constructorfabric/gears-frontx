import { expect, onTestFinished } from 'vitest';

/*
 * jsdom lays nothing out, so every element reports an empty client rect list
 * and any code that reads one to decide "is this rendered" would fail for
 * every node. The stub models a rendered node - the state a browser reaches
 * when the element is drawn - and hands the decision to the caller, whose
 * `isRendered` answer narrows the stub to the subtree its test models as
 * unrendered. The stub deletes itself after the test: an own property on the
 * prototype would shadow `Element.prototype`'s method in every file that
 * runs after this one.
 */
export function stubClientRects(isRendered: (element: HTMLElement) => boolean): void {
  HTMLElement.prototype.getClientRects = function (this: HTMLElement): DOMRectList {
    return isRendered(this)
      ? ([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList)
      : ([] as unknown as DOMRectList);
  };
  onTestFinished(() => {
    // Deleting, not assigning back: an own property on the prototype would
    // leak into the files that run after this one. The delete's boolean
    // answer proves nothing on its own, so the state after it is what the
    // check reads: the stub is gone from the prototype, whatever the delete
    // reported.
    Reflect.deleteProperty(HTMLElement.prototype, 'getClientRects');
    expect(Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'getClientRects')).toBe(false);
  });
}
