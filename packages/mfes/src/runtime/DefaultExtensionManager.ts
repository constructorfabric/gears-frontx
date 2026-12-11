/**
 * DefaultExtensionManager - Concrete Extension Manager Implementation
 *
 * Default implementation of ExtensionManager using Maps for storage.
 * Contains all business logic for registration, validation, and lifecycle triggering.
 *
 * @packageDocumentation
 * @internal
 */
// @cpt-flow:cpt-frontx-flow-extension-domain-governance-admission:p1
// @cpt-state:cpt-frontx-state-extension-domain-governance-admission:p1
// @cpt-dod:cpt-frontx-dod-extension-domain-governance-contract-enforcement:p1
// @cpt-dod:cpt-frontx-dod-extension-domain-governance-default-deny:p1

import type {
  ExtensionDomain,
  Extension,
  MfeEntry,
} from '../types';
import type { TypeSystemPlugin } from '../type-substrate';
import {
  ExtensionManager,
  type ExtensionDomainState,
  type ExtensionState,
  type LifecycleTriggerCallback,
  type DomainLifecycleTriggerCallback,
} from './ExtensionManager';
import type { ExtensionMounter } from './ExtensionMounter';
import type { DomainLifecycleTrigger } from './DomainLifecycleTrigger';
import type { ExtensionDomainImplementation } from './ExtensionDomainImplementation';
import { validateDomainLifecycleHooks, validateExtensionLifecycleHooks } from '../validation/lifecycle';
import { validateContract } from '../validation/contract';
import { validateExtensionType } from '../validation/extension-type';
import { UnsupportedLifecycleStageError } from '../errors';
import type { RouterPort } from '../router/RouterPort';

export class DefaultExtensionManager extends ExtensionManager {
  private readonly domains = new Map<string, ExtensionDomainState>();
  private readonly extensions = new Map<string, ExtensionState>();
  private readonly typeSystem: TypeSystemPlugin;
  private readonly triggerLifecycle: LifecycleTriggerCallback;
  private readonly triggerDomainOwnLifecycle: DomainLifecycleTriggerCallback;
  private readonly unmountExtension: (extensionId: string) => Promise<void>;
  /**
   * The settlement of the mount of the extension that is running, or
   * `undefined` when none is. Never reports a queued request or another
   * extension's work (`inst-state-el-13`).
   */
  private readonly runningMount: (extensionId: string) => Promise<void> | undefined;
  private readonly releaseExtensionBridge: (extensionId: string) => void;
  private readonly validateEntryType: (entryTypeId: string) => void;
  /**
   * The router snapshotted by the factory, or `undefined` for a registry
   * built with no router. A routed extension is registered with it through
   * `registerExtension` after every runtime check passes and before the
   * extension's state is stored
   * (`cpt-frontx-algo-mfe-registry-router-admission` `inst-algo-ra-present-extension`)
   * — this is the one point in the registration flow that precedes storage,
   * since `DefaultExtensionManager.registerExtension` itself commits state.
   */
  private readonly router: RouterPort | undefined;

  constructor(config: {
    typeSystem: TypeSystemPlugin;
    triggerLifecycle: LifecycleTriggerCallback;
    triggerDomainOwnLifecycle: DomainLifecycleTriggerCallback;
    unmountExtension: (extensionId: string) => Promise<void>;
    runningMount: (extensionId: string) => Promise<void> | undefined;
    releaseExtension: (extensionId: string) => void;
    validateEntryType: (entryTypeId: string) => void;
    router?: RouterPort;
  }) {
    super();
    this.typeSystem = config.typeSystem;
    this.triggerLifecycle = config.triggerLifecycle;
    this.triggerDomainOwnLifecycle = config.triggerDomainOwnLifecycle;
    this.unmountExtension = config.unmountExtension;
    this.runningMount = config.runningMount;
    this.releaseExtensionBridge = config.releaseExtension;
    this.validateEntryType = config.validateEntryType;
    this.router = config.router;
  }

  // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-register-domain-call
  // Type-system registration for the domain deliberately does not happen
  // here: the provider's `register()` cannot validate without also
  // persisting the domain to the GtsStore (no validate-only call exists on
  // the port), so registering this early would leave a router-rejected (or
  // factory/cardinality-rejected) domain durably registered with the type
  // system before the caller (`DefaultMfeRegistry.registerDomain`) ever
  // reaches router admission. That caller runs
  // `this.typeSystem.register(declaration)` itself, after every one of its
  // own checks — including router admission — passes
  // (`cpt-frontx-algo-mfe-registry-router-admission` `inst-algo-ra-present-domain`).
  // This method only validates and records the in-memory, fully reversible
  // domain state: every rejection up to and including the type-system
  // registration calls `discardDomainRegistration` to undo it, which
  // triggers no lifecycle stage.
  registerDomain(domain: ExtensionDomain): void {
    const lifecycleValidation = validateDomainLifecycleHooks(domain);
    if (!lifecycleValidation.valid) {
      const firstError = lifecycleValidation.errors[0];
      const stageId = firstError?.stage ?? 'unknown';
      const message = firstError?.message ?? `Unsupported lifecycle stage '${stageId}'`;
      throw new UnsupportedLifecycleStageError(
        message,
        stageId,
        domain.id,
        domain.lifecycleStages
      );
    }

    this.domains.set(domain.id, {
      domain,
      properties: new Map(),
      extensions: new Set(),
      propertySubscribers: new Map(),
      mountedExtensions: [],
      mounter: null,
      lifecycleTrigger: null,
      implementation: null,
    });
  }
  // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-register-domain-call

  async unregisterDomain(domainId: string): Promise<void> {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      return;
    }

    const extensionIds = Array.from(domainState.extensions);
    for (const extensionId of extensionIds) {
      await this.unregisterExtension(extensionId);
    }

    // @cpt-begin:cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering:p1:inst-algo-lst-sites
    // Non-blocking: the domain's own `destroyed` stage is triggered
    // alongside this unregistration transition — a notification that the
    // transition is happening, not a phase it waits on. Each hook's first
    // action resolves and invokes its handler within `executeActionsChain`,
    // so a `destroyed` hook targeting this very domain reaches its handler
    // before `DefaultMfeRegistry.unregisterDomain` unregisters it.
    this.triggerDomainOwnLifecycle(
      domainId,
      this.typeSystem.resolveLifecycleStageDestroyedId()
    );
    // @cpt-end:cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering:p1:inst-algo-lst-sites

    this.domains.delete(domainId);
  }

  discardDomainRegistration(domainId: string): void {
    this.domains.delete(domainId);
  }

  // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-register-extension
  async registerExtension(extension: Extension): Promise<void> {
    // Type-system registration is deliberately NOT the first thing this
    // method does, even though it is the cheapest check to fail fast on:
    // the provider's `register()` cannot validate without also persisting
    // the instance (no validate-only call exists on the port), so running
    // it before the router admits would leave a router-rejected extension
    // durably registered with the type system — a partial admission the
    // router's own rejection is supposed to prevent (see the router
    // admission call below, `inst-algo-ra-present-extension`).
    const domainState = this.domains.get(extension.domain);
    if (!domainState) {
      throw new Error(
        `Cannot register extension '${extension.id}': ` +
        `domain '${extension.domain}' is not registered. ` +
        `Register the domain first using registerDomain().`
      );
    }

    const entry = this.resolveEntry(extension.entry);
    if (!entry) {
      throw new Error(
        `Entry '${extension.entry}' not found. ` +
        `Entries must be resolved before extension registration.`
      );
    }

    // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-contract-match
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-08
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-09
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-contract-match
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-contract-reject
    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-06
    const contractResult = validateContract(entry, domainState.domain, this.typeSystem);
    // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-contract-fail-check
    // @cpt-begin:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t1
    if (!contractResult.valid) {
    // @cpt-end:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t1
    // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-contract-fail-check
      // @cpt-begin:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t2
      // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-contract-reject
      const details = contractResult.errors
        .map((e) => `  - ${e.type}: ${e.details}`)
        .join('\n');
      throw new Error(
        `Contract validation failed for extension '${extension.entry}' in domain ` +
          `'${extension.domain}':\n${details}`
      );
      // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-contract-reject
      // @cpt-end:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t2
    }
    // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-contract-match
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-06
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-contract-reject
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-contract-match
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-09
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-08

    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-validate
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-validate-reject
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-01
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-02
    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-01
    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-02
    validateExtensionType(this.typeSystem, domainState.domain, extension);
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-02
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-01
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-02
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-01
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-validate-reject
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-validate

    const lifecycleValidation = validateExtensionLifecycleHooks(
      extension,
      domainState.domain
    );
    if (!lifecycleValidation.valid) {
      const firstError = lifecycleValidation.errors[0];
      throw new UnsupportedLifecycleStageError(
        firstError?.message ?? `Unsupported lifecycle stage`,
        firstError?.stage ?? 'unknown',
        extension.id,
        domainState.domain.extensionsLifecycleStages
      );
    }

    // @cpt-begin:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t4
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-06
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-06a
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-07
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-03
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-04
    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-03
    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-04
    this.validateEntryType(entry.id);
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-04
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-03
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-04
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-03
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-07
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-06a
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-06
    // @cpt-end:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t4

    // @cpt-algo:cpt-frontx-algo-mfe-registry-router-admission:p1
    // @cpt-algo:cpt-frontx-algo-mfe-registry-register-extension:p2
    // @cpt-flow:cpt-frontx-flow-mfe-registry-register-validate-mount:p1
    // @cpt-begin:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-algo-ra-present-extension
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-router-admit
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-router-extension
    // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-extension-router-admission
    // Every runtime check above has passed and nothing below here has stored
    // state, triggered `init`, or propagated an advertisement yet — this is
    // the one point in the flow that is both "after every check" and
    // "before durable". A throw here — caught nowhere in this method —
    // leaves nothing behind: it propagates to the caller as the router's
    // own error, unchanged (`inst-algo-ra-extension-rejected`,
    // `inst-algo-re-router-reject`, `inst-flow-rvm-router-extension-reject`,
    // `inst-extension-router-reject`).
    // Only a declaration carrying `route` is registered with the router, as
    // ids and the declared `route` uninterpreted; an unrouted extension never
    // reaches it and is never released to it.
    const route = extension.route;
    if (this.router && route !== undefined) {
      this.router.registerExtension(extension.id, extension.domain, route);
    }
    // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-extension-router-admission

    // The router has admitted a routed extension (or the extension did not
    // reach a router): only then does it become visible to the type system.
    // A schema-validation failure here throws with the same "nothing left
    // behind" guarantee as a router rejection for everything downstream of
    // this point — the lines below (state storage, package tracking, `init`
    // trigger) never run — but a router admission just above is not itself
    // "nothing left behind": it already happened, and no caller above this
    // method tracks it, so it must be released right here, before the
    // throw, or a corrected retry would collide with it in the router.
    // @cpt-begin:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-extension-type-register
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-rejection-isolated
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-register
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-register-fail
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-type-register
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-type-register-rollback
    try {
      // @cpt-begin:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-algo-ra-extension-hook-actions
      // This call also checks each lifecycle hook action against its own
      // type. That check does not ask that the entities an action names be
      // registered, so a hook's payload may name the extension itself or a
      // sibling registered after it. A hook action that fails takes the rollback
      // below like any other invalid declaration.
      this.typeSystem.register(extension);
      // @cpt-end:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-algo-ra-extension-hook-actions
    } catch (cause) {
      // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-extension-type-register-reject
      // A release failure here is secondary to the type-system rejection
      // being rolled back for: log it and still rethrow `cause` unchanged,
      // the same contract `DefaultMfeRegistry`'s releaseRouterDomain/
      // releaseRouterExtension helpers hold for their own release calls.
      if (this.router && route !== undefined) {
        try {
          this.router.releaseExtension(extension.id);
        } catch (releaseError) {
          console.error(
            `[DefaultExtensionManager] releaseExtension failed for '${extension.id}':`,
            releaseError
          );
        }
      }
      throw cause;
      // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-extension-type-register-reject
    }
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-rejection-isolated
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-type-register-rollback
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-type-register
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-register-fail
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-type-register
    // @cpt-end:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-extension-type-register
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-router-extension
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-router-admit
    // @cpt-end:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-algo-ra-present-extension

    // @cpt-begin:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-algo-ra-extension-rejected
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-router-reject
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-router-extension-reject
    // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-extension-router-reject
    // No separate catch exists for this rejection: `registerExtension`
    // above is called with no try/catch, so a throw propagates straight out
    // of this `async` method as this method's own rejection, reaching the
    // caller (`DefaultMfeRegistry.registerExtension`, which awaits this call
    // with no try/catch of its own either) unchanged. Nothing below this
    // point in the method — the `ExtensionState` construction, the `extensions`
    // map insertion, the `init` trigger — ever runs.
    // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-extension-router-reject
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-router-extension-reject
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-router-reject
    // @cpt-end:cpt-frontx-algo-mfe-registry-router-admission:p1:inst-algo-ra-extension-rejected

    // @cpt-begin:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t3
    // @cpt-begin:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-10
    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-05
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-05
    const extensionState: ExtensionState = {
      extension,
      entry,
      bridge: null,
      childBridge: null,
      loadState: 'idle',
      mountState: 'unmounted',
      container: null,
      lifecycle: null,
      error: undefined,
    };
    this.extensions.set(extension.id, extensionState);
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-05
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-06
    domainState.extensions.add(extension.id);
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-06
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-05
    // @cpt-end:cpt-frontx-flow-mfe-registry-register-validate-mount:p1:inst-flow-rvm-10

    // @cpt-begin:cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering:p1:inst-algo-lst-sites
    // Non-blocking: the `init` stage is triggered alongside admission — a
    // notification that admission happened, not a phase admission waits on.
    // @cpt-begin:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-07
    this.triggerLifecycle(
      extension.id,
      this.typeSystem.resolveLifecycleStageInitId()
    // @cpt-end:cpt-frontx-algo-mfe-registry-register-extension:p2:inst-algo-re-07
    );
    // @cpt-end:cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering:p1:inst-algo-lst-sites
    // @cpt-end:cpt-frontx-state-extension-domain-governance-admission:p1:inst-adm-t3
    // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-admission-fail
    // (implicit: error thrown above transitions to admission-fail; normal path returns)
    // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-admission-fail
  }
  // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-register-extension

  // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-12
  async unregisterExtension(extensionId: string): Promise<void> {
    const extensionState = this.extensions.get(extensionId);
    if (!extensionState) {
      return;
    }

    // @cpt-begin:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-13
    // The extension stays registered across both waits below, so a mount
    // request can start another mount during either: the state is read again
    // after each one, and the extension is removed only once no mount of it is
    // running and it is not mounted. No `await` separates that last reading
    // from the removal below, so no mount starts in between.
    for (;;) {
      const { mountState } = extensionState;
      if (mountState !== 'mounting' && mountState !== 'mounted') {
        break;
      }
      // Also read when 'mounted': the state changes before the strategy has
      // recorded how to destroy the container it created.
      const runningMount = this.runningMount(extensionId);
      if (runningMount) {
        // Never interrupted; its outcome belongs to its own callers.
        await runningMount.catch(() => undefined);
      } else if (mountState === 'mounted') {
        await this.unmountExtension(extensionId);
      } else {
        // 'mounting' outside the domain's `mount_ext` path: nothing to wait on.
        break;
      }
    }
    // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-13

    // @cpt-begin:cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering:p1:inst-algo-lst-sites
    // Non-blocking: the extension's own `destroyed` stage is triggered
    // alongside this unregistration transition. Each hook's first action
    // resolves and invokes its handler within `executeActionsChain`, before
    // `releaseExtensionBridge` below unregisters this extension's handlers.
    this.triggerLifecycle(
      extensionId,
      this.typeSystem.resolveLifecycleStageDestroyedId()
    );
    // @cpt-end:cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering:p1:inst-algo-lst-sites

    this.releaseExtensionBridge(extensionId);

    const domainState = this.domains.get(extensionState.extension.domain);
    if (domainState) {
      domainState.extensions.delete(extensionId);
    }

    this.extensions.delete(extensionId);
  // @cpt-end:cpt-frontx-state-mfe-registry-entry-lifecycle:p2:inst-state-el-12
  }

  getDomainState(domainId: string): ExtensionDomainState | undefined {
    return this.domains.get(domainId);
  }

  getExtensionState(extensionId: string): ExtensionState | undefined {
    return this.extensions.get(extensionId);
  }

  getExtensionStatesForDomain(domainId: string): ExtensionState[] {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      return [];
    }

    const states: ExtensionState[] = [];
    for (const extensionId of domainState.extensions) {
      const extensionState = this.extensions.get(extensionId);
      if (extensionState) {
        states.push(extensionState);
      }
    }
    return states;
  }

  updateSharedProperty(propertyId: string, value: unknown): void {
    const matchingDomainStates: ExtensionDomainState[] = [];
    for (const domainState of this.domains.values()) {
      if (domainState.domain.sharedProperties.includes(propertyId)) {
        matchingDomainStates.push(domainState);
      }
    }

    if (matchingDomainStates.length === 0) {
      return;
    }

    const ephemeralId = `${propertyId}frontx.mfes.comm.runtime.v1`;
    this.typeSystem.register({ id: ephemeralId, value });

    for (const domainState of matchingDomainStates) {
      domainState.properties.set(propertyId, value);

      const subscribers = domainState.propertySubscribers.get(propertyId);
      if (subscribers) {
        for (const callback of subscribers) {
          callback(propertyId, value);
        }
      }
    }
  }

  getDomainProperty(domainId: string, propertyTypeId: string): unknown {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      throw new Error(`Domain '${domainId}' not registered`);
    }
    return domainState.properties.get(propertyTypeId);
  }

  private resolveEntry(entryId: string): MfeEntry | undefined {
    for (const state of this.extensions.values()) {
      if (state.entry.id === entryId) {
        return state.entry;
      }
    }

    const schema = this.typeSystem.getSchema(entryId);
    if (schema && this.isMfeEntry(schema)) {
      return schema;
    }

    return undefined;
  }

  private isMfeEntry(value: unknown): value is MfeEntry {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Record<string, unknown>;
    return (
      typeof candidate.id === 'string' &&
      Array.isArray(candidate.requiredProperties) &&
      Array.isArray(candidate.actions) &&
      Array.isArray(candidate.domainActions)
    );
  }

  clear(): void {
    for (const extensionId of Array.from(this.extensions.keys())) {
      this.releaseExtensionBridge(extensionId);
    }
    this.domains.clear();
    this.extensions.clear();
  }

  getMountedExtensions(domainId: string): readonly string[] {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      return [];
    }
    return domainState.mountedExtensions.slice();
  }

  addMountedExtension(domainId: string, extensionId: string): void {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      return;
    }
    if (!domainState.mountedExtensions.includes(extensionId)) {
      domainState.mountedExtensions.push(extensionId);
    }
  }

  removeMountedExtension(domainId: string, extensionId: string): void {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      return;
    }
    const idx = domainState.mountedExtensions.indexOf(extensionId);
    if (idx !== -1) {
      domainState.mountedExtensions.splice(idx, 1);
    }
  }

  // @cpt-begin:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-domain-registered
  setDomainImplementation(
    domainId: string,
    mounter: ExtensionMounter,
    lifecycleTrigger: DomainLifecycleTrigger,
    implementation: ExtensionDomainImplementation
  ): void {
    const domainState = this.domains.get(domainId);
    if (!domainState) {
      throw new Error(`Domain '${domainId}' not registered`);
    }
    domainState.mounter = mounter;
    domainState.lifecycleTrigger = lifecycleTrigger;
    domainState.implementation = implementation;
  }
  // @cpt-end:cpt-frontx-flow-extension-domain-governance-admission:p1:inst-domain-registered
}
