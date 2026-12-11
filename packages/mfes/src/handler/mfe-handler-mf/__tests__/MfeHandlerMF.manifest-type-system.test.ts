/**
 * MfeHandlerMF — manifest lookup by entry.
 *
 * The handler finds the manifest serving an entry by querying the attached
 * type system for registered manifests and keeping those whose
 * `exposes[*].entries` hold the entry's id: one match is used, several fail
 * as ambiguous, none is obtained from `provideManifest` or fails.
 *
 * The fake plugin answers in a notation that is deliberately NOT GTS.
 */
// @cpt-dod:cpt-frontx-dod-mfe-isolation-manifest-reference-resolution:p1
import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubbedDynamicModuleOps, stubSuccessfulImport } from './helpers/blob-module-stub';

/** Armed only by the stylesheet test, which mounts a loaded lifecycle. */
const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('../mf-dynamic-module-ops', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mf-dynamic-module-ops')>();
  return {
    ...actual,
    DynamicModuleOps: stubbedDynamicModuleOps(actual.DynamicModuleOps, blobModuleStub),
  };
});

import { MfeHandlerMF } from '../MfeHandlerMF';
import type { ChildMfeBridge } from '../../ChildMfeBridge';
import { MfeLoadError } from '../../../errors';
import type { MfManifest } from '../../../manifest/mf-manifest';
import type { MfeEntryMF } from '../../../types/mfe-entry-mf';
import { jsResponse } from './helpers/fetch-router';
import { createFakeTypeSystem } from './helpers/registered-manifest';

const ENTRY_BASE_ID = 'mock.mfe.entry.v1~';
const MANIFEST_TYPE_ID = 'mock.mfe.mf_manifest.v1~';
const ENTRY_ID = `${ENTRY_BASE_ID}test.entry.v1`;
const PUBLIC_PATH = 'http://localhost:3099/';
const RIVAL_PUBLIC_PATH = 'http://localhost:4099/';
/** The most microtask turns from the provider call to the entry fetch that the handler may take. */
const TURN_BUDGET = 4;

function manifestOf(
  id: string,
  exposes: MfManifest['exposes'],
  publicPath: string = PUBLIC_PATH
): MfManifest {
  const lists = Object.fromEntries(
    Object.keys(exposes).map((key) => [key, { units: [], ownChunks: [] }])
  );
  return { id, metaData: { publicPath }, exposes, units: [], lists };
}

const serving = (id: string, publicPath?: string, css?: string[]): MfManifest =>
  manifestOf(
    id,
    { './lifecycle': { entries: [ENTRY_ID], module: 'assets/lifecycle.js', ...(css ? { css } : {}) } },
    publicPath
  );

const entry: MfeEntryMF = {
  id: ENTRY_ID,
  requiredProperties: [],
  actions: [],
  domainActions: [],
};

/** A handler on a plugin whose query answers every registered id. */
function handlerOn(
  registered: Map<string, unknown>,
  config: Partial<ConstructorParameters<typeof MfeHandlerMF>[2]> = {}
) {
  const plugin = createFakeTypeSystem(registered);
  const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }), ...config });
  handler.attachTypeSystem(plugin);
  return { handler, plugin };
}

/** Fail the load after the manifest resolved; the URL fetched names the manifest used. */
function stubNetworkFailure() {
  return vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network error for test'));
}

/** The URLs a fetch spy was called with. */
function fetchedUrls(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((call) => String(call[0]));
}

afterEach(() => {
  blobModuleStub.current = undefined;
  vi.restoreAllMocks();
});

describe('MfeHandlerMF — manifest lookup by entry', () => {
  it('uses the one registered manifest serving the entry', async () => {
    const { handler, plugin } = handlerOn(new Map([['m1', serving('m1')]]));
    const querySpy = vi.spyOn(plugin, 'query');
    const fetchSpy = stubNetworkFailure();

    await expect(handler.load(entry, 'ext-one')).rejects.toThrow(MfeLoadError);

    expect(querySpy).toHaveBeenCalledWith(expect.stringContaining('mf_manifest.v1~*'));
    expect(fetchedUrls(fetchSpy)).toContain(`${PUBLIC_PATH}assets/lifecycle.js`);
    fetchSpy.mockRestore();
  });

  it('ignores a registered manifest that does not serve the entry, and a non-manifest answer', async () => {
    const other = manifestOf('other', { './x': { entries: ['mock.mfe.entry.v1~other'], module: 'x.js' } }, RIVAL_PUBLIC_PATH);
    const { handler } = handlerOn(
      new Map<string, unknown>([['other', other], ['junk', { id: 'junk' }], ['m1', serving('m1')]])
    );
    const fetchSpy = stubNetworkFailure();

    await expect(handler.load(entry, 'ext-ignore')).rejects.toThrow(MfeLoadError);

    expect(fetchedUrls(fetchSpy)).toContain(`${PUBLIC_PATH}assets/lifecycle.js`);
    fetchSpy.mockRestore();
  });

  it('fails as ambiguous, naming the manifest ids, before any request', async () => {
    const { handler } = handlerOn(
      new Map([['m1', serving('m1')], ['m2', serving('m2', RIVAL_PUBLIC_PATH)]])
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const error = await handler.load(entry, 'ext-ambiguous').then(() => null, (e: unknown) => e);

    expect(error).toBeInstanceOf(MfeLoadError);
    expect((error as MfeLoadError).message).toMatch(/ambiguous/);
    expect((error as MfeLoadError).message).toContain("'m1'");
    expect((error as MfeLoadError).message).toContain("'m2'");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('fails as ambiguous when a second serving manifest is registered after an earlier load', async () => {
    const registered = new Map<string, unknown>([['m1', serving('m1')]]);
    const { handler } = handlerOn(registered);
    const fetchSpy = stubNetworkFailure();

    await expect(handler.load(entry, 'ext-first')).rejects.toThrow(MfeLoadError);
    fetchSpy.mockClear();
    registered.set('m2', serving('m2', RIVAL_PUBLIC_PATH));

    await expect(handler.load(entry, 'ext-second')).rejects.toThrow(/ambiguous/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('fails "no manifest registered for entry X" with no match and no provider, without a retry', async () => {
    const { handler, plugin } = handlerOn(new Map(), { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 2 }) });
    const querySpy = vi.spyOn(plugin, 'query');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const started = Date.now();

    await expect(handler.load(entry, 'ext-none')).rejects.toThrow(
      `no manifest registered for entry ${ENTRY_ID}`
    );

    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(500);
    fetchSpy.mockRestore();
  });

  it('fails the same way when no type system was ever attached', async () => {
    const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    await expect(handler.load(entry, 'ext-no-plugin')).rejects.toThrow(/no manifest registered/);
  });

  it('refuses a second, different type system and takes the same one again as a no-op', () => {
    const { handler, plugin } = handlerOn(new Map());
    expect(() => handler.attachTypeSystem(createFakeTypeSystem(new Map()))).toThrow(
      /already bound to a type system/
    );
    expect(() => handler.attachTypeSystem(plugin)).not.toThrow();
  });

  describe('provideManifest', () => {
    /** A plugin whose `register` records into `registered`, as the real one does. */
    function registeringHandler(
      provide: (entryId: string) => Promise<MfManifest>,
      registered: Map<string, unknown> = new Map()
    ) {
      const plugin = createFakeTypeSystem(registered);
      plugin.register = (m: unknown): void => {
        registered.set((m as MfManifest).id, m);
      };
      const registerSpy = vi.spyOn(plugin, 'register');
      const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }), provideManifest: provide });
      handler.attachTypeSystem(plugin);
      return { handler, registerSpy, registered };
    }

    it('registers the provided manifest and loads with it when none is registered', async () => {
      const provide = vi.fn().mockResolvedValue(serving(`${MANIFEST_TYPE_ID}provided`));
      const { handler, registerSpy } = registeringHandler(provide);
      const fetchSpy = stubNetworkFailure();

      await expect(handler.load(entry, 'ext-provide')).rejects.toThrow(MfeLoadError);

      expect(provide).toHaveBeenCalledWith(ENTRY_ID);
      expect(registerSpy).toHaveBeenCalledWith(expect.objectContaining({ id: `${MANIFEST_TYPE_ID}provided` }), { replace: false });
      expect(fetchedUrls(fetchSpy)).toContain(`${PUBLIC_PATH}assets/lifecycle.js`);
      fetchSpy.mockRestore();
    });

    it('does not call the provider when a registered manifest serves the entry', async () => {
      const provide = vi.fn();
      const { handler } = registeringHandler(provide, new Map([['m1', serving('m1')]]));
      const fetchSpy = stubNetworkFailure();

      await expect(handler.load(entry, 'ext-registered')).rejects.toThrow(MfeLoadError);

      expect(provide).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it('reaches the entry fetch in few microtask turns after the provider is called, however much other work shares the queue', async () => {
      // Other loads run their steps on the same microtask queue, so every hop
      // between the provider's answer and the entry's request waits behind
      // their work. A ticker that requeues itself on every turn stands for
      // that work and counts the turns.
      // The ticker stops at a cap: a timer queued before the entry fetch only
      // runs once the microtask queue drains, so without the cap the ticker
      // would starve it and the test would hang instead of failing on the count.
      const TICKER_CAP = TURN_BUDGET * 50;
      let turns = 0;
      let counting = true;
      const tick = (): void => {
        if (!counting || turns >= TICKER_CAP) return;
        turns += 1;
        queueMicrotask(tick);
      };
      let turnsAtProvider = -1;
      let turnsAtFetch = -1;
      const provide = vi.fn(async (): Promise<MfManifest> => {
        turnsAtProvider = turns;
        // A host that answers from a promise it already holds.
        await Promise.resolve();
        return serving(`${MANIFEST_TYPE_ID}provided`);
      });
      const { handler } = registeringHandler(provide);
      vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
        counting = false;
        turnsAtFetch = turns;
        return Promise.reject(new TypeError('network error for test'));
      });

      queueMicrotask(tick);
      try {
        await expect(handler.load(entry, 'ext-turns')).rejects.toThrow(MfeLoadError);
      } finally {
        // A load that fails before its fetch must not leave the ticker running.
        counting = false;
      }

      expect(turnsAtFetch).not.toBe(-1);
      expect(turnsAtProvider).toBeGreaterThanOrEqual(0);
      expect(turnsAtFetch).toBeGreaterThan(turnsAtProvider);
      expect(turnsAtFetch - turnsAtProvider).toBeLessThanOrEqual(TURN_BUDGET);
    });

    it('calls the provider once for concurrent loads of one entry', async () => {
      let release: (m: MfManifest) => void = () => {};
      const provide = vi.fn(
        () => new Promise<MfManifest>((resolve) => { release = resolve; })
      );
      const { handler, registerSpy } = registeringHandler(provide);
      const fetchSpy = stubNetworkFailure();

      const loads = [handler.load(entry, 'ext-a'), handler.load(entry, 'ext-b')].map((p) =>
        p.then(() => null, (e: unknown) => e)
      );
      await Promise.resolve();
      release(serving(`${MANIFEST_TYPE_ID}provided`));
      const errors = await Promise.all(loads);

      expect(provide).toHaveBeenCalledTimes(1);
      expect(registerSpy).toHaveBeenCalledTimes(1);
      expect(errors.every((e) => e instanceof MfeLoadError)).toBe(true);
      fetchSpy.mockRestore();
    });

    it('fails when the provided manifest does not serve the entry', async () => {
      const wrong = manifestOf(`${MANIFEST_TYPE_ID}wrong`, { './x': { entries: ['mock.mfe.entry.v1~other'], module: 'x.js' } });
      const { handler, registerSpy, registered } = registeringHandler(vi.fn().mockResolvedValue(wrong));
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await expect(handler.load(entry, 'ext-wrong')).rejects.toThrow(/does not serve the entry/);
      expect(registerSpy).not.toHaveBeenCalled();
      expect(registered.has(`${MANIFEST_TYPE_ID}wrong`)).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it('fails a provided manifest naming the entry under two records without registering it, and calls the provider again later', async () => {
      const twice = manifestOf(`${MANIFEST_TYPE_ID}twice`, {
        './a': { entries: [ENTRY_ID], module: 'assets/a.js' },
        './b': { entries: [ENTRY_ID], module: 'assets/b.js' },
      });
      const provide = vi.fn().mockResolvedValue(twice);
      const { handler, registerSpy, registered } = registeringHandler(provide);
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await expect(handler.load(entry, 'ext-twice-1')).rejects.toThrow(/under 2 exposes records/);
      expect(registerSpy).not.toHaveBeenCalled();
      expect(registered.has(`${MANIFEST_TYPE_ID}twice`)).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();

      await expect(handler.load(entry, 'ext-twice-2')).rejects.toThrow(/under 2 exposes records/);
      expect(provide).toHaveBeenCalledTimes(2);
      fetchSpy.mockRestore();
    });

    it('a provided manifest that serves another entry does not make that entry ambiguous', async () => {
      const otherEntryId = `${ENTRY_BASE_ID}test.entry.other.v1`;
      const otherEntry: MfeEntryMF = { ...entry, id: otherEntryId };
      // N serves entry Y; the provider for entry X returns M, which serves only Y.
      const n = serving('n');
      const m = serving(`${MANIFEST_TYPE_ID}m`, RIVAL_PUBLIC_PATH);
      const provide = vi.fn(async (entryId: string) => (entryId === otherEntryId ? m : n));
      const { handler, registerSpy, registered } = registeringHandler(provide, new Map([['n', n]]));
      const fetchSpy = stubNetworkFailure();

      await expect(handler.load(otherEntry, 'ext-x')).rejects.toThrow(/does not serve the entry/);
      expect(registerSpy).not.toHaveBeenCalled();
      expect(registered.has(`${MANIFEST_TYPE_ID}m`)).toBe(false);

      fetchSpy.mockClear();
      const error = await handler.load(entry, 'ext-y').then(() => null, (e: unknown) => e);

      expect(error).toBeInstanceOf(MfeLoadError);
      expect((error as MfeLoadError).message).not.toMatch(/ambiguous/);
      expect(fetchedUrls(fetchSpy)).toContain(`${PUBLIC_PATH}assets/lifecycle.js`);
      expect(fetchedUrls(fetchSpy).some((url) => url.startsWith(RIVAL_PUBLIC_PATH))).toBe(false);
      fetchSpy.mockRestore();
    });

    it.each([
      ['another manifest type', 'mock.mfe.other_manifest.v1~acme.provided.v1'],
      ['the manifest type itself, shifted by one character', 'mock.mfe.mf_manifest.v1provided'],
      ['no id', undefined],
    ])('fails a provided manifest with %s without registering it, and calls the provider again later', async (_case, id) => {
      const foreign = { ...serving('placeholder'), id } as unknown as MfManifest;
      const provide = vi.fn().mockResolvedValue(foreign);
      const { handler, registerSpy, registered } = registeringHandler(provide);
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await expect(handler.load(entry, `ext-foreign-1-${String(id)}`)).rejects.toThrow(
        `which is not a manifest of type ${MANIFEST_TYPE_ID}`
      );
      expect(registerSpy).not.toHaveBeenCalled();
      expect(registered.size).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();

      await expect(handler.load(entry, `ext-foreign-2-${String(id)}`)).rejects.toThrow(MfeLoadError);
      expect(provide).toHaveBeenCalledTimes(2);
      fetchSpy.mockRestore();
    });

    it('fails when the provider rejects, and calls it again on a later load', async () => {
      const provide = vi.fn().mockRejectedValue(new Error('backend down'));
      const { handler } = registeringHandler(provide);

      await expect(handler.load(entry, 'ext-1')).rejects.toThrow(/backend down/);
      await expect(handler.load(entry, 'ext-2')).rejects.toThrow(/backend down/);
      expect(provide).toHaveBeenCalledTimes(2);
    });

    it('calls a provider that throws synchronously again on a later load', async () => {
      const provide = vi.fn((): Promise<MfManifest> => {
        throw new Error('sync boom');
      });
      const { handler } = registeringHandler(provide);

      await expect(handler.load(entry, 'ext-s1')).rejects.toThrow(/sync boom/);
      await expect(handler.load(entry, 'ext-s2')).rejects.toThrow(/sync boom/);
      expect(provide).toHaveBeenCalledTimes(2);
    });

    it('drops a provider call that outlives the timeout, never registers its late result, and calls again later', async () => {
      const pending: Array<(m: MfManifest) => void> = [];
      const provide = vi.fn(
        () => new Promise<MfManifest>((resolve) => { pending.push(resolve); })
      );
      const plugin = createFakeTypeSystem(new Map());
      const registerSpy = vi.spyOn(plugin, 'register').mockImplementation(() => undefined);
      const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, {
        errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }),
        timeout: 20,
        provideManifest: provide,
      });
      handler.attachTypeSystem(plugin);

      await expect(handler.load(entry, 'ext-hang-1')).rejects.toThrow(MfeLoadError);
      await new Promise((resolve) => setTimeout(resolve, 60));
      pending[0](serving(`${MANIFEST_TYPE_ID}late`));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(registerSpy).not.toHaveBeenCalled();

      await expect(handler.load(entry, 'ext-hang-2')).rejects.toThrow(MfeLoadError);
      expect(provide).toHaveBeenCalledTimes(2);
    });

    it('registers the provided manifest without replacing a registered one', async () => {
      const manifest = serving(`${MANIFEST_TYPE_ID}fresh`);
      const { handler, registerSpy } = registeringHandler(vi.fn().mockResolvedValue(manifest));

      await handler.load(entry, 'ext-fresh').catch(() => undefined);

      expect(registerSpy).toHaveBeenCalledWith(manifest, { replace: false });
    });

    it('fails when registration of the provided manifest throws', async () => {
      const { handler, registerSpy } = registeringHandler(vi.fn().mockResolvedValue(serving(`${MANIFEST_TYPE_ID}dup`)));
      registerSpy.mockImplementation(() => {
        throw new Error('already registered');
      });

      await expect(handler.load(entry, 'ext-dup')).rejects.toThrow(/already registered/);
    });
  });

  describe('exposes record', () => {
    it('fails as manifest data when one entry sits under two exposes of one manifest', async () => {
      const dup = manifestOf('dup', {
        './a': { entries: [ENTRY_ID], module: 'a.js' },
        './b': { entries: [ENTRY_ID], module: 'b.js' },
      });
      const { handler } = handlerOn(new Map([['dup', dup]]), { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 2 }) });
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const started = Date.now();

      await expect(handler.load(entry, 'ext-two-exposes')).rejects.toThrow(/under 2 exposes records/);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(Date.now() - started).toBeLessThan(500);
      fetchSpy.mockRestore();
    });

    it('injects at mount the stylesheets exposes[K].css names, and none when css is absent', async () => {
      const withCss = serving('m1', PUBLIC_PATH, ['assets/a.css', 'assets/b.css']);
      const withoutCss = serving('m1');
      let n = 0;
      for (const [manifest, expected] of [
        [withCss, [`${PUBLIC_PATH}assets/a.css`, `${PUBLIC_PATH}assets/b.css`]],
        [withoutCss, []],
      ] as const) {
        const { handler } = handlerOn(new Map([['m1', manifest]]));
        vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
          Promise.resolve(jsResponse('export default {};'))
        );
        stubSuccessfulImport(blobModuleStub);
        n += 1;
        const lifecycle = await handler.load(entry, `ext-css-${String(n)}`);
        const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
        await lifecycle.mount(shadowRoot, {} as ChildMfeBridge);

        expect(Array.from(shadowRoot.querySelectorAll('link'), (link) => link.href)).toEqual(
          expected
        );
        vi.restoreAllMocks();
      }
    });
  });
});
