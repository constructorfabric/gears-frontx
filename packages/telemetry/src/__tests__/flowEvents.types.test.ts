// Verifies the type half of cpt-frontx-telemetry-dod-flow-events-client-factory,
// cpt-frontx-telemetry-dod-flow-events-validation and cpt-frontx-telemetry-dod-flow-events-reporter-tracker:
// both entries export the two types, the calls take their parameters only and return `undefined`.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { createTelemetry } from '../index';
import type { TelemetryFlowDeclaration, TelemetryFlowTracker } from '../index';
import { createTelemetryReporter } from '../reporter';
import type {
  TelemetryFlowDeclaration as ReporterFlowDeclaration,
  TelemetryFlowTracker as ReporterFlowTracker,
  TelemetryReportsSource,
} from '../reporter';
import { generationZero } from './helpers/report';

const source: TelemetryReportsSource = () => undefined;
const declaration: TelemetryFlowDeclaration = { flowId: 'checkout', steps: ['address', 'payment'] };

function positives(tracker: TelemetryFlowTracker) {
  const results: undefined[] = [
    tracker.start(),
    tracker.stepViewed('address'),
    tracker.validationFailed('email', 'format'),
    tracker.stepFailed(),
    tracker.stepCompleted(),
    tracker.stepWentBack(),
    tracker.complete(),
    tracker.cancel(),
  ];
  return results;
}

function negatives(tracker: TelemetryFlowTracker) {
  // @ts-expect-error stepViewed needs a step identity
  tracker.stepViewed();
  // @ts-expect-error stepCompleted takes no argument
  tracker.stepCompleted('address');
  // @ts-expect-error no parameter for the entered value
  tracker.validationFailed('email', 'format', 'jane@example');
}

function makeClient() {
  return createTelemetry({ appName: 'app', appVersion: '1' });
}

function makeReporter() {
  return createTelemetryReporter({ namespace: 'billing', entryId: 'billing-mfe', send: () => undefined, acceptsReportsSource: source, reportContext: generationZero });
}

function clientTracker(): TelemetryFlowTracker {
  return makeClient().createFlowTracker(declaration);
}

function reporterTracker(): ReporterFlowTracker {
  // The reporter entry names both types itself, for a microfrontend that imports only it.
  const own: ReporterFlowDeclaration = { flowId: 'invoice_create', steps: ['details'] };
  return makeReporter().createFlowTracker(own);
}

// On unannotated results, so a factory widened to return `any` makes these fail to compile.
function resultNegatives() {
  const fromClient = makeClient().createFlowTracker(declaration);
  // @ts-expect-error stepViewed needs a step identity
  fromClient.stepViewed();
  // @ts-expect-error stepCompleted takes no argument
  fromClient.stepCompleted('address');
  // @ts-expect-error no parameter for the entered value
  fromClient.validationFailed('email', 'format', 'jane@example');
  const fromReporter = makeReporter().createFlowTracker(declaration);
  // @ts-expect-error stepViewed needs a step identity
  fromReporter.stepViewed();
  // @ts-expect-error stepCompleted takes no argument
  fromReporter.stepCompleted('address');
  // @ts-expect-error no parameter for the entered value
  fromReporter.validationFailed('email', 'format', 'jane@example');
}

function declarationNegatives() {
  const telemetry = makeClient();
  // @ts-expect-error a declaration needs its steps
  telemetry.createFlowTracker({ flowId: 'checkout' });
  // @ts-expect-error step identities are strings
  telemetry.createFlowTracker({ flowId: 'checkout', steps: [1] });
  const reporter = makeReporter();
  // @ts-expect-error a declaration needs its steps
  reporter.createFlowTracker({ flowId: 'checkout' });
  // @ts-expect-error step identities are strings
  reporter.createFlowTracker({ flowId: 'checkout', steps: [1] });
}

describe('flow tracker types', () => {
  it('compiles the correct calls and rejects the wrong ones at type level', () => {
    expect(typeof negatives).toBe('function');
    expect(typeof resultNegatives).toBe('function');
    expect(typeof declarationNegatives).toBe('function');
    expect(positives(clientTracker())).toEqual(Array(8).fill(undefined));
    expect(positives(reporterTracker())).toEqual(Array(8).fill(undefined));
  });

  it('both factories take a flow declaration and return a flow tracker', () => {
    type ClientFactory = ReturnType<typeof createTelemetry>['createFlowTracker'];
    type ReporterFactory = ReturnType<typeof createTelemetryReporter>['createFlowTracker'];
    expectTypeOf<ClientFactory>().parameter(0).toEqualTypeOf<TelemetryFlowDeclaration>();
    expectTypeOf<ClientFactory>().returns.toEqualTypeOf<TelemetryFlowTracker>();
    expectTypeOf<ReporterFactory>().parameter(0).toEqualTypeOf<TelemetryFlowDeclaration>();
    expectTypeOf<ReporterFactory>().returns.toEqualTypeOf<TelemetryFlowTracker>();
  });
});
