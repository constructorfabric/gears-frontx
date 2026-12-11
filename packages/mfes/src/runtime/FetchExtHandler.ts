/**
 * Fetch Action Handler
 *
 * `FetchExtHandler` handles the `fetch_ext` basic action: it runs the
 * extension's fetch on the per-extension queue with `load_ext`, `unmount_ext`
 * and the queued part of `mount_ext`. A mount's preparation (the load of the
 * incoming extension) runs ahead of that queue and does not wait for a pending
 * fetch, so a load may start while a fetch is still downloading; the two share
 * a download that is in flight or already held, so a file is not requested a
 * second time for that reason. An attempt that times out releases the entries it
 * waited on (`inst-lto-release-abandoned-source-text`), and a later attempt
 * requests those files again. It is registry-provided and
 * pre-populated into every domain's `DomainContext` beside `LoadExtHandler`.
 *
 * @packageDocumentation
 * @internal
 */

import { ActionHandler } from '../mediator/ActionHandler';
import type { OperationSerializer } from './OperationSerializer';
import type { MountManager } from './MountManager';
import { assertLifecyclePayload } from './LoadExtHandler';

/**
 * Handles `fetch_ext` actions: runs a fetch operation on the extension queue
 * (a mount's preparation load is not held behind it).
 *
 * @internal
 */
export class FetchExtHandler extends ActionHandler {
  constructor(
    private readonly operationSerializer: OperationSerializer,
    private readonly mountManager: MountManager
  ) {
    super();
  }

  /**
   * Handle a `fetch_ext` action by running the fetch on the extension queue.
   * A load started by a mount's preparation may overlap a pending fetch and
   * shares its downloads. A failed fetch rejects, which fails the action.
   *
   * @param _actionTypeId - Action type ID (unused — handler is registered per type)
   * @param payload - Action payload containing the target extension subject
   */
  async handleAction(_actionTypeId: string, payload: Record<string, unknown> | undefined): Promise<void> {
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-fetch-handler
    assertLifecyclePayload(payload);
    const extensionId = payload.subject;
    await this.operationSerializer.serializeOperation(extensionId, () =>
      this.mountManager.fetchExtension(extensionId)
    );
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-fetch-handler
  }
}
