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
import type { TelemetryConnector, TelemetryReportContext, TelemetryReportPayload } from '@gears-frontx/telemetry';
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
async function wire(answer: boolean, separateReceiver = false, catalogVersion?: string) {
  const targetDomainId = separateReceiver ? RECEIVER_DOMAIN_ID : DOMAIN_ID;
  const { client, records } = shellClient();
  // A reported record made in the millisecond of the client's start is dropped on arrival.
  await later();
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
        // The template wiring makes the shell client's report context reachable from the microfrontend.
        reportContext: () => client.reportContext(),
        ...(catalogVersion === undefined ? {} : { catalogVersion }),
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
  return { client, records, sends, order, mounter, reporter: () => reporter, listener: () => listener };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const received = (records: Array<Record<string, unknown>>) =>
  records.filter((r) => String(r.name).startsWith(`${NAMESPACE}.`));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('microfrontend reporting through the real runtime', () => {
  it('a declared event recorded in the microfrontend reaches a shell connector with its namespace', async () => {
    const { client, records, reporter, sends } = await wire(true);

    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await settle();

    const got = received(records);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ name: 'billing.paid', context_mfe_namespace: NAMESPACE });
    // The payload the registered schema accepted states the protocol version and each entry its stamp.
    expect(sends).toHaveLength(1);
    expect(sends[0].protocol_version).toBe(1);
    expect(sends[0].entries.map((e) => [e.generation, e.page])).toEqual([[client.reportContext().generation, null]]);
    expect(got[0]).not.toHaveProperty('generation');
  });

  it('a catalog version passes the registered schema and is stamped on the declared event only', async () => {
    const { records, reporter, sends } = await wire(true, false, '2025.06');

    reporter().record('billing.paid', { amount: 3 });
    reporter().recordDialogOpened('invoice_edit');
    reporter().flush();
    await settle();

    expect(sends[0].catalog_version).toBe('2025.06');
    expect(received(records)[0]).toMatchObject({ name: 'billing.paid', context_catalog_version: '2025.06' });
    const dialog = records.find((r) => r.name === 'frontx.dialog_opened');
    expect(dialog).toBeDefined();
    expect(dialog).not.toHaveProperty('context_catalog_version');
  });

  it('a declared event of 2048 bytes of data reaches the connector and one of 2049 does not', async () => {
    const { records, reporter } = await wire(true);
    // `{"amount":0,"pad":"…"}` padded to the size; the reporter's catalog types only `amount`.
    const sized = (bytes: number) => {
      const frame = JSON.stringify({ amount: 0, pad: '' }).length;
      return { amount: 0, pad: 'x'.repeat(bytes - frame) } as unknown as { amount: number };
    };

    reporter().record('billing.paid', sized(2048));
    reporter().record('billing.paid', sized(2049));
    reporter().flush();
    await settle();

    const got = received(records);
    expect(got.map((r) => JSON.stringify(r.data).length)).toEqual([2048]);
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

/**
 * The report context shared as one shared property of the domain the microfrontend mounts in. Its
 * value is the shell client's report context, or `null` in a shell without telemetry. The shell
 * writes it only from `onReportContextChange`, and the microfrontend's reporter gets both of its
 * inputs from its bridge.
 */
const CONTEXT_PROPERTY =
  'gts.frontx.mfes.comm.shared_property.v1~test.telemetryforwarding.comm.report_context.v1~';

const contextPropertySchema = (id: string, none: object) =>
  ({
    $id: `gts://${id}`,
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    allOf: [{ $ref: 'gts://gts.frontx.mfes.comm.shared_property.v1~' }],
    properties: {
      value: {
        anyOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: { generation: { type: 'integer' }, page: { type: ['string', 'null'] } },
            required: ['generation', 'page'],
          },
          none,
        ],
      },
    },
    required: ['value'],
  }) as unknown as JSONSchema;

type SharedContext = TelemetryReportContext | null;

/** Both reporter inputs from the one shared property, as the bridge gives it. */
function inputsFromBridge(bridge: ChildMfeBridge) {
  const held = () => bridge.getProperty(CONTEXT_PROPERTY)?.value as SharedContext | undefined;
  return {
    // `undefined` and `null` both reach the reporter as "no stamp".
    reportContext: () => held() as TelemetryReportContext,
    acceptsReportsSource: (listener: SourceListener) => {
      let last: boolean | undefined;
      // Tells an answer only when it changes: the reporter hands its batch over on every `true`.
      const tell = (value: SharedContext | undefined) => {
        if (value === undefined) return;
        const answer = value !== null;
        if (answer === last) return;
        last = answer;
        listener(answer);
      };
      const remove = bridge.subscribeToProperty(CONTEXT_PROPERTY, (property) => tell(property.value as SharedContext));
      tell(held());
      return remove;
    },
  };
}

type SharedOptions = {
  /** Whether the domain declares the property; the entry requires it when `requires` is set. */
  declares?: boolean;
  requires?: boolean;
  registerSchema?: boolean;
  navigationCapture?: boolean;
  /** `false`: the client has nothing to deliver to, so its `acceptsReports()` is `false`. */
  connector?: boolean;
};

const clients: Array<{ destroy(): unknown }> = [];

/** The shell (registry, domain, client not started) and the microfrontend's entry, not mounted. */
function sharedShell(options: SharedOptions = {}) {
  const { declares = true, requires = declares, registerSchema = true, connector = true } = options;
  installWebLocks();
  const plugin = new GtsPlugin({ isolated: true });
  plugin.registerSchema(REPORT_ACTION_SCHEMA);
  if (registerSchema) plugin.registerSchema(contextPropertySchema(CONTEXT_PROPERTY, { type: 'null' }));

  const records: Array<Record<string, unknown>> = [];
  const sends: TelemetryReportPayload[] = [];
  let bridge!: ChildMfeBridge;
  let reporter!: TelemetryReporter<BillingCatalog>;
  const handler = new ScriptedHandler({
    onMount: (given) => {
      bridge = given;
      reporter = createTelemetryReporter<BillingCatalog>({
        namespace: NAMESPACE,
        entryId: 'billing-mfe',
        send: (payload: TelemetryReportPayload) => {
          sends.push(payload);
          return given.executeActionsChain({ action: { type: REPORT_ACTION, target: DOMAIN_ID, payload } });
        },
        ...inputsFromBridge(given),
      });
    },
    onUnmount: () => {
      reporter.flush();
      reporter.dispose();
    },
  });
  const registry = createMfeRegistryFactory().build({ typeSystem: plugin, mfeHandlers: [handler] });

  let stored = { state: 'granted' as 'granted' | 'denied' | 'unknown', revocation: '', reset: '' };
  const common = {
    appName: 'shell',
    appVersion: '1',
    autocapture: false,
    navigationCapture: options.navigationCapture ?? false,
    onReportContextChange: (context: TelemetryReportContext) => registry.updateSharedProperty(CONTEXT_PROPERTY, context),
  };
  const client = connector
    ? createTelemetry({
        ...common,
        connectors: [{ onRecord: (record) => void records.push(record as unknown as Record<string, unknown>) }],
        consent: { consentSource: () => stored, consentWriter: (snapshot) => void (stored = snapshot) },
      })
    : createTelemetry({ ...common, collector: false });
  clients.push(client);

  const registerDomain = () =>
    registry.registerDomain(
      {
        id: DOMAIN_ID,
        actions: [
          plugin.resolveLoadExtActionId(),
          plugin.resolveMountExtActionId(),
          plugin.resolveUnmountExtActionId(),
          REPORT_ACTION,
        ],
        extensionsActions: [],
        sharedProperties: declares ? [CONTEXT_PROPERTY] : [],
        defaultActionTimeout: 5000,
        lifecycleStages: [],
        extensionsLifecycleStages: [],
      },
      new DomainFactory(ActionHandler.fromFunction(async (_type, payload) => client.receiveReport(payload))),
    );
  const mount = async () => {
    plugin.register({
      id: ENTRY_ID,
      requiredProperties: requires ? [CONTEXT_PROPERTY] : [],
      actions: [],
      domainActions: [],
    } satisfies MfeEntry);
    await registry.registerExtension({ id: EXT_ID, domain: DOMAIN_ID, entry: ENTRY_ID } satisfies Extension);
    const mounter = registry.getMounter(DOMAIN_ID);
    mounter.attach(document.createElement('div'));
    await mounter.mount(EXT_ID, document.createElement('div'));
  };
  return {
    client,
    registry,
    records,
    sends,
    registerDomain,
    mount,
    unmount: () => registry.getMounter(DOMAIN_ID).unmount(EXT_ID),
    remount: () => registry.getMounter(DOMAIN_ID).mount(EXT_ID, document.createElement('div')),
    bridge: () => bridge,
    reporter: () => reporter,
    /** The property as the microfrontend reads it. */
    held: () => bridge.getProperty(CONTEXT_PROPERTY)?.value as SharedContext | undefined,
  };
}

/** Past the millisecond of the client's start, in which the receiver takes no record yet. */
const later = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

/** A started shell with the microfrontend mounted after the start. */
async function sharedMounted(options: SharedOptions = {}) {
  const shell = sharedShell(options);
  shell.registerDomain();
  shell.client.start();
  await shell.mount();
  await later();
  return shell;
}

function consoleSpies() {
  return (['log', 'info', 'warn', 'error', 'debug', 'trace', 'group', 'groupCollapsed', 'groupEnd'] as const).map(
    (method) => vi.spyOn(console, method).mockImplementation(() => {}),
  );
}

describe('the report context shared as one shared property of the domain', () => {
  afterEach(() => {
    for (const client of clients.splice(0)) client.destroy();
  });

  it('a microfrontend record reaches the connector with the generation the property held', async () => {
    const { client, records, sends, reporter, held } = await sharedMounted();
    const context = held();

    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await settle();

    expect(context).toEqual(client.reportContext());
    expect(sends).toHaveLength(1);
    expect(sends[0].entries.map((e) => e.generation)).toEqual([context!.generation]);
    expect(received(records)).toHaveLength(1);
    expect(received(records)[0]).toMatchObject({ name: 'billing.paid', context_mfe_namespace: NAMESPACE });
  });

  it('a reset is in the property before it returns; a record stamped before it reaches no connector', async () => {
    const { client, records, sends, reporter, held } = await sharedMounted();
    const before = held()!.generation;

    reporter().record('billing.paid', { amount: 1 });
    client.resetIdentity();
    const after = held()!.generation;
    expect(after).not.toBe(before);
    expect(after).toBe(client.reportContext().generation);
    reporter().record('billing.paid', { amount: 2 });
    reporter().flush();
    await settle();

    expect(sends.flatMap((p) => p.entries.map((e) => e.generation))).toEqual([before, after]);
    expect(received(records).map((r) => r.data)).toEqual([{ amount: 2 }]);
  });

  it('a page view is in the property when the navigation call returns, and the next record carries it', async () => {
    const { client, records, sends, reporter, held } = await sharedMounted({ navigationCapture: true });
    const first = held()!.page;

    window.history.pushState({}, '', '/shared-context-page');
    const page = held()!.page;
    expect(page).toEqual(expect.any(String));
    expect(page).not.toBe(first);
    expect(page).toBe(client.reportContext().page);
    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await settle();

    expect(sends[0].entries.map((e) => e.page)).toEqual([page]);
    expect(received(records)[0]).toMatchObject({ caused_by_id: page });
  });

  it.each(['set to null once', 'never set'])(
    'without telemetry in the shell, the property %s: nothing is sent and nothing is printed',
    async (how) => {
      const spies = consoleSpies();
      const shell = sharedShell();
      shell.registerDomain();
      if (how === 'set to null once') shell.registry.updateSharedProperty(CONTEXT_PROPERTY, null);
      await shell.mount();
      const answers: boolean[] = [];
      inputsFromBridge(shell.bridge()).acceptsReportsSource((answer) => answers.push(answer));

      shell.reporter().record('billing.paid', { amount: 3 });
      shell.reporter().flush();
      await shell.unmount();
      await settle();

      // Set to null, the reporter is told "no"; never set, it gets no answer and cannot stamp.
      expect(shell.held()).toBe(how === 'never set' ? undefined : null);
      expect(answers).toEqual(how === 'never set' ? [] : [false]);
      expect(shell.sends).toHaveLength(0);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    },
  );

  it('an entry that requires the property is refused by a domain that does not declare it', async () => {
    const shell = sharedShell({ declares: false, requires: true });
    shell.registerDomain();

    await expect(shell.mount()).rejects.toThrow(`missing_property: Entry requires property '${CONTEXT_PROPERTY}'`);
    expect(shell.bridge()).toBeUndefined();
  });

  it('an entry that does not require it mounts there, reads no value and stays silent', async () => {
    const spies = consoleSpies();
    const { client, bridge, reporter, sends } = await sharedMounted({ declares: false, requires: false });
    const told = vi.fn();
    bridge().subscribeToProperty(CONTEXT_PROPERTY, told);

    client.resetIdentity();
    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    await settle();

    // Reading and subscribing are allowed: the read gives `undefined` and the subscriber is never called.
    expect(bridge().getProperty(CONTEXT_PROPERTY)).toBeUndefined();
    expect(told).not.toHaveBeenCalled();
    expect(sends).toHaveLength(0);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('an entry that does not require the property still reads it in a domain that declares it', async () => {
    // Finding: the bridge gives every property of the domain, whatever the entry declares.
    const { client, held } = await sharedMounted({ requires: false });

    expect(held()).toEqual(client.reportContext());
  });

  it('a record made before the first value is dropped, not held, and later records are sent', async () => {
    // Finding: with one value for both inputs, a reporter without an answer also has no stamp, so
    // the reporter's hold for the time before the answer is never used.
    const shell = sharedShell();
    shell.registerDomain();
    await shell.mount();
    expect(shell.bridge().getProperty(CONTEXT_PROPERTY)).toBeUndefined();
    shell.reporter().record('billing.paid', { amount: 1 });

    shell.client.start();
    expect(shell.held()).toEqual(shell.client.reportContext());
    await later();
    expect(shell.sends).toHaveLength(0);
    shell.reporter().record('billing.paid', { amount: 2 });
    shell.reporter().flush();
    await settle();

    expect(shell.sends.flatMap((p) => p.entries.map((e) => e.data))).toEqual([{ amount: 2 }]);
    expect(received(shell.records).map((r) => r.data)).toEqual([{ amount: 2 }]);
  });

  it('an update is on the bridge, and its subscribers called, when updateSharedProperty returns', async () => {
    const { registry, bridge } = await sharedMounted();
    const told: unknown[] = [];
    bridge().subscribeToProperty(CONTEXT_PROPERTY, (property) => told.push(property));
    const value = { generation: 41, page: null };

    // Subscribing replays nothing.
    expect(told).toEqual([]);
    registry.updateSharedProperty(CONTEXT_PROPERTY, value);
    expect(bridge().getProperty(CONTEXT_PROPERTY)).toEqual({ id: CONTEXT_PROPERTY, value });
    expect(told).toEqual([{ id: CONTEXT_PROPERTY, value }]);
    // The runtime makes no copy: every reader holds the object the shell passed.
    expect(bridge().getProperty(CONTEXT_PROPERTY)!.value).toBe(value);
  });

  it('a source that repeats "yes" on every update makes the reporter hand its batch over at once', async () => {
    // Finding: the property changes on every page view and reset, while the answer does not. A source
    // that passes each update on ends the reporter's batch each time, so it has to tell changes only.
    const { client, bridge, sends } = await sharedMounted();
    const passedOn: TelemetryReportPayload[] = [];
    const repeating = createTelemetryReporter<BillingCatalog>({
      namespace: NAMESPACE,
      entryId: 'billing-mfe',
      send: (payload) => passedOn.push(payload),
      reportContext: inputsFromBridge(bridge()).reportContext,
      acceptsReportsSource: (listener) => {
        listener(true);
        return bridge().subscribeToProperty(CONTEXT_PROPERTY, (property) => listener(property.value !== null));
      },
    });

    repeating.record('billing.paid', { amount: 1 });
    expect(passedOn).toHaveLength(0);
    client.resetIdentity();
    expect(passedOn).toHaveLength(1);
    repeating.dispose();
    expect(sends).toHaveLength(0);
  });

  it('an update while unmounted is recorded without a call, and the next mount reads it', async () => {
    const { client, sends, unmount, remount, bridge, reporter, held } = await sharedMounted();
    const told = vi.fn();
    bridge().subscribeToProperty(CONTEXT_PROPERTY, told);
    await unmount();

    client.resetIdentity();
    expect(told).not.toHaveBeenCalled();
    expect(held()).toEqual(client.reportContext());
    await remount();
    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();

    expect(sends.at(-1)!.entries.map((e) => e.generation)).toEqual([client.reportContext().generation]);
  });

  it('a domain registered after the first push holds no value until the context changes', async () => {
    // Finding: an update with no declaring domain is discarded, and the client does not tell the
    // same value again, so the domain must be registered before the client starts.
    const shell = sharedShell();
    shell.client.start();
    shell.registerDomain();
    await shell.mount();
    await later();
    shell.reporter().record('billing.paid', { amount: 1 });
    shell.reporter().flush();
    expect(shell.held()).toBeUndefined();
    expect(shell.sends).toHaveLength(0);

    shell.client.resetIdentity();
    expect(shell.held()).toEqual(shell.client.reportContext());
    shell.reporter().record('billing.paid', { amount: 2 });
    shell.reporter().flush();
    expect(shell.sends).toHaveLength(1);
  });

  it('a client that takes no reports still pushes a context, so the microfrontend sends', async () => {
    // Finding: the callback alone does not carry `acceptsReports()`. The shell has to leave out the
    // callback and set the property to null for such a client.
    const { client, held, reporter, sends } = await sharedMounted({ connector: false });

    expect(client.acceptsReports()).toBe(false);
    expect(held()).toEqual(client.reportContext());
    reporter().record('billing.paid', { amount: 3 });
    reporter().flush();
    expect(sends).toHaveLength(1);
  });

  it('a destroyed client leaves its last context in the property, so the microfrontend goes on sending', async () => {
    // Finding: nothing is pushed on destroy. The shell has to set the property to null itself.
    const { client, registry, records, held, reporter, sends } = await sharedMounted();
    const last = held();
    client.destroy();

    expect(held()).toBe(last);
    reporter().record('billing.paid', { amount: 1 });
    reporter().flush();
    await settle();
    expect(sends).toHaveLength(1);
    expect(received(records)).toHaveLength(0);

    registry.updateSharedProperty(CONTEXT_PROPERTY, null);
    reporter().record('billing.paid', { amount: 2 });
    reporter().flush();
    expect(sends).toHaveLength(1);
  });

  it('the type system takes null or an object as the "none" value and refuses any other shape', () => {
    const { registry, registerDomain } = sharedShell();
    registerDomain();
    const objectNone = 'gts.frontx.mfes.comm.shared_property.v1~test.telemetryforwarding.comm.object_none.v1~';
    const plugin = new GtsPlugin({ isolated: true });
    plugin.registerSchema(
      contextPropertySchema(objectNone, {
        type: 'object',
        properties: { accepts: { const: false } },
        required: ['accepts'],
      }),
    );

    expect(() => plugin.register({ id: `${objectNone}frontx.mfes.comm.runtime.v1`, value: { accepts: false } })).not.toThrow();
    registry.updateSharedProperty(CONTEXT_PROPERTY, null);
    for (const refused of [undefined, false, {}, { generation: 1.5, page: null }, { generation: 1 }]) {
      expect(() => registry.updateSharedProperty(CONTEXT_PROPERTY, refused)).toThrow('GTS validation failed');
    }
    // A refused value reaches no domain.
    expect(registry.getDomainProperty(DOMAIN_ID, CONTEXT_PROPERTY)).toBeNull();
  });

  it('without the registered schema the domain itself is refused', () => {
    const { registerDomain } = sharedShell({ registerSchema: false });

    expect(registerDomain).toThrow(CONTEXT_PROPERTY);
  });
});
