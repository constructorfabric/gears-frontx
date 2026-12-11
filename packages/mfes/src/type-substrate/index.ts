/**
 * Opaque Type-Substrate Port
 *
 * Defines the `TypeSystemPlugin` port contract for the MFE Runtime.
 * The runtime treats type identifiers as opaque strings and delegates ALL
 * schema registration, instance validation, and type-hierarchy operations
 * to an injected provider through this interface.
 *
 * Boundary invariants enforced by existing CI tooling:
 *   MFES-1 — no type-format literals in the MFE Runtime
 *   MFES-4 — no concrete type-format dependency in the MFE Runtime
 *   MFES-5 — opaque schema surface in the MFE Runtime
 *
 * @packageDocumentation
 */

// @cpt-dod:cpt-frontx-dod-type-substrate-port-port-contract-extraction:p1
// @cpt-dod:cpt-frontx-dod-type-substrate-port-opaque-boundary:p1
// @cpt-dod:cpt-frontx-dod-type-substrate-port-validation-delegation:p1

/**
 * Single validation issue from {@link TypeSystemPlugin.validateInstance}.
 */
export interface ValidationErrorItem {
  path: string;
  message: string;
  keyword?: string;
}

/**
 * Result of validating a registered instance by ID.
 */
export interface ValidationResult {
  valid: boolean;
  errors: ValidationErrorItem[];
}

/**
 * Type System Plugin interface — the opaque type-substrate port.
 *
 * Abstracts type system operations for MFE contracts.
 * The MFE Runtime treats type IDs as OPAQUE STRINGS.
 * All type ID understanding is delegated to the plugin.
 *
 * Generic over `TSchema` — the schema shape the plugin accepts and returns.
 * Concrete plugins state their own shape: the built-in GTS plugin is
 * `TypeSystemPlugin<JSONSchema>`; a CTI/RAML-based plugin would be
 * `TypeSystemPlugin<CtiSchema>`.
 *
 * TEMPORARY DEFAULT: `TSchema` defaults to `unknown` to keep this change
 * minimal and non-breaking — many schema-agnostic consumers (registry,
 * mediator, config, framework wiring, @gears-frontx/react bindings) spell
 * `TypeSystemPlugin` with no type argument. A deliberate stopgap ahead of the
 * in-flight template/framework separation, to be removed/updated there so
 * every consumer states its schema shape explicitly. It is `unknown`, NOT
 * `JSONSchema`, on purpose: the JSON Schema shape is GTS-specific and
 * must not be the contract's implicit identity.
 *
 * @example
 * ```typescript
 * // The built-in GTS plugin declares its concrete schema shape explicitly
 * class GtsPlugin implements TypeSystemPlugin<JSONSchema> { ... }
 *
 * // A CTI/RAML-based plugin declares its own schema shape
 * interface CtiSchema { cti: string; ... }
 * class CtiPlugin implements TypeSystemPlugin<CtiSchema> { ... }
 * ```
 */
// @cpt-flow:cpt-frontx-flow-type-substrate-port-register-validate:p1
// @cpt-algo:cpt-frontx-algo-type-substrate-port-schema-validation-delegation:p2
// @cpt-algo:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2
// @cpt-state:cpt-frontx-state-type-substrate-port-schema-lifecycle:p2
// @cpt-algo:cpt-frontx-algo-type-substrate-port-query:p2
export interface TypeSystemPlugin<TSchema = unknown> {
  /** Plugin identifier */
  readonly name: string;

  /** Plugin version */
  readonly version: string;

  // === Schema Registry ===

  /**
   * Register a schema for validation.
   * The type ID is extracted from the schema in a plugin-specific way
   * (for the GTS plugin's JSON Schema shape, from the `$id` field).
   *
   * Note: First-class citizen schemas are built into the plugin and do not
   * need to be registered. This method is for vendor/dynamic schemas only.
   *
   * @param schema - Schema to register; shape is plugin-defined via `TSchema`
   * @throws Error if the schema lacks the plugin's required type-id field
   */
  // @cpt-begin:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-port-register
  // @cpt-begin:cpt-frontx-state-type-substrate-port-schema-lifecycle:p2:inst-transition-register
  // @cpt-begin:cpt-frontx-state-type-substrate-port-schema-lifecycle:p2:inst-transition-supersede
  registerSchema(schema: TSchema): void;
  // @cpt-end:cpt-frontx-state-type-substrate-port-schema-lifecycle:p2:inst-transition-supersede
  // @cpt-end:cpt-frontx-state-type-substrate-port-schema-lifecycle:p2:inst-transition-register
  // @cpt-end:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-port-register

  /**
   * Get the schema registered for a type ID.
   *
   * @param typeId - Type ID identifying the schema (opaque string)
   * @returns Schema in the plugin's `TSchema` shape if found, undefined otherwise
   */
  getSchema(typeId: string): TSchema | undefined;

  // === Instance Registry ===

  /**
   * Register a GTS instance with the type system.
   * The instance is validated against its schema as part of registration;
   * on validation failure `register()` throws before returning.
   *
   * For a domain or an extension, the provider also validates each action in
   * its lifecycle hooks against the action's own registered type, through
   * every `next` and `fallback` in each chain. An action's target must be
   * registered or be the declaration itself, but the entities its payload
   * names need not be registered yet. If
   * any action fails, `register()` throws and persists nothing. The runtime
   * relies on this to refuse a hook at registration that would otherwise fail
   * only when the mediator dispatches it.
   *
   * By default an instance replaces what the type system holds under its
   * identifier. With `{ replace: false }` an identifier already held is never
   * replaced: an entity with the same content is a no-op, and one with
   * different content is refused by throwing an error that names the
   * identifier, leaving the stored instance unchanged. An identifier not held
   * is registered as usual. Content identity is the plugin's responsibility.
   *
   * @param entity - The instance to register
   * @param options - `replace: false` refuses to overwrite a held instance
   * @throws Error if schema validation fails, or a no-replace registration meets different content
   */
  // @cpt-begin:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-port-no-replace
  register(entity: unknown, options?: { replace?: boolean }): void;
  // @cpt-end:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-port-no-replace

  /**
   * Validate a previously registered instance by its instance ID.
   * For anonymous registrations (e.g. actions), the store key is often `''`.
   */
  // @cpt-begin:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-delegate-validate
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-schema-validation-delegation:p2:inst-call-validate
  validateInstance(instanceId: string): ValidationResult;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-schema-validation-delegation:p2:inst-call-validate
  // @cpt-end:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-delegate-validate

  // === Type Hierarchy ===

  /**
   * Check if a type ID is of (or derived from) a base type.
   * Used by MfeHandler.canHandle() for type hierarchy matching.
   *
   * @param typeId - The type ID to check (opaque string)
   * @param baseTypeId - The base type ID to check against (opaque string)
   * @returns true if typeId is the same as or derived from baseTypeId
   */
  // @cpt-begin:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-delegate-is-type-of
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-schema-validation-delegation:p2:inst-call-is-type-of
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-delegate-hierarchy
  isTypeOf(typeId: string, baseTypeId: string): boolean;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-delegate-hierarchy
  // @cpt-end:cpt-frontx-algo-type-substrate-port-schema-validation-delegation:p2:inst-call-is-type-of
  // @cpt-end:cpt-frontx-flow-type-substrate-port-register-validate:p1:inst-delegate-is-type-of

  // === Instance Query ===

  /**
   * Return the identifiers of the registered entities matching a pattern.
   * The runtime sends one form: a type identifier the plugin supplies
   * followed by `*`, matching every registered identifier that begins with
   * that type identifier. Every conforming plugin must match that form; any
   * further grammar is the plugin's own.
   *
   * @param pattern - A type identifier followed by `*`
   * @returns Identifiers of the matching entities; empty when none match
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-recv-pattern
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-delegate
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-return
  query(pattern: string): string[];
  // @cpt-end:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-return
  // @cpt-end:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-delegate
  // @cpt-end:cpt-frontx-algo-type-substrate-port-query:p2:inst-query-recv-pattern

  // === Well-Known Lifecycle Actions ===
  //
  // The MFE Runtime's fetch/load/mount/unmount lifecycle is a fixed, framework-owned
  // concept — every plugin MUST supply its own notation-native type ID for
  // each one. Modeled as four explicit methods (not a single method keyed by
  // a string) so implementers get a compile-time-enforced, discoverable
  // contract: TypeScript rejects an incomplete `implements TypeSystemPlugin`
  // rather than letting an unsupported string key silently resolve to nothing.

  /**
   * Resolve this plugin's concrete type ID for the framework's `fetch_ext`
   * lifecycle action (pre-populated on every domain by the runtime).
   *
   * @returns This plugin's concrete type ID for `fetch_ext`
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-fetch-ext
  resolveFetchExtActionId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-fetch-ext

  /**
   * Resolve this plugin's concrete type ID for the framework's `load_ext`
   * lifecycle action (pre-populated on every domain by the runtime).
   *
   * @returns This plugin's concrete type ID for `load_ext`
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-load-ext
  resolveLoadExtActionId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-load-ext

  /**
   * Resolve this plugin's concrete type ID for the framework's `mount_ext`
   * lifecycle action (required by every mount strategy's cardinality rule).
   *
   * @returns This plugin's concrete type ID for `mount_ext`
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-mount-ext
  resolveMountExtActionId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-mount-ext

  /**
   * Resolve this plugin's concrete type ID for the framework's `unmount_ext`
   * lifecycle action (required or forbidden depending on mount strategy).
   *
   * @returns This plugin's concrete type ID for `unmount_ext`
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-unmount-ext
  resolveUnmountExtActionId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-unmount-ext

  // === Well-Known Lifecycle Stages ===
  //
  // The MFE Runtime fires four lifecycle stages on domains and extensions —
  // init, activated, deactivated, destroyed — and every plugin MUST supply
  // its own notation-native type ID for each one. Like the action family
  // above, modeled as four explicit methods (not a single method keyed by
  // a string) so implementers get a compile-time-enforced, discoverable
  // contract: TypeScript rejects an incomplete `implements TypeSystemPlugin`
  // rather than letting an unsupported string key silently resolve to nothing.
  // The runtime MUST resolve each stage it fires through these methods and
  // MUST NOT carry a literal stage identifier.

  /**
   * Resolve this plugin's concrete type ID for the framework's `init`
   * lifecycle stage (fired on domain registration and extension
   * registration).
   *
   * @returns This plugin's concrete type ID for the `init` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-init
  resolveLifecycleStageInitId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-init

  /**
   * Resolve this plugin's concrete type ID for the framework's `activated`
   * lifecycle stage (fired on an extension once its mount has completed
   * successfully — in every domain, whatever its mount cardinality, not only
   * on the single occupant of an exclusive one).
   *
   * @returns This plugin's concrete type ID for the `activated` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-activated
  resolveLifecycleStageActivatedId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-activated

  /**
   * Resolve this plugin's concrete type ID for the framework's `deactivated`
   * lifecycle stage (fired on every mounted extension before its unmount
   * runs — in every domain, whatever its mount cardinality, not only on the
   * single occupant of an exclusive one).
   *
   * @returns This plugin's concrete type ID for the `deactivated` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-deactivated
  resolveLifecycleStageDeactivatedId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-deactivated

  /**
   * Resolve this plugin's concrete type ID for the framework's `destroyed`
   * lifecycle stage (fired on domain unregistration and extension
   * unregistration, after unmount).
   *
   * @returns This plugin's concrete type ID for the `destroyed` lifecycle stage
   */
  // @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-destroyed
  resolveLifecycleStageDestroyedId(): string;
  // @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-resolve-lifecycle-stage-destroyed
}

/**
 * Is `actionType` one of the framework's well-known infrastructure lifecycle
 * actions (`fetch_ext`, `load_ext`, `mount_ext`, `unmount_ext`)?
 *
 * Resolves each action ID from the injected plugin and compares `actionType`
 * to it by exact identity — never against a literal.
 *
 * Shared by contract-matching (rule 3 exemption) and the actions-chains
 * mediator (entry-declaration exemption) so both stay consistent.
 *
 * @param actionType - The action type ID to check (opaque string)
 * @param typeSystem - The injected type-system plugin to resolve IDs from
 * @returns true if `actionType` is fetch_ext, load_ext, mount_ext, or unmount_ext
 */
// @cpt-begin:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-is-infrastructure-action
export function isInfrastructureLifecycleAction(
  actionType: string,
  typeSystem: TypeSystemPlugin
): boolean {
  return (
    actionType === typeSystem.resolveFetchExtActionId() ||
    actionType === typeSystem.resolveLoadExtActionId() ||
    actionType === typeSystem.resolveMountExtActionId() ||
    actionType === typeSystem.resolveUnmountExtActionId()
  );
}
// @cpt-end:cpt-frontx-algo-type-substrate-port-type-of-resolution:p2:inst-is-infrastructure-action
