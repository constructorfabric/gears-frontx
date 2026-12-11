/**
 * GTS Plugin Implementation
 *
 * Implements TypeSystemPlugin using @globaltypesystem/gts-ts.
 * First-class citizen schemas are registered during plugin construction.
 *
 * GTS-Native Validation Model (named instance pattern):
 * - Schemas are registered via `registerSchema()` — they define types.
 *   Schema IDs end with `~` (e.g., `gts.frontx.mfes.ext.extension.v1~`).
 * - Instances are registered via `register()` — they are values of some type.
 *   Instance IDs do NOT end with `~` (e.g., `gts.frontx.mfes.ext.extension.v1~acme.widget.v1`).
 * - `register()` validates the instance against its schema automatically and
 *   throws on failure. Invalid instances are never visible to lookups — the
 *   type system is the authority on correctness.
 * - For the anonymous instance pattern (no `id` field, schema resolved via
 *   `type` field — used by action payloads), gts-ts assigns `id = ''` and
 *   validation happens against the schema referenced by `type`. An anonymous
 *   instance is validated only, never stored.
 * - gts-ts carries its own JSON Schema engine — this package needs none of its own.
 *
 * Realm sharing: every non-isolated instance in a JavaScript realm reads and
 * writes one store pair per compatible copy of this package, so runtimes can
 * rely on each other's registrations.
 *
 * @packageDocumentation
 */

import {
  GtsStore,
  createJsonEntity,
  type JsonEntity,
} from '@globaltypesystem/gts-ts';
import type { TypeSystemPlugin, ValidationResult } from '@gears-frontx/mfes';
import {
  FRONTX_ACTION_FETCH_EXT,
  FRONTX_ACTION_LOAD_EXT,
  FRONTX_ACTION_MOUNT_EXT,
  FRONTX_ACTION_UNMOUNT_EXT,
  FRONTX_LIFECYCLE_STAGE_INIT,
  FRONTX_LIFECYCLE_STAGE_ACTIVATED,
  FRONTX_LIFECYCLE_STAGE_DEACTIVATED,
  FRONTX_LIFECYCLE_STAGE_DESTROYED,
} from './constants';
import type { JSONSchema } from './types';
import { loadSchemas, loadLifecycleStages } from './loader';
import { copyKeyInputs } from './copy-key';
import {
  createPair,
  joinPair,
  obtainSharedPair,
  type StorePair,
  type WriterToken,
} from './store-pair';
import { REFERENCE_CHECK, describeFailure, writeInstance, writeSchema } from './type-store';

/** Options for constructing a provider instance. */
export interface GtsPluginOptions {
  /**
   * Give this instance a private store pair that follows the same write rules
   * and never touches the realm slot. A runtime or a build-time validator that
   * must keep type knowledge of its own constructs its instance with this
   * option. The default instance always shares.
   */
  isolated?: boolean;
}

// The library refuses to replace an entity with different content by default.
// Instances keep the last valid write, and the scratch store is put back by
// writing the held entity over a rejected candidate, so both need
// replacement. Types never reach it: `writeSchema` keeps the first
// definition before the store is called.
const createLibraryStore = (): GtsStore => new GtsStore({ allowEntityUpdates: true });

/**
 * Concrete GTS plugin class implementing TypeSystemPlugin.
 *
 * Uses @globaltypesystem/gts-ts internally. First-class citizen schemas
 * are registered during construction -- the plugin is ready to use
 * immediately after instantiation.
 *
 * The gtsPlugin singleton constant is the default instance. Instances share
 * one store with every compatible copy in the realm, so a second
 * `new GtsPlugin()` starts from what has already been registered, not from the
 * built-in set. A caller that must keep type knowledge of its own constructs
 * `new GtsPlugin({ isolated: true })`.
 *
 * Production wiring uses the `gtsPlugin` singleton. Construct the class directly
 * only when a caller needs a private store.
 */
// @cpt-flow:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1
// @cpt-state:cpt-frontx-state-gts-type-provider-init:p1
// @cpt-algo:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1
// @cpt-algo:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1
export class GtsPlugin implements TypeSystemPlugin<JSONSchema> {
  readonly name = 'gts';
  readonly version = '1.0.0';

  /** Held for the instance's lifetime; every call reaches both stores through it. */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-realm-store-rendezvous:p1:inst-rs-hold-pair
  private readonly pair: StorePair;
  private readonly token: WriterToken;
  // @cpt-end:cpt-frontx-algo-gts-type-provider-realm-store-rendezvous:p1:inst-rs-hold-pair

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-return
  // @cpt-begin:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-return
  // The constructed provider is injectable into the registry factory.
  constructor(options: GtsPluginOptions = {}) {
    // @cpt-end:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-return
    // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-return
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-load
    const schemas = loadSchemas();
    const lifecycleStages = loadLifecycleStages();
    // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-load

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-construct
    const inputs = copyKeyInputs();
    if (options.isolated) {
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-private
      this.pair = createPair(inputs, createLibraryStore);
      this.token = joinPair(this.pair);
      // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-private
    } else {
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-shared
      this.pair = obtainSharedPair(globalThis, inputs, createLibraryStore);
      this.token = joinPair(this.pair);
      // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-shared
    }
    // @cpt-end:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-construct

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-register
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-schemas
    for (const schema of schemas) {
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-schema-refuse
      // A refused schema throws here; construction aborts and no provider is returned.
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-abort
      // @cpt-begin:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-03
      writeSchema(this.pair, this.token, createJsonEntity(schema));
      // @cpt-end:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-03
      // @cpt-end:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-abort
      // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-schema-refuse
    }
    // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-schemas

    // @cpt-begin:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-01
    // Transition: UNINITIALIZED → INFRA_SCHEMAS_REGISTERED (all infra schemas registered)
    // @cpt-end:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-01

    // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-stages
    for (const instance of lifecycleStages) {
      // A rejected stage aborts construction. The error already names the
      // instance and the reason, and nothing invalid stays in either store.
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-stage-reject
      // @cpt-begin:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-04
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-abort
      writeInstance(this.pair, this.token, createJsonEntity(instance));
      // @cpt-end:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-abort
      // @cpt-end:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-04
      // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-stage-reject
    }
    // @cpt-end:cpt-frontx-algo-gts-type-provider-infra-registration-v2:p1:inst-irv2-stages
    // @cpt-end:cpt-frontx-flow-gts-type-provider-construct-provider:p1:inst-cp-register

    // @cpt-begin:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-02
    // Transition: INFRA_SCHEMAS_REGISTERED → READY (all lifecycle instances validated)
    // @cpt-end:cpt-frontx-state-gts-type-provider-init:p1:inst-pi-02

    // Provider is now READY with all infrastructure schemas and lifecycle instances registered.

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-01
    // Provider is ready to accept actor-supplied extension type validation requests.
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-01
  }

  // === Schema Registry ===
  // First-class schemas are already registered during construction.
  // registerSchema is for vendor/dynamic schemas only.

  /**
   * Register a type definition. The first definition under an identifier
   * stands: a later one with different content is ignored and reported once
   * through a console warning, and never throws. A changed definition needs a
   * new type identifier.
   *
   * @throws Error if the definition declares no `$schema`, is not
   * representable as JSON, or has no valid type identifier
   */
  registerSchema(schema: JSONSchema): void {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-schema-classify
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-offer
    const entity: JsonEntity = createJsonEntity(schema);
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-offer
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-reject
    if (!entity.isSchema) {
      throw new Error(
        `GTS schema '${entity.id || '(no identifier)'}' refused: the GTS library reads it as an instance, not a schema.`
      );
    }
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-reject
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-schema-classify
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-schema-write
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-register
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-return
    // The schema is on the store pair every compatible provider instance reads.
    writeSchema(this.pair, this.token, entity);
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-return
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-register
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-schema-write
  }

  getSchema(typeId: string): JSONSchema | undefined {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-get-schema
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-call
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-handle
    const entity = this.pair.store.get(typeId);
    // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-handle
    // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-call
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
    if (!entity) return undefined;
    if (!entity.content || typeof entity.content !== 'object') {
      return undefined;
    }
    // `store.get` hands out the library's own deep copy of the entity, made
    // for this read, so a caller's change never reaches a stored entity that
    // other runtimes on the pair read. That copy is the one the caller gets: a
    // second copy here would cost a canonical walk and a serialize and parse
    // of the whole content on every read, and the handler's lookup reads every
    // registered manifest on every load. Content the library passes through
    // unchanged, such as a callback, is returned as the library gives it.
    return entity.content;
    // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-get-schema
  }

  // === Instance Registry (GTS-native approach) ===

  /**
   * Register a GTS instance and validate it against its schema.
   *
   * Every reading of GTS identifiers and entities is delegated to gts-ts:
   * whether content is a schema or an instance, which identifier and schema
   * it names, whether an identifier is a type identifier or valid, whether an
   * identifier matches a pattern, and the validation verdict. This method adds
   * only the plugin's own write rules on top: a schema delivered here follows
   * the same first-definition-wins rule as one delivered through
   * `registerSchema`, so the outcome never depends on which method a runtime
   * used or on load order; content that is not representable as JSON is
   * refused as a schema; an instance cannot be written under a type
   * identifier or over a registered type; a domain or an extension is refused
   * when an action in its lifecycle hooks, reached through `next` or
   * `fallback` included, fails the action's own type.
   *
   * Lifecycle hook actions: a domain's or an extension's own schema checks
   * each hook action only against the base action type, which accepts a
   * domain or an extension as a target. Each action is then validated against
   * its own type. That check does not ask that the entities an action names
   * be registered, so an action's payload may name an entity registered after
   * the declaration; its `target` must still be registered or be the
   * declaration itself. A `mount_ext`
   * action that targets an extension is refused here, at registration, instead
   * of failing only when the mediator dispatches it.
   *
   * Named instance pattern: the schema is resolved from the chained instance
   * ID automatically (`gts.frontx.mfes.ext.extension.v1~acme.widget.v1` →
   * schema `gts.frontx.mfes.ext.extension.v1~`). For anonymous instances
   * (e.g., action payloads with no `id`), gts-ts uses the `type` field to
   * resolve the schema.
   *
   * Validate-before-persist: a named candidate is validated in a scratch store
   * that mirrors the real one, so validation sees the store as it would be after
   * the write, and the candidate is written to the real store only once it
   * validates clean. A rejected candidate is removed from the scratch store, or
   * the held entity is written back over it. An anonymous instance is validated
   * without being written (`GtsStore.validateTransientInstance`). A failed call
   * leaves the real store exactly as it was.
   *
   * Instances keep the last write: a valid instance replaces what the store
   * held under its identifier.
   *
   * With `{ replace: false }` an instance whose identifier is already held is
   * not replaced: the same content is a no-op and different content throws an
   * error naming the identifier, leaving the stored instance unchanged. An
   * identifier not held is registered as usual.
   *
   * @param entity - The GTS instance to register and validate
   * @param options - `replace: false` refuses to overwrite a held instance
   * @throws Error if schema validation fails or a no-replace write meets different content
   */
  register(entity: unknown, options?: { replace?: boolean }): void {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-synchronous
    // Every store read and write below happens in this call with no await or
    // callback between them, so calls on one pair never interleave.
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-synchronous
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-register-schema
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-offer
    const jsonEntity: JsonEntity = createJsonEntity(entity);
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-offer
    if (jsonEntity.isSchema) {
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-register
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-reject
      writeSchema(this.pair, this.token, jsonEntity);
      // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-reject
      // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-register
      return;
    }
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-register-schema
    // @cpt-begin:cpt-frontx-algo-mfe-host-communication-history-intent:p1:inst-hi-admit-strict
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-register-instance
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-register
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-reject
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-return
    // The schema or instance is on the store pair every compatible provider instance reads.
    writeInstance(this.pair, this.token, jsonEntity, options);
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-return
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-reject
    // @cpt-end:cpt-frontx-flow-gts-type-provider-register-application-type:p1:inst-ras-register
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-register-instance
    // @cpt-end:cpt-frontx-algo-mfe-host-communication-history-intent:p1:inst-hi-admit-strict
  }

  // @cpt-algo:cpt-frontx-algo-gts-type-provider-schema-validation:p1
  validateInstance(instanceId: string): ValidationResult {
    // Flow: runtime invokes validateInstance for the extension's instance (inst-vt-05)
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-validate
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-05
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-01
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-call
    const result = this.pair.store.validateInstance(instanceId, REFERENCE_CHECK);
    // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-call
    const subject = { id: instanceId, entity: this.pair.store.get(instanceId) };
    // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-01
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-05
    // @cpt-end:cpt-frontx-algo-gts-type-provider-runtime-registration-v2:p1:inst-rrv2-validate

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06
    if (!result.ok) {
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06a
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-03
      const unknownTypeResult: ValidationResult = {
        valid: false,
        errors: [{ path: '', message: describeFailure(result.error ?? 'validation failed', this.pair, subject), keyword: 'gts-validation' }],
      };
      // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-03
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06a
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06b
      // Provider returns unknown-type failure → runtime rejects extension (handled by caller)
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06b
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06c
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-04
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
      return unknownTypeResult;
      // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
      // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-04
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06c
    }
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-06

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-07
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-02
    if (result.ok && result.valid) {
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-09
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-10
      // Provider returns success; runtime proceeds to admit extension (inst-vt-10 outcome)
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-10
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-11
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-02a
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
      return { valid: true, errors: [] };
      // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
      // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-02a
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-11
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-09
    }
    // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-02
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-07

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08a
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-03
    const failureResult: ValidationResult = {
      valid: false,
      errors: [
        {
          path: '',
          message: describeFailure(result.error ?? 'validation failed', this.pair, subject),
          keyword: 'gts-validation',
        },
      ],
    };
    // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-03
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08a

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08b
    // Provider returns failure; runtime rejects extension with reported errors (handled by caller)
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08b
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08c
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-04
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
    return failureResult;
    // @cpt-end:cpt-frontx-flow-gts-type-provider-read-and-validate:p1:inst-rv-return
    // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-validation:p1:inst-sv-04
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08c
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-08
  }

  // === Instance Query ===

  // @cpt-algo:cpt-frontx-algo-type-substrate-port-query:p2
  query(pattern: string): string[] {
    // @cpt-begin:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-gts-delegation
    // The pattern is passed through uninterpreted; GtsStore owns the matching.
    return this.pair.store.query(pattern);
    // @cpt-end:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-gts-delegation
  }

  // === Type Hierarchy ===

  // @cpt-algo:cpt-frontx-algo-gts-type-provider-typof-resolution:p1
  isTypeOf(typeId: string, baseTypeId: string): boolean {
    // Flow: runtime invokes isTypeOf — provider applies GTS prefix-matching (inst-vt-02, vt-03)
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-02
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-03
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-01
    // GTS derivation rule: a derived type ID always starts with its base type ID.
    // @cpt-end:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-01
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-03
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-02

    // @cpt-begin:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-02
    if (typeId === baseTypeId || typeId.startsWith(baseTypeId)) {
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04
      // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04a
      // @cpt-begin:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-02a
      return true; // provider returns positive derivation; runtime will admit the type (inst-vt-10)
      // @cpt-end:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-02a
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04a
      // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04
    }

    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04b
    // @cpt-begin:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04c
    // Provider returns false → runtime will reject with type-mismatch (handled by caller)
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04c
    // @cpt-end:cpt-frontx-flow-gts-type-provider-validate-extension-type:p1:inst-vt-04b
    // @cpt-end:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-02

    // @cpt-begin:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-03
    return false;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-typof-resolution:p1:inst-tr-03
  }

  /**
   * Resolve this plugin's GTS action-type ID for the framework's well-known
   * `fetch_ext` lifecycle action.
   *
   * @returns The GTS action-type ID for `fetch_ext`
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-fetch-ext
  resolveFetchExtActionId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_ACTION_FETCH_EXT;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-fetch-ext

  /**
   * Resolve this plugin's GTS action-type ID for the framework's well-known
   * `load_ext` lifecycle action. Keeps the GTS-notation literal owned here,
   * never in the generic runtime.
   *
   * @returns The GTS action-type ID for `load_ext`
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-04
  resolveLoadExtActionId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_ACTION_LOAD_EXT;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-04

  /**
   * Resolve this plugin's GTS action-type ID for the framework's well-known
   * `mount_ext` lifecycle action.
   *
   * @returns The GTS action-type ID for `mount_ext`
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-05
  resolveMountExtActionId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_ACTION_MOUNT_EXT;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-05

  /**
   * Resolve this plugin's GTS action-type ID for the framework's well-known
   * `unmount_ext` lifecycle action.
   *
   * @returns The GTS action-type ID for `unmount_ext`
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-06
  resolveUnmountExtActionId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_ACTION_UNMOUNT_EXT;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-06

  /**
   * Resolve this plugin's GTS type ID for the framework's well-known `init`
   * lifecycle stage. Keeps the GTS-notation literal owned here, never in the
   * generic runtime.
   *
   * @returns The GTS type ID for the `init` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-07
  resolveLifecycleStageInitId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_LIFECYCLE_STAGE_INIT;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-07

  /**
   * Resolve this plugin's GTS type ID for the framework's well-known
   * `activated` lifecycle stage.
   *
   * @returns The GTS type ID for the `activated` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-08
  resolveLifecycleStageActivatedId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_LIFECYCLE_STAGE_ACTIVATED;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-08

  /**
   * Resolve this plugin's GTS type ID for the framework's well-known
   * `deactivated` lifecycle stage.
   *
   * @returns The GTS type ID for the `deactivated` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-09
  resolveLifecycleStageDeactivatedId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_LIFECYCLE_STAGE_DEACTIVATED;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-09

  /**
   * Resolve this plugin's GTS type ID for the framework's well-known
   * `destroyed` lifecycle stage.
   *
   * @returns The GTS type ID for the `destroyed` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-10
  resolveLifecycleStageDestroyedId(): string {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
    return FRONTX_LIFECYCLE_STAGE_DESTROYED;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-11
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-well-known-ids:p1:inst-tr-10
}

/**
 * GTS plugin singleton instance.
 * All first-class citizen schemas are built-in and ready to use.
 *
 * @example
 * ```typescript
 * import { gtsPlugin } from '@gears-frontx/gts-plugin';
 * import { createMfeRegistryFactory } from '@gears-frontx/mfes';
 *
 * // Build the registry with GTS plugin at application wiring time
 * const registry = createMfeRegistryFactory().build({ typeSystem: gtsPlugin });
 * ```
 */
// @cpt-dod:cpt-frontx-dod-gts-type-provider-infra-schema-ownership:p1
// @cpt-dod:cpt-frontx-dod-gts-type-provider-type-validation:p1
// @cpt-dod:cpt-frontx-dod-gts-type-provider-realm-shared-store:p1
export const gtsPlugin: TypeSystemPlugin<JSONSchema> = new GtsPlugin();
