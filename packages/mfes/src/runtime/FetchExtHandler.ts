/**
 * Fetch Action Handler
 *
 * `FetchExtHandler` handles the `fetch_ext` basic action: it serializes the
 * extension's fetch on the same per-extension queue as `load_ext`,
 * `mount_ext` and `unmount_ext`. It is registry-provided and pre-populated
 * into every domain's `DomainContext` beside `LoadExtHandler`.
 *
 * @packageDocumentation
 * @internal
 */

import { ActionHandler } from '../mediator/ActionHandler';
import type { OperationSerializer } from './OperationSerializer';
import type { MountManager } from './MountManager';
import { assertLifecyclePayload } from './LoadExtHandler';

/**
 * Handles `fetch_ext` actions: serializes a fetch operation on the extension queue.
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
   * Handle a `fetch_ext` action by serializing the fetch on the extension queue.
   * A failed fetch rejects, which fails the action.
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
