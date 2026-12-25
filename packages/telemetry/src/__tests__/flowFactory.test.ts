// Verifies the testable part of cpt-frontx-telemetry-dod-flow-events-reporter-tracker's one shared
// module: the client's and the reporter's trackers are both produced by the factory it exports.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as trackerModule from '../flow/tracker';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import { generationZero } from './helpers/report';

vi.mock('../flow/tracker', async (importOriginal) => {
  const original = await importOriginal<typeof import('../flow/tracker')>();
  return { ...original, createFlowTracker: vi.fn(original.createFlowTracker) };
});

const factory = vi.mocked(trackerModule.createFlowTracker);

afterEach(() => {
  factory.mockClear();
});

describe('the shared flow tracker factory', () => {
  it("produces the client's tracker", () => {
    const telemetry = createTelemetryWithBuildKind(
      { appName: 'shell', appVersion: '1', autocapture: false, navigationCapture: false, enabled: false } as never,
      'production',
    );
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.results[0].value).toBe(tracker);
    telemetry.destroy();
  });

  it("produces the reporter's tracker", () => {
    const reporter = createTelemetryReporter({
      namespace: 'billing',
      entryId: 'billing-mfe',
      send: () => undefined,
      acceptsReportsSource: () => undefined,
      reportContext: generationZero,
    });
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.results[0].value).toBe(tracker);
    reporter.dispose();
  });
});
