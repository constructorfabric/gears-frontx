export { createTelemetry } from './services/telemetry';
export type { TelemetryService, TelemetryLogEvent, TelemetryRecordEvent } from './services/types';
export type { TelemetryActionKind } from './interaction/names';
export type { TelemetryFlowDeclaration, TelemetryFlowTracker } from './flow/tracker';
export type {
  CatalogCheck,
  CatalogData,
  CatalogName,
  CatalogNamespace,
  TelemetryCatalogError,
  TelemetryCatalogOk,
  TelemetryNoCatalog,
} from './catalog/types';
export { telemetryElementHookKey } from './plugins/autocapture/elementHook';
export type {
  TelemetryElementHook,
  TelemetryElementHookAttribution,
  TelemetryElementHookResult,
} from './plugins/autocapture/elementHook';
export { telemetryLocalePlugin } from './plugins/locale';
export type { LocaleSource } from './plugins/locale';
export type {
  TelemetryEventRecord,
  TelemetryRecord,
  TelemetryUserId,
  TelemetryLogEventParams,
  TelemetryData,
} from './utils/eventTypes';
export type {
  TelemetryConfig,
  TelemetryConfigBase,
  TelemetryNamespaceOption,
  TelemetryPlugin,
  TelemetryPluginContext,
  TelemetryPluginOption,
} from './utils/types';

export type { TelemetryConnector, TelemetryConsentState } from './connectors/types';
export type { BuildKind } from './build-kind/kind';
export type {
  TelemetryConfigCommon,
  TelemetryConnectorsOption,
  TelemetryConsentOptions,
  TelemetryConsentSnapshot,
  TelemetryConsentSource,
  TelemetryConsentWriter,
  TelemetryIdentityClearedReason,
} from './utils/types';

export { telemetryReportPayloadSchema } from './reporting/payloadSchema';
export type {
  TelemetryReportContext,
  TelemetryReportEntry,
  TelemetryReportPayload,
} from './reporting/payload';
