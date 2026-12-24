// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-mark: no public client method takes a mark.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { TelemetryService } from '../services/types';
import type { TelemetryConsentState } from '../connectors/types';
import type {
  TelemetryCallerEventRecord,
  TelemetryEventRecord,
  TelemetryLogEventParams,
  TelemetryMfeMarkKey,
  TelemetryRecord,
  TelemetryUserId,
} from '../utils/eventTypes';
import type { TelemetryPluginContext, TelemetryPluginOption } from '../utils/types';

describe('the public client type and the mark', () => {
  it('receiveReport takes the payload only', () => {
    expectTypeOf<Parameters<TelemetryService['receiveReport']>>().toEqualTypeOf<[payload: unknown]>();
    expectTypeOf<Parameters<TelemetryService['receiveReport']>['length']>().toEqualTypeOf<1>();
    expect(true).toBe(true);
  });

  it('logEvent keeps its parameters', () => {
    expectTypeOf<Parameters<TelemetryService['logEvent']>>().toEqualTypeOf<TelemetryLogEventParams>();
    expectTypeOf<Parameters<TelemetryService['logEvent']>['length']>().toEqualTypeOf<1 | 2>();
    expect(true).toBe(true);
  });

  it('no other public client method takes a mark: every parameter list is exact', () => {
    type Service = TelemetryService;
    expectTypeOf<Parameters<Service['plugin']>>().toEqualTypeOf<TelemetryPluginOption[]>();
    expectTypeOf<Parameters<Service['start']>>().toEqualTypeOf<[]>();
    expectTypeOf<Parameters<Service['destroy']>>().toEqualTypeOf<[]>();
    expectTypeOf<Parameters<Service['acceptsReports']>>().toEqualTypeOf<[]>();
    expectTypeOf<Parameters<Service['identify']>>().toEqualTypeOf<[id: TelemetryUserId]>();
    expectTypeOf<Parameters<Service['setConsent']>>().toEqualTypeOf<[state: TelemetryConsentState]>();
    expectTypeOf<Parameters<Service['resetIdentity']>>().toEqualTypeOf<[]>();
    expectTypeOf<Parameters<Service['getRecords']>>().toEqualTypeOf<[]>();
    expectTypeOf<Parameters<Service['record']>>().toEqualTypeOf<[name: never, data: never]>();
    type Typed = TelemetryService<{ 'billing.paid': { n: number } }>;
    expectTypeOf<Parameters<Typed['record']>['length']>().toEqualTypeOf<2>();
    expect(true).toBe(true);
  });

  it('the plugin context methods take no mark either', () => {
    type Context = TelemetryPluginContext;
    expectTypeOf<Parameters<Context['logEvent']>>().toEqualTypeOf<TelemetryLogEventParams>();
    expectTypeOf<Parameters<Context['addHook']>['length']>().toEqualTypeOf<2>();
    expectTypeOf<Parameters<Context['getSession']>>().toEqualTypeOf<[]>();
    expectTypeOf<Parameters<Context['refreshSession']>>().toEqualTypeOf<[]>();
    expect(true).toBe(true);
  });

  it('a caller-supplied record has no microfrontend fields', () => {
    expectTypeOf<keyof TelemetryCallerEventRecord & TelemetryMfeMarkKey>().toEqualTypeOf<never>();
    expectTypeOf<TelemetryMfeMarkKey>().toEqualTypeOf<keyof TelemetryEventRecord & TelemetryMfeMarkKey>();
    expectTypeOf<TelemetryRecord>().toExtend<TelemetryEventRecord>();
    expectTypeOf<Parameters<TelemetryService['logEvent']>[0]>().toEqualTypeOf<
      string | TelemetryCallerEventRecord
    >();
    expect(true).toBe(true);
  });
});
