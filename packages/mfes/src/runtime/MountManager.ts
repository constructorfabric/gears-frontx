/**
 * Mount Manager
 *
 * Abstract mount manager interface and callback type definitions.
 *
 * @packageDocumentation
 * @internal
 */

import type { ParentMfeBridge } from '../handler/ParentMfeBridge';

/**
 * The registry's own `executeActionsChain`, returning nothing awaitable.
 * Wired to the child bridge's public capability, never to internal transport
 * (`cpt-frontx-adr-mfe-runtime-public-surface`).
 */
export type ActionsChainDispatcher = (chain: import('../types').ActionsChain) => void;

/**
 * Non-blocking lifecycle-stage trigger: hands every hook bound to the stage
 * to `executeActionsChain` and returns without awaiting any of them
 * (`cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering`).
 */
export type LifecycleTrigger = (extensionId: string, stageId: string) => void;

export abstract class MountManager {
  abstract loadExtension(extensionId: string): Promise<void>;
  /**
   * Runs the extension's handler fetch (the first round of a load) without
   * loading or mounting it. Resolves without work when the extension is
   * loaded or mounted, or a load of it runs as a mount's preparation; concurrent calls for one extension join one
   * fetch; a failed fetch rejects and leaves the load state as it was (a load
   * that joined a failed download of the entry module or of an own chunk fails
   * its attempt the same way; a shared unit whose joined download failed is
   * requested again by the load itself). A fetch of a loading extension
   * succeeds whatever that load's outcome.
   */
  abstract fetchExtension(extensionId: string): Promise<void>;
  abstract prepareExtension(extensionId: string): Promise<void>;

  /**
   * Drops the failure remembered for a failed `prepareExtension` of an
   * extension, if one is kept. The mount-ext prologue calls this when its
   * turn ends, so a remembered failure never outlives the turn whose
   * preparation failed. A fresh load attempt of the same extension drops
   * the record earlier: the record stands only while that failed
   * preparation is the extension's last load attempt.
   */
  abstract forgetPreparationFailure(extensionId: string): void;
  abstract mountExtension(extensionId: string, container: Element): Promise<ParentMfeBridge>;
  abstract unmountExtension(extensionId: string): Promise<void>;
  /**
   * Permanently release an extension's retained bridge pair and inbound
   * link, on its permanent unregistration. Distinct from `unmountExtension`,
   * which deactivates the bridge but keeps it (and its routing) in place.
   */
  abstract releaseExtension(extensionId: string): void;
  abstract setTheme(cssVars: Record<string, string>): void;
}
