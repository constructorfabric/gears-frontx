/**
 * Acceptance: a lazy import made while its load attempt is still running
 * (by the entry module's evaluation) is part of that attempt
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-through-execute`).
 * It runs directly inside the attempt, its failure fails the attempt with
 * the typed error, and the strategy repeats the attempt as a whole, so the
 * repeats do not multiply.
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
import { NetworkLoadError } from '../../../../errors';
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

/**
 * Load an MFE whose entry module evaluation lazily imports the own chunk
 * `x.js`; return the load outcome.
 */
async function loadWithNestedLazy(strategy: ErrorsHandlingStrategy): Promise<unknown> {
  const register = vi.spyOn(LazyLoaderRegistry.prototype, 'register');
  // The evaluation of the entry module makes the lazy import.
  blobModuleStub.current = {
    then(resolve: (value: unknown) => void, reject: (reason: unknown) => void): void {
      const resolver = register.mock.calls.at(-1)![0] as Resolver;
      resolver('./x.js').then(
        () => resolve({ default: { mount: (): void => {}, unmount: (): void => {} } }),
        reject,
      );
    },
  };
  const manifest = buildManifest({
    units: [REACT, KIT],
    lists: {
      './lifecycle': listOf([REACT], {
        lazy: { kit: listOf([KIT]), 'assets/x.js': listOf([]) },
      }),
    },
  });
  return newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy })
    .load(buildEntry(manifest), `ext-lazy-nested-${String(++loads)}`)
    .then(() => undefined, (e: unknown) => e);
}

/** A strategy that never repeats. */
class NeverRetryStrategy extends ErrorsHandlingStrategy {
  execute<T>(operation: () => Promise<T>): Promise<T> {
    return operation();
  }
  executeOptional(operation: () => Promise<void>): Promise<void> {
    return operation().catch(() => undefined);
  }
}

describe('a lazy import made while its load attempt is running', () => {
  const file = url('assets/x.js');

  it('is retried only as part of the attempt: 3 requests under the default strategy, not 9', async () => {
    const net = scriptedFetch({ [file]: ['network'] });
    const strategy = new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 });
    const error = await loadWithNestedLazy(strategy);
    expect(error).toBeInstanceOf(NetworkLoadError);
    expect(net.count(file)).toBe(3);
  });

  it('makes exactly one request when the strategy never repeats', async () => {
    const net = scriptedFetch({ [file]: ['network'] });
    const error = await loadWithNestedLazy(new NeverRetryStrategy());
    expect(error).toBeInstanceOf(NetworkLoadError);
    expect(net.count(file)).toBe(1);
  });
});
