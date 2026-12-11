/**
 * Acceptance: a lazy call finds its target's fetch list under the key the
 * call computes, matched by exact string equality and never normalized, and
 * a shared unit's location argument is held to the shared-unit location rules
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-resolve-relative-path`,
 * `inst-lai-find-target-list`, `inst-lai-no-list-fail`).
 *
 * The key is the bare specifier for a bare argument; otherwise the target's
 * serialized URL relative to its kind's base directory URL — the asset base
 * for an own chunk, the shared base (or the asset base when it is absent) for
 * a shared unit — when it lies under it, and its absolute `href` elsewhere.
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
import type { MfManifest } from '../../../../manifest/mf-manifest';
import type { SharedDepUnit } from '../../../../unit-format/fetch-list';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  ENTRY_ID,
  listOf,
  type NestedList,
  PUBLIC_PATH,
  unitOf,
} from '../helpers/manifest-builder';
import { stubSuccessfulImport } from '../helpers/blob-module-stub';
import { resetRealmSharedDepTextCache } from '../helpers/realm-cache';
import { captureMintedSources, type MintedSources } from '../helpers/minted-sources';
import {
  controlledFetch,
  issuedAll,
  settleTurn,
  type ControlledFetch,
} from '../helpers/controlled-fetch';

let minted: MintedSources;
beforeEach(() => {
  resetRealmSharedDepTextCache();
  stubSuccessfulImport(blobModuleStub);
  minted = captureMintedSources();
});
afterEach(() => {
  minted.restore();
  resetRealmSharedDepTextCache();
  blobModuleStub.current = undefined;
  vi.restoreAllMocks();
});

const url = (relative: string): string => `${PUBLIC_PATH}${relative}`;
const SHARED = url('shared/');
const shared = (relative: string): string => `${SHARED}${relative}`;

/** A shared unit at `lib/a.js` whose source makes a lazy call, so the load registers a unit resolver. */
const CALLER_TEXT = "export const a = 1;\nexport const go = () => import('./b.js');\n";
const CALLER = unitOf('lib/a.js', CALLER_TEXT, ['lib-a']);
const CALLER_ARG = (path: string, caller = CALLER.location): string => `rel:${caller}\n${path}`;

const entrySource = (...targets: string[]): string =>
  targets.map((t, i) => `export const l${String(i)} = () => __frontx_lazy('${t}');\n`).join('') +
  'export default { mount() {}, unmount() {} };\n';

let loads = 0;

type Resolver = (argument: string) => Promise<string>;

interface Loaded {
  readonly unitResolver: Resolver;
  readonly ownResolver: Resolver;
}

/**
 * Load an MFE whose exposed module's list holds the calling unit plus
 * `list`'s lazy and pattern lists; `metaData` defaults to a shared base of
 * `./shared/` under `publicPath`. Answers the one round of the load.
 */
async function load(
  net: ControlledFetch,
  list: Partial<NestedList>,
  options: {
    units?: SharedDepUnit[];
    /** Table units the exposed module's list also names, each answered with its text in the load's round. */
    round?: ReadonlyArray<readonly [SharedDepUnit, string]>;
    metaData?: Partial<MfManifest['metaData']>;
    entry?: string;
    module?: string;
    edit?: (manifest: MfManifest) => void;
  } = {},
): Promise<Loaded> {
  const register = vi.spyOn(LazyLoaderRegistry.prototype, 'register');
  const metaData = options.metaData ?? { sharedBase: './shared/' };
  const round = options.round ?? [];
  const roundUnits = round.map(([unit]) => unit);
  const manifest = buildManifest({
    metaData,
    units: [CALLER, ...roundUnits, ...(options.units ?? [])],
    lists: { './lifecycle': listOf([CALLER, ...roundUnits], list) },
  });
  options.edit?.(manifest);
  const module = options.module ?? 'assets/lifecycle.js';
  const loading = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) }).load(
    buildEntry(manifest, './lifecycle', { module }),
    `ext-lazy-list-keys-${String(++loads)}`,
  );
  const sharedBase = new URL(metaData.sharedBase ?? '', metaData.publicPath ?? PUBLIC_PATH).href;
  const callerUrl = new URL(CALLER.location, sharedBase).href;
  const entryUrl = new URL(module, metaData.publicPath ?? PUBLIC_PATH).href;
  const roundUrls = roundUnits.map((unit) => new URL(unit.location, sharedBase).href);
  await issuedAll(net, [entryUrl, callerUrl, ...roundUrls]);
  net.ok(callerUrl, CALLER_TEXT);
  round.forEach(([, text], i) => net.ok(roundUrls[i]!, text));
  net.ok(entryUrl, options.entry ?? entrySource('./x.js'));
  await loading;
  const resolvers = register.mock.calls.map((call) => call[0]);
  expect(resolvers).toHaveLength(2);
  return { unitResolver: resolvers[0]!, ownResolver: resolvers.at(-1)! };
}

const failureOf = (resolving: Promise<string>): Promise<unknown> =>
  resolving.then(
    () => undefined,
    (e: unknown) => e,
  );

/**
 * Resolve `argument` through `resolver`, answering every request of the
 * target's round with `answers`; the round must be exactly those URLs.
 */
async function resolvesIn(
  net: ControlledFetch,
  resolver: Resolver,
  argument: string,
  answers: Array<[string, string]>,
): Promise<void> {
  const before = net.issued.length;
  const resolving = resolver(argument);
  await issuedAll(net, answers.map(([u]) => u));
  await settleTurn();
  expect([...net.issued.slice(before)].sort()).toEqual(answers.map(([u]) => u).sort());
  for (const [u, text] of answers) net.ok(u, text);
  expect(await resolving).toMatch(/^blob:/);
}

/** `argument` fails with the no-list error naming `target` and the entry, requesting and minting nothing. */
async function findsNoList(
  net: ControlledFetch,
  resolver: Resolver,
  argument: string,
  target: string,
): Promise<void> {
  const issuedBefore = net.issued.length;
  const mintedBefore = (await minted.sources()).length;
  const error = await failureOf(resolver(argument));
  expect(error).toBeInstanceOf(MfeLoadError);
  const message = (error as Error).message;
  expect(message).toContain(`'${target}'`);
  expect(message).toContain('matches no lazy-target or pattern fetch list');
  expect(message).toContain(ENTRY_ID);
  expect(net.issued).toHaveLength(issuedBefore);
  expect((await minted.sources()).length).toBe(mintedBefore);
}

/** A shared unit's `argument` is refused, naming it, the calling unit and the entry, before any request. */
async function refused(
  net: ControlledFetch,
  resolver: Resolver,
  path: string,
  caller = CALLER.location,
): Promise<void> {
  const issuedBefore = net.issued.length;
  const mintedBefore = (await minted.sources()).length;
  const error = await failureOf(resolver(CALLER_ARG(path, caller)));
  expect(error).toBeInstanceOf(MfeLoadError);
  const message = (error as Error).message;
  expect(message).toContain(`argument '${path}'`);
  expect(message).toContain(`shared unit '${caller}'`);
  expect(message).toContain(ENTRY_ID);
  expect(net.issued).toHaveLength(issuedBefore);
  expect((await minted.sources()).length).toBe(mintedBefore);
}

const OWN = 'export const o = 1;\n';
const unitText = (name: string): string => `export const ${name} = 1;\n`;

describe('acceptance: a lazy call finds the list held under the key it computes', () => {
  it('finds an own literal target, an own pattern-matching file, a shared-unit target and a bare target each by its exact key', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const KIT = unitOf('kit/index.js', unitText('kit'), ['kit']);
    const net = controlledFetch();
    const { unitResolver, ownResolver } = await load(
      net,
      {
        lazy: {
          'assets/lazy.js': listOf([]),
          'lib/b.js': listOf([B]),
          kit: listOf([KIT]),
        },
        patterns: { 'assets/pages/home.js': listOf([]) },
      },
      { units: [B, KIT] },
    );
    await resolvesIn(net, ownResolver, './lazy.js', [[url('assets/lazy.js'), OWN]]);
    await resolvesIn(net, ownResolver, 'rel:assets/lifecycle.js\n./pages/home.js', [
      [url('assets/pages/home.js'), OWN],
    ]);
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[shared('lib/b.js'), unitText('b')]]);
    await resolvesIn(net, unitResolver, CALLER_ARG('kit'), [[shared('kit/index.js'), unitText('kit')]]);
  });

  it('finds the list held under the percent-encoded key of a target whose location carries a non-ASCII character', async () => {
    const net = controlledFetch();
    const { ownResolver } = await load(net, { lazy: { 'assets/%C3%A9.js': listOf([]) } });
    await resolvesIn(net, ownResolver, './é.js', [[url('assets/%C3%A9.js'), OWN]]);
  });

  it('finds an own lazy target outside the asset base under its absolute href', async () => {
    const outside = 'https://cdn.example/x/a.js';
    const net = controlledFetch();
    const { ownResolver } = await load(net, { lazy: { [outside]: listOf([]) } });
    await resolvesIn(net, ownResolver, outside, [[outside, OWN]]);
  });

  it('finds an own lazy target a relative call reaches above the asset base under its absolute href', async () => {
    const publicPath = url('mfe/');
    const above = url('outside.js');
    const net = controlledFetch();
    const { ownResolver } = await load(
      net,
      { lazy: { [above]: listOf([]) } },
      { metaData: { publicPath, sharedBase: '../shared/' } },
    );
    await resolvesIn(net, ownResolver, '../../outside.js', [[above, OWN]]);
  });

  it('with metaData.sharedBase absent, finds a shared-unit target under its location relative to publicPath', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const net = controlledFetch();
    const { unitResolver } = await load(net, { lazy: { 'lib/b.js': listOf([B]) } }, { units: [B], metaData: {} });
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[url('lib/b.js'), unitText('b')]]);
  });

  it('finds a shared unit\'s absolute-URL argument outside the shared base under that URL\'s absolute href', async () => {
    const outside = 'https://cdn.example/x/t.js';
    const T = unitOf(outside, unitText('t'));
    const net = controlledFetch();
    const { unitResolver } = await load(net, { lazy: { [outside]: listOf([T]) } }, { units: [T] });
    await resolvesIn(net, unitResolver, CALLER_ARG(outside), [[outside, unitText('t')]]);
  });

  it('finds a shared unit\'s nested ./ and ../ targets and its pattern file under the keys it computes from the calling unit', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const TOP = unitOf('b.js', unitText('top'));
    const EN = unitOf('lib/locale/en.js', unitText('en'));
    const net = controlledFetch();
    const { unitResolver } = await load(
      net,
      {
        lazy: { 'lib/b.js': listOf([B]), 'b.js': listOf([TOP]) },
        patterns: { 'lib/locale/en.js': listOf([EN]) },
      },
      { units: [B, TOP, EN] },
    );
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[shared('lib/b.js'), unitText('b')]]);
    await resolvesIn(net, unitResolver, CALLER_ARG('../b.js'), [[shared('b.js'), unitText('top')]]);
    await resolvesIn(net, unitResolver, CALLER_ARG('./locale/en.js'), [
      [shared('lib/locale/en.js'), unitText('en')],
    ]);
  });

  it('resolves ./b.js from a shared unit located outside the shared base against its own URL and finds the list under the target\'s absolute href', async () => {
    // A table unit the exposed module's list names, located by an absolute URL outside the shared base.
    const outsideText = "export const c = 1;\nexport const go = () => import('./b.js');\n";
    const OUTSIDE = unitOf('https://cdn.example/lib/a.js', outsideText, ['cdn-a']);
    const target = 'https://cdn.example/lib/b.js';
    const T = unitOf(target, unitText('t'));
    const net = controlledFetch();
    const { unitResolver } = await load(
      net,
      { lazy: { [target]: listOf([T]) } },
      {
        units: [T],
        round: [[OUTSIDE, outsideText]],
        metaData: { sharedBase: 'https://app.example/shared/' },
      },
    );
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js', OUTSIDE.location), [[target, unitText('t')]]);
  });

  it('tells a bare argument from a relative one of the same form: lazy-kit/sub and ./lazy-kit/sub from assets/entry.js', async () => {
    const SUB = unitOf('lazy-kit/sub.js', unitText('sub'), ['lazy-kit/sub']);
    const net = controlledFetch();
    const { ownResolver } = await load(
      net,
      { lazy: { 'lazy-kit/sub': listOf([SUB]), 'assets/lazy-kit/sub': listOf([]) } },
      { units: [SUB], module: 'assets/entry.js' },
    );
    // The bare argument: the unit answering it, no own chunk.
    await resolvesIn(net, ownResolver, 'lazy-kit/sub', [[shared('lazy-kit/sub.js'), unitText('sub')]]);
    // The relative argument: the own chunk under the asset base.
    await resolvesIn(net, ownResolver, './lazy-kit/sub', [[url('assets/lazy-kit/sub'), OWN]]);
  });
});

describe('acceptance: a computed key that matches no list fails only that lazy import', () => {
  it('does not find a list held under a different spelling of an in-base target, and the loaded MFE keeps working', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const net = controlledFetch();
    const { ownResolver, unitResolver } = await load(
      net,
      {
        lazy: {
          // The absolute URLs of targets under their bases.
          [url('assets/a.js')]: listOf([]),
          [shared('lib/b.js')]: listOf([B]),
          'assets/ok.js': listOf([]),
        },
      },
      { units: [B] },
    );
    await findsNoList(net, ownResolver, './a.js', 'assets/a.js');
    await findsNoList(net, unitResolver, CALLER_ARG('./b.js'), 'lib/b.js');
    // Another lazy import of the same load is unaffected.
    await resolvesIn(net, ownResolver, './ok.js', [[url('assets/ok.js'), OWN]]);
  });

  it('fails a target whose computed key falls outside the canonical-key grammar, whatever spelling holds a list for it', async () => {
    const net = controlledFetch();
    const { ownResolver } = await load(net, {
      lazy: {
        'assets/a%5B1%5D.js': listOf([]),
        'a%3Ab.js': listOf([]),
        'assets/q.js': listOf([]),
        'assets/ok.js': listOf([]),
      },
    });
    await findsNoList(net, ownResolver, './a[1].js', 'assets/a[1].js');
    await findsNoList(net, ownResolver, 'rel:lifecycle.js\n./a:b.js', 'a:b.js');
    await findsNoList(net, ownResolver, './q.js?v=1', 'assets/q.js?v=1');
    // A target equal to the base directory leaves an empty key.
    await findsNoList(net, ownResolver, 'rel:lifecycle.js\n./', '');
    await resolvesIn(net, ownResolver, './ok.js', [[url('assets/ok.js'), OWN]]);
  });

  it('fails an own argument that resolves to no URL as a target with no list', async () => {
    const net = controlledFetch();
    const { ownResolver } = await load(net, {});
    await findsNoList(net, ownResolver, 'http://[', 'http://[');
  });

  it('proceeds with a load whose lazy array names a key no list is held under, and fails a call computing that key', async () => {
    const net = controlledFetch();
    const { ownResolver } = await load(
      net,
      { lazy: { 'assets/ok.js': listOf([]) } },
      {
        edit: (manifest) => {
          manifest.lists['./lifecycle']!.lazy!.push('assets/dangling.js');
        },
      },
    );
    await findsNoList(net, ownResolver, './dangling.js', 'assets/dangling.js');
    await resolvesIn(net, ownResolver, './ok.js', [[url('assets/ok.js'), OWN]]);
  });
});

describe('acceptance: the runtime does not re-check key forms', () => {
  it('proceeds with a load whose lazy array names keys the manifest type refuses, matching them only by exact string', async () => {
    const net = controlledFetch();
    const { ownResolver } = await load(
      net,
      { lazy: { 'assets/ok.js': listOf([]) } },
      {
        edit: (manifest) => {
          manifest.lists['./lifecycle']!.lazy!.push('', './assets/ok.js');
        },
      },
    );
    await resolvesIn(net, ownResolver, './ok.js', [[url('assets/ok.js'), OWN]]);
  });
});

describe('acceptance: a shared unit\'s location argument is held to the shared-unit location rules', () => {
  it('refuses a relative argument whose target climbs out of the shared base, and the loaded MFE keeps working', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const net = controlledFetch();
    const { unitResolver } = await load(
      net,
      {
        lazy: {
          // A list under the clamped spelling the target is never keyed as.
          'x.js': listOf([]),
          [url('x.js')]: listOf([]),
          'lib/b.js': listOf([B]),
        },
      },
      { units: [B] },
    );
    await refused(net, unitResolver, '../../x.js');
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[shared('lib/b.js'), unitText('b')]]);
  });

  it.each(['/x.js', '//h/x.js', './a b.js'])(
    'refuses the argument %s before any request, failing only that lazy import',
    async (argument) => {
      const B = unitOf('lib/b.js', unitText('b'));
      const net = controlledFetch();
      const { unitResolver } = await load(
        net,
        {
          lazy: {
            'lib/a%20b.js': listOf([]),
            'x.js': listOf([]),
            'lib/b.js': listOf([B]),
          },
        },
        { units: [B] },
      );
      await refused(net, unitResolver, argument);
      await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[shared('lib/b.js'), unitText('b')]]);
    },
  );
});

describe('acceptance: a shared unit\'s argument outside the rules or the grammar finds no list', () => {
  it('resolves /x.js from a shared unit under a shared base that is the origin root', async () => {
    const X = unitOf('x.js', unitText('x'));
    const net = controlledFetch();
    const { unitResolver } = await load(
      net,
      { lazy: { 'x.js': listOf([X]) } },
      { units: [X], metaData: { sharedBase: '/' } },
    );
    await resolvesIn(net, unitResolver, CALLER_ARG('/x.js'), [[url('x.js'), unitText('x')]]);
  });

  it('fails an argument that resolves to no URL as a target with no list, and the loaded MFE keeps working', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const net = controlledFetch();
    const { unitResolver } = await load(net, { lazy: { 'lib/b.js': listOf([B]) } }, { units: [B] });
    await findsNoList(net, unitResolver, CALLER_ARG('https://[/x.js'), 'https://[/x.js');
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[shared('lib/b.js'), unitText('b')]]);
  });

  it('fails ./b.js?v=1 and ./a[1].js, whose keys fall outside the grammar, despite lists under lib/b.js and lib/a%5B1%5D.js', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const net = controlledFetch();
    const { unitResolver } = await load(
      net,
      { lazy: { 'lib/b.js': listOf([B]), 'lib/a%5B1%5D.js': listOf([]) } },
      { units: [B] },
    );
    await findsNoList(net, unitResolver, CALLER_ARG('./b.js?v=1'), 'lib/b.js?v=1');
    await findsNoList(net, unitResolver, CALLER_ARG('./a[1].js'), 'lib/a[1].js');
    await resolvesIn(net, unitResolver, CALLER_ARG('./b.js'), [[shared('lib/b.js'), unitText('b')]]);
  });

  it('fails a bare argument no unit of the table answers, with no request, even with a list held under it', async () => {
    const B = unitOf('lib/b.js', unitText('b'));
    const net = controlledFetch();
    const { unitResolver } = await load(net, { lazy: { foo: listOf([B]) } }, { units: [B] });
    await findsNoList(net, unitResolver, CALLER_ARG('foo'), 'foo');
    // A later call is refused the same way, still with no request.
    await findsNoList(net, unitResolver, CALLER_ARG('foo'), 'foo');
  });
});

describe('acceptance: a lazy entry only the object prototype answers names no list', () => {
  it.each(['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty'])(
    'proceeds with a load whose lists name %s, and fails a call computing that key',
    async (key) => {
      const P = unitOf('lib/p.js', unitText('p'), [key]);
      const net = controlledFetch();
      const { ownResolver, unitResolver } = await load(
        net,
        { lazy: { 'assets/ok.js': listOf([]) } },
        {
          units: [P],
          edit: (manifest) => {
            const list = manifest.lists['./lifecycle']!;
            list.lazy!.push(key);
            list.patterns = [key];
          },
        },
      );
      await findsNoList(net, ownResolver, `rel:lifecycle.js\n${key}`, key);
      await findsNoList(net, unitResolver, CALLER_ARG(key), key);
      await resolvesIn(net, ownResolver, './ok.js', [[url('assets/ok.js'), OWN]]);
    },
  );
});
