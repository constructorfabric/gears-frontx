// Verifies the rule of cpt-frontx-telemetry-dod-consent-gate-generations that no two clients of one
// page load share a generation, and what follows from it for a microfrontend that stays mounted
// while the shell replaces its client: cpt-frontx-telemetry-dod-microfrontend-reporting-generation-check
// and cpt-frontx-telemetry-dod-microfrontend-reporting-tracker-generation.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig } from '../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';

type Client = ReturnType<typeof createTelemetryWithBuildKind>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const granted = () => sharedAnswer({ state: 'granted' });

function client(
  options: { answer?: SharedAnswer; config?: Partial<TelemetryConfig>; create?: typeof createTelemetryWithBuildKind } = {},
) {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void records.push(record) };
  const telemetry = (options.create ?? createTelemetryWithBuildKind)(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [connector],
      ...options.config,
      consent: consentOptions(options.answer ?? granted()),
    } as TelemetryConfig,
    'production',
  );
  onTestFinished(() => telemetry.destroy());
  const reported = () => records.filter((r) => r.context_mfe_namespace !== undefined);
  return { telemetry, records, reported };
}

// A mounted microfrontend: its reporter reaches whichever client the shell has when it calls.
function mounted(first: Client) {
  const shell = { current: first };
  const reporter = createTelemetryReporter<{ 'billing.opened': { of: string } }>({
    namespace: 'billing',
    entryId: 'billing-entry',
    send: (payload) => shell.current.receiveReport(payload),
    acceptsReportsSource: (listener) => listener(true),
    reportContext: () => shell.current.reportContext(),
  });
  onTestFinished(() => reporter.dispose());
  return { shell, reporter };
}

const generationOf = (telemetry: Client) => telemetry.reportContext().generation;

describe('a client replaced while a microfrontend stays mounted', () => {
  it('a record stamped under the earlier client never reaches a connector of the next one, a later record does', () => {
    const a = client();
    a.telemetry.start().identify('alice');
    settle();
    // The next client starts before the record is made, so the record's production time is inside
    // no period in which the next client drops records, and only the generation can refuse it.
    const b = client({ config: { storagePrefix: 'next' } });
    b.telemetry.start().identify('bob');
    settle();
    vi.advanceTimersByTime(1);

    const { shell, reporter } = mounted(a.telemetry);
    reporter.record('billing.opened', { of: 'alice' });
    a.telemetry.destroy();
    shell.current = b.telemetry;
    reporter.flush();
    expect(b.reported()).toEqual([]);

    reporter.record('billing.opened', { of: 'bob' });
    reporter.flush();
    expect(b.reported().map((r) => [r.data, r.context_user_id])).toEqual([[{ of: 'bob' }, 'bob']]);
    expect(a.reported()).toEqual([]);
  });

  it('a flow attempt started under the earlier client ends: no record of it carries the next user', () => {
    const a = client();
    a.telemetry.start().identify('alice');
    settle();
    const { shell, reporter } = mounted(a.telemetry);
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    a.telemetry.destroy();

    const b = client();
    shell.current = b.telemetry;
    b.telemetry.start().identify('bob');
    settle();
    vi.advanceTimersByTime(1);
    tracker.complete();
    reporter.flush();
    expect(b.reported()).toEqual([]);

    tracker.start();
    tracker.complete();
    reporter.flush();
    expect(b.reported().map((r) => r.name)).toEqual(['frontx.flow_started', 'frontx.flow_completed']);
  });

  // The production time refuses this record, before the generation is compared: the record was made
  // before the next client's start.
  it('a record made while the earlier client was denied never reaches a connector of the next one, which starts granted', () => {
    const answer = sharedAnswer({ state: 'denied', revocation: 'r1' });
    const a = client({ answer });
    a.telemetry.start();
    settle();
    const { shell, reporter } = mounted(a.telemetry);
    reporter.record('billing.opened', { of: 'denied' });
    a.telemetry.destroy();
    vi.advanceTimersByTime(10);

    answer.store({ ...answer.stored(), state: 'granted' });
    const b = client({ answer });
    shell.current = b.telemetry;
    b.telemetry.start();
    settle();
    reporter.flush();
    expect(b.reported()).toEqual([]);
  });
});

describe('the generations of the clients of one page', () => {
  it('two clients alive at once never have the same generation, and neither accepts a stamp of the other', () => {
    const a = client({ config: { storagePrefix: 'one' } });
    const b = client({ config: { storagePrefix: 'two' } });
    a.telemetry.start();
    b.telemetry.start();
    settle();
    const seen = [generationOf(a.telemetry), generationOf(b.telemetry)];
    for (const telemetry of [a.telemetry, a.telemetry, b.telemetry, a.telemetry, b.telemetry]) {
      const before = generationOf(telemetry);
      telemetry.resetIdentity();
      settle();
      expect(generationOf(telemetry)).toBeGreaterThan(before);
      seen.push(generationOf(telemetry));
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.every((g) => Number.isSafeInteger(g) && g >= 0)).toBe(true);
    // Later than both starts, so only the generation can keep a record out.
    vi.advanceTimersByTime(1);

    const mfe = mounted(a.telemetry);
    mfe.reporter.record('billing.opened', { of: 'a' });
    mfe.shell.current = b.telemetry;
    mfe.reporter.flush();
    mfe.reporter.record('billing.opened', { of: 'b' });
    mfe.shell.current = a.telemetry;
    mfe.reporter.flush();
    expect([a.reported(), b.reported()]).toEqual([[], []]);
  });

  it('a client created by a second copy of the package takes a generation of its own', async () => {
    const a = client();
    vi.resetModules();
    const copy = await import('../services/telemetry');
    expect(copy.createTelemetryWithBuildKind).not.toBe(createTelemetryWithBuildKind);
    const b = client({ create: copy.createTelemetryWithBuildKind });
    // One higher, as the copies share one counter: with a counter each, the two could differ by accident.
    expect(generationOf(b.telemetry)).toBe(generationOf(a.telemetry) + 1);
    a.telemetry.resetIdentity();
    expect(generationOf(b.telemetry)).not.toBe(generationOf(a.telemetry));
  });

  it("another client's creation and resets leave a client's generation, open shell attempt and page reference as they are", () => {
    const a = client({ config: { storagePrefix: 'one', navigationCapture: true } });
    a.telemetry.start();
    settle();
    window.history.pushState({}, '', '/client-replaced');
    const context = a.telemetry.reportContext();
    expect(context.page).not.toBeNull();
    const tracker = a.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();

    const b = client({ config: { storagePrefix: 'two' } });
    b.telemetry.start();
    b.telemetry.resetIdentity();
    settle();

    expect(a.telemetry.reportContext()).toEqual(context);
    tracker.complete();
    expect(a.records.map((r) => r.name).filter((name) => name.startsWith('frontx.'))).toEqual([
      'frontx.flow_started',
      'frontx.flow_completed',
    ]);
  });
});
