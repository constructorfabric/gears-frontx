// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-second-entry:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-size:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-reporter-size:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-reporter-size:p1
export { createTelemetryReporter } from './reporter';
export type {
  TelemetryReporter,
  TelemetryReporterNamespaceOption,
  TelemetryReporterOptions,
  TelemetryReporterRecord,
  TelemetryReportsSource,
} from './reporter';
export type { TelemetryActionKind } from '../interaction/names';
export type { TelemetryReportContext } from '../reporting/payload';
export type { TelemetryFlowDeclaration, TelemetryFlowTracker } from '../flow/tracker';
