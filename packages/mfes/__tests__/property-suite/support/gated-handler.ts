/**
 * A handler whose every lifecycle mount and unmount waits on its own gate,
 * released oldest-first by the test, and which counts physical mounts and
 * unmounts while they are in flight. Used by the Concurrent-ordering and
 * URL-command property suites.
 */
import type { MfeEntry } from '../../../src/types';
import type { MfeEntryLifecycle } from '../../../src/handler/MfeHandler';
import type { ChildMfeBridge } from '../../../src/handler/ChildMfeBridge';
import {
  ControlledHandler, createDeferred, type Deferred,
} from '../../../src/runtime/__tests__/helpers/reflect-harness';

/** Lifecycle whose every mount/unmount waits on its own gate and is counted while in flight. */
export class GatedHandler extends ControlledHandler {
  readonly mountGatesQueue: Deferred[] = [];
  readonly unmountGatesQueue: Deferred[] = [];
  mountsInFlight = 0;
  unmountsInFlight = 0;
  maxMountsInFlight = 0;
  overlaps: string[] = [];

  override async load(entry: MfeEntry, extensionId: string): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
    const inner = await super.load(entry, extensionId);
    return {
      mount: async (...args) => {
        this.mountsInFlight++;
        this.maxMountsInFlight = Math.max(this.maxMountsInFlight, this.mountsInFlight);
        if (this.unmountsInFlight > 0) this.overlaps.push('mount started during unmount');
        const gate = createDeferred();
        this.mountGatesQueue.push(gate);
        await gate.promise;
        await inner.mount(...args);
        this.mountsInFlight--;
      },
      unmount: async (...args) => {
        this.unmountsInFlight++;
        if (this.mountsInFlight > 0) this.overlaps.push('unmount started during mount');
        const gate = createDeferred();
        this.unmountGatesQueue.push(gate);
        await gate.promise;
        await inner.unmount(...args);
        this.unmountsInFlight--;
      },
    };
  }
}
