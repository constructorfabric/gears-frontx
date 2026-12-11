/**
 * A manifest returned by `provideManifest` is registered without replacing
 * (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-provide-register`;
 * `cpt-frontx-algo-gts-type-provider-instance-write`, `inst-iw-no-replace`), run
 * against the real `GtsPlugin` rather than a mocked `register`:
 * an id registered with different content fails the load and the registered
 * manifest stands; sibling entries of one MFE that are provided the same
 * manifest both get past manifest resolution.
 *
 * @cpt-algo:cpt-frontx-algo-gts-type-provider-instance-write:p1
 */
import { TransientRetryErrorsHandlingStrategy } from '@gears-frontx/mfes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MfeHandlerMF, MfeLoadError } from '@gears-frontx/mfes';
import type { MfeEntryMF } from '@gears-frontx/mfes';
import { GtsPlugin } from '../plugin';
import { resetRealm } from './realm-support';

const MANIFEST_TYPE = 'gts.frontx.mfes.mfe.mf_manifest.v1~';
const ENTRY_BASE = 'gts.frontx.mfes.mfe.entry.v1~';
const ENTRY_MF_TYPE = 'gts.frontx.mfes.mfe.entry.v1~frontx.mfes.mfe.entry_mf.v1~';
const PUBLIC_PATH = 'https://cdn.example.com/mfe/';
const MANIFEST_ID = `${MANIFEST_TYPE}test.mfe.app.m1.v1`;
const ENTRY_X = `${ENTRY_MF_TYPE}test.mfe.app.x.v1`;
const ENTRY_Y = `${ENTRY_MF_TYPE}test.mfe.app.y.v1`;

type Obj = Record<string, unknown>;

let plugin: GtsPlugin;

const entryOf = (id: string): MfeEntryMF => ({ id, requiredProperties: [], actions: [], domainActions: [] });

const manifestOf = (entries: string[], module = 'assets/lifecycle.js', id = MANIFEST_ID): Obj => ({
  id,
  exposes: { './lifecycle': { entries, module } },
  metaData: { publicPath: PUBLIC_PATH },
  units: [],
  lists: { './lifecycle': { units: [], ownChunks: [] } },
});

function handlerWith(provide: (entryId: string) => Promise<unknown>): MfeHandlerMF {
  const handler = new MfeHandlerMF(ENTRY_BASE, MANIFEST_TYPE, {
    errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }),
    provideManifest: provide as never,
  });
  handler.attachTypeSystem(plugin);
  return handler;
}

const fetchStub = () =>
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network error for test'));
const fetched = (spy: { mock: { calls: unknown[][] } }): string[] => spy.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  resetRealm();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  plugin = new GtsPlugin({ isolated: true });
  plugin.register(entryOf(ENTRY_X));
  plugin.register(entryOf(ENTRY_Y));
});
afterEach(() => {
  vi.restoreAllMocks();
  resetRealm();
});

describe('provideManifest registration against the real GtsPlugin', () => {
  it('fails the load when the provided manifest reuses a registered id with different content', async () => {
    // Registered manifest serves X only; the provider is asked for Y and answers with the same id.
    const registered = manifestOf([ENTRY_X]);
    plugin.register(registered);
    const provide = vi.fn().mockResolvedValue(manifestOf([ENTRY_Y], 'assets/other.js'));
    const fetchSpy = fetchStub();

    const error = await handlerWith(provide).load(entryOf(ENTRY_Y), 'ext-y').then(() => null, (e: unknown) => e);

    expect(provide).toHaveBeenCalledWith(ENTRY_Y);
    expect(error).toBeInstanceOf(MfeLoadError);
    expect((error as MfeLoadError).message).toContain(MANIFEST_ID);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(registered);
  });

  it('lets two sibling entries loaded at once share one provided manifest', async () => {
    const shared = manifestOf([ENTRY_X, ENTRY_Y]);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const provide = vi.fn(async () => {
      await gate;
      return structuredClone(shared);
    });
    const fetchSpy = fetchStub();
    const handler = handlerWith(provide);

    const loads = [handler.load(entryOf(ENTRY_X), 'ext-x'), handler.load(entryOf(ENTRY_Y), 'ext-y')].map((p) =>
      p.then(() => null, (e: unknown) => e)
    );
    await Promise.resolve();
    release();
    const errors = await Promise.all(loads);

    expect(provide).toHaveBeenCalledTimes(2);
    expect(plugin.query(`${MANIFEST_TYPE}*`).filter((id) => id !== MANIFEST_TYPE)).toEqual([MANIFEST_ID]);
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(shared);
    // Both loads got past manifest resolution: they failed on the network, not on the manifest
    // (the two loads of one module URL share one request).
    for (const error of errors) {
      expect(error).toBeInstanceOf(MfeLoadError);
      expect((error as MfeLoadError).message).not.toMatch(/provideManifest|manifest/i);
    }
    expect(fetched(fetchSpy)).toContain(`${PUBLIC_PATH}assets/lifecycle.js`);
  });
});

describe('GtsPlugin.register with replace: false', () => {
  it('registers an id that is not held, with full validation', () => {
    const manifest = manifestOf([ENTRY_X]);
    plugin.register(manifest, { replace: false });
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(manifest);

    expect(() => plugin.register({ ...manifestOf([ENTRY_X], 'a.js', `${MANIFEST_TYPE}test.mfe.app.bad.v1`), bogus: 1 }, { replace: false })).toThrow();
  });

  it('is a no-op for the same content', () => {
    const manifest = manifestOf([ENTRY_X]);
    plugin.register(manifest);
    expect(() => plugin.register(structuredClone(manifest), { replace: false })).not.toThrow();
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(manifest);
  });

  it('throws naming the id for different content and leaves the stored instance unchanged', () => {
    const manifest = manifestOf([ENTRY_X]);
    plugin.register(manifest);

    expect(() => plugin.register(manifestOf([ENTRY_Y], 'assets/other.js'), { replace: false })).toThrow(MANIFEST_ID);
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(manifest);
  });

  it('keeps replacing by default and with replace: true', () => {
    plugin.register(manifestOf([ENTRY_X]));
    const next = manifestOf([ENTRY_Y], 'assets/other.js');
    plugin.register(next, { replace: true });
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(next);
    const last = manifestOf([ENTRY_X]);
    plugin.register(last);
    expect(plugin.getSchema(MANIFEST_ID)).toEqual(last);
  });
});
