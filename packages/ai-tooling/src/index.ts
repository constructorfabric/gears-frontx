export { validateContentManifest } from './validate-content-manifest.js';
export type { ContentRootKind, ValidateContentManifestOptions } from './validate-content-manifest.js';
export { validateDefaultSourceResource, DEFAULT_SOURCE_RESOURCE_ID } from './validate-default-source.js';
export { loadContentSession, ContentLifecycleState, INSTALLED_CONTENT_ROOT } from './session.js';
export type { ReadManifestFn, ResourceExistsFn } from './session.js';
export { createFsResourceBodyReader } from './resource-body-reader.js';
export { CONTENT_KINDS, CONTENT_MANIFEST_FILE } from './types.js';
export type {
  ContentKind,
  ContentManifest,
  ContentResource,
  ValidationViolation,
  ValidationResult,
  ContentCapability,
  ContentSessionResult,
  ResourceBodyReader,
} from './types.js';

// Template AI-Extension Contract & Discovery/Activation
export { EXTENSION_CATEGORIES, EXTENSION_STAGES, AiExtensionLifecycleState } from './extensions/types.js';
export type {
  ExtensionCategory,
  ExtensionStage,
  AiExtensionEntry,
  AiExtensionBundle,
  StructuralError,
  LifecycleResult,
  CapabilityContribution,
  ComposedCapabilitySet,
  ScanAndActivateResult,
} from './extensions/types.js';
export { isExtensionCategory, validateExtensionEntry } from './extensions/contract.js';
export { scanAndComposeExtensions } from './extensions/scan.js';
export type { BaseCapabilities } from './extensions/scan.js';
export {
  transitionBundledToDiscovered,
  transitionFromDiscovered,
  transitionValidatedToActivated,
  runExtensionLifecycle,
} from './extensions/lifecycle.js';
export {
  validateBundleForPublish,
  discoverAndActivateForInstalledTemplate,
  discoverAndActivateFromInstalledTemplateFs,
} from './extensions/discover-and-activate.js';
export type { PrePublishValidationResult } from './extensions/discover-and-activate.js';
export { discoverExtensionBundlesFromFs, SLOT_DIR_NAMES } from './extensions/fs-discovery.js';
export type { BundleFsReader, DiscoveredBundle } from './extensions/fs-discovery.js';
export { createFsBundleReader } from './extensions/fs-bundle-reader.js';
export { discoverAndActivateFromScaffoldedProject } from './extensions/live-project-discovery.js';

// F17 AI-Driven Upgrade Orchestration
// PLAN CORRECTION (2026-07-14) — REOPENED: no export here names or re-exports
// anything from the CLI package; the engine is reached only through the
// injected `InvokeUpgradeCommandFn` (the `frontx upgrade` command surface).
export {
  computeChangeImpact,
  computeDownstreamEffects,
  enrichUpgradeChangeSet,
} from './upgrade-orchestration/enrich.js';
export { OrchestrationLifecycleState } from './upgrade-orchestration/state.js';
export type { OrchestrationLifecycleStateValue } from './upgrade-orchestration/state.js';
export { orchestrateAiDrivenUpgrade } from './upgrade-orchestration/orchestrate.js';
export type { OrchestrationDeps, OrchestrationResult } from './upgrade-orchestration/orchestrate.js';
export { createInvokeUpgradeCommand } from './upgrade-orchestration/invoke-upgrade-command.js';
export type { InvokeUpgradeCommandOptions, SpawnFn } from './upgrade-orchestration/invoke-upgrade-command.js';
export { selectProvenanceRecord } from './upgrade-orchestration/types.js';
export type {
  ChangeSet,
  ChangeKind,
  CleanEntry,
  ConflictEntry,
  ProvenanceRecord,
  ChangeImpactAnalysis,
  ChangeImpactEntry,
  DownstreamEffectAssessment,
  EnrichedReviewPackage,
  EnrichmentResult,
  InvokeUpgradeCommandFn,
  PresentEnrichedReviewFn,
  ReadProvenanceFn,
  ReviewDecision,
  SelectedTemplate,
  UpgradeCommandJsonResult,
} from './upgrade-orchestration/types.js';
