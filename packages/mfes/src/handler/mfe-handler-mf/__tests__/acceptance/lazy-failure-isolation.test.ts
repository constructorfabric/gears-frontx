/**
 * Acceptance: a failed lazy import fails only itself
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-lazy-roots`;
 * `cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-own-chunk-omitted`).
 *
 * An own chunk named by a list the load delivered stays a named one for the
 * rest of the load, whatever a failed build did with its text: an
 * independent lazy import whose list names the same own chunks loads, and a
 * later call of the failed import reports that import's own failure again,
 * never an own chunk its list omits.
 */
import { TransientRetryErrorsHandlingStrategy } from '../../../errors-handling/TransientRetryErrorsHandlingStrategy';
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
import { MfeLoadError } from '../../../../errors';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  listOf,
  type NestedList,
  PUBLIC_PATH,
} from '../helpers/manifest-builder';
import { stubSuccessfulImport } from '../helpers/blob-module-stub';
import { resetRealmSharedDepTextCache } from '../helpers/realm-cache';
import {
  controlledFetch,
  issuedAll,
  settleTurn,
  until,
  type ControlledFetch,
} from '../helpers/controlled-fetch';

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
const ENTRY = 'export default { mount() {}, unmount() {} };\n';

type Resolver = (argument: string) => Promise<string>;

let loads = 0;

/** Load an MFE whose exposed module's list holds `lazy`; answers its round and returns the own resolver. */
async function load(net: ControlledFetch, lazy: Record<string, NestedList>): Promise<Resolver> {
  const register = vi.spyOn(LazyLoaderRegistry.prototype, 'register');
  const manifest = buildManifest({ lists: { './lifecycle': listOf([], { lazy }) } });
  const loading = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) }).load(
    buildEntry(manifest),
    `ext-lazy-failure-isolation-${String(++loads)}`,
  );
  await issuedAll(net, [url('assets/lifecycle.js')]);
  net.ok(url('assets/lifecycle.js'), `export const go = () => __frontx_lazy('./x.js');\n${ENTRY}`);
  await loading;
  const resolvers = register.mock.calls.map((call) => call[0]);
  expect(resolvers).toHaveLength(1);
  return resolvers[0]!;
}

const outcomeOf = (resolving: Promise<string>): Promise<unknown> =>
  resolving.then(
    (blob) => blob,
    (error: unknown) => error,
  );

describe('acceptance: a failed lazy import leaves the load\'s other lazy imports working', () => {
  it('loads an independent lazy import, answered last, whose list names own chunks a failed one also named', async () => {
    const net = controlledFetch();
    const resolve = await load(net, {
      'assets/x1.js': listOf([], { ownChunks: ['assets/z.js', 'assets/w.js', 'assets/q.js'] }),
      'assets/x2.js': listOf([], { ownChunks: ['assets/z.js', 'assets/q.js'] }),
    });
    const first = outcomeOf(resolve('./x1.js'));
    const second = outcomeOf(resolve('./x2.js'));
    await issuedAll(net, ['x1', 'x2', 'z', 'w', 'q'].map((name) => url(`assets/${name}.js`)));
    net.ok(url('assets/x1.js'), "import './z.js'; import './w.js'; export const x = 1;");
    net.ok(url('assets/w.js'), "import './x1.js'; export const w = 1;");
    net.ok(url('assets/z.js'), "import './q.js'; export const z = 1;");
    net.ok(url('assets/q.js'), 'export const q = 1;');

    const failed = await first;
    expect(failed).toBeInstanceOf(MfeLoadError);
    expect((failed as Error).message).toContain('dependency cycle');

    net.ok(url('assets/x2.js'), "import './z.js'; export const x2 = 1;");
    expect(await second).toMatch(/^blob:/);
    // Every own chunk was requested once.
    for (const name of ['x1', 'x2', 'z', 'w', 'q']) expect(net.count(url(`assets/${name}.js`))).toBe(1);
  });

  it('reports the cycle on every later call of a lazy import whose own chunks form one, never an omitted own chunk', async () => {
    const net = controlledFetch();
    const resolve = await load(net, { 'assets/x.js': listOf([], { ownChunks: ['assets/z.js'] }) });
    const first = outcomeOf(resolve('./x.js'));
    await issuedAll(net, [url('assets/x.js'), url('assets/z.js')]);
    net.ok(url('assets/x.js'), "import './z.js'; export const x = 1;");
    net.ok(url('assets/z.js'), "import './x.js'; export const z = 1;");

    for (const outcome of [await first, await outcomeOf(resolve('./x.js')), await outcomeOf(resolve('./x.js'))]) {
      expect(outcome).toBeInstanceOf(MfeLoadError);
      const message = (outcome as Error).message;
      expect(message).toContain('dependency cycle');
      expect(message).not.toContain('omits own chunk');
    }
    // The texts come from the handler source-text cache: nothing is requested again.
    expect(net.count(url('assets/x.js'))).toBe(1);
    expect(net.count(url('assets/z.js'))).toBe(1);
  });

  it('loads a later call of a lazy import whose own-chunk request failed, once the request succeeds', async () => {
    const net = controlledFetch();
    const resolve = await load(net, { 'assets/x.js': listOf([], { ownChunks: ['assets/z.js'] }) });
    const first = outcomeOf(resolve('./x.js'));
    await issuedAll(net, [url('assets/x.js'), url('assets/z.js')]);
    net.ok(url('assets/x.js'), "import './z.js'; export const x = 1;");
    net.fail(url('assets/z.js'));
    expect(await first).toBeInstanceOf(MfeLoadError);

    const retry = outcomeOf(resolve('./x.js'));
    await settleTurn();
    await issuedAll(net, [url('assets/z.js')]);
    expect(net.count(url('assets/z.js'))).toBe(2);
    net.ok(url('assets/z.js'), 'export const z = 1;');
    expect(await retry).toMatch(/^blob:/);
  });
});

describe('acceptance: an own chunk is a named one only once a list naming it was delivered', () => {
  // L1 (`assets/a.js`) names own chunk X (`assets/o.js`); L2 (`assets/b.js`)
  // does not, yet its chunk statically imports X.
  const lists = {
    'assets/a.js': listOf([], { ownChunks: ['assets/o.js'] }),
    'assets/b.js': listOf([], { ownChunks: [] }),
  };

  it.each([
    ['reaches X, so X is minted', "import './o.js'; export const a = 1;"],
    ['names X without reaching it, so X is delivered but not minted', 'export const a = 1;'],
  ])(
    'loads L2 without requesting X again after L1, whose list names X, loaded — L1 %s',
    async (_case, aBody) => {
      const net = controlledFetch();
      const resolve = await load(net, lists);
      const first = outcomeOf(resolve('./a.js'));
      await issuedAll(net, [url('assets/a.js'), url('assets/o.js')]);
      net.ok(url('assets/a.js'), aBody);
      net.ok(url('assets/o.js'), 'export const o = 1;');
      expect(await first).toMatch(/^blob:/);

      const second = outcomeOf(resolve('./b.js'));
      await issuedAll(net, [url('assets/b.js')]);
      net.ok(url('assets/b.js'), "import './o.js'; export const b = 1;");
      expect(await second).toMatch(/^blob:/);
      expect(net.count(url('assets/o.js'))).toBe(1);
    },
  );

  it('fails L2, whose list does not name X, as omitting X when the round of L1, which names X, failed', async () => {
    const net = controlledFetch();
    const resolve = await load(net, lists);
    const first = outcomeOf(resolve('./a.js'));
    await issuedAll(net, [url('assets/a.js'), url('assets/o.js')]);
    net.ok(url('assets/a.js'), "import './o.js'; export const a = 1;");
    net.fail(url('assets/o.js'));
    expect(await first).toBeInstanceOf(MfeLoadError);

    let settled: { outcome: unknown } | undefined;
    void outcomeOf(resolve('./b.js')).then((outcome) => {
      settled = { outcome };
    });
    await issuedAll(net, [url('assets/b.js')]);
    net.ok(url('assets/b.js'), "import './o.js'; export const b = 1;");
    await until(
      () => settled !== undefined || net.count(url('assets/o.js')) > 1,
      'L2 to settle or to request X again',
    );
    // A failed round delivers no list: X is not named, so no request for it is issued.
    expect(net.count(url('assets/o.js'))).toBe(1);
    expect(settled?.outcome).toBeInstanceOf(MfeLoadError);
    const message = (settled?.outcome as Error).message;
    expect(message).toContain("list 'assets/b.js'");
    expect(message).toContain('omits own chunk assets/o.js');
  });
});
