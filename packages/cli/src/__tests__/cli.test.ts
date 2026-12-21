import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import {
  parseInvocation,
  helpOutcome,
  usageText,
  versionOutcome,
  run,
  EXIT_SUCCESS,
  EXIT_USER_ERROR,
  EXIT_INTERNAL_ERROR,
} from '../cli';
import type { CliDeps } from '../cli';
import { SourceRegistry } from '../inventory/SourceRegistry';
import { TemplateInventory } from '../inventory/TemplateInventory';
import type { FetchFn } from '../resolver/types';
import type { ContentItem, ReadContentItemsFn, WriteFileFn } from '../scaffold/types';
import type { ProvenanceRecord, ProvenanceWriteFn } from '../provenance/types';
import type { ReadProvenanceRecordsFn } from '../scaffold/materialize';
import type { TargetPathState } from '../commands/add-template';
import type { ListContentOwnedFilesFn, ReadFileFn, TemplateManifest } from '../manifest/types';
import { MANIFEST_FILENAME } from '../manifest/types';
import { BUNDLE_MARKER } from '../bundle/envelope';
import { MemoryAiContentFs } from './helpers/memory-ai-content-fs';

// F18: cpt-frontx-flow-cli-invocation-run-command,
// cpt-frontx-flow-cli-invocation-help,
// cpt-frontx-algo-cli-invocation-parse-dispatch,
// cpt-frontx-state-cli-invocation-run

function makeManifest(name: string, version: string, overrides: Partial<TemplateManifest> = {}): TemplateManifest {
  return {
    name,
    version,
    ownershipBoundaries: { exclusiveSubtrees: [`${name}/`], sharedFiles: [] },
    ...overrides,
  };
}

// The bundle envelope a fetch adapter returns for one template version: its
// manifest plus every other file the version ships.
function bundle(manifest: TemplateManifest, files: Record<string, string>): string {
  return JSON.stringify({ [BUNDLE_MARKER]: { [MANIFEST_FILENAME]: JSON.stringify(manifest), ...files } });
}

export interface DepsFixture {
  deps: CliDeps;
  registerManifest: (spec: string, manifest: TemplateManifest) => void;
  registerContent: (name: string, items: ContentItem[]) => void;
}

// Builds an isolated set of fakes for one test — no real fs/network, per
// this package's dependency-injection test convention.
function makeDeps(overrides: Partial<CliDeps> = {}): DepsFixture {
  const manifestsByRef = new Map<string, string>();
  const contentByName = new Map<string, ContentItem[]>();

  // The resolver builds a GitHub tarball URL from the parsed source-spec
  // (`resolver/resolve.ts` buildFetchUrl): "https://api.github.com/repos/
  // <owner>/<repo>/tarball/<ref>". Reconstruct the "host:owner/repo@ref"
  // spec key from that URL so tests can register fixtures by spec string.
  const fetchFn: FetchFn = vi.fn(async (url: string) => {
    const match = /\/repos\/([^/]+)\/([^/]+)\/tarball\/(.+)$/.exec(url);
    const key = match ? `github:${match[1]}/${match[2]}@${match[3]}` : url;
    const manifest = manifestsByRef.get(key);
    if (!manifest) throw new Error(`no manifest registered for fetch url "${url}"`);
    return manifest;
  });

  const readContentFn: ReadContentItemsFn = vi.fn(async (entry) => contentByName.get(entry.name) ?? []);
  const writeFileFn: WriteFileFn = vi.fn(async () => undefined);
  const provenanceWriteFn: ProvenanceWriteFn = vi.fn(async () => undefined);
  const readProvenanceRecordsFn: ReadProvenanceRecordsFn = vi.fn(async () => []);
  const readFileFn: ReadFileFn = vi.fn(async () => {
    throw new Error('manifest not found');
  });
  // Default fixture finds no carrier files, so `validate` dispatch tests that
  // don't care about content self-containment exercise only the manifest-
  // contract path (matching this file's existing coverage before #493).
  const listContentOwnedFilesFn: ListContentOwnedFilesFn = vi.fn(async () => []);

  const deps: CliDeps = {
    inventory: new TemplateInventory(),
    sources: new SourceRegistry(),
    fetchFn,
    readContentFn,
    writeFileFn,
    readFileFn,
    listContentOwnedFilesFn,
    provenanceWriteFn,
    readProvenanceRecordsFn,
    // Dispatch fixtures aim at notional paths that exist on no filesystem, so
    // the probe reports the target absent — the case seed creates. The
    // empty-target refusal case overrides this.
    readTargetDirFn: vi.fn(async () => undefined),
    // Same notional paths seen from the add flow's probe: nothing stands at
    // them, so its occupied-ground guard clears. The refusal cases override it.
    readTargetPathStateFn: vi.fn(async (): Promise<TargetPathState> => 'absent'),
    readSingleProvenanceFn: vi.fn(async () => null),
    readProjectFile: vi.fn(async () => null),
    writeProjectFile: vi.fn(async () => undefined),
    removeProjectFile: vi.fn(async () => undefined),
    presentAndGetApproval: vi.fn(async (): Promise<'approved' | 'declined'> => 'declined'),
    // Dispatch fixtures never reach a real bundle or project; the init cases override this.
    initDeps: {
      fs: new MemoryAiContentFs(),
      cwd: '/notional',
      version: '0.0.0',
      bundledDir: '/notional-bundle',
      validateManifest: () => ({ status: 'PASS', violations: [] }),
      readProvenanceRecords: async () => [],
    },
    ...overrides,
  };

  return {
    deps,
    registerManifest: (spec, manifest) => manifestsByRef.set(spec, JSON.stringify(manifest)),
    registerContent: (name, items) => contentByName.set(name, items),
  };
}

describe('parseInvocation (cpt-frontx-algo-cli-invocation-parse-dispatch)', () => {
  it('treats no argv as a help request', () => {
    const parsed = parseInvocation([]);
    expect(parsed.command).toBeUndefined();
    expect(parsed.helpRequested).toBe(true);
    expect(parsed.unrecognized).toBe(false);
  });

  it('treats "help", "-h" and "--help" as a help request', () => {
    for (const token of ['help', '-h', '--help']) {
      const parsed = parseInvocation([token]);
      expect(parsed.helpRequested).toBe(true);
      expect(parsed.unrecognized).toBe(false);
    }
  });

  it('parses a leading command token and its remaining arguments', () => {
    const parsed = parseInvocation(['install', 'github:acme/foo@v1.0.0', '--extra']);
    expect(parsed.command).toBe('install');
    expect(parsed.args).toEqual(['github:acme/foo@v1.0.0', '--extra']);
    expect(parsed.helpRequested).toBe(false);
    expect(parsed.unrecognized).toBe(false);
  });

  it('flags an unrecognized command token', () => {
    const parsed = parseInvocation(['bogus-command']);
    expect(parsed.unrecognized).toBe(true);
    expect(parsed.helpRequested).toBe(false);
  });

  it('treats "version", "-v" and "--version" as a version request', () => {
    for (const token of ['version', '-v', '--version']) {
      const parsed = parseInvocation([token]);
      expect(parsed.versionRequested).toBe(true);
      expect(parsed.helpRequested).toBe(false);
      expect(parsed.unrecognized).toBe(false);
    }
  });
});

describe('usage/help (cpt-frontx-flow-cli-invocation-help)', () => {
  it('lists every dispatchable command', () => {
    const text = usageText();
    for (const cmd of ['install', 'list', 'update-local', 'validate', 'seed', 'add', 'upgrade', 'init']) {
      expect(text).toContain(cmd);
    }
  });

  it('lists init with its optional directory and --tool <key> arguments', () => {
    expect(usageText()).toMatch(/^ {2}init \[dir\] \[--tool <key>\]\s/m);
  });

  it('recognises init as a command rather than an unrecognized token', () => {
    expect(parseInvocation(['init']).unrecognized).toBe(false);
  });

  it('emits usage and exits success for a help request', () => {
    const outcome = helpOutcome(parseInvocation(['help']));
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toContain('Usage: frontx');
  });

  it('emits usage and exits user-error for an unrecognized command', () => {
    const outcome = helpOutcome(parseInvocation(['bogus-command']));
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('Unrecognized command');
    expect(outcome.stderr).toContain('Usage: frontx');
  });

  it('run() defers to help for no command, dispatching nothing', async () => {
    const { deps } = makeDeps();
    const outcome = await run([], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(deps.fetchFn).not.toHaveBeenCalled();
  });

  it('run() defers to help for an unrecognized command with user-error exit', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['bogus-command'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(deps.fetchFn).not.toHaveBeenCalled();
  });
});

describe('version (cpt-frontx-flow-cli-invocation-version)', () => {
  const packageVersion = (
    JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
  ).version;

  it('prints the version from the package manifest and exits success', () => {
    const outcome = versionOutcome();
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toBe(packageVersion);
  });

  it('run() defers to the version for every version token, dispatching nothing', async () => {
    for (const token of ['version', '-v', '--version']) {
      const { deps } = makeDeps();
      const outcome = await run([token], deps);
      expect(outcome).toEqual({ exitCode: EXIT_SUCCESS, stdout: packageVersion });
      expect(deps.fetchFn).not.toHaveBeenCalled();
    }
  });

  it('lists the version command in the usage summary', () => {
    expect(usageText()).toMatch(/^ {2}version\s/m);
  });
});

describe('dispatch: init (cpt-frontx-flow-ai-content-install-init)', () => {
  it('refuses an unknown tool with the user-error code and names the value', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['init', '--tool', 'emacs'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('emacs');
  });

  it('refuses a target that does not exist with the user-error code', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['init', 'no-such-dir'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('does not exist');
  });

  it('maps a failing bundled manifest to the internal-error code', async () => {
    const fs = new MemoryAiContentFs(['/notional']);
    fs.put('/notional-bundle/frontx-content.json', '{}');
    const { deps } = makeDeps({
      initDeps: {
        fs,
        cwd: '/notional',
        version: '1.0.0',
        bundledDir: '/notional-bundle',
        validateManifest: () => ({ status: 'FAIL', violations: [{ field: 'f', code: 'c', message: 'broken' }] }),
        readProvenanceRecords: async () => [],
      },
    });
    const outcome = await run(['init'], deps);
    expect(outcome.exitCode).toBe(EXIT_INTERNAL_ERROR);
    expect(outcome.stderr).toContain('broken');
  });

  it('exits success and reports on a clean install', async () => {
    const fs = new MemoryAiContentFs(['/notional']);
    fs.put('/notional-bundle/frontx-content.json', JSON.stringify({ manifestVersion: '1.0', resources: [] }));
    const { deps } = makeDeps({
      initDeps: { fs, cwd: '/notional', version: '1.0.0', bundledDir: '/notional-bundle', validateManifest: () => ({ status: 'PASS', violations: [] }), readProvenanceRecords: async () => [] },
    });
    const outcome = await run(['init', '.'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toContain('1.0.0');
  });

  // inst-init-return-plan-refused: the developer can repair the provenance file, so it is a user error.
  it('exits user-error naming .frontx/provenance.json when the provenance cannot be read, writing nothing', async () => {
    const fs = new MemoryAiContentFs(['/notional']);
    fs.put('/notional-bundle/frontx-content.json', JSON.stringify({ manifestVersion: '1.0', resources: [{ id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false }] }));
    fs.put('/notional-bundle/AGENTS.md', 'rules');
    const { deps } = makeDeps({
      initDeps: {
        fs,
        cwd: '/notional',
        version: '1.0.0',
        bundledDir: '/notional-bundle',
        validateManifest: () => ({ status: 'PASS', violations: [] }),
        readProvenanceRecords: async () => {
          throw new Error('Provenance file is not an array');
        },
      },
    });
    const outcome = await run(['init', '.'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('.frontx/provenance.json');
    expect(fs.writes).toEqual([]);
  });
});

describe('dispatch: install (cpt-frontx-flow-template-resolution-install)', () => {
  it('dispatches to the install behavior exactly once and exits success', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));

    const outcome = await run(['install', 'github:acme/foo@v1.0.0'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toContain('Installed foo');
    expect(deps.fetchFn).toHaveBeenCalledTimes(1);
  });

  it('exits user-error when the <spec> argument is missing', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['install'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(deps.fetchFn).not.toHaveBeenCalled();
  });

  it('exits user-error when the source-spec fails to resolve', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['install', 'not-a-valid-spec'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });

  it('exits internal-error when the dispatched behavior fails unexpectedly', async () => {
    // The shared resolver already turns a fetch failure into an ok:false
    // USER-facing result (resolver/resolve.ts inst-resolve-fetch-fail) — so
    // an unexpected THROW from the dispatched behavior itself (not a
    // reported user/input failure) is what must map to internal-error here.
    const brokenInventory = {
      install: vi.fn(async () => {
        throw new Error('inventory store exploded');
      }),
    } as unknown as TemplateInventory;
    const { deps } = makeDeps({ inventory: brokenInventory });
    const outcome = await run(['install', 'github:acme/foo@v1.0.0'], deps);
    expect(outcome.exitCode).toBe(EXIT_INTERNAL_ERROR);
    expect(outcome.stderr).toContain('inventory store exploded');
  });
});

describe('dispatch: list (cpt-frontx-flow-template-resolution-list)', () => {
  it('exits success with an empty-inventory message when nothing is installed', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['list'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toBe('No templates installed.');
  });

  it('lists a previously installed template', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['list'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toContain('foo@v1.0.0');
  });

  // inst-list-format-machine — the surface a calling program obtains the
  // selectable set over, instead of reading this CLI's inventory storage.
  it('emits one structured record per entry carrying identity, pinned reference, source and declared description under --json', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest(
      'github:acme/foo@v1.0.0',
      makeManifest('foo', '1.0.0', { description: 'Establishes the thing and contributes the other thing.' }),
    );
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['list', '--json'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(outcome.stdout ?? '')).toEqual({
      ok: true,
      templates: [
        {
          name: 'foo',
          ref: 'v1.0.0',
          source: 'github:acme/foo@v1.0.0',
          description: 'Establishes the thing and contributes the other thing.',
          registeredAt: expect.stringMatching(/Z$/),
        },
      ],
    });
  });

  // inst-list-format-machine — a placeholder here would be a declaration the
  // template never made, so the key is absent rather than empty.
  it('omits the description entirely for an entry whose manifest declares none', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['list', '--json'], deps);

    const parsed: unknown = JSON.parse(outcome.stdout ?? '');
    expect(parsed).toEqual({
      ok: true,
      templates: [{ name: 'foo', ref: 'v1.0.0', source: 'github:acme/foo@v1.0.0', registeredAt: expect.stringMatching(/Z$/) }],
    });
  });

  it('emits an empty collection rather than the empty-inventory message under --json', async () => {
    const { deps } = makeDeps();

    const outcome = await run(['list', '--json'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(outcome.stdout ?? '')).toEqual({ ok: true, templates: [] });
  });

  // The envelope's KEY NAMES are the contract (template-resolution FEATURE §1.5): the
  // AI tooling content reads this over a process boundary and cannot see these
  // types, so renaming `templates` breaks it with no compile-time edge to report
  // it. Asserting the keys is what makes that rename fail here instead of in the
  // installed skills — the value-shape assertions above all survive it.
  it('names the envelope keys the machine-readable contract fixes, so a rename fails here', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0', { description: 'Establishes a thing.' }));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['list', '--json'], deps);

    // Narrowed rather than cast: a cast would assert the very shape this case
    // exists to verify, so a rename would satisfy the compiler and the
    // assertion alike.
    const parsed: unknown = JSON.parse(outcome.stdout ?? '');
    if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object envelope');
    expect(Object.keys(parsed).sort()).toEqual(['ok', 'templates']);

    const templates: unknown = Reflect.get(parsed, 'templates');
    expect(Reflect.get(parsed, 'ok')).toBe(true);
    if (!Array.isArray(templates)) throw new Error('expected "templates" to be an array');

    const record: unknown = templates[0];
    if (typeof record !== 'object' || record === null) throw new Error('expected a record object');
    expect(Object.keys(record).sort()).toEqual(['description', 'name', 'ref', 'registeredAt', 'source']);
  });

  // inst-list-format-machine — `readManifestFromContent` rejects on ANY contract
  // violation, so a manifest that drifted out of contract in a way unrelated to
  // the description still yields no description. It is reported as its own cause
  // rather than as "declares none": a caller told a template describes nothing
  // goes looking for a better-described template, where one told the manifest is
  // unreadable knows to reinstall this one.
  it('flags an entry whose stored manifest no longer satisfies the contract, rather than reporting it as declaring none', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0', { description: 'Establishes a thing.' }));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);
    // Drift the STORED manifest out of contract after install, on a category
    // unrelated to the description: version is required and must be non-empty.
    const stored = deps.inventory.lookup('foo');
    if (!stored) throw new Error('fixture: expected "foo" to be installed');
    stored.content = JSON.stringify({ ...JSON.parse(stored.content), version: '' });

    const outcome = await run(['list', '--json'], deps);

    expect(JSON.parse(outcome.stdout ?? '')).toEqual({
      ok: true,
      templates: [
        {
          name: 'foo',
          ref: 'v1.0.0',
          source: 'github:acme/foo@v1.0.0',
          manifestUnreadable: true,
          registeredAt: expect.stringMatching(/Z$/),
        },
      ],
    });
  });

  // The counterpart cause: a conforming manifest that simply declares no
  // description carries neither key, so the two causes are distinguishable by
  // their absence as well as by their presence.
  it('carries no manifestUnreadable flag for a conforming manifest that declares no description', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['list', '--json'], deps);

    expect(JSON.parse(outcome.stdout ?? '')).toEqual({
      ok: true,
      templates: [{ name: 'foo', ref: 'v1.0.0', source: 'github:acme/foo@v1.0.0', registeredAt: expect.stringMatching(/Z$/) }],
    });
  });

  // A near-miss flag used to fall through to the HUMAN output at exit 0, so a
  // calling program saw success and unparseable text.
  it('refuses an unrecognized flag rather than silently emitting the human listing', async () => {
    const { deps } = makeDeps();

    const outcome = await run(['list', '--jsonl'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stdout).toBeUndefined();
    expect(outcome.stderr).toContain('--jsonl');
    expect(outcome.stderr).toContain('frontx list [--json]');
  });

  // A repeated recognized flag names the same form unambiguously, so it is
  // accepted rather than refused as a duplicate.
  it('accepts a repeated --json flag rather than refusing it as a duplicate', async () => {
    const { deps } = makeDeps();

    const outcome = await run(['list', '--json', '--json'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(outcome.stdout ?? '')).toEqual({ ok: true, templates: [] });
  });

  it('leaves the human-readable listing unchanged when a manifest declares a description', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0', { description: 'Establishes a thing.' }));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['list'], deps);

    expect(outcome.stdout).toBe('foo@v1.0.0 (github:acme/foo@v1.0.0)');
  });
});

describe('dispatch: update-local (cpt-frontx-flow-template-resolution-update-local)', () => {
  it('exits user-error when the template is not yet installed', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['update-local', 'foo', 'github:acme/foo@v2.0.0'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });

  it('dispatches once and exits success for an already-installed template', async () => {
    const { deps, registerManifest } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    registerManifest('github:acme/foo@v2.0.0', makeManifest('foo', '2.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['update-local', 'foo', 'github:acme/foo@v2.0.0'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toContain('Updated foo');
    expect(deps.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('exits user-error when required arguments are missing', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['update-local', 'foo'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });
});

describe('dispatch: validate (cpt-frontx-flow-template-manifest-validate-for-publication)', () => {
  it('exits success when the manifest passes validation', async () => {
    const manifest = makeManifest('foo', '1.0.0');
    const readFileFn: ReadFileFn = vi.fn(async () => JSON.stringify(manifest));
    const { deps } = makeDeps({ readFileFn });

    const outcome = await run(['validate', '/tmp/some-template'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toContain('PASS');
    expect(readFileFn).toHaveBeenCalledTimes(1);
  });

  it('exits user-error when the manifest is missing', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['validate', '/tmp/absent-template'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('manifest not found');
  });

  it('exits user-error when the <templateDir> argument is missing', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['validate'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });
});

describe('dispatch: seed (cpt-frontx-flow-cli-scaffolding-seed-repository)', () => {
  it('exits user-error when the template is not installed', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['seed', 'foo', '/tmp/target-repo'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });

  it('dispatches once and exits success for an installed template', async () => {
    const { deps, registerManifest, registerContent } = makeDeps();
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    registerContent('foo', [{ path: 'foo/src/App.tsx', content: 'hello' }]);
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['seed', 'foo', '/tmp/target-repo'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(deps.writeFileFn).toHaveBeenCalledTimes(1);
    expect(deps.provenanceWriteFn).toHaveBeenCalledTimes(1);
  });

  it('exits user-error when required arguments are missing', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['seed', 'foo'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });

  // F-3 (issue #470 phase 4.5): ADR-0010 requires the refusal to name each
  // cpt-frontx-dod-cli-scaffolding-seed-empty-target — the refusal reaches the
  // command surface as a user error, not an internal one: the developer aimed
  // seed at the wrong directory, which is theirs to correct.
  it('exits user-error and reports the refusal when seed targets a directory that already holds content', async () => {
    const { deps, registerManifest } = makeDeps({
      readTargetDirFn: vi.fn(async () => ['package.json', 'src']),
    });
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['seed', 'foo', '/existing-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('/existing-repo');
    expect(outcome.stderr).toContain('frontx add foo /existing-repo');
  });

  // cli.ts resolves the target before the flow sees it, so a developer who typed
  // a relative path is told which directory was refused.
  it('renders the refused target as an absolute path even when invoked with a relative one', async () => {
    const { deps, registerManifest } = makeDeps({
      readTargetDirFn: vi.fn(async () => ['package.json']),
    });
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['seed', 'foo', '.'], deps);

    expect(outcome.stderr).toContain(process.cwd());
  });

  it('exits user-error and offers no add remedy when the seed target is not a directory', async () => {
    const { deps, registerManifest } = makeDeps({
      readTargetDirFn: vi.fn(async () => 'not-a-directory' as const),
    });
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['seed', 'foo', '/some-file.txt'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).not.toContain('frontx add');
  });

  it('writes no file when seed is refused for a non-empty target', async () => {
    const { deps, registerManifest } = makeDeps({
      readTargetDirFn: vi.fn(async () => ['package.json']),
    });
    registerManifest('github:acme/foo@v1.0.0', makeManifest('foo', '1.0.0'));
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    await run(['seed', 'foo', '/existing-repo'], deps);

    expect(deps.writeFileFn).not.toHaveBeenCalled();
  });

  // contested ground and its contesting templates. `seedRepository` already
  // returns `result.conflicts`; this locks in that `run()` actually prints
  // it instead of dropping it and printing only the generic abort message.
  it('prints the contested ground and its contesting templates to stderr on a boundary conflict', async () => {
    const { deps, registerManifest, registerContent } = makeDeps();
    registerManifest(
      'github:acme/clash-a@v1.0.0',
      makeManifest('clash-a', '1.0.0', {
        ownershipBoundaries: { exclusiveSubtrees: ['shared/'], sharedFiles: [] },
        referencedTemplates: [{ ref: 'clash-b' }],
      }),
    );
    registerManifest(
      'github:acme/clash-b@v1.0.0',
      makeManifest('clash-b', '1.0.0', {
        ownershipBoundaries: { exclusiveSubtrees: ['shared/'], sharedFiles: [] },
      }),
    );
    registerContent('clash-a', [{ path: 'clash-a/index.ts', content: 'a' }]);
    registerContent('clash-b', [{ path: 'clash-b/index.ts', content: 'b' }]);
    await run(['install', 'github:acme/clash-a@v1.0.0'], deps);
    await run(['install', 'github:acme/clash-b@v1.0.0'], deps);

    const outcome = await run(['seed', 'clash-a', '/tmp/target-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('shared/');
    expect(outcome.stderr).toContain('clash-a');
    expect(outcome.stderr).toContain('clash-b');
  });

  // A nested pair's contested ground carries both claims, so what the developer
  // reads is a composed line rather than one declared string echoed back. Asserted
  // verbatim through `run()` — the only place that formats it — because a ground
  // that is correct in the verdict and garbled on stderr is still a refusal
  // nobody can act on.
  it('prints both claims on one line when the contested ground is a nested pair rather than an identical claim', async () => {
    const { deps, registerManifest, registerContent } = makeDeps();
    registerManifest(
      'github:acme/nest-outer@v1.0.0',
      makeManifest('nest-outer', '1.0.0', {
        ownershipBoundaries: { exclusiveSubtrees: ['src/'], sharedFiles: [] },
        referencedTemplates: [{ ref: 'nest-inner' }],
      }),
    );
    registerManifest(
      'github:acme/nest-inner@v1.0.0',
      makeManifest('nest-inner', '1.0.0', {
        ownershipBoundaries: { exclusiveSubtrees: ['src/config/'], sharedFiles: [] },
      }),
    );
    registerContent('nest-outer', [{ path: 'src/index.ts', content: 'outer' }]);
    registerContent('nest-inner', [{ path: 'src/config/app.ts', content: 'inner' }]);
    await run(['install', 'github:acme/nest-outer@v1.0.0'], deps);
    await run(['install', 'github:acme/nest-inner@v1.0.0'], deps);

    const outcome = await run(['seed', 'nest-outer', '/tmp/target-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('  ground "src/ overlaps src/config/" contested by: nest-outer, nest-inner');
    expect(deps.writeFileFn).not.toHaveBeenCalled();
  });
});

// cpt-frontx-dod-cli-scaffolding-install-record-exemption — a warning the bundle-list rewrite returns
// is printed on stderr and the apply still exits with success.
describe('dispatch: seed and add report bundle-list rewrite warnings', () => {
  const warning = '/notional/AGENTS.md does not exist, so the bundle list in its agents block was not written.';
  const withRewrite = (warnings: string[]): Partial<CliDeps> => ({
    installRecordPort: {
      readRecord: vi.fn(async () => ({ ok: true as const, record: undefined })),
      listEntryFiles: vi.fn(async () => ({ kind: 'leaf' as const })),
      rewriteBundleList: vi.fn(async () => ({ rewritten: [], warnings })),
    },
  });
  const bundled = (name: string): TemplateManifest =>
    makeManifest(name, '1.0.0', { ownershipBoundaries: { exclusiveSubtrees: [`.frontx/ai/${name}/`], sharedFiles: [] } });

  it('seed prints each warning on stderr and exits success', async () => {
    const { deps, registerManifest, registerContent } = makeDeps(withRewrite([warning, 'second warning']));
    registerManifest('github:acme/foo@v1.0.0', bundled('foo'));
    registerContent('foo', [{ path: '.frontx/ai/foo/guide.md', content: 'x' }]);
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['seed', 'foo', '/tmp/target-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stderr).toBe(`${warning}\nsecond warning`);
    expect(deps.provenanceWriteFn).toHaveBeenCalledTimes(1);
  });

  it('add prints each warning on stderr and exits success', async () => {
    const { deps, registerManifest, registerContent } = makeDeps(withRewrite([warning]));
    registerManifest('github:acme/foo@v1.0.0', bundled('foo'));
    registerContent('foo', [{ path: '.frontx/ai/foo/guide.md', content: 'x' }]);
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['add', 'foo', '/tmp/target-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stderr).toBe(warning);
  });

  it('prints nothing on stderr when the rewrite returns no warning', async () => {
    const { deps, registerManifest, registerContent } = makeDeps(withRewrite([]));
    registerManifest('github:acme/foo@v1.0.0', bundled('foo'));
    registerContent('foo', [{ path: '.frontx/ai/foo/guide.md', content: 'x' }]);
    await run(['install', 'github:acme/foo@v1.0.0'], deps);

    const outcome = await run(['seed', 'foo', '/tmp/target-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stderr).toBeUndefined();
  });
});

describe('dispatch: add (cpt-frontx-flow-cli-scaffolding-add-template)', () => {
  it('dispatches once and exits success into an existing repository', async () => {
    const { deps, registerManifest, registerContent } = makeDeps();
    registerManifest('github:acme/bar@v1.0.0', makeManifest('bar', '1.0.0'));
    registerContent('bar', [{ path: 'bar/src/Bar.tsx', content: 'hello bar' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    const outcome = await run(['add', 'bar', '/tmp/existing-repo'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(deps.readProvenanceRecordsFn).toHaveBeenCalledTimes(1);
  });

  it('exits user-error when the template is not installed', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['add', 'bar', '/tmp/existing-repo'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });

  // cpt-frontx-dod-cli-scaffolding-add-undeclared-content — the refusal reaches
  // the command surface as a user error, not an internal one: the developer
  // aimed add at a directory holding work no template recorded, which is theirs
  // to resolve. This also pins that the dispatch supplies the real probe at all;
  // a dispatch that omitted it would drive the guard against nothing.
  it('exits user-error and names the occupied paths when add targets content no provenance records', async () => {
    const { deps, registerManifest, registerContent } = makeDeps({
      readTargetPathStateFn: vi.fn(async (absolutePath: string): Promise<TargetPathState> =>
        absolutePath.endsWith('/bar/src/Bar.tsx') ? 'file' : 'directory',
      ),
    });
    registerManifest('github:acme/bar@v1.0.0', makeManifest('bar', '1.0.0'));
    registerContent('bar', [{ path: 'bar/src/Bar.tsx', content: 'hello bar' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    const outcome = await run(['add', 'bar', '/tmp/existing-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('bar/src/Bar.tsx');
    expect(deps.writeFileFn).not.toHaveBeenCalled();
  });

  // F-3 (issue #470 phase 4.5): symmetric with the `seed` case above —
  // `addTemplate` returns `result.conflicts` when the staged assembly claims
  // ground already occupied per provenance; `run()` must print it, not just
  // the generic abort message.
  it('prints the contested ground and its contesting templates to stderr on a boundary conflict', async () => {
    const provenanceRecord: ProvenanceRecord = {
      templateIdentity: 'bar',
      scaffoldedFromVersion: '1.0.0',
      sourceSpec: 'github:acme/bar@v1.0.0',
      occupiedOwnershipBoundary: { exclusiveSubtrees: ['bar'], sharedFiles: [] },
    };
    const { deps, registerManifest, registerContent } = makeDeps({
      readProvenanceRecordsFn: vi.fn(async () => [provenanceRecord]),
    });
    registerManifest('github:acme/bar@v1.0.0', makeManifest('bar', '1.0.0'));
    registerContent('bar', [{ path: 'bar/src/Bar.tsx', content: 'hello bar' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    // Re-adding the same already-applied template re-claims its own ground.
    const outcome = await run(['add', 'bar', '/tmp/existing-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toContain('bar/');
    expect(outcome.stderr).toContain('bar');
  });

  // review #500 (fix 2/2): before this fix, EVERY materialization refusal —
  // including this one, which the developer can act on themselves by
  // recording the occupying template's provenance and retrying — was
  // re-tagged 'provenance-failed' by addTemplate and exited
  // EXIT_INTERNAL_ERROR (2) regardless of cause. The refusal message names a
  // concrete remedy ("reinstall it and reapply it through \"frontx add\"");
  // an internal-error exit told the developer to file a bug instead.
  it('exits user-error (not internal-error) when materialization refuses an unrecorded on-disk marker owner, and surfaces the full refusal message', async () => {
    const { deps, registerManifest, registerContent } = makeDeps({
      readProjectFile: vi.fn(async (path: string) =>
        path === '/tmp/existing-repo/shared.txt'
          ? 'frontx:region mystery-template:x\nUnexplained content.\nfrontx:endregion mystery-template:x'
          : null,
      ),
    });
    registerManifest(
      'github:acme/bar@v1.0.0',
      makeManifest('bar', '1.0.0', {
        ownershipBoundaries: {
          exclusiveSubtrees: [],
          sharedFiles: [{ path: 'shared.txt', mergeStrategy: 'region-union', ownedRegions: ['b'] }],
        },
      }),
    );
    registerContent('bar', [{ path: 'shared.txt', content: 'frontx:region bar:b\nB content.\nfrontx:endregion bar:b' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    const outcome = await run(['add', 'bar', '/tmp/existing-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toBe(
      'Materialization refused — path "shared.txt" carries a block owned by "mystery-template" ' +
        '(region "x") that this assembly does not contribute and that this ' +
        "repository's existing provenance does not record. That on-disk block is NOT a declaration of " +
        'ownership — it is evidence that the occupied-boundary picture the pre-flight conflict check ' +
        'evaluated was incomplete: no arbitrated claim accounts for this ground, so composing over it would ' +
        "either drop the occupying template's contribution or silently absorb an un-arbitrated claim, and " +
        'assembly-conflict-prevention forbids both outcomes. No file is written. Record ' +
        '"mystery-template"\'s applied provenance for this repository (for example, reinstall it and ' +
        'reapply it through "frontx add") and retry.',
    );
  });

  // review #500 round 3: `malformed-marker-block` was added to
  // ComposeSharedFilesResult's `reason` union in round 2 (commit 1bf44af1)
  // but never added to `USER_FIXABLE_COMPOSE_REASONS`, so it fell through to
  // 'provenance-failed' and EXIT_INTERNAL_ERROR — the exact defect the
  // 'unrecorded-owner' test above already covers for a different reason.
  // composeSharedFiles' message names the corrupt line and tells the
  // repository's owner exactly what to fix; an internal-error exit would
  // have told them to file a bug instead.
  it('exits user-error (not internal-error) when materialization refuses a malformed on-disk marker, and surfaces the full refusal message', async () => {
    const { deps, registerManifest, registerContent } = makeDeps({
      readProjectFile: vi.fn(async (path: string) =>
        path === '/tmp/existing-repo/shared.txt'
          ? 'frontx:region badtoken\nSome content.\nfrontx:endregion badtoken'
          : null,
      ),
    });
    registerManifest(
      'github:acme/bar@v1.0.0',
      makeManifest('bar', '1.0.0', {
        ownershipBoundaries: {
          exclusiveSubtrees: [],
          sharedFiles: [{ path: 'shared.txt', mergeStrategy: 'region-union', ownedRegions: ['b'] }],
        },
      }),
    );
    registerContent('bar', [{ path: 'shared.txt', content: 'frontx:region bar:b\nB content.\nfrontx:endregion bar:b' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    const outcome = await run(['add', 'bar', '/tmp/existing-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toBe(
      'Materialization refused — path "shared.txt" line 1 has a marker token with no "identity:key" ' +
        'separator, so it cannot be parsed into a locatable block. This on-disk file cannot be trusted to ' +
        'carry forward or check for unrecorded owners until this marker is fixed or removed. Fix or remove the ' +
        'marker at "shared.txt" line 1 and retry. No file was written.',
    );
  });

  // Symmetric with the `add` case above: `seedRepository` shares the same
  // `materializeAssembly` -> `isUserFixableMaterializeFailure` path, so a
  // malformed on-disk marker at the seed target must classify the same way.
  it('seed: exits user-error (not internal-error) when materialization refuses a malformed on-disk marker', async () => {
    const { deps, registerManifest, registerContent } = makeDeps({
      readProjectFile: vi.fn(async (path: string) =>
        path === '/tmp/seed-repo/shared.txt'
          ? 'frontx:region badtoken\nSome content.\nfrontx:endregion badtoken'
          : null,
      ),
    });
    registerManifest(
      'github:acme/bar@v1.0.0',
      makeManifest('bar', '1.0.0', {
        ownershipBoundaries: {
          exclusiveSubtrees: [],
          sharedFiles: [{ path: 'shared.txt', mergeStrategy: 'region-union', ownedRegions: ['b'] }],
        },
      }),
    );
    registerContent('bar', [{ path: 'shared.txt', content: 'frontx:region bar:b\nB content.\nfrontx:endregion bar:b' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    const outcome = await run(['seed', 'bar', '/tmp/seed-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toBe(
      'Materialization refused — path "shared.txt" line 1 has a marker token with no "identity:key" ' +
        'separator, so it cannot be parsed into a locatable block. This on-disk file cannot be trusted to ' +
        'carry forward or check for unrecorded owners until this marker is fixed or removed. Fix or remove the ' +
        'marker at "shared.txt" line 1 and retry. No file was written.',
    );
  });

  // review #500 round 4: `seed` always calls `materializeAssembly` with an
  // empty `existingProvenance` (`seedRepository.ts` hardcodes `[]` — a seed
  // target has no prior applied templates by definition), so
  // composeSharedFiles' `appliedIdentities` set is always empty for this
  // flow. That means ANY on-disk region-union block whose identity is not
  // among the templates THIS seed is applying is unconditionally
  // "unrecorded" — there is no "already applied, carry forward" case a seed
  // could ever hit, because nothing could have been legitimately applied
  // before it. Proves `unrecorded-owner` IS reachable from `seed`
  // (a target directory that is not actually empty, contra the flow's
  // documented precondition, still reaches this refusal rather than an
  // internal error) — the FEATURE.md Error Scenarios list for
  // `cpt-frontx-flow-cli-scaffolding-seed-repository` omitted it.
  //
  // review #500 round 5: composeSharedFiles' own message for this reason
  // advises "record this owner's applied provenance ... and retry" — never
  // executable for `seed`, which hardcodes an empty `existingProvenance` on
  // every call and so can never observe a recorded provenance change on a
  // retry. `seedRepository` now substitutes its own message pointing at
  // "frontx add" instead; asserted here in place of compose's generic text.
  it('seed: exits user-error (not internal-error) when materialization refuses an unrecorded on-disk marker owner', async () => {
    const { deps, registerManifest, registerContent } = makeDeps({
      readProjectFile: vi.fn(async (path: string) =>
        path === '/tmp/seed-repo/shared.txt'
          ? 'frontx:region mystery-template:x\nUnexplained content.\nfrontx:endregion mystery-template:x'
          : null,
      ),
    });
    registerManifest(
      'github:acme/bar@v1.0.0',
      makeManifest('bar', '1.0.0', {
        ownershipBoundaries: {
          exclusiveSubtrees: [],
          sharedFiles: [{ path: 'shared.txt', mergeStrategy: 'region-union', ownedRegions: ['b'] }],
        },
      }),
    );
    registerContent('bar', [{ path: 'shared.txt', content: 'frontx:region bar:b\nB content.\nfrontx:endregion bar:b' }]);
    await run(['install', 'github:acme/bar@v1.0.0'], deps);

    const outcome = await run(['seed', 'bar', '/tmp/seed-repo'], deps);

    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
    expect(outcome.stderr).toBe(
      'Apply aborted — path "shared.txt" in "/tmp/seed-repo" carries a block owned by "mystery-template" ' +
        '(region "x") that this seed does not apply. A seed target must be an empty directory: this one already ' +
        'holds applied-template content, and "frontx apply" (seed) never reads a target\'s existing provenance, ' +
        'so no owner can ever be recorded here to clear this refusal on a retry. To add a template to a ' +
        'repository that already holds applied templates, use "frontx add" instead. No file was written.',
    );
  });
});

describe('dispatch: upgrade (cpt-frontx-flow-upgrade-changeset-review-approval)', () => {
  const provenance: ProvenanceRecord = {
    templateIdentity: 'foo',
    scaffoldedFromVersion: '1.0.0',
    sourceSpec: 'github:acme/foo@v1.0.0',
  };

  it('exits success and emits the change set as JSON when auto-approved via --yes', async () => {
    const fetchFn: FetchFn = vi.fn(async (url: string) => {
      const match = /\/tarball\/(.+)$/.exec(url);
      const version = match ? match[1] : url.slice(url.lastIndexOf('@') + 1);
      return JSON.stringify(makeManifest('foo', version));
    });
    const { deps } = makeDeps({
      fetchFn,
      readSingleProvenanceFn: vi.fn(async () => provenance),
      // The provenance file on disk is always the full SET (ADR-0005) — one
      // record per applied template, even when there is only one — never
      // the bare record `readSingleProvenanceFn` bridges it down to.
      readProjectFile: vi.fn(async (p: string) =>
        p === '/proj/.frontx/provenance.json' ? JSON.stringify([provenance]) : null,
      ),
    });

    const outcome = await run(['upgrade', '/proj', '2.0.0', '--yes'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stdout).toBeDefined();
    expect(JSON.parse(outcome.stdout as string).targetVersion).toBe('2.0.0');
    expect(deps.presentAndGetApproval).not.toHaveBeenCalled();
  });

  it('exits success (declined) without approval when not auto-approved', async () => {
    const fetchFn: FetchFn = vi.fn(async (url: string) => {
      const match = /\/tarball\/(.+)$/.exec(url);
      const version = match ? match[1] : url.slice(url.lastIndexOf('@') + 1);
      return JSON.stringify(makeManifest('foo', version));
    });
    const { deps } = makeDeps({
      fetchFn,
      readSingleProvenanceFn: vi.fn(async () => provenance),
      presentAndGetApproval: vi.fn(async (): Promise<'approved' | 'declined'> => 'declined'),
    });

    const outcome = await run(['upgrade', '/proj', '2.0.0'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(deps.presentAndGetApproval).toHaveBeenCalledTimes(1);
    expect(deps.writeProjectFile).not.toHaveBeenCalled();
  });

  it('exits user-error when the baseline cannot be resolved', async () => {
    const { deps } = makeDeps({ readSingleProvenanceFn: vi.fn(async () => null) });
    const outcome = await run(['upgrade', '/proj', '2.0.0'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });

  it('exits internal-error when applying the approved change set fails unexpectedly', async () => {
    // Content differs between the baseline (1.0.0) and target (2.0.0)
    // versions so the diff produces a non-empty clean change (a whole-file
    // 'modify'), which the apply step must actually write — the write is
    // what is forced to throw below. The engine reads each version's files
    // from what `fetchFn` serves for it, so that is where they are served.
    const fetchFn: FetchFn = vi.fn(async (url: string) => {
      const version = url.slice(url.lastIndexOf('/') + 1);
      return bundle(makeManifest('foo', version), { 'foo/App.tsx': `content @ ${version}` });
    });
    const { deps } = makeDeps({
      fetchFn,
      readSingleProvenanceFn: vi.fn(async () => provenance),
      readProjectFile: vi.fn(async (p: string) =>
        p === '/proj/.frontx/provenance.json' ? JSON.stringify([provenance]) : 'content @ 1.0.0',
      ),
      writeProjectFile: vi.fn(async () => {
        throw new Error('disk full');
      }),
    });

    const outcome = await run(['upgrade', '/proj', '2.0.0', '--yes'], deps);
    expect(outcome.exitCode).toBe(EXIT_INTERNAL_ERROR);
    expect(outcome.stderr).toContain('disk full');
  });

  // #700: the local inventory holds one version per template, so reading
  // both versions' files from it (`deps.readContentFn`) diffed one directory
  // against itself — an empty change set that still moved the provenance.
  it('diffs the two versions fetchFn serves, never the local inventory, within the declared boundaries', async () => {
    const filesByVersion: Record<string, Record<string, string>> = {
      '1.0.0': { 'foo/App.tsx': 'v1 content', 'foo/old.ts': 'old file', 'README.md': 'v1 readme' },
      '2.0.0': { 'foo/App.tsx': 'v2 content', 'foo/new.ts': 'new file', 'README.md': 'v2 readme' },
    };
    const fetchFn: FetchFn = vi.fn(async (url: string) => {
      const version = url.slice(url.lastIndexOf('/') + 1);
      return bundle(makeManifest('foo', version), filesByVersion[version] ?? {});
    });
    const projectFiles: Record<string, string> = {
      '/proj/.frontx/provenance.json': JSON.stringify([provenance]),
      '/proj/foo/App.tsx': 'v1 content',
      '/proj/foo/old.ts': 'old file',
    };
    const { deps } = makeDeps({
      fetchFn,
      readSingleProvenanceFn: vi.fn(async () => provenance),
      readProjectFile: vi.fn(async (p: string) => projectFiles[p] ?? null),
    });

    const outcome = await run(['upgrade', '/proj', '2.0.0', '--yes'], deps);

    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    // Neither the manifest nor README.md lies under the declared `foo/`
    // subtree, so neither enters the change set, as seeding never wrote them.
    expect(JSON.parse(outcome.stdout as string)).toMatchObject({
      clean: [
        { kind: 'modify', path: 'foo/App.tsx', content: 'v2 content' },
        { kind: 'remove', path: 'foo/old.ts' },
        { kind: 'add', path: 'foo/new.ts', content: 'new file' },
      ],
      conflicts: [],
    });
    expect(deps.readContentFn).not.toHaveBeenCalled();
    expect(deps.writeProjectFile).toHaveBeenCalledWith('/proj/foo/App.tsx', 'v2 content');
    expect(deps.writeProjectFile).toHaveBeenCalledWith('/proj/foo/new.ts', 'new file');
    expect(deps.removeProjectFile).toHaveBeenCalledWith('/proj/foo/old.ts');
  });

  it('exits user-error when required arguments are missing', async () => {
    const { deps } = makeDeps();
    const outcome = await run(['upgrade', '/proj'], deps);
    expect(outcome.exitCode).toBe(EXIT_USER_ERROR);
  });
});
