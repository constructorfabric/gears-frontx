// @vitest-environment happy-dom
/// <reference lib="dom" />
/**
 * Runtime integration test for microfrontend reporting: the reporter (microfrontend side) and the
 * receiver (shell client) joined through the real microfrontend runtime and the real type system.
 * The test stands in for the template wiring: it registers the payload schema inside an action
 * schema, mounts a shell domain whose handler calls the client's `receiveReport`, and gives the
 * reporter a `send` that runs that action through the microfrontend's bridge.
 *
 * It lives under `scripts/` because the telemetry package forbids ecosystem imports in its source
 * and a test-only edge from gts-plugin to telemetry would be hidden coupling between core members.
 * The scripts project defines no build kind, so the package runs as its production build.
 */
import * as workerThreads from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ActionHandler,
  ConcurrentMountStrategy,
  ExtensionDomainImplementation,
  ExtensionDomainImplementationFactory,
  MfeBridgeFactory,
  MfeHandler,
  createMfeRegistryFactory,
  type ChildMfeBridge,
  type ContainerHooks,
  type DomainContext,
  type Extension,
  type ExtensionDomain,
  type MfeEntry,
  type MfeEntryLifecycle,
} from '@gears-frontx/mfes';
import { GtsPlugin, type JSONSchema } from '@gears-frontx/gts-plugin';
import { createTelemetry, telemetryReportPayloadSchema } from '@gears-frontx/telemetry';
import type { TelemetryConnector, TelemetryReportPayload } from '@gears-frontx/telemetry';
import { createTelemetryReporter, type TelemetryReporter } from '@gears-frontx/telemetry/reporter';

const DOMAIN_ID = 'gts.frontx.mfes.ext.domain.v1~test.telemetryforwarding.fixture.screens.v1';
/** A domain that only receives reports: nothing is ever registered into it. */
const RECEIVER_DOMAIN_ID = 'gts.frontx.mfes.ext.domain.v1~test.telemetryforwarding.fixture.reports.v1';
const ENTRY_ID = 'gts.frontx.mfes.mfe.entry.v1~test.telemetryforwarding.fixture.billing.v1';
const EXT_ID = 'gts.frontx.mfes.ext.extension.v1~test.telemetryforwarding.fixture.billing.v1';
const REPORT_ACTION = 'gts.frontx.mfes.comm.action.v1~test.telemetryforwarding.comm.report.v1~';
const NAMESPACE = 'billing';

/** The microfrontend's catalog of declared events; the reporter is typed from it. */
type BillingCatalog = {
  'billing.paid': { amount: number };
  'billing.abandoned': { step: string };
};

const { $schema: _omitted, ...payloadSchemaBody } = telemetryReportPayloadSchema;

const REPORT_ACTION_SCHEMA = {
  $id: `gts://${REPORT_ACTION}`,
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  properties: {
    type: { 'x-gts-type-ref': '/$id' },
    target: { 'x-gts-instance-ref': 'gts.frontx.mfes.ext.domain.v1~*' },
    payload: payloadSchemaBody,
    timeout: { type: 'number', minimum: 1 },
  },
  required: ['type', 'target', 'payload'],
} as unknown as JSONSchema;

class NoopContainerHooks implements ContainerHooks {
  create(): Element {
    return document.createElement('div');
  }
  destroy(): void {}
}

class DomainImpl extends ExtensionDomainImplementation {
  readonly strategy: ConcurrentMountStrategy;
  constructor(ctx: DomainContext, reportHandler: ActionHandler | undefined) {
    super();
    this.strategy = new ConcurrentMountStrategy(ctx.mounter, new NoopContainerHooks());
    ctx.registerHandler(
      ctx.typeSystem.resolveMountExtActionId(),
      ActionHandler.fromFunction((_t, p) => this.strategy.mount(p as { subject: string })),
    );
    ctx.registerHandler(
      ctx.typeSystem.resolveUnmountExtActionId(),
      ActionHandler.fromFunction((_t, p) => this.strategy.unmount!(p as { subject: string })),
    );
    if (reportHandler) {
      ctx.registerHandler(REPORT_ACTION, reportHandler);
    }
  }
  protected getMountStrategies() {
    return [this.strategy];
  }
}

class DomainFactory extends ExtensionDomainImplementationFactory {
  constructor(private readonly reportHandler: ActionHandler | undefined) {
    super();
  }
  build(ctx: DomainContext): DomainImpl {
    return new DomainImpl(ctx, this.reportHandler);
  }
}

class UnusedBridgeFactory extends MfeBridgeFactory {
  create(): ChildMfeBridge {
    throw new Error('not used by the registry mount path');
  }
  dispose(): void {}
}

type Script = {
  onMount: (bridge: ChildMfeBridge) => void;
  onUnmount: () => void;
};

class ScriptedHandler extends MfeHandler {
  readonly bridgeFactory = new UnusedBridgeFactory();
  constructor(private readonly script: Script) {
    super('gts.frontx.mfes.mfe.entry.v1~');
  }
  async load(): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
    return {
      mount: (_container, bridge) => this.script.onMount(bridge),
      unmount: () => this.script.onUnmount(),
    };
  }
}

type SourceListener = (answer: boolean) => void;

/**
 * A client with application connectors needs the Web Locks API, or its gate is locked. Node's own
 * `locks` stand in for the browser's when this Node has them; otherwise a minimal stand-in grants
 * each request in a later macrotask.
 */
function installWebLocks(): void {
  const nodeLocks = (workerThreads as { locks?: unknown }).locks;
  const locks =
    nodeLocks ??
    ({
      request: (_name: string, callback: (lock: unknown) => unknown) =>
        new Promise((resolve, reject) => {
          setTimeout(() => {
            try {
              resolve(callback({}));
            } catch (error) {
              reject(error);
            }
          }, 0);
        }),
    } satisfies { request: unknown });
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true, writable: true });
}

/** The shell client with a collecting connector, consent granted so records pass the gate. */
function shellClient() {
  installWebLocks();
  // The answer the application stored: granted, as the source returns it at start.
  const stored = { state: 'granted' as const, revocation: '', reset: '' };
  const records: Array<Record<string, unknown>> = [];
  const connector: TelemetryConnector = {
    onRecord: (record) => void records.push(record as unknown as Record<string, unknown>),
  };
  const client = createTelemetry({
    appName: 'shell',
    appVersion: '1',
    autocapture: false,
    navigationCapture: false,
    connectors: [connector],
    consent: { consentSource: () => stored, consentWriter: () => undefined },
  }).start();
  return { client, records };
}

/**
 * Wires shell and microfrontend. The microfrontend's `send` runs the report action through its
 * bridge; `sends` counts the calls. `answer` is what the accepts-reports source answers. With
 * `separateReceiver`, the domain the microfrontend is mounted in neither lists nor handles the
 * report action; a second domain with no extensions does, and the microfrontend targets that one.
 */
async function wire(answer: boolean, separateReceiver = false) {
  const targetDomainId = separateReceiver ? RECEIVER_DOMAIN_ID : DOMAIN_ID;
  const { client, records } = shellClient();
  const sends: TelemetryReportPayload[] = [];
  const order: string[] = [];
  let reporter!: TelemetryReporter<BillingCatalog>;
  let listener: SourceListener | undefined;

  const plugin = new GtsPlugin({ isolated: true });
  plugin.registerSchema(REPORT_ACTION_SCHEMA);

  const reportHandler = ActionHandler.fromFunction(async (_type, payload) => {
    client.receiveReport(payload);
  });
  const handler = new ScriptedHandler({
    onMount: (bridge) => {
      reporter = createTelemetryReporter<BillingCatalog>({
        namespace: NAMESPACE,
        entryId: 'billing-mfe',
        send: (payload: TelemetryReportPayload) => {
          sends.push(payload);
          return bridge.executeActionsChain({
            action: { type: REPORT_ACTION, target: targetDomainId, payload },
          });
        },
        acceptsReportsSource: (l: SourceListener) => {
          listener = l;
          l(answer);
          return () => {
            listener = undefined;
          };
        },
      });
    },
    onUnmount: () => {
      // Flush, then dispose, synchronously, while the runtime has not yet deactivated the bridge.
      order.push('flush');
      reporter.flush();
      reporter.dispose();
    },
  });
  const registry = createMfeRegistryFactory().build({ typeSystem: plugin, mfeHandlers: [handler] });
  plugin.register({ id: ENTRY_ID, requiredProperties: [], actions: [], domainActions: [] } satisfies MfeEntry);
  const lifecycleActions = [
    plugin.resolveLoadExtActionId(),
    plugin.resolveMountExtActionId(),
    plugin.resolveUnmountExtActionId(),
  ];
  const domainOf = (id: string, receivesReports: boolean): ExtensionDomain => ({
    id,
    actions: receivesReports ? [...lifecycleActions, REPORT_ACTION] : lifecycleActions,
    extensionsActions: [],
    sharedProperties: [],
    defaultActionTimeout: 5000,
    lifecycleStages: [],
    extensionsLifecycleStages: [],
  });
  registry.registerDomain(
    domainOf(DOMAIN_ID, !separateReceiver),
    new DomainFactory(separateReceiver ? undefined : reportHandler),
  );
  if (separateReceiver) {
    registry.registerDomain(domainOf(RECEIVER_DOMAIN_ID, true), new DomainFactory(reportHandler));
  }
  await registry.registerExtension({ id: EXT_ID, domain: DOMAIN_ID, entry: ENTRY_ID } satisfies Extension);
  const mounter = registry.getMounter(DOMAIN_ID);
  mounter.attach(document.createElement('div'));

  const bridgeFactory = (registry as unknown as { bridgeFactory: { deactivateBridge(b: unknown): void } })
    .bridgeFactory;
  const realDeactivate = bridgeFactory.deactivateBridge.bind(bridgeFactory);
  bridgeFactory.deactivateBridge = (b: unknown) => {
    order.push('deactivate');
    realDeactivate(b);
  };

  await mounter.mount(EXT_ID, document.createElement('div'));
  return { records, sends, order, mounter, reporter: () => reporter, listener: () => listener };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const received = (records: Array<Record<string, unknown>>) =>
  records.filter((r) => String(r.name).startsWith(`${NAMESPACE}.`));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('microfrontend reporting through the real runtime', () => {
  it('a declared event recorded in the microfrontend reaches a shell connector with its namespace', async () => {
    const { records, reporter, sends } = await wire(true);

    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await settle();

    const got = received(records);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ name: 'billing.paid', context_mfe_namespace: NAMESPACE });
    // The payload the registered schema accepted states the protocol version.
    expect(sends).toHaveLength(1);
    expect(sends[0].protocol_version).toBe(1);
  });

  it('dialog and error calls in the microfrontend reach a shell connector with their fields and namespace', async () => {
    const { records, reporter } = await wire(true);

    reporter().recordDialogOpened('invoice_edit');
    reporter().reportError('invoice_load_failed');
    reporter().flush();
    await settle();

    const got = records.filter((r) => String(r.name).startsWith('frontx.'));
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({
      name: 'frontx.dialog_opened',
      data: { dialog_id: 'invoice_edit' },
      context_mfe_namespace: NAMESPACE,
    });
    expect(got[1]).toMatchObject({
      name: 'frontx.error_occurred',
      data: { error_kind: 'invoice_load_failed' },
      context_mfe_namespace: NAMESPACE,
    });
  });

  it('a flow tracked in the microfrontend reaches a shell connector with its fields, numbers and namespace', async () => {
    const { records, reporter } = await wire(true);

    const tracker = reporter().createFlowTracker({ flowId: 'invoice_create', steps: ['details', 'review'] });
    tracker.start();
    tracker.stepViewed('review');
    tracker.complete();
    reporter().flush();
    await settle();

    const got = records.filter((r) => String(r.name).startsWith('frontx.flow_'));
    expect(got.map((r) => r.name)).toEqual(['frontx.flow_started', 'frontx.flow_step_viewed', 'frontx.flow_completed']);
    const data = got.map((r) => r.data as Record<string, unknown>);
    expect(data.map((d) => [d.flow_id, d.step_id, d.step_position, d.step_count, d.sequence_number])).toEqual([
      ['invoice_create', 'details', 1, 2, 1],
      ['invoice_create', 'review', 2, 2, 2],
      ['invoice_create', 'review', 2, 2, 3],
    ]);
    expect(new Set(data.map((d) => d.attempt_id)).size).toBe(1);
    expect(data[0].attempt_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(data[2].duration_ms).toEqual(expect.any(Number));
    for (const record of got) {
      expect(record).toMatchObject({ context_mfe_namespace: NAMESPACE, context_mfe_attribution: 'declared' });
    }
  });

  it('a report sent to a domain other than the one the microfrontend is mounted in reaches the connector', async () => {
    const { records, sends, reporter } = await wire(true, true);

    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await settle();

    expect(sends).toHaveLength(1);
    const got = received(records);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ name: 'billing.paid', context_mfe_namespace: NAMESPACE });
  });

  it('records pending at unmount reach the connector, flushed before the runtime deactivates the bridge', async () => {
    const { records, order, mounter, reporter } = await wire(true);

    reporter().record('billing.abandoned', { step: 'review' });
    await mounter.unmount(EXT_ID);
    await settle();

    const got = received(records);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ name: 'billing.abandoned', context_mfe_namespace: NAMESPACE });
    expect(order.indexOf('flush')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('flush')).toBeLessThan(order.indexOf('deactivate'));
  });

  it('when the shell does not accept reports the microfrontend makes no send call and logs nothing', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace', 'group', 'groupCollapsed', 'groupEnd'] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const { records, sends, mounter, reporter } = await wire(false);

    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await mounter.unmount(EXT_ID);
    await settle();

    expect(sends).toHaveLength(0);
    expect(received(records)).toHaveLength(0);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
