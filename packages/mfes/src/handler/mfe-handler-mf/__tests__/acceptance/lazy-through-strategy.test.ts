/**
 * Acceptance: a lazy import resolution runs as one operation through the
 * errors handling strategy, on the shared-unit caller path and on the
 * own-chunk path (`cpt-frontx-algo-mfe-loading-lazy-import-abi`,
 * `inst-lai-through-execute`, `inst-lai-safe-rerun`, `inst-lai-reject-overlap`).
 *
 * The default strategy repeats a transient failure and fails a permanent one
 * at once; a strategy that never repeats leaves exactly one own request per
 * file; a call of the operation made while a previous call is still running
 * is rejected; a lazy import adds no timeout of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubbedDynamicModuleOps } from '../helpers/blob-module-stub';

const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('../../mf-dynamic-module-ops', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../mf-dynamic-module-ops')>();
  return {
    ...actual,
    DynamicModuleOps: stubbedDynamicModuleOps(
      actual.DynamicModuleOps,
      blobModuleStub,
    ),
  };
});

import { newHandler } from '../helpers/registered-manifest';
import { LazyLoaderRegistry } from '../../../../lazy-loader/LazyLoaderRegistry';
import { HttpStatusLoadError, MfeLoadError, NetworkLoadError } from '../../../../errors';
import { ErrorsHandlingStrategy } from '../../../errors-handling/ErrorsHandlingStrategy';
import { TransientRetryErrorsHandlingStrategy } from '../../../errors-handling/TransientRetryErrorsHandlingStrategy';
import type { SharedDepUnit } from '../../../../unit-format/fetch-list';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  listOf,
  PUBLIC_PATH,
  unitOf,
} from '../helpers/manifest-builder';
import { jsResponse } from '../helpers/fetch-router';
import { stubSuccessfulImport } from '../helpers/blob-module-stub';
import { resetRealmSharedDepTextCache } from '../helpers/realm-cache';

beforeEach(() => {
  resetRealmSharedDepTextCache();
  stubSuccessfulImport(blobModuleStub);
});
afterEach(() => {
  resetRealmSharedDepTextCache();
  blobModuleStub.current = undefined;
  vi.restoreAllMocks();
});

const url = (relative: string): string => `${PUBLIC_PATH}${relative}`;
const ENTRY_URL = url('assets/lifecycle.js');
const KIT_TEXT = 'export const k = 1;\n';
const KIT: SharedDepUnit = unitOf('shared/kit/index.def.js', KIT_TEXT, ['kit']);
const REACT_TEXT = 'export const r = 1;\n';
const REACT: SharedDepUnit = unitOf('shared/react/index.abc.js', REACT_TEXT, ['react']);
const ENTRY_TEXT =
  'import { r } from "react";\n' +
  "export const l = () => __frontx_lazy('./x.js');\n" +
  'export default { mount() { return r; }, unmount() {} };\n';

type Outcome = 'ok' | 'network' | '404' | '503';
type Resolver = (argument: string) => Promise<string>;

/** A fetch answering each URL from a script of outcomes, the last one repeating. */
function scriptedFetch(script: Record<string, Outcome[]>): { count(u: string): number } {
  const issued: string[] = [];
  const bodies: Record<string, string> = {
    [ENTRY_URL]: ENTRY_TEXT,
    [url(REACT.location)]: REACT_TEXT,
    [url(KIT.location)]: KIT_TEXT,
    [url('assets/x.js')]: 'export const x = 1;\n',
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(((input: string | URL | Request) => {
    const target = String(input);
    issued.push(target);
    const steps = script[target] ?? ['ok'];
    const step = steps[Math.min(issued.filter((u) => u === target).length - 1, steps.length - 1)]!;
    if (step === 'network') return Promise.reject(new TypeError('connection refused'));
    if (step === '404') return Promise.resolve(jsResponse('missing', false));
    if (step === '503') {
      return Promise.resolve(new Response('busy', { status: 503, headers: { 'content-type': 'application/javascript' } }));
    }
    return Promise.resolve(jsResponse(bodies[target] ?? 'export {};\n'));
  }) as typeof fetch);
  return { count: (u) => issued.filter((i) => i === u).length };
}

let loads = 0;

/** Load an MFE with one own lazy target `x.js` and one shared lazy target `kit`; return its resolvers. */
async function load(
  strategy: ErrorsHandlingStrategy,
): Promise<{ shared: Resolver; own: Resolver }> {
  const register = vi.spyOn(LazyLoaderRegistry.prototype, 'register');
  const manifest = buildManifest({
    units: [REACT, KIT],
    lists: {
      './lifecycle': listOf([REACT], {
        lazy: { kit: listOf([KIT]), 'assets/x.js': listOf([]) },
      }),
    },
  });
  await newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy }).load(
    buildEntry(manifest),
    `ext-lazy-strategy-${String(++loads)}`,
  );
  const resolvers = register.mock.calls.map((call) => call[0]);
  return { shared: (a) => resolvers[0]!(a), own: (a) => resolvers.at(-1)!(a) };
}

const SHARED_ARGUMENT = 'rel:shared/react/index.abc.js\nkit';
const OWN_ARGUMENT = './x.js';
const outcomeOf = (p: Promise<string>): Promise<unknown> =>
  p.then((b) => b, (e: unknown) => e);

/** A strategy that never repeats and counts its calls. */
class NeverRetryStrategy extends ErrorsHandlingStrategy {
  calls = 0;
  execute<T>(operation: () => Promise<T>): Promise<T> {
    this.calls += 1;
    return operation();
  }
  executeOptional(operation: () => Promise<void>): Promise<void> {
    return operation().catch(() => undefined);
  }
}

const paths = [
  ['shared-unit caller path', SHARED_ARGUMENT, url(KIT.location)],
  ['own-chunk path', OWN_ARGUMENT, url('assets/x.js')],
] as const;

describe.each(paths)('lazy import on the %s', (_name, argument, file) => {
  const resolverOf = (r: { shared: Resolver; own: Resolver }): Resolver =>
    argument === SHARED_ARGUMENT ? r.shared : r.own;

  it('repeats a transient failure through the default strategy and then resolves', async () => {
    const net = scriptedFetch({ [file]: ['network', '503', 'ok'] });
    const strategy = new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 });
    const resolve = resolverOf(await load(strategy));
    expect(await resolve(argument)).toMatch(/^blob:/);
    expect(net.count(file)).toBe(3);
  });

  it('fails a permanent failure at once through the default strategy', async () => {
    const net = scriptedFetch({ [file]: ['404'] });
    const strategy = new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 });
    const resolve = resolverOf(await load(strategy));
    const error = await outcomeOf(resolve(argument));
    expect(error).toBeInstanceOf(HttpStatusLoadError);
    expect(net.count(file)).toBe(1);
  });

  it('gives up after the repeats of the default strategy are exhausted', async () => {
    const net = scriptedFetch({ [file]: ['network'] });
    const strategy = new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 });
    const resolve = resolverOf(await load(strategy));
    expect(await outcomeOf(resolve(argument))).toBeInstanceOf(NetworkLoadError);
    expect(net.count(file)).toBe(3);
  });

  it('makes exactly one own request for the file when the strategy never repeats, and runs the resolution as one operation', async () => {
    const net = scriptedFetch({ [file]: ['network', 'ok'] });
    const strategy = new NeverRetryStrategy();
    const resolve = resolverOf(await load(strategy));
    const callsAfterLoad = strategy.calls;
    expect(await outcomeOf(resolve(argument))).toBeInstanceOf(NetworkLoadError);
    expect(net.count(file)).toBe(1);
    expect(strategy.calls).toBe(callsAfterLoad + 1);
  });

  it('starts clean on a repeated call after a failure: it issues its own request and resolves', async () => {
    const net = scriptedFetch({ [file]: ['network', 'ok'] });
    const resolve = resolverOf(await load(new NeverRetryStrategy()));
    expect(await outcomeOf(resolve(argument))).toBeInstanceOf(NetworkLoadError);
    expect(await resolve(argument)).toMatch(/^blob:/);
    expect(net.count(file)).toBe(2);
  });

  it('rejects a call of the operation made while a previous call is still running', async () => {
    scriptedFetch({});
    let overlap: unknown;
    let armed = false;
    class OverlappingStrategy extends NeverRetryStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        if (!armed) return super.execute(operation);
        const first = operation();
        overlap = await operation().then(
          () => undefined,
          (error: unknown) => error,
        );
        return first;
      }
    }
    const resolve = resolverOf(await load(new OverlappingStrategy()));
    armed = true;
    expect(await resolve(argument)).toMatch(/^blob:/);
    expect(overlap).toBeInstanceOf(MfeLoadError);
    expect((overlap as MfeLoadError).message).toContain('still running');
  });

  it('adds no timeout of its own: a pending request stays pending past the load timeout', async () => {
    vi.useFakeTimers();
    try {
      const strategy = new TransientRetryErrorsHandlingStrategy({ retries: 0 });
      scriptedFetch({});
      const resolvers = await load(strategy);
      vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
      let settled = false;
      void outcomeOf(resolverOf(resolvers)(argument)).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(settled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
