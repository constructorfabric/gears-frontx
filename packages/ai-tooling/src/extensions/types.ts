/**
 * F16 — Template AI-Extension Contract & Discovery/Activation.
 *
 * Closed-set extension-bundle contract (cpt-frontx-ai-tooling-adr-template-ai-extension-contract):
 * a template's AI bundle conforms to a fixed set of named, typed slots. The
 * concrete field-level shape lives here (design altitude); the ADR only fixes
 * the existence of the contract and the admitted categories.
 */

/** The closed set of extension categories a template's AI bundle may declare. */
export const EXTENSION_CATEGORIES = ['skills', 'workflows', 'guidelines', 'reference_artifacts'] as const;

export type ExtensionCategory = (typeof EXTENSION_CATEGORIES)[number];

/** The closed set of build stages at which the base hands the build over to an entry's content. */
export const EXTENSION_STAGES = ['before-build'] as const;

export type ExtensionStage = (typeof EXTENSION_STAGES)[number];

/** The slots whose entries may declare a stage. */
export const STAGE_CARRYING_CATEGORIES: readonly ExtensionCategory[] = ['skills', 'workflows'];

/**
 * One declared entry in a template's AI-extension bundle, targeting a single
 * named typed slot of the closed-set contract.
 */
export interface AiExtensionEntry {
  /** Unique identifier for the entry within its bundle. */
  id: string;
  /** The named typed slot this entry targets. */
  category: ExtensionCategory;
  /** Path to the entry's content, relative to the template's bundle root. */
  path: string;
  /** Optional build stage at which the base hands the build over to this entry's content (skills and workflows entries only). */
  stage?: ExtensionStage;
}

/** A template's declared AI-extension bundle — an array of entries, any of which may be malformed. */
export type AiExtensionBundle = unknown[];

/** A structural error recorded for a non-conforming bundle entry. */
export interface StructuralError {
  /** The slot the offending entry targeted, or 'unknown' if the category itself was unrecognized/absent. */
  slot: string;
  /** The offending entry's declared id, if determinable. */
  entryId: string;
  /** Human-readable description of the violated constraint. */
  message: string;
}

/** The AiExtension lifecycle (cpt-frontx-state-template-ai-extensions-extension-lifecycle). */
export const AiExtensionLifecycleState = {
  BUNDLED: 'BUNDLED',
  DISCOVERED: 'DISCOVERED',
  VALIDATED: 'VALIDATED',
  ACTIVATED: 'ACTIVATED',
  REJECTED: 'REJECTED',
} as const;

export type AiExtensionLifecycleState = (typeof AiExtensionLifecycleState)[keyof typeof AiExtensionLifecycleState];

/** Outcome of running one bundle entry through the lifecycle. */
export interface LifecycleResult {
  state: typeof AiExtensionLifecycleState.ACTIVATED | typeof AiExtensionLifecycleState.REJECTED;
  entry?: AiExtensionEntry;
  error?: StructuralError;
}

/** A capability contributed to a named slot, sourced either from the base content or an installed template. */
export interface CapabilityContribution {
  entry: AiExtensionEntry;
  /** 'base' for the framework's base content; 'template' for an installed-template contribution. */
  source: 'base' | 'template';
  /**
   * Caller-supplied value shared by every template contribution of one scan.
   * For the same slot and id, a later entry with an equal or higher value
   * replaces an earlier one. It is not a per-template application rank and is
   * not read from provenance. Irrelevant for 'base' contributions.
   */
  installOrder: number;
}

/** The composed, agent-visible capability set produced by the discovery scan. */
export type ComposedCapabilitySet = Map<ExtensionCategory, Map<string, CapabilityContribution>>;

/** Result of the discovery scan + precedence composition algorithm. */
export interface ScanAndActivateResult {
  composed: ComposedCapabilitySet;
  errors: StructuralError[];
  lifecycleResults: LifecycleResult[];
}
