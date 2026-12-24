/**
 * A `registerDomain` call rejected by the domain implementation factory, the
 * handler cross-check, the router or the type system discards the
 * registration in progress: it runs none of the rejected domain's lifecycle
 * hooks and sends no action, and the same id registers again at once.
 * The caller receives the error the failing step reports, wrapped in a
 * `DomainValidationError` when the type system is the one that refuses; a
 * thrown value that cannot be converted to a string is reported there
 * under a fixed message.
 * The same holds for any other throw between the stored registration record
 * and the type-system registration, and a rejected `registerExtension` runs
 * no hook either. An admitted domain still runs its `destroyed` hook when it
 * is unregistered, and disposing the registry runs no hook.
 */
import { mountedIn } from './helpers/mounted-in';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { DefaultMfeRegistry } from '../DefaultMfeRegistry';
import type { TypeSystemPlugin } from '../../type-substrate';
import type { Extension, ExtensionDomain, MfeEntry } from '../../types';
import { MfeHandler, type MfeEntryLifecycle } from '../../handler/MfeHandler';
import type { ChildMfeBridge } from '../../handler/ChildMfeBridge';
import { MfeBridgeFactoryDefault } from '../../bridge/MfeBridgeFactoryDefault';
import { ExtensionDomainImplementation } from '../ExtensionDomainImplementation';
import { ExtensionDomainImplementationFactory } from '../ExtensionDomainImplementationFactory';
import type { DomainContext } from '../DomainContext';
import { ConcurrentMountStrategy } from '../ConcurrentMountStrategy';
import type { ContainerHooks } from '../MountStrategy';
import { ActionHandler } from '../../mediator/ActionHandler';
import type { RouterPort } from '../../router/RouterPort';
import { DomainValidationError } from '../../errors/DomainValidationError';

const ACTION_LOAD_EXT = 'cti.example.action~load_ext.v1~';
const ACTION_MOUNT_EXT = 'cti.example.action~mount_ext.v1~';
const ACTION_UNMOUNT_EXT = 'cti.example.action~unmount_ext.v1~';
const STAGE_INIT = 'cti.example.lifecycle.stage~init';
const STAGE_ACTIVATED = 'cti.example.lifecycle.stage~activated';
const STAGE_DEACTIVATED = 'cti.example.lifecycle.stage~deactivated';
const STAGE_DESTROYED = 'cti.example.lifecycle.stage~destroyed';

const ENTRY_ID = 'cti.example.entry~widget.v1';

const LIVE_DOMAIN_ID = 'cti.example.domain.live.v1';
const LIVE_EXTENSION_ID = 'cti.example.extension~live.v1';
const REJECTED_DOMAIN_ID = 'cti.example.domain.rejected.v1';
const REJECTED_DOMAIN_ROUTE = 'screens';

interface MockSchema {
  $id?: string;
  id?: string;
  requiredProperties?: string[];
  actions?: string[];
  domainActions?: string[];
}

function createPlugin(): TypeSystemPlugin<MockSchema> {
  const schemas = new Map<string, MockSchema>();
  return {
    query: () => [],
    name: 'MockPlugin',
    version: '1.0.0',
    registerSchema(schema) { if (schema.$id) schemas.set(schema.$id, schema); },
    getSchema(typeId) { return schemas.get(typeId); },
    register() { /* accept everything */ },
    isTypeOf(typeId, baseTypeId) { return typeId === baseTypeId || typeId.startsWith(baseTypeId); },
    validateInstance() { return { valid: true, errors: [] }; },
    resolveFetchExtActionId: () => 'mock.action.v1~fetch_ext.v1~',
    resolveLoadExtActionId: () => ACTION_LOAD_EXT,
    resolveMountExtActionId: () => ACTION_MOUNT_EXT,
    resolveUnmountExtActionId: () => ACTION_UNMOUNT_EXT,
    resolveLifecycleStageInitId: () => STAGE_INIT,
    resolveLifecycleStageActivatedId: () => STAGE_ACTIVATED,
    resolveLifecycleStageDeactivatedId: () => STAGE_DEACTIVATED,
    resolveLifecycleStageDestroyedId: () => STAGE_DESTROYED,
  };
}

function registerEntrySchema(plugin: TypeSystemPlugin<MockSchema>): void {
  const entry: MfeEntry & MockSchema = {
    $id: ENTRY_ID,
    id: ENTRY_ID,
    requiredProperties: [],
    actions: [],
    domainActions: [],
  };
  plugin.registerSchema(entry as unknown as MockSchema);
}

/**
 * The mediator registers every dispatched action through the same type
 * system, so the replacement refuses only the rejected domain's
 * declaration; refusing every entity would refuse the hook's own
 * `unmount_ext` action and hide what the rejection actually runs. The
 * returned function puts the original `register` back.
 */
function refuseDeclaration(
  plugin: TypeSystemPlugin<MockSchema>,
  makeError: () => unknown
): () => void {
  const original = plugin.register;
  plugin.register = (entity, ...rest) => {
    if ((entity as { id?: string }).id === REJECTED_DOMAIN_ID) {
      throw makeError();
    }
    return original(entity, ...rest);
  };
  return () => { plugin.register = original; };
}

class StubHandler extends MfeHandler {
  readonly bridgeFactory = new MfeBridgeFactoryDefault();
  async load(): Promise<MfeEntryLifecycle<ChildMfeBridge>> {
    return { mount: () => {}, unmount: () => {} };
  }
}

class RecordingContainerHooks implements ContainerHooks {
  readonly destroyed: string[] = [];
  create(_extensionId: string): Element {
    return document.createElement('div');
  }
  destroy(extensionId: string): void {
    this.destroyed.push(extensionId);
  }
}

class ConcurrentDomainImpl extends ExtensionDomainImplementation {
  readonly strategy: ConcurrentMountStrategy;
  constructor(ctx: DomainContext, hooks: ContainerHooks, unmountRequests: string[]) {
    super();
    this.strategy = new ConcurrentMountStrategy(ctx.mounter, hooks);
    ctx.registerHandler(ACTION_MOUNT_EXT, ActionHandler.fromFunction((_t, p) => this.strategy.mount(p as { subject: string })));
    ctx.registerHandler(
      ACTION_UNMOUNT_EXT,
      ActionHandler.fromFunction((_t, p) => {
        unmountRequests.push((p as { subject: string }).subject);
        return this.strategy.unmount!(p as { subject: string });
      })
    );
  }
  protected getMountStrategies() { return [this.strategy]; }
}

class ConcurrentDomainFactory extends ExtensionDomainImplementationFactory {
  readonly hooks = new RecordingContainerHooks();
  readonly unmountRequests: string[] = [];
  build(ctx: DomainContext): ConcurrentDomainImpl {
    return new ConcurrentDomainImpl(ctx, this.hooks, this.unmountRequests);
  }
}

/** A router test double. */
function createRouterSpy(): RouterPort {
  return {
    connect: vi.fn(() => {}),
    registerDomain: vi.fn(() => {}),
    registerExtension: vi.fn(() => {}),
    startDomain: vi.fn(() => {}),
    stopDomain: vi.fn(() => {}),
    releaseDomain: vi.fn(() => {}),
    releaseExtension: vi.fn(() => {}),
    assignOccupantValue: vi.fn((_domainId: string, _extensionId: string) => undefined),
    reflect: vi.fn(() => {}),
    supplyNavigation: vi.fn(() => {}),
  };
}

function freshRegistry(
  plugin: TypeSystemPlugin<MockSchema>,
  router?: RouterPort
): DefaultMfeRegistry {
  registerEntrySchema(plugin);
  return new DefaultMfeRegistry({
    typeSystem: plugin,
    mfeHandlers: [new StubHandler(ENTRY_ID)],
    router,
  });
}

/** The live domain: no route, no hooks. */
function makeLiveDomain(): ExtensionDomain {
  return {
    id: LIVE_DOMAIN_ID,
    actions: [ACTION_LOAD_EXT, ACTION_MOUNT_EXT, ACTION_UNMOUNT_EXT],
    extensionsActions: [],
    sharedProperties: [],
    defaultActionTimeout: 5000,
    lifecycleStages: [],
    extensionsLifecycleStages: [],
  } as unknown as ExtensionDomain;
}

/**
 * The domain whose registration the tests reject. Its `init` hook and its
 * `destroyed` hook both ask the live domain to unmount the live extension.
 */
function makeHookedDomain(stages: string[] = [STAGE_INIT, STAGE_DESTROYED]): ExtensionDomain {
  return {
    id: REJECTED_DOMAIN_ID,
    route: REJECTED_DOMAIN_ROUTE,
    actions: [ACTION_LOAD_EXT, ACTION_MOUNT_EXT, ACTION_UNMOUNT_EXT],
    extensionsActions: [],
    sharedProperties: [],
    defaultActionTimeout: 5000,
    lifecycleStages: stages,
    extensionsLifecycleStages: [],
    lifecycle: stages.map((stage) => ({
      stage,
      actions_chain: {
        action: { type: ACTION_UNMOUNT_EXT, target: LIVE_DOMAIN_ID, payload: { subject: LIVE_EXTENSION_ID } },
      },
    })),
  } as unknown as ExtensionDomain;
}

/** The same id and route as the hooked domain, but it declares no hooks. */
function makeAdmissibleDomain(): ExtensionDomain {
  return { ...makeHookedDomain(), lifecycle: [] } as unknown as ExtensionDomain;
}

async function setupWithLiveExtension() {
  const plugin = createPlugin();
  const router = createRouterSpy();
  const registry = freshRegistry(plugin, router);
  const liveFactory = new ConcurrentDomainFactory();
  registry.registerDomain(makeLiveDomain(), liveFactory);
  await registry.registerExtension({ id: LIVE_EXTENSION_ID, domain: LIVE_DOMAIN_ID, entry: ENTRY_ID } as Extension);
  const mounter = registry.getMounter(LIVE_DOMAIN_ID);
  mounter.attach(document.createElement('div'));
  await mounter.mount(LIVE_EXTENSION_ID, document.createElement('div'));
  return { plugin, router, registry, liveFactory };
}

/** Lets every started action chain finish. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => { vi.restoreAllMocks(); });

/**
 * Expects the live domain to keep its extension mounted: no unmount request
 * reaches it and no container is destroyed.
 */
function expectLiveDomainUntouched(
  registry: DefaultMfeRegistry,
  liveFactory: ConcurrentDomainFactory
): void {
  expect(liveFactory.unmountRequests).toEqual([]);
  expect(mountedIn(registry, LIVE_DOMAIN_ID)).toContain(LIVE_EXTENSION_ID);
  expect(liveFactory.hooks.destroyed).toEqual([]);
}

describe('a rejected domain registration runs none of its lifecycle hooks', () => {
  it('a domain implementation factory that throws runs no lifecycle hook of the rejected domain', async () => {
    const { registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const refusal = new Error('factory refuses');
    let context: DomainContext | undefined;
    class ThrowingFactory extends ExtensionDomainImplementationFactory {
      build(ctx: DomainContext): never {
        context = ctx;
        throw refusal;
      }
    }

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ThrowingFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(refusal);
    expect(() => context?.mounter).toThrow('DomainContext invalidated after registration');
    expect(chains).not.toHaveBeenCalled();
    expect(router.releaseDomain).not.toHaveBeenCalled();
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a handler cross-check rejection runs no lifecycle hook of the rejected domain', async () => {
    const { registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const crossCheckFailure: ExtensionDomain = {
      ...makeHookedDomain(),
      actions: [ACTION_LOAD_EXT, ACTION_MOUNT_EXT],
    } as unknown as ExtensionDomain;

    expect(() => registry.registerDomain(crossCheckFailure, new ConcurrentDomainFactory())).toThrow(
      `ConcurrentMountStrategy requires '${ACTION_UNMOUNT_EXT}' in declaration.actions`
    );
    expect(chains).not.toHaveBeenCalled();
    expect(router.releaseDomain).not.toHaveBeenCalled();
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a router rejection runs no lifecycle hook of the rejected domain', async () => {
    const { registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const refusal = new Error('router refuses this domain');
    (router.registerDomain as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw refusal;
    });

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ConcurrentDomainFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(refusal);
    expect(chains).not.toHaveBeenCalled();
    expect(router.releaseDomain).not.toHaveBeenCalled();
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a type-system rejection runs no lifecycle hook of the rejected domain', async () => {
    const { plugin, registry, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const refusal = new Error('invalid domain declaration');
    const restoreRegister = refuseDeclaration(plugin, () => refusal);

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ConcurrentDomainFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DomainValidationError);
    expect((thrown as Error).message).toBe(
      new DomainValidationError(REJECTED_DOMAIN_ID, new Error('invalid domain declaration')).message
    );
    expect((thrown as DomainValidationError).cause).toBe(refusal);
    expect(chains).not.toHaveBeenCalled();
    restoreRegister();
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });
});

describe('a registerDomain call that throws before the domain is registered leaves nothing behind', () => {
  it('an implementation whose getMountStrategies throws', async () => {
    const { registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const refusal = new Error('strategies refuse');
    class ThrowingStrategiesImpl extends ConcurrentDomainImpl {
      protected getMountStrategies(): never {
        throw refusal;
      }
    }
    class ThrowingStrategiesFactory extends ConcurrentDomainFactory {
      build(ctx: DomainContext): ConcurrentDomainImpl {
        return new ThrowingStrategiesImpl(ctx, this.hooks, this.unmountRequests);
      }
    }

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ThrowingStrategiesFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(refusal);
    expect(registry.getDomain(REJECTED_DOMAIN_ID)).toBeUndefined();
    expect(chains).not.toHaveBeenCalled();
    expect(vi.mocked(router.registerDomain)).toHaveBeenCalledTimes(0);
    expect(vi.mocked(router.releaseDomain)).toHaveBeenCalledTimes(0);
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a factory that returns no implementation', async () => {
    const { registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    class UndefinedFactory extends ExtensionDomainImplementationFactory {
      // The registry itself reports the missing implementation.
      build(): ExtensionDomainImplementation {
        return undefined as unknown as ExtensionDomainImplementation;
      }
    }
    expect(() => registry.registerDomain(makeHookedDomain(), new UndefinedFactory())).toThrow(TypeError);
    expect(registry.getDomain(REJECTED_DOMAIN_ID)).toBeUndefined();
    expect(chains).not.toHaveBeenCalled();
    expect(vi.mocked(router.registerDomain)).toHaveBeenCalledTimes(0);
    expect(vi.mocked(router.releaseDomain)).toHaveBeenCalledTimes(0);
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it.each([
    ['load_ext', 'resolveLoadExtActionId'],
    ['fetch_ext', 'resolveFetchExtActionId'],
  ] as const)('a type-system plugin that fails to resolve the %s action id', async (_name, method) => {
    const { plugin, registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const refusal = new Error('plugin refuses');
    vi.spyOn(plugin, method).mockImplementationOnce(() => {
      throw refusal;
    });

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ConcurrentDomainFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(refusal);
    expect(registry.getDomain(REJECTED_DOMAIN_ID)).toBeUndefined();
    expect(chains).not.toHaveBeenCalled();
    expect(vi.mocked(router.registerDomain)).toHaveBeenCalledTimes(0);
    expect(vi.mocked(router.releaseDomain)).toHaveBeenCalledTimes(0);
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a type system that throws a value with no string conversion', async () => {
    const { plugin, registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const restoreRegister = refuseDeclaration(plugin, () => Object.create(null));

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ConcurrentDomainFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DomainValidationError);
    expect(((thrown as DomainValidationError).cause as Error).message).toBe('the type system threw a value that cannot be converted to a string');
    expect(registry.getDomain(REJECTED_DOMAIN_ID)).toBeUndefined();
    expect(chains).not.toHaveBeenCalled();
    expect(vi.mocked(router.registerDomain)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(router.releaseDomain)).toHaveBeenCalledTimes(1);
    restoreRegister();
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a type system that throws a value whose string conversion tries to register the same id', async () => {
    const { plugin, registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    let nested: unknown;
    let releasesAtConversion: number | undefined;
    const restoreRegister = refuseDeclaration(plugin, () => ({
      toString: () => {
        restoreRegister();
        releasesAtConversion = vi.mocked(router.releaseDomain).mock.calls.length;
        try {
          registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory());
        } catch (error) {
          nested = error;
        }
        return 'invalid domain declaration';
      },
    }));

    // The id and the router admission stay held until the thrown value is
    // converted, so the registration made by the conversion is refused.
    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ConcurrentDomainFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DomainValidationError);
    expect(((thrown as DomainValidationError).cause as Error).message).toBe('invalid domain declaration');
    expect(nested).toBeInstanceOf(Error);
    expect((nested as Error).message).toContain('is already registered');
    expect(releasesAtConversion).toBe(0);
    expect(registry.getDomain(REJECTED_DOMAIN_ID)).toBeUndefined();
    expect(chains).not.toHaveBeenCalled();
    expect(vi.mocked(router.registerDomain)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(router.releaseDomain)).toHaveBeenCalledTimes(1);
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });

  it('a router release that fails is logged and keeps the DomainValidationError', async () => {
    const { plugin, registry, router, liveFactory } = await setupWithLiveExtension();
    const chains = vi.spyOn(registry, 'executeActionsChain');
    const refusal = new Error('invalid domain declaration');
    const restoreRegister = refuseDeclaration(plugin, () => refusal);
    vi.mocked(router.releaseDomain).mockImplementationOnce(() => {
      throw new Error('release refuses');
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    let thrown: unknown;
    try {
      registry.registerDomain(makeHookedDomain(), new ConcurrentDomainFactory());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DomainValidationError);
    expect((thrown as Error).message).toBe(
      new DomainValidationError(REJECTED_DOMAIN_ID, new Error('invalid domain declaration')).message
    );
    expect((thrown as DomainValidationError).cause).toBe(refusal);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(registry.getDomain(REJECTED_DOMAIN_ID)).toBeUndefined();
    expect(chains).not.toHaveBeenCalled();
    expect(vi.mocked(router.registerDomain)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(router.releaseDomain)).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
    restoreRegister();
    expect(() => registry.registerDomain(makeAdmissibleDomain(), new ConcurrentDomainFactory())).not.toThrow();
    await settle();
    expectLiveDomainUntouched(registry, liveFactory);
    await registry.dispose();
  });
});

describe('an admitted domain still runs its destroyed hook', () => {
  it('unregistering the domain runs its destroyed hook exactly once', async () => {
    const { registry, liveFactory } = await setupWithLiveExtension();
    registry.registerDomain(makeHookedDomain([STAGE_DESTROYED]), new ConcurrentDomainFactory());
    const chains = vi.spyOn(registry, 'executeActionsChain');

    await registry.unregisterDomain(REJECTED_DOMAIN_ID);
    await settle();

    expect(liveFactory.unmountRequests).toEqual([LIVE_EXTENSION_ID]);
    expect(mountedIn(registry, LIVE_DOMAIN_ID)).not.toContain(LIVE_EXTENSION_ID);
    expect(chains).toHaveBeenCalledTimes(1);
    await registry.dispose();
  });
});

describe('a disposing registry runs no destroyed hook of a registered domain', () => {
  it('disposing the registry runs no destroyed hook of a registered domain', async () => {
    const { registry } = await setupWithLiveExtension();
    registry.registerDomain(makeHookedDomain([STAGE_DESTROYED]), new ConcurrentDomainFactory());
    const chains = vi.spyOn(registry, 'executeActionsChain');

    await registry.dispose();
    await settle();

    expect(chains).not.toHaveBeenCalled();
  });
});

describe('a rejected extension registration runs none of its lifecycle hooks', () => {
  it('a router rejection runs no init or destroyed hook of the rejected extension', async () => {
    const { registry, router, liveFactory } = await setupWithLiveExtension();
    const hookingDomain: ExtensionDomain = {
      id: 'cti.example.domain.ext-hooks.v1',
      route: 'details',
      actions: [ACTION_LOAD_EXT, ACTION_MOUNT_EXT, ACTION_UNMOUNT_EXT],
      extensionsActions: [],
      sharedProperties: [],
      defaultActionTimeout: 5000,
      lifecycleStages: [],
      extensionsLifecycleStages: [STAGE_INIT, STAGE_DESTROYED],
    } as unknown as ExtensionDomain;
    registry.registerDomain(hookingDomain, new ConcurrentDomainFactory());
    const hookedExtension = {
      id: 'cti.example.extension~ext-hooks.v1',
      domain: 'cti.example.domain.ext-hooks.v1',
      entry: ENTRY_ID,
      route: 'home',
      lifecycle: [
        {
          stage: STAGE_INIT,
          actions_chain: {
            action: { type: ACTION_UNMOUNT_EXT, target: LIVE_DOMAIN_ID, payload: { subject: LIVE_EXTENSION_ID } },
          },
        },
        {
          stage: STAGE_DESTROYED,
          actions_chain: {
            action: { type: ACTION_UNMOUNT_EXT, target: LIVE_DOMAIN_ID, payload: { subject: LIVE_EXTENSION_ID } },
          },
        },
      ],
    } as unknown as Extension;

    const chains = vi.spyOn(registry, 'executeActionsChain');
    (router.registerExtension as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error('router refuses this extension');
    });
    await expect(registry.registerExtension(hookedExtension)).rejects.toThrow('router refuses this extension');
    await settle();

    expect(chains).not.toHaveBeenCalled();
    expect(liveFactory.unmountRequests).toEqual([]);
    expect(mountedIn(registry, LIVE_DOMAIN_ID)).toContain(LIVE_EXTENSION_ID);
    await registry.dispose();
  });
});
