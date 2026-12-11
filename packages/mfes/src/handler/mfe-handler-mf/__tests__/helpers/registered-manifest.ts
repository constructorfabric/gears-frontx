/**
 * Registry-side fixtures for `mfe-handler-mf` test suites.
 *
 * A manifest names the MFE entries it serves; the runtime finds the
 * registered manifest serving an entry through the registry's type system,
 * by querying the manifest type. These helpers play the
 * registry: `registerManifest` records a manifest under its id, and
 * `newHandler` builds a handler bound to a type system that answers from
 * those records — the seam `Registry` crosses at registration.
 *
 * The fake plugin answers in a notation that is deliberately NOT GTS.
 */
import { afterEach } from 'vitest';
import { MfeHandlerMF } from '../../MfeHandlerMF';
import { TransientRetryErrorsHandlingStrategy } from '../../../errors-handling/TransientRetryErrorsHandlingStrategy';
import type { MfManifest } from '../../../../manifest/mf-manifest';
import type { TypeSystemPlugin } from '../../../../type-substrate';

/** The manifest type the fixture handlers resolve entries against. */
export const MANIFEST_TYPE_ID = 'mock.mfe.mf_manifest.v1~';

/** A type system whose schema store is `registered`, keyed by opaque id. */
export function createFakeTypeSystem(
  registered: Map<string, unknown>,
): TypeSystemPlugin {
  return {
    query: () => [...registered.keys()],
    name: 'FakePlugin',
    version: '1.0.0',
    registerSchema(): void {},
    getSchema(typeId: string): unknown {
      return registered.get(typeId);
    },
    register(): void {},
    isTypeOf(typeId: string, baseTypeId: string): boolean {
      return typeId === baseTypeId || typeId.startsWith(baseTypeId);
    },
    validateInstance() {
      return { valid: true, errors: [] };
    },
    resolveFetchExtActionId: () => 'mock.action.v1~fetch_ext.v1~',
    resolveLoadExtActionId: () => 'mock.action.v1~load_ext.v1~',
    resolveMountExtActionId: () => 'mock.action.v1~mount_ext.v1~',
    resolveUnmountExtActionId: () => 'mock.action.v1~unmount_ext.v1~',
    resolveLifecycleStageInitId: () => 'mock.stage.v1~init.v1',
    resolveLifecycleStageActivatedId: () => 'mock.stage.v1~activated.v1',
    resolveLifecycleStageDeactivatedId: () => 'mock.stage.v1~deactivated.v1',
    resolveLifecycleStageDestroyedId: () => 'mock.stage.v1~destroyed.v1',
  };
}

const registeredManifests = new Map<string, unknown>();
const registryTypeSystem = createFakeTypeSystem(registeredManifests);
// Registered manifests never leak from one test into the next.
afterEach(resetRegisteredManifests);

/**
 * Forget every registered manifest that serves `entryId`: a fixture that
 * registers a manifest for an entry replaces the one registered before it,
 * the way a test's later manifest stands in for its earlier one.
 */
export function unregisterServing(entryId: string): void {
  for (const [id, value] of registeredManifests) {
    const exposes = (value as Partial<MfManifest>).exposes ?? {};
    if (Object.values(exposes).some((e) => e.entries.includes(entryId))) {
      registeredManifests.delete(id);
    }
  }
}

/** Forget every registered manifest. */
function resetRegisteredManifests(): void {
  registeredManifests.clear();
}

/** Register `manifest` under its id and return that id. */
export function registerManifest(manifest: MfManifest): string {
  registeredManifests.set(manifest.id, manifest);
  return manifest.id;
}

/** A handler registered into the fixture registry. */
export function newHandler(
  entryBaseTypeId: string,
  config?: Partial<ConstructorParameters<typeof MfeHandlerMF>[2]>
): MfeHandlerMF {
  const handler = new MfeHandlerMF(entryBaseTypeId, MANIFEST_TYPE_ID, {
    errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy(),
    ...config,
  });
  handler.attachTypeSystem(registryTypeSystem);
  return handler;
}
