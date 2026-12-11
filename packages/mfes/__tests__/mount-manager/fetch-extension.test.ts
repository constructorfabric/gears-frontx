/**
 * The runtime side of the `fetch_ext` action:
 * `FetchExtHandler` (pre-populated into every domain context beside
 * `LoadExtHandler`, serialised on the extension) and
 * `DefaultMountManager.fetchExtension`.
 *
 * Domain/action ids here are a mock notation, never the real GTS strings.
 */
import { describe, it, expect, vi } from 'vitest';
import { DefaultMfeRegistry } from '../../src/runtime/DefaultMfeRegistry';
import type { DefaultMountManager } from '../../src/runtime/DefaultMountManager';
import type { TypeSystemPlugin } from '../../src/type-substrate';
import type { ActionsChain, Extension, ExtensionDomain, MfeEntry } from '../../src/types';
import { MfeHandler, type MfeEntryLifecycle } from '../../src/handler/MfeHandler';
import { ChildMfeBridge } from '../../src/handler/ChildMfeBridge';
import { MfeBridgeFactoryDefault } from '../../src/bridge/MfeBridgeFactoryDefault';
import { ExtensionDomainImplementation } from '../../src/runtime/ExtensionDomainImplementation';
import { ExtensionDomainImplementationFactory } from '../../src/runtime/ExtensionDomainImplementationFactory';
import type { DomainContext } from '../../src/runtime/DomainContext';
import { ConcurrentMountStrategy } from '../../src/runtime/ConcurrentMountStrategy';
import type { ContainerHooks, ActionPayload } from '../../src/runtime/MountStrategy';
import { ActionHandler } from '../../src/mediator/ActionHandler';

const FETCH_EXT = 'mock.action.v1~fetch_ext.v1~';
const LOAD_EXT = 'mock.action.v1~load_ext.v1~';
const MOUNT_EXT = 'mock.action.v1~mount_ext.v1~';
const UNMOUNT_EXT = 'mock.action.v1~unmount_ext.v1~';
const PROBE = 'mock.action.v1~probe.v1~';
const STAGE_INIT = 'mock.stage.v1~init.v1';
const DOMAIN = 'domain.host.v1';
const EXT = 'ext.fetchable.v1';
const ENTRY = 'entry.fetchable.v1';

function createMockPlugin(entries: Map<string, MfeEntry>): TypeSystemPlugin {
  return {
    query: () => [],
    name: 'MockPlugin',
    version: '1.0.0',
    registerSchema(): void {},
    getSchema: (typeId: string) => entries.get(typeId),
    register(): void {},
    isTypeOf: (typeId: string, baseTypeId: string) =>
      typeId === baseTypeId || typeId.startsWith(baseTypeId),
    validateInstance: () => ({ valid: true, errors: [] }),
    resolveFetchExtActionId: () => FETCH_EXT,
    resolveLoadExtActionId: () => LOAD_EXT,
    resolveMountExtActionId: () => MOUNT_EXT,
    resolveUnmountExtActionId: () => UNMOUNT_EXT,
    resolveLifecycleStageInitId: () => STAGE_INIT,
    resolveLifecycleStageActivatedId: () => 'mock.stage.v1~activated.v1',
    resolveLifecycleStageDeactivatedId: () => 'mock.stage.v1~deactivated.v1',
    resolveLifecycleStageDestroyedId: () => 'mock.stage.v1~destroyed.v1',
  };
}

class NoopHooks implements ContainerHooks {
  create(): Element {
    return document.createElement('div');
  }
  destroy(): void {}
}

function makeDomain(): ExtensionDomain {
  return {
    id: DOMAIN,
    actions: [PROBE, LOAD_EXT, MOUNT_EXT, UNMOUNT_EXT],
    extensionsActions: [],
    sharedProperties: [],
    defaultActionTimeout: 5000,
    lifecycleStages: [],
    extensionsLifecycleStages: [STAGE_INIT],
    extensionsTypeId: '',
  } as unknown as ExtensionDomain;
}

/** Records the tag of every probe action, so a chain's branches are observable. */
function makeFactory(probeLog: string[]): ExtensionDomainImplementationFactory {
  class Impl extends ExtensionDomainImplementation {
    private readonly strategy: ConcurrentMountStrategy;
    constructor(ctx: DomainContext) {
      super();
      this.strategy = new ConcurrentMountStrategy(ctx.mounter, new NoopHooks());
      ctx.registerHandler(
        MOUNT_EXT,
        ActionHandler.fromFunction((_t, p) => this.strategy.mount(p as ActionPayload))
      );
      ctx.registerHandler(
        UNMOUNT_EXT,
        ActionHandler.fromFunction((_t, p) => this.strategy.unmount!(p as ActionPayload))
      );
      ctx.registerHandler(
        PROBE,
        ActionHandler.fromFunction(async (_t, p) => {
          probeLog.push(String(p?.subject));
        })
      );
    }
    protected getMountStrategies() {
      return [this.strategy];
    }
  }
  return new (class extends ExtensionDomainImplementationFactory {
    build(ctx: DomainContext) {
      return new Impl(ctx);
    }
  })();
}

function chainOf(type: string, extra?: Partial<ActionsChain>): ActionsChain {
  return { action: { type, target: DOMAIN, payload: { subject: EXT } }, ...extra };
}

function probe(tag: string): ActionsChain {
  return { action: { type: PROBE, target: DOMAIN, payload: { subject: tag } } };
}

/** A handler that counts calls and orders them in `events`. */
class RecordingHandler extends MfeHandler {
  readonly bridgeFactory = new MfeBridgeFactoryDefault();
  fetchCalls = 0;
  loadCalls = 0;
  fetchedEntries: MfeEntry[] = [];
  fetchFailure: unknown = undefined;
  fetchGate: Promise<void> | undefined;
  constructor(readonly events: string[] = []) {
    super(ENTRY);
  }
  override async fetch(entry: MfeEntry): Promise<void> {
    this.fetchCalls += 1;
    this.fetchedEntries.push(entry);
    this.events.push('fetch:start');
    if (this.fetchGate) await this.fetchGate;
    this.events.push('fetch:end');
    if (this.fetchFailure !== undefined) throw this.fetchFailure;
  }
  async load(): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
    this.loadCalls += 1;
    this.events.push('load');
    return { mount: () => { this.events.push('mount'); }, unmount: () => {} };
  }
}

function makeEntry(): MfeEntry {
  return { id: ENTRY, requiredProperties: [], actions: [], domainActions: [] };
}

function makeExtension(lifecycle: Extension['lifecycle'] = []): Extension {
  return { id: EXT, domain: DOMAIN, entry: ENTRY, lifecycle } as Extension;
}

async function setup(handler: MfeHandler, probeLog: string[] = [], lifecycle: Extension['lifecycle'] = []) {
  const plugin = createMockPlugin(new Map([[ENTRY, makeEntry()]]));
  const registry = new DefaultMfeRegistry({ typeSystem: plugin, mfeHandlers: [handler] });
  registry.registerDomain(makeDomain(), makeFactory(probeLog));
  await registry.registerExtension(makeExtension(lifecycle));
  const manager = (registry as unknown as { mountManager: DefaultMountManager }).mountManager;
  return { registry, manager };
}

function mountedIn(registry: DefaultMfeRegistry): readonly string[] {
  return (registry as unknown as {
    extensionManager: { getMountedExtensions(domainId: string): readonly string[] };
  }).extensionManager.getMountedExtensions(DOMAIN);
}

describe('fetch_ext action', () => {
  it('calls the handler fetch once with the extension entry and neither loads nor mounts', async () => {
    const handler = new RecordingHandler();
    const probeLog: string[] = [];
    const { registry, manager } = await setup(handler, probeLog);

    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('done') }));
    await vi.waitFor(() => expect(probeLog).toEqual(['done']));

    expect(handler.fetchCalls).toBe(1);
    expect(handler.fetchedEntries[0]?.id).toBe(ENTRY);
    expect(handler.loadCalls).toBe(0);
    await expect(manager.mountExtension(EXT, document.createElement('div'))).resolves.toBeDefined();
  });

  it('succeeds and calls nothing for a loaded extension', async () => {
    const handler = new RecordingHandler();
    const probeLog: string[] = [];
    const { registry, manager } = await setup(handler, probeLog);
    await manager.loadExtension(EXT);

    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('ok'), fallback: probe('failed') }));
    await vi.waitFor(() => expect(probeLog).toEqual(['ok']));
    expect(handler.fetchCalls).toBe(0);
  });

  it('succeeds and calls nothing for a mounted extension', async () => {
    const handler = new RecordingHandler();
    const probeLog: string[] = [];
    const { registry, manager } = await setup(handler, probeLog);
    await manager.mountExtension(EXT, document.createElement('div'));

    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('ok'), fallback: probe('failed') }));
    await vi.waitFor(() => expect(probeLog).toEqual(['ok']));
    expect(handler.fetchCalls).toBe(0);
  });

  it('fails the action on a rejected fetch and runs the chain fallback', async () => {
    const handler = new RecordingHandler();
    handler.fetchFailure = new Error('download failed');
    const probeLog: string[] = [];
    const { registry } = await setup(handler, probeLog);

    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('ok'), fallback: probe('failed') }));
    await vi.waitFor(() => expect(probeLog).toEqual(['failed']));
    expect(handler.fetchCalls).toBe(1);
  });

  it('succeeds with a handler that has no fetch override', async () => {
    class PlainHandler extends MfeHandler {
      readonly bridgeFactory = new MfeBridgeFactoryDefault();
      constructor() { super(ENTRY); }
      async load(): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
        return { mount: () => {}, unmount: () => {} };
      }
    }
    const probeLog: string[] = [];
    const { registry } = await setup(new PlainHandler(), probeLog);
    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('ok'), fallback: probe('failed') }));
    await vi.waitFor(() => expect(probeLog).toEqual(['ok']));
  });

  it('runs fetch_ext, load_ext and mount_ext on one extension in order', async () => {
    const events: string[] = [];
    const handler = new RecordingHandler(events);
    const probeLog: string[] = [];
    const { registry } = await setup(handler, probeLog);
    registry.getMounter(DOMAIN).attach(document.createElement('div'));

    registry.executeActionsChain(
      chainOf(FETCH_EXT, {
        next: chainOf(LOAD_EXT, { next: chainOf(MOUNT_EXT, { next: probe('mounted') }) }),
      })
    );
    await vi.waitFor(() => expect(probeLog).toEqual(['mounted']));
    expect(events).toEqual(['fetch:start', 'fetch:end', 'load', 'mount']);
  });

  it('holds a load_ext dispatched during a pending fetch_ext until the fetch settles', async () => {
    const events: string[] = [];
    const handler = new RecordingHandler(events);
    let release!: () => void;
    handler.fetchGate = new Promise<void>((resolve) => { release = resolve; });
    const probeLog: string[] = [];
    const { registry } = await setup(handler, probeLog);

    registry.executeActionsChain(chainOf(FETCH_EXT));
    registry.executeActionsChain(chainOf(LOAD_EXT, { next: probe('loaded') }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).toEqual(['fetch:start']);

    release();
    await vi.waitFor(() => expect(probeLog).toEqual(['loaded']));
    expect(events).toEqual(['fetch:start', 'fetch:end', 'load']);
  });

  it('starts the load of a mount_ext dispatched during a pending fetch_ext, and settles the fetch afterwards', async () => {
    const events: string[] = [];
    const handler = new RecordingHandler(events);
    let release!: () => void;
    handler.fetchGate = new Promise<void>((resolve) => { release = resolve; });
    const probeLog: string[] = [];
    const { registry } = await setup(handler, probeLog);
    registry.getMounter(DOMAIN).attach(document.createElement('div'));

    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('fetched'), fallback: probe('fetch-failed') }));
    await vi.waitFor(() => expect(events).toEqual(['fetch:start']));
    registry.executeActionsChain(chainOf(MOUNT_EXT, { next: probe('mounted') }));

    await vi.waitFor(() => expect(probeLog).toEqual(['mounted']));
    expect(handler.loadCalls).toBe(1);
    expect(events).toEqual(['fetch:start', 'load', 'mount']);
    expect(mountedIn(registry)).toEqual([EXT]);

    release();
    await vi.waitFor(() => expect(probeLog).toEqual(['mounted', 'fetched']));
  });

  it('fails only the fetch_ext action when the pending fetch rejects after a mount_ext started', async () => {
    const events: string[] = [];
    const handler = new RecordingHandler(events);
    let release!: () => void;
    handler.fetchGate = new Promise<void>((resolve) => { release = resolve; });
    handler.fetchFailure = new Error('download failed');
    const probeLog: string[] = [];
    const { registry } = await setup(handler, probeLog);
    registry.getMounter(DOMAIN).attach(document.createElement('div'));

    registry.executeActionsChain(chainOf(FETCH_EXT, { next: probe('fetched'), fallback: probe('fetch-failed') }));
    await vi.waitFor(() => expect(events).toEqual(['fetch:start']));
    registry.executeActionsChain(chainOf(MOUNT_EXT, { next: probe('mounted'), fallback: probe('mount-failed') }));
    await vi.waitFor(() => expect(probeLog).toEqual(['mounted']));
    expect(events).toEqual(['fetch:start', 'load', 'mount']);

    release();
    await vi.waitFor(() => expect(probeLog).toEqual(['mounted', 'fetch-failed']));
    expect(mountedIn(registry)).toEqual([EXT]);
  });

  it('is triggered by a lifecycle hook declaring it on init', async () => {
    const handler = new RecordingHandler();
    const probeLog: string[] = [];
    await setup(handler, probeLog, [
      { stage: STAGE_INIT, actions_chain: chainOf(FETCH_EXT, { next: probe('hooked') }) },
    ] as Extension['lifecycle']);
    await vi.waitFor(() => expect(probeLog).toEqual(['hooked']));
    expect(handler.fetchCalls).toBe(1);
    expect(handler.loadCalls).toBe(0);
  });

  it('fails like load_ext for an unregistered extension id', async () => {
    const handler = new RecordingHandler();
    const probeLog: string[] = [];
    const { registry } = await setup(handler, probeLog);
    const missing = (type: string): ActionsChain => ({
      action: { type, target: DOMAIN, payload: { subject: 'ext.missing.v1' } },
      next: probe('ok'),
      fallback: probe(`failed:${type}`),
    });
    registry.executeActionsChain(missing(LOAD_EXT));
    registry.executeActionsChain(missing(FETCH_EXT));
    await vi.waitFor(() => expect(probeLog.sort()).toEqual([`failed:${FETCH_EXT}`, `failed:${LOAD_EXT}`].sort()));
    expect(handler.fetchCalls).toBe(0);
  });
});

describe('DefaultMountManager.fetchExtension', () => {
  it('joins concurrent fetches of one extension into one handler call', async () => {
    const handler = new RecordingHandler();
    let release!: () => void;
    handler.fetchGate = new Promise<void>((resolve) => { release = resolve; });
    const { manager } = await setup(handler);

    const a = manager.fetchExtension(EXT);
    const b = manager.fetchExtension(EXT);
    release();
    await Promise.all([a, b]);
    expect(handler.fetchCalls).toBe(1);
  });

  it('rejects every joined caller with the handler failure and leaves no stale in-flight entry', async () => {
    const handler = new RecordingHandler();
    const failure = new Error('download failed');
    handler.fetchFailure = failure;
    const { manager } = await setup(handler);

    const results = await Promise.allSettled([manager.fetchExtension(EXT), manager.fetchExtension(EXT)]);
    expect(results.map((r) => (r.status === 'rejected' ? r.reason : null))).toEqual([failure, failure]);
    expect(handler.fetchCalls).toBe(1);

    // A later attempt asks the handler again.
    handler.fetchFailure = undefined;
    await expect(manager.fetchExtension(EXT)).resolves.toBeUndefined();
    expect(handler.fetchCalls).toBe(2);
  });

  it('resolves without work while the extension is loading, loaded or mounted', async () => {
    const handler = new RecordingHandler();
    const { manager } = await setup(handler);

    const loading = manager.loadExtension(EXT);
    await expect(manager.fetchExtension(EXT)).resolves.toBeUndefined();
    await loading;
    await expect(manager.fetchExtension(EXT)).resolves.toBeUndefined();
    await manager.mountExtension(EXT, document.createElement('div'));
    await expect(manager.fetchExtension(EXT)).resolves.toBeUndefined();
    expect(handler.fetchCalls).toBe(0);
  });

  it('rejects for an unregistered extension', async () => {
    const { manager } = await setup(new RecordingHandler());
    await expect(manager.fetchExtension('ext.missing.v1')).rejects.toThrow(/not registered/);
  });
});
