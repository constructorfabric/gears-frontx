/**
 * MFE Handler Types
 *
 * Defines the abstract handler interface and related types for loading MFEs.
 * Handlers are responsible for loading MFE bundles and creating bridges.
 *
 * @packageDocumentation
 */
// @cpt-dod:cpt-frontx-dod-mfe-registry-handler-injection:p1
// @cpt-dod:cpt-frontx-dod-mfe-registry-type-contracts:p1
// @cpt-algo:cpt-frontx-algo-mfe-registry-handler-resolution:p1

import type { MfeEntry } from '../types';
import type { TypeSystemPlugin } from '../type-substrate';
import type { ChildMfeBridge } from './ChildMfeBridge';
import type { MfeBridgeFactory } from './MfeBridgeFactory';

/**
 * Runtime values supplied by the host at mount time.
 *
 * The runtime attaches identity metadata (`extensionId`, `domainId`) so child
 * lifecycles can understand their host context without learning runtime internals.
 */
export interface MfeMountContext {
  readonly extensionId?: string;
  readonly domainId?: string;
}

/**
 * MFE lifecycle interface.
 * All MFE entries must implement this interface.
 */
export interface MfeEntryLifecycle<TBridge = ChildMfeBridge> {
  /**
   * Mount the MFE to a DOM container.
   *
   * With the default handler (`MfeHandlerMF`), the `container` parameter will be
   * a `ShadowRoot` created by `DefaultMountManager`. With custom handlers, it may
   * be a plain `Element`. React's `createRoot()` accepts both types.
   *
   * The runtime treats this call's completion — synchronous return, or
   * resolution of a returned promise — as the extension's readiness signal:
   * `DefaultMountManager` awaits it before marking the extension mounted and
   * before a chain's `next` continuation may target it. A `mount()` that
   * returns before its own `registerActionHandler` calls have run (for
   * example a UI-framework binding that defers registration to an
   * asynchronous render/effect pass) makes those handlers unreachable to any
   * action dispatched immediately after — the mediator resolves a handler
   * once and does not retry. An implementation MUST NOT resolve until every
   * `registerActionHandler` call it intends to make synchronously as part of
   * this mount has completed.
   *
   * @param container - DOM element or shadow root to mount into
   * @param bridge - Bridge instance for communication with host
   * @param mountContext - Host-provided runtime context for this mount
   */
  mount(
    container: Element | ShadowRoot,
    bridge: TBridge,
    mountContext?: MfeMountContext
  ): void | Promise<void>;

  /**
   * Unmount the MFE from its container.
   *
   * With the default handler (`MfeHandlerMF`), the `container` parameter will be
   * a `ShadowRoot`. With custom handlers, it may be a plain `Element`.
   *
   * @param container - DOM element or shadow root to unmount from
   *
   * Action-handler registrations and property subscriptions made through the
   * bridge survive this call and are re-presented to the next `mount()` on
   * the same bridge instance; the runtime never clears them. An
   * implementation that binds subscribers or handlers to a UI-framework tree
   * torn down here MUST invoke the unsubscribe/unregister functions it
   * captured before returning. Failing to do so does not drop delivery — it
   * produces duplicate delivery, one copy into each detached tree, once the
   * next `mount()` subscribes again.
   */
  unmount(container: Element | ShadowRoot): void | Promise<void>;
}

/**
 * Abstract MFE handler class.
 *
 * Handlers are responsible for:
 * - Loading MFE bundles
 * - Creating bridge instances
 *
 * Handler resolution (type hierarchy matching) stays with the registry, which
 * matches entries against `handledBaseTypeId` through its own TypeSystemPlugin.
 * The handler receives that same plugin at registration
 * ({@link MfeHandler.attachTypeSystem}) for a different job: resolving the
 * references its own load path owns — the manifest an entry names by id —
 * against what the type system holds.
 */
export abstract class MfeHandler<TEntry extends MfeEntry = MfeEntry, TBridge extends ChildMfeBridge = ChildMfeBridge> {
  /**
   * Bridge factory for creating bridge instances.
   */
  abstract readonly bridgeFactory: MfeBridgeFactory<TBridge>;

  /**
   * Base type ID that this handler can handle.
   * The registry matches entries using typeSystem.isTypeOf(entryTypeId, handledBaseTypeId).
   */
  readonly handledBaseTypeId: string;

  /**
   * Priority for handler selection.
   * Higher priority handlers are tried first.
   * Default: 0
   */
  readonly priority: number;

  /**
   * The registering registry's type system, or absent while the handler
   * belongs to no registry.
   *
   * Registration is the only channel: a handler is constructed by the host
   * application (`new MfeHandlerMF(entryBaseTypeId, manifestTypeId, { errorsHandlingStrategy })`) long before any registry
   * exists, so it cannot be a constructor argument. A handler that is never
   * registered resolves references from its own state alone and refuses the
   * ones it cannot.
   */
  protected typeSystem?: TypeSystemPlugin;

  constructor(
    handledBaseTypeId: string,
    priority: number = 0
  ) {
    this.handledBaseTypeId = handledBaseTypeId;
    this.priority = priority;
  }

  /**
   * Receive the type system of the registry this handler is being registered
   * into. Called by the registry once per handler at registration.
   *
   * Implemented on the base class so every handler gains the plugin without
   * restating the wiring. A handler binds to one plugin for its lifetime:
   * re-attaching the same instance is a no-op, and a different one is refused
   * rather than swapped in. Subclass caches are keyed by extension or manifest
   * id alone, so a silent swap would let a load started under the first
   * registry be answered from a document the second plugin resolved.
   *
   * @param typeSystem - The registering registry's injected plugin
   * @throws Error if a different plugin is already attached
   */
  attachTypeSystem(typeSystem: TypeSystemPlugin): void {
    if (this.typeSystem && this.typeSystem !== typeSystem) {
      throw new Error(
        `MFE handler for base type '${this.handledBaseTypeId}' is already bound ` +
        'to a type system. One handler instance cannot be shared across ' +
        'registries - construct a separate handler for each registry.'
      );
    }
    this.typeSystem = typeSystem;
  }

  /**
   * Load an MFE bundle for a specific extension instance.
   *
   * `extensionId` is the cache key. Two extensions registered against the
   * same `entry` definition (sibling extensions sharing an `entry.id`) MUST
   * receive distinct loads — distinct blob URL chains and distinct module
   * evaluations — per ADR-0011 (`cpt-frontx-adr-mfe-load-isolation`). Re-mount of
   * the same extension instance (same `extensionId`) MUST reuse the cached
   * load. Sibling isolation is the handler's responsibility, not the MFE
   * author's.
   *
   * @param entry - The entry to load
   * @param extensionId - The extension instance ID; cache key for the load
   * @returns Promise resolving to MFE lifecycle interface with ChildMfeBridge
   */
  abstract load(
    entry: TEntry,
    extensionId: string
  ): Promise<MfeEntryLifecycle<ChildMfeBridge>>;

  /**
   * Download what a later `load` of this extension would need first, without
   * loading it. The default does nothing and succeeds, so a handler with
   * nothing to prefetch succeeds and a handler written without this
   * operation keeps working; a handler that can prefetch overrides it.
   *
   * @param _entry - The entry the extension resolves to
   * @param _extensionId - The extension instance ID
   * @returns Promise resolving once the prefetch has settled
   */
  // @cpt-begin:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-default-noop
  async fetch(_entry: TEntry, _extensionId: string): Promise<void> {
    return;
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-fetch-ext:p1:inst-fe-default-noop
}
