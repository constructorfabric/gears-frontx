#!/usr/bin/env node
// @cpt-dod:cpt-frontx-dod-template-sources-dispatch-commands:p1
// @cpt-flow:cpt-frontx-flow-cli-invocation-run-command:p1
// @cpt-flow:cpt-frontx-flow-cli-invocation-help:p1
// @cpt-flow:cpt-frontx-flow-cli-invocation-version:p1
// @cpt-algo:cpt-frontx-algo-cli-invocation-parse-dispatch:p1
// @cpt-state:cpt-frontx-state-cli-invocation-run:p1
// @cpt-dod:cpt-frontx-dod-cli-invocation-executable-entrypoint:p1
// @cpt-dod:cpt-frontx-dod-cli-invocation-usage-help:p1
// @cpt-dod:cpt-frontx-dod-cli-invocation-version:p1
// @cpt-dod:cpt-frontx-dod-cli-invocation-exit-codes:p1
//
// The `frontx` executable entrypoint (F18, `cpt-frontx-feature-cli-invocation`).
// Parses the process invocation, dispatches `frontx <command> [args]` to the
// ONE internal component that owns that command's behavior — referenced by
// canonical flow ID, never redefined here — and maps every outcome to the
// success / user-error / internal-error exit-code state machine
// (`cpt-frontx-state-cli-invocation-run`). This is the ONLY dispatch path;
// it invokes the already-implemented command behaviors through the concrete
// I/O adapters delivered in Phases 9-10 (plus the generic fs project-io glue
// in `adapters/fs-project-io.ts`) rather than reimplementing any I/O.
import readline from 'node:readline/promises';
import path from 'node:path';
import process from 'node:process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { installCommand } from './commands/install';
import type { InstallCommandResult } from './commands/install';
import { listCommand, listJsonEnvelope } from './commands/list';
import { updateLocalCommand } from './commands/update-local';
import { uninstallCommand } from './commands/uninstall';
import {
  sourceAddCommand,
  sourceListCommand,
  sourceRefreshCommand,
  sourceRemoveCommand,
  sourceRemoveWithTemplatesCommand,
} from './commands/source';
import { validateCommand } from './commands/validate';
import { seedRepository } from './commands/seed-repository';
import { addTemplate } from './commands/add-template';
import { upgradeCommand } from './commands/upgrade';
import { initCommand } from './commands/init';
import type { InitDeps } from './ai-content/types';
import { bundledContentDir } from './bundled-content';
import { createFsAiContentFs } from './adapters/fs-ai-content';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import type { ContentManifest } from '@gears-frontx/ai-tooling';
import { readResolvedContentItems } from './upgrade/resolved-content-items';

import { TemplateInventory } from './inventory/TemplateInventory';
import type { InventoryEntry } from './inventory/types';
import type { FetchFn } from './resolver/types';
import type { ReadContentItemsFn, WriteFileFn } from './scaffold/types';
import type { BoundaryConflictEntry } from './scaffold/state';
import type { ListContentOwnedFilesFn, ReadFileFn } from './manifest/types';
import type { ProvenanceWriteFn } from './provenance/types';
import type { ReadProvenanceRecordsFn } from './scaffold/materialize';
import type { ReadTargetDirFn } from './commands/seed-repository';
import type { ReadTargetPathStateFn } from './commands/add-template';
import type {
  ReadProjectFileFn,
  WriteProjectFileFn,
  RemoveProjectFileFn,
  PresentAndGetApprovalFn,
  ChangeSet,
  ReadProvenanceFn,
} from './upgrade/types';

import { FsInventoryIndex } from './adapters/fs-inventory-index';
import { FsContentStore } from './adapters/fs-content-store';
import { FsSourceRegistry } from './adapters/fs-source-registry';
import type { SourceRegistryPort } from './inventory/SourceRegistry';
import { createFsReadContentItemsFn } from './adapters/fs-read-content-items';
import { createGithubFetchFn, resolveInventoryRoot } from './adapters/github-fetch';
import { createLocalFetchFn } from './adapters/local-fetch';
import { createFsListEntryFilesFn, createFsReadTargetDirFn } from './adapters/fs-target-dir';
import { readInstallRecord } from './ai-content/install-record';
import { rewriteBundleList } from './ai-content/rewrite-bundle-list';
import type { InstallRecordPort } from './commands/install-record-guard';
import { createFsReadTargetPathStateFn } from './adapters/fs-target-path';
import {
  createFsProvenanceWriteFn,
  readProvenanceRecords,
  createFsReadSingleProvenanceFn,
} from './adapters/provenance-io';
import {
  createFsWriteFileFn,
  createFsReadFileFn,
  createFsListContentOwnedFilesFn,
  createFsReadProjectFileFn,
  createFsWriteProjectFileFn,
  createFsRemoveProjectFileFn,
} from './adapters/fs-project-io';

// --- exit-code state machine (cpt-frontx-state-cli-invocation-run) ---

export const EXIT_SUCCESS = 0;
export const EXIT_USER_ERROR = 1;
export const EXIT_INTERNAL_ERROR = 2;

export type ExitCode = typeof EXIT_SUCCESS | typeof EXIT_USER_ERROR | typeof EXIT_INTERNAL_ERROR;

export interface CommandOutcome {
  exitCode: ExitCode;
  stdout?: string;
  stderr?: string;
}

// --- argv parse (cpt-frontx-algo-cli-invocation-parse-dispatch) ---

const KNOWN_COMMANDS = ['install', 'list', 'update-local', 'validate', 'seed', 'add', 'upgrade', 'uninstall', 'source', 'init'] as const;
export type KnownCommand = (typeof KNOWN_COMMANDS)[number];

const HELP_TOKENS = new Set(['help', '-h', '--help']);
const VERSION_TOKENS = new Set(['version', '-v', '--version']);

export interface ParsedInvocation {
  command: string | undefined;
  args: string[];
  helpRequested: boolean;
  versionRequested: boolean;
  unrecognized: boolean;
}

/**
 * cpt-frontx-algo-cli-invocation-parse-dispatch — parses the process
 * invocation into a leading command token and its remaining arguments.
 */
export function parseInvocation(argv: string[]): ParsedInvocation {
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-receive
  const [command, ...args] = argv;
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-receive

  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-parse
  // command + args are already split above; nothing further to parse.
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-parse

  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-if-help
  const helpRequested = command === undefined || HELP_TOKENS.has(command);
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-if-help

  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-if-version
  const versionRequested = command !== undefined && VERSION_TOKENS.has(command);
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-if-version

  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-if-unknown
  const unrecognized = !helpRequested && !versionRequested && !KNOWN_COMMANDS.includes(command as KnownCommand);
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-if-unknown

  return { command, args, helpRequested, versionRequested, unrecognized };
}

// --- usage/help (cpt-frontx-flow-cli-invocation-help) ---

export function usageText(): string {
  return [
    'Usage: frontx <command> [args]',
    '',
    'Commands:',
    '  install <spec>                          Install a template from a source-spec',
    '  list [--json]                           List installed templates (--json: one record per entry)',
    '  update-local <identity> <spec>          Update a locally installed template',
    // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-usage-uninstall
    '  uninstall <identity>                    Remove an installed template from the local inventory',
    // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-usage-uninstall
    // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-usage-source
    '  source add <address>                    Register a template source (host:owner/repo@ref)',
    '  source list [--json]                    List registered template sources',
    '  source refresh [name] [--json]          Fetch the templates of every registered source, or of one (--json: one record per source)',
    '  source remove <name> [--with-templates] Remove a registered template source (its templates are kept unless --with-templates)',
    // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-usage-source
    '  validate <templateDir>                  Validate a template manifest for publication',
    '  seed <templateRef> <targetDir>          Seed a new repository from a template',
    '  add <templateRef> <targetDir>           Add a template into an existing repository',
    '  upgrade <projectRoot> <targetVersion> [--yes] [--json]  Upgrade an applied template',
    '  init [dir] [--tool <key>]               Install or refresh the AI tooling content in a project',
    '  help                                    Show this usage summary',
    '  version                                 Print the installed CLI version',
    '',
    'A source-spec is host:owner/repo[//subtree]@ref — the optional //subtree',
    'addresses a template that occupies a subdirectory of a repository.',
    'A template is identified by the name its own manifest declares, which is what',
    'list reports and what seed, add and update-local expect.',
    '',
  ].join('\n');
}

// --- adapter wiring (Phases 9-10 concrete I/O adapters + fs-project-io glue) ---

export interface CliDeps {
  inventory: TemplateInventory;
  sources: SourceRegistryPort;
  fetchFn: FetchFn;
  readContentFn: ReadContentItemsFn;
  writeFileFn: WriteFileFn;
  readFileFn: ReadFileFn;
  listContentOwnedFilesFn: ListContentOwnedFilesFn;
  provenanceWriteFn: ProvenanceWriteFn;
  readProvenanceRecordsFn: ReadProvenanceRecordsFn;
  readTargetDirFn: ReadTargetDirFn;
  readTargetPathStateFn: ReadTargetPathStateFn;
  readSingleProvenanceFn: ReadProvenanceFn;
  readProjectFile: ReadProjectFileFn;
  writeProjectFile: WriteProjectFileFn;
  removeProjectFile: RemoveProjectFileFn;
  presentAndGetApproval: PresentAndGetApprovalFn;
  initDeps: InitDeps;
  /** The install-record port the seed and add guards read; absent means nothing is recorded. */
  installRecordPort?: InstallRecordPort;
}

/** Assembles the real, fs/network-backed dependency set for the `frontx` executable. */
export function createRealDeps(): CliDeps {
  const inventoryRoot = resolveInventoryRoot();
  const inventory = new TemplateInventory(new FsInventoryIndex(inventoryRoot), new FsContentStore(inventoryRoot));
  return {
    inventory,
    sources: new FsSourceRegistry(inventoryRoot),
    // TEST-ONLY offline hook: when `FRONTX_TEST_LOCAL_SOURCE_DIR` is set,
    // `install`/`update-local`/`upgrade` resolve against that local directory
    // instead of the network, via the SAME `FetchFn` seam. Unset, this is
    // byte-for-byte the production GitHub-fetch path. Not product behavior.
    fetchFn: process.env.FRONTX_TEST_LOCAL_SOURCE_DIR
      ? createLocalFetchFn(process.env.FRONTX_TEST_LOCAL_SOURCE_DIR)
      : createGithubFetchFn({ token: process.env.GITHUB_TOKEN }),
    readContentFn: createFsReadContentItemsFn(inventoryRoot),
    writeFileFn: createFsWriteFileFn(),
    readFileFn: createFsReadFileFn(),
    listContentOwnedFilesFn: createFsListContentOwnedFilesFn(),
    provenanceWriteFn: createFsProvenanceWriteFn(),
    readProvenanceRecordsFn: readProvenanceRecords,
    readTargetDirFn: createFsReadTargetDirFn(),
    readTargetPathStateFn: createFsReadTargetPathStateFn(),
    readSingleProvenanceFn: createFsReadSingleProvenanceFn(),
    readProjectFile: createFsReadProjectFileFn(),
    writeProjectFile: createFsWriteProjectFileFn(),
    removeProjectFile: createFsRemoveProjectFileFn(),
    presentAndGetApproval: createInteractiveApproval(),
    installRecordPort: createInstallRecordPort(),
    initDeps: {
      fs: createFsAiContentFs(),
      cwd: process.cwd(),
      version: readCliVersion(),
      bundledDir: bundledContentDir(),
      validateManifest: (manifest, contentRoot) =>
        validateContentManifest(manifest as ContentManifest, { contentRoot, contentRootKind: 'installed' }),
      readProvenanceRecords,
    },
  };
}

/** The real install-record port: the record under its own path guard, and the recursive listing of one entry. */
function createInstallRecordPort(): InstallRecordPort {
  const aiFs = createFsAiContentFs();
  return {
    readRecord: (targetDir) => readInstallRecord(targetDir, aiFs),
    listEntryFiles: createFsListEntryFilesFn(),
    rewriteBundleList: (projectDir) => rewriteBundleList(projectDir, { fs: aiFs, readProvenanceRecords }),
  };
}

/** The success outcome of seed and add: the result message, and each warning of the bundle-list rewrite on stderr; the apply stands. */
function applySuccessOutcome(result: { message: string; warnings: string[] }): CommandOutcome {
  return {
    exitCode: EXIT_SUCCESS,
    stdout: result.message,
    ...(result.warnings.length > 0 ? { stderr: result.warnings.join('\n') } : {}),
  };
}

/** The version of the running CLI, read from its own manifest (see `versionOutcome`). */
function readCliVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return manifest.version;
}

/** Prints the reviewable change set and prompts on stdin for approval. */
function createInteractiveApproval(): PresentAndGetApprovalFn {
  return async function presentAndGetApproval(changeSet: ChangeSet): Promise<'approved' | 'declined'> {
    process.stdout.write(`${JSON.stringify(changeSet, null, 2)}\n`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await rl.question('Apply this change set? [y/N] ');
      return answer.trim().toLowerCase() === 'y' ? 'approved' : 'declined';
    } finally {
      rl.close();
    }
  };
}

// --- `--json` command-surface handshake (cpt-frontx-dod-ai-upgrade-orchestration-single-engine) ---
//
// The AI Tooling Framework (`@gears-frontx/ai-tooling`)
// coordinates with this CLI over its COMMAND SURFACE only (DESIGN §3.4) — it
// never imports this package. `frontx list --json` (dispatched above) answers
// what is installed; the handshake below is the upgrade path's protocol, which
// needs more than one line because the engine pauses mid-run for a decision:
// one JSON line carrying the raw change set BEFORE approval, one decision
// line read back from stdin, and one final JSON line carrying the
// `{ ok, status, message? }` result.

/** Writes the raw change set as ONE JSON line to stdout and reads ONE decision line from stdin. */
function createJsonApproval(): PresentAndGetApprovalFn {
  return async function presentAndGetApprovalJson(changeSet: ChangeSet): Promise<'approved' | 'declined'> {
    process.stdout.write(`${JSON.stringify({ changeSet })}\n`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    try {
      const answer = await rl.question('');
      return answer.trim().toLowerCase() === 'approved' ? 'approved' : 'declined';
    } finally {
      rl.close();
    }
  };
}

// --- dispatch (cpt-frontx-flow-cli-invocation-run-command) ---

/**
 * ADR-0010 requires the pre-flight conflict report to name "each contested
 * ground and its contesting templates" (`scaffold/conflict.ts` — the SOLE
 * authority that produces `BoundaryConflictEntry[]`). `seed`/`add` already
 * carry that detail on their `conflict` outcome, but until now this CLI
 * layer dropped it on the floor and printed only the generic abort message
 * — the refusal never actually named ground or contestants. One line per
 * conflict, appended to stderr below the generic message.
 */
function formatConflictDetails(conflicts: BoundaryConflictEntry[]): string {
  return conflicts
    .map((c) => `  ground "${c.ground}" contested by: ${c.contestants.join(', ')}`)
    .join('\n');
}

// review #500 (fix 3/3): reads the SAME provenance SET
// `createFsReadSingleProvenanceFn` bridges down to one record, so this
// diagnostic can be produced HERE — where every other `upgrade` message is
// decided — without the single-record bridge itself deciding to print
// anything. `undefined` when there is nothing to report (zero or one
// record): callers append this into an existing message only when present.
async function formatMultiRecordUpgradeNotice(
  projectRoot: string,
  readProvenanceRecordsFn: ReadProvenanceRecordsFn,
): Promise<string | undefined> {
  const records = await readProvenanceRecordsFn(projectRoot);
  if (records.length <= 1) return undefined;
  const [selected, ...rest] = records;
  const others = rest.map((record) => record.templateIdentity).join(', ');
  return (
    `[frontx] Multiple provenance records found; this repository has more than one applied ` +
    `template. Upgrade targets the first-applied one ("${selected.templateIdentity}") — ` +
    `per-template target selection is not yet supported, so the other applied template(s) ` +
    `(${others}) cannot be selected for this upgrade.`
  );
}

function joinNoticeAndMessage(notice: string | undefined, message: string | undefined): string | undefined {
  return notice && message ? `${notice}\n${message}` : (notice ?? message);
}

function formatInstallResult(result: InstallCommandResult): CommandOutcome {
  if (!result.ok) return { exitCode: EXIT_USER_ERROR, stderr: result.message };
  const discoveryLine =
    result.discovery && result.discovery.triggered
      ? ` (AI-extension discovery: ${result.discovery.errorCount ?? 0} error(s))`
      : '';
  return { exitCode: EXIT_SUCCESS, stdout: `${result.message}${discoveryLine}` };
}

/**
 * cpt-frontx-flow-cli-invocation-run-command / cpt-frontx-algo-cli-invocation-parse-dispatch
 * — dispatches ONE recognized command to the internal component that owns
 * its behavior, by canonical flow ID, and maps the outcome to an exit code.
 * Adds no second dispatch path; redefines no command behavior.
 */
export async function runCommand(command: KnownCommand, args: string[], deps: CliDeps): Promise<CommandOutcome> {
  // Each case below both dispatches (inst-pd-dispatch) and, in the same
  // return statement, maps the dispatched behavior's outcome to an exit
  // code (inst-pd-map-outcome) and returns it (inst-pd-return-exit) — the
  // three instructions are fused at this code's granularity by design (one
  // dispatch call immediately followed by its outcome mapping and return).
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-dispatch
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-map-outcome
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-exit
  switch (command) {
    // dispatch -> cpt-frontx-flow-template-resolution-install (installCommand)
    case 'install': {
      const [spec] = args;
      if (!spec) return { exitCode: EXIT_USER_ERROR, stderr: 'install requires a <spec> argument.' };
      const result = await installCommand(spec, deps.inventory, deps.fetchFn);
      return formatInstallResult(result);
    }

    // dispatch -> cpt-frontx-flow-template-resolution-list (listCommand)
    case 'list': {
      // @cpt-begin:cpt-frontx-flow-template-resolution-list:p1:inst-list-check-args
      // `list` takes no positional argument and one recognized flag, so anything
      // else is refused rather than ignored. Ignoring it ran a near-miss like
      // `--jsonl` straight into the HUMAN output at exit 0 — a caller parsing
      // that stream sees a successful command and unparseable output, which is
      // worse than a refusal it can act on.
      //
      // A REPEATED `--json` is accepted, not an error: it names the same form
      // unambiguously, every mainstream CLI tolerates a repeated flag, and
      // refusing it would break a caller that appends to an argv list for no
      // gain in safety.
      const unknownArgs = args.filter((arg) => arg !== '--json');
      if (unknownArgs.length > 0) {
        // @cpt-begin:cpt-frontx-flow-template-resolution-list:p1:inst-list-abort-unknown-arg
        return {
          exitCode: EXIT_USER_ERROR,
          stderr: `Unrecognized argument(s) for list: ${unknownArgs.join(', ')}. Usage: frontx list [--json]`,
        };
        // @cpt-end:cpt-frontx-flow-template-resolution-list:p1:inst-list-abort-unknown-arg
      }
      // @cpt-end:cpt-frontx-flow-template-resolution-list:p1:inst-list-check-args

      // @cpt-begin:cpt-frontx-flow-template-resolution-list:p1:inst-list-invoke
      const jsonMode = args.includes('--json');
      // @cpt-end:cpt-frontx-flow-template-resolution-list:p1:inst-list-invoke
      const entries = await listCommand(deps.inventory, { withDescriptions: jsonMode });
      // @cpt-begin:cpt-frontx-flow-template-resolution-list:p1:inst-list-format-machine
      // ONE JSON line in the envelope F10 §1.5 fixes, matching the `frontx
      // upgrade --json` handshake's final result line, so the AI Tooling
      // Framework obtains the selectable set over the same command
      // surface it already speaks (DESIGN §3.4) and never by reading this CLI's
      // inventory storage. An empty inventory is an empty `templates`
      // collection, not the human-facing message.
      if (jsonMode) {
        return { exitCode: EXIT_SUCCESS, stdout: JSON.stringify(listJsonEnvelope(entries)) };
      }
      // @cpt-end:cpt-frontx-flow-template-resolution-list:p1:inst-list-format-machine
      const stdout =
        entries.length === 0
          ? 'No templates installed.'
          : entries.map((e) => `${e.name}@${e.ref} (${e.source})`).join('\n');
      return { exitCode: EXIT_SUCCESS, stdout };
    }

    // dispatch -> cpt-frontx-flow-template-resolution-update-local (updateLocalCommand)
    case 'update-local': {
      const [name, spec] = args;
      if (!name || !spec) {
        return { exitCode: EXIT_USER_ERROR, stderr: 'update-local requires <identity> and <spec> arguments.' };
      }
      const result = await updateLocalCommand(name, spec, deps.inventory, deps.fetchFn);
      if (!result.ok) return { exitCode: EXIT_USER_ERROR, stderr: result.message };
      return { exitCode: EXIT_SUCCESS, stdout: result.message };
    }

    // dispatch -> cpt-frontx-flow-template-resolution-uninstall (uninstallCommand)
    // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-uninstall
    case 'uninstall': {
      const [identity, ...extra] = args;
      if (!identity || extra.length > 0) {
        return { exitCode: EXIT_USER_ERROR, stderr: 'Usage: frontx uninstall <identity>' };
      }
      // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-invoke
      const result = await uninstallCommand(identity, deps.inventory);
      // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-invoke
      if (!result.ok) return { exitCode: EXIT_USER_ERROR, stderr: result.message };
      return { exitCode: EXIT_SUCCESS, stdout: result.message };
    }
    // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-uninstall

    // dispatch -> cpt-frontx-flow-template-sources-{add,list,refresh,remove,remove-with-templates}
    case 'source': {
      const [sub, ...rest] = args;
      const usage =
        'Usage: frontx source add <address> | source list [--json] | source refresh [name] [--json] | source remove <name> [--with-templates]';
      switch (sub) {
        // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-add
        case 'add': {
          if (rest.length !== 1 || rest[0].startsWith('-')) {
            return { exitCode: EXIT_USER_ERROR, stderr: 'Usage: frontx source add <address>' };
          }
          // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-invoke
          const result = sourceAddCommand(rest[0], deps.sources);
          // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-invoke
          if (!result.ok) return { exitCode: EXIT_USER_ERROR, stderr: result.message };
          return { exitCode: EXIT_SUCCESS, stdout: result.message };
        }
        // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-add
        // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-list
        case 'list': {
          const unknown = rest.filter((arg) => arg !== '--json');
          if (unknown.length > 0) {
            return { exitCode: EXIT_USER_ERROR, stderr: 'Usage: frontx source list [--json]' };
          }
          // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-invoke
          const result = sourceListCommand(deps.sources, rest.includes('--json'));
          // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-invoke
          return { exitCode: EXIT_SUCCESS, stdout: result.message };
        }
        // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-list
        // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-refresh
        case 'refresh': {
          const refreshArgs = rest.filter((arg) => arg !== '--json');
          if (refreshArgs.length > 1 || refreshArgs.some((arg) => arg.startsWith('-'))) {
            return { exitCode: EXIT_USER_ERROR, stderr: 'Usage: frontx source refresh [name] [--json]' };
          }
          // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-invoke
          const result = await sourceRefreshCommand(
            refreshArgs[0],
            rest.includes('--json'),
            deps.sources,
            deps.inventory,
            deps.fetchFn,
          );
          // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-invoke
          if (result.reported) {
            // The report always goes to stdout (a `--json` consumer parses it); a failed source makes the exit non-zero.
            return result.ok
              ? { exitCode: EXIT_SUCCESS, stdout: result.message }
              : { exitCode: EXIT_USER_ERROR, stdout: result.message, stderr: 'One or more sources failed to refresh.' };
          }
          if (!result.ok) return { exitCode: EXIT_USER_ERROR, stderr: result.message };
          return { exitCode: EXIT_SUCCESS, stdout: result.message };
        }
        // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-refresh
        // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-remove
        case 'remove': {
          const removeArgs = rest.filter((arg) => arg !== '--with-templates');
          if (removeArgs.length !== 1 || removeArgs[0].startsWith('-')) {
            return { exitCode: EXIT_USER_ERROR, stderr: 'Usage: frontx source remove <name> [--with-templates]' };
          }
          if (rest.includes('--with-templates')) {
            // @cpt-begin:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-remove-with-templates
            // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-invoke
            const cascade = await sourceRemoveWithTemplatesCommand(removeArgs[0], deps.sources, deps.inventory);
            // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-invoke
            // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-remove-with-templates
            if (!cascade.ok) return { exitCode: EXIT_USER_ERROR, stderr: cascade.message };
            return { exitCode: EXIT_SUCCESS, stdout: cascade.message };
          }
          // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-invoke
          const result = await sourceRemoveCommand(removeArgs[0], deps.sources, deps.inventory);
          // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-invoke
          if (!result.ok) return { exitCode: EXIT_USER_ERROR, stderr: result.message };
          return { exitCode: EXIT_SUCCESS, stdout: result.message };
        }
        // @cpt-end:cpt-frontx-algo-template-sources-dispatch-commands:p1:inst-disp-source-remove
        default:
          return { exitCode: EXIT_USER_ERROR, stderr: usage };
      }
    }

    // dispatch -> cpt-frontx-flow-ai-content-install-init (initCommand)
    case 'init': {
      const result = await initCommand(args, deps.initDeps);
      if (!result.ok) {
        return { exitCode: ['manifest-invalid', 'content-invalid', 'write-failed'].includes(result.reason) ? EXIT_INTERNAL_ERROR : EXIT_USER_ERROR, stderr: result.message };
      }
      return { exitCode: EXIT_SUCCESS, stdout: result.message };
    }

    // dispatch -> cpt-frontx-flow-template-manifest-validate-for-publication (validateCommand)
    case 'validate': {
      const [templateDir] = args;
      if (!templateDir) return { exitCode: EXIT_USER_ERROR, stderr: 'validate requires a <templateDir> argument.' };
      const result = await validateCommand(templateDir, deps.readFileFn, deps.listContentOwnedFilesFn);
      return {
        exitCode: result.exitCode === 0 ? EXIT_SUCCESS : EXIT_USER_ERROR,
        stdout: result.ok ? result.message : undefined,
        stderr: result.ok ? undefined : result.message,
      };
    }

    // dispatch -> cpt-frontx-flow-cli-scaffolding-seed-repository (seedRepository)
    case 'seed': {
      const [templateRef, targetDir] = args;
      if (!templateRef || !targetDir) {
        return { exitCode: EXIT_USER_ERROR, stderr: 'seed requires <templateRef> and <targetDir> arguments.' };
      }
      const lookupFn = (name: string): InventoryEntry | undefined => deps.inventory.lookup(name);
      // Resolved at this boundary, as `add` below also does, so both apply
      // commands report and record one form of the path. Every seed refusal
      // quotes it back verbatim, and a developer who typed `.` is told which
      // directory was refused rather than shown their own shorthand reflected
      // at them.
      const result = await seedRepository(
        templateRef,
        path.resolve(targetDir),
        lookupFn,
        deps.readContentFn,
        deps.writeFileFn,
        deps.provenanceWriteFn,
        deps.readTargetDirFn,
        deps.readProjectFile,
        deps.installRecordPort,
      );
      if (!result.ok) {
        const exitCode = result.reason === 'manifest-unreadable' || result.reason === 'provenance-failed'
          ? EXIT_INTERNAL_ERROR
          : EXIT_USER_ERROR;
        const stderr =
          result.reason === 'conflict'
            ? `${result.message}\n${formatConflictDetails(result.conflicts)}`
            : result.message;
        return { exitCode, stderr };
      }
      return applySuccessOutcome(result);
    }

    // dispatch -> cpt-frontx-flow-cli-scaffolding-add-template (addTemplate)
    case 'add': {
      const [templateRef, targetDir] = args;
      if (!templateRef || !targetDir) {
        return { exitCode: EXIT_USER_ERROR, stderr: 'add requires <templateRef> and <targetDir> arguments.' };
      }
      const lookupFn = (name: string): InventoryEntry | undefined => deps.inventory.lookup(name);
      // Resolved exactly as `seed` above resolves it: the two commands take the
      // same argument and write into the same project, so a path that renders
      // and records one way through one of them must do the same through the
      // other. `add` reads provenance from this path, joins writes onto it and
      // quotes it in its result, all of which seed already drives with a
      // resolved path.
      const result = await addTemplate(
        templateRef,
        path.resolve(targetDir),
        lookupFn,
        () => deps.inventory.list(),
        deps.readContentFn,
        deps.writeFileFn,
        deps.readProvenanceRecordsFn,
        deps.provenanceWriteFn,
        deps.readTargetPathStateFn,
        deps.readProjectFile,
        deps.installRecordPort,
      );
      if (!result.ok) {
        const exitCode = result.reason === 'manifest-unreadable' || result.reason === 'provenance-failed'
          ? EXIT_INTERNAL_ERROR
          : EXIT_USER_ERROR;
        const stderr =
          result.reason === 'conflict'
            ? `${result.message}\n${formatConflictDetails(result.conflicts)}`
            : result.message;
        return { exitCode, stderr };
      }
      return applySuccessOutcome(result);
    }

    // dispatch -> cpt-frontx-flow-upgrade-changeset-review-approval (upgradeCommand)
    case 'upgrade': {
      const [projectRoot, targetVersion, ...rest] = args;
      if (!projectRoot || !targetVersion) {
        return { exitCode: EXIT_USER_ERROR, stderr: 'upgrade requires <projectRoot> and <targetVersion> arguments.' };
      }
      const autoApprove = rest.includes('--yes');
      // `--json` switches the change-set-review handshake to the
      // machine-readable protocol the AI Tooling Framework's
      // `invokeUpgradeCommand` adapter parses over the command surface
      // (DESIGN §3.4; cpt-frontx-dod-ai-upgrade-orchestration-single-engine)
      // instead of the human-facing interactive prompt.
      const jsonMode = rest.includes('--json');
      // review #500 (fix 3/3): computed HERE, from the same SET-shaped read
      // the upgrade engine's single-record bridge (`createFsReadSingleProvenanceFn`)
      // uses internally, rather than left to that adapter to print — this is
      // the one place, like every other message on this command surface,
      // that decides what reaches the terminal. Suppressed entirely in
      // `--json` mode: the AI Tooling Framework's handshake (DESIGN §3.4) is
      // a minimal, fixed machine-readable protocol, and an unstructured
      // human-facing line has no well-formed place in it.
      const multiRecordNotice = await formatMultiRecordUpgradeNotice(projectRoot, deps.readProvenanceRecordsFn);
      const result = await upgradeCommand(projectRoot, targetVersion, {
        readProvenance: deps.readSingleProvenanceFn,
        fetchFn: deps.fetchFn,
        readProjectFile: deps.readProjectFile,
        // Not `deps.readContentFn`: that reads the local inventory, which
        // holds one version per template, while the engine diffs the two
        // versions it re-resolves through `deps.fetchFn` (#700).
        readContentItems: readResolvedContentItems,
        writeProjectFile: deps.writeProjectFile,
        removeProjectFile: deps.removeProjectFile,
        writeProvenance: deps.provenanceWriteFn,
        // The bundle-list rewrite the install-record port carries (the same one seed and add call).
        ...(deps.installRecordPort?.rewriteBundleList
          ? { rewriteBundleList: (root: string) => deps.installRecordPort!.rewriteBundleList!(root) }
          : {}),
        presentAndGetApproval: autoApprove
          ? async () => 'approved'
          : jsonMode
            ? createJsonApproval()
            : deps.presentAndGetApproval,
      });
      switch (result.status) {
        case 'applied':
        case 'declined':
          // A warning of the bundle-list rewrite does not fail the upgrade: it goes on stderr
          // with the success exit code. In `--json` mode the final result line carries a
          // `warnings` array only when there is a warning, so the line stays as it was without one.
          return {
            exitCode: EXIT_SUCCESS,
            stdout: jsonMode
              ? JSON.stringify({
                  ok: true,
                  status: result.status,
                  ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
                })
              : result.changeSetJson,
            stderr: jsonMode
              ? result.warnings.length > 0
                ? result.warnings.join('\n')
                : undefined
              : joinNoticeAndMessage(multiRecordNotice, result.warnings.join('\n') || undefined),
          };
        case 'resolution-failed':
          return {
            exitCode: EXIT_USER_ERROR,
            stderr: jsonMode
              ? JSON.stringify({ ok: false, status: result.status, message: result.message })
              : joinNoticeAndMessage(multiRecordNotice, result.message),
          };
        case 'apply-failed':
          return {
            exitCode: EXIT_INTERNAL_ERROR,
            stderr: jsonMode
              ? JSON.stringify({ ok: false, status: result.status, message: result.message })
              : joinNoticeAndMessage(multiRecordNotice, result.message),
          };
      }
    }
  }
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-exit
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-map-outcome
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-dispatch

  /* c8 ignore next -- exhaustive KnownCommand switch above always returns */
  throw new Error(`Unreachable: no dispatch case for command "${command as string}".`);
}

/**
 * cpt-frontx-flow-cli-invocation-help / cpt-frontx-algo-cli-invocation-parse-dispatch
 * — produces the usage summary for no-command, explicit help, and
 * unrecognized-command invocations, mapping each to its exit code.
 */
export function helpOutcome(parsed: ParsedInvocation): CommandOutcome {
  // @cpt-begin:cpt-frontx-flow-cli-invocation-help:p1:inst-help-invoke
  // entry: run() deferred here for no command, an explicit help request, or
  // an unrecognized command token (parsed by parseInvocation above).
  // @cpt-end:cpt-frontx-flow-cli-invocation-help:p1:inst-help-invoke

  // @cpt-begin:cpt-frontx-flow-cli-invocation-help:p1:inst-help-usage
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-help
  const usage = usageText();
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-help
  // @cpt-end:cpt-frontx-flow-cli-invocation-help:p1:inst-help-usage

  // @cpt-begin:cpt-frontx-flow-cli-invocation-help:p1:inst-help-return-success
  // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-help-success
  if (parsed.helpRequested) {
    return { exitCode: EXIT_SUCCESS, stdout: usage };
  }
  // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-help-success
  // @cpt-end:cpt-frontx-flow-cli-invocation-help:p1:inst-help-return-success

  // @cpt-begin:cpt-frontx-flow-cli-invocation-help:p1:inst-help-if-unrecognized
  // @cpt-begin:cpt-frontx-flow-cli-invocation-help:p1:inst-help-return-user-error
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-unknown
  // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-unknown
  return {
    exitCode: EXIT_USER_ERROR,
    stderr: `Unrecognized command: "${parsed.command}"\n\n${usage}`,
  };
  // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-unknown
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-unknown
  // @cpt-end:cpt-frontx-flow-cli-invocation-help:p1:inst-help-return-user-error
  // @cpt-end:cpt-frontx-flow-cli-invocation-help:p1:inst-help-if-unrecognized
}

/**
 * cpt-frontx-flow-cli-invocation-version — prints the version of the installed
 * package, read from its own manifest: `../package.json` resolves to the
 * package root from both `src/` and the published `dist/`.
 */
export function versionOutcome(): CommandOutcome {
  // @cpt-begin:cpt-frontx-flow-cli-invocation-version:p1:inst-version-invoke
  // entry: run() deferred here for an explicit version request (parsed by
  // parseInvocation above).
  // @cpt-end:cpt-frontx-flow-cli-invocation-version:p1:inst-version-invoke

  // @cpt-begin:cpt-frontx-flow-cli-invocation-version:p1:inst-version-read
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  // @cpt-end:cpt-frontx-flow-cli-invocation-version:p1:inst-version-read

  // @cpt-begin:cpt-frontx-flow-cli-invocation-version:p1:inst-version-return
  // @cpt-begin:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-version
  // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-version-success
  return { exitCode: EXIT_SUCCESS, stdout: manifest.version };
  // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-version-success
  // @cpt-end:cpt-frontx-algo-cli-invocation-parse-dispatch:p1:inst-pd-return-version
  // @cpt-end:cpt-frontx-flow-cli-invocation-version:p1:inst-version-return
}

/**
 * cpt-frontx-flow-cli-invocation-run-command — top-level run: parses the
 * invocation, defers to help on no-command/help/unrecognized-command
 * (cpt-frontx-flow-cli-invocation-help) and to the version on a version
 * request (cpt-frontx-flow-cli-invocation-version), otherwise dispatches to
 * the single command surface, and always returns a mapped exit code
 * (cpt-frontx-state-cli-invocation-run).
 */
export async function run(argv: string[], deps: CliDeps): Promise<CommandOutcome> {
  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-parse
  const parsed = parseInvocation(argv);
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-parse

  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-if-no-command
  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-defer-help
  if (parsed.helpRequested || parsed.unrecognized) {
    return helpOutcome(parsed);
  }
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-defer-help
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-if-no-command

  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-if-version
  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-defer-version
  if (parsed.versionRequested) {
    return versionOutcome();
  }
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-defer-version
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-if-version

  // The invocation parsed to a recognized command token and its arguments
  // (neither help-requested, version-requested nor unrecognized, having fallen
  // through the deferrals above) -> REQUESTED to PARSED.
  // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-parsed
  const recognizedCommand = parsed.command as KnownCommand;
  // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-req-parsed

  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-dispatch
  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-map-exit
  try {
    // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-parsed-dispatched
    const outcome = await runCommand(recognizedCommand, parsed.args, deps);
    // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-parsed-dispatched

    // The dispatched behavior's outcome — whichever exit code it carries —
    // realizes exactly one of the three DISPATCHED transitions below.
    // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-success
    // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-user-error
    // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-internal-error
    return outcome ?? { exitCode: EXIT_INTERNAL_ERROR, stderr: 'Command produced no outcome.' };
    // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-internal-error
    // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-user-error
    // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-success
  } catch (error) {
    // The dispatched behavior failed unexpectedly -> internal-error exit code.
    // @cpt-begin:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-internal-error
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: EXIT_INTERNAL_ERROR, stderr: message };
    // @cpt-end:cpt-frontx-state-cli-invocation-run:p1:inst-st-dispatched-internal-error
  }
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-map-exit
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-dispatch
}

// --- process entrypoint ---

/* c8 ignore start -- process wiring exercised by running the built binary, not unit tests */
async function main(): Promise<void> {
  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-invoke
  const argv = process.argv.slice(2);
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-invoke
  const deps = createRealDeps();
  const outcome = await run(argv, deps);
  if (outcome.stdout) process.stdout.write(`${outcome.stdout}\n`);
  if (outcome.stderr) process.stderr.write(`${outcome.stderr}\n`);
  // @cpt-begin:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-return
  process.exit(outcome.exitCode);
  // @cpt-end:cpt-frontx-flow-cli-invocation-run-command:p1:inst-run-return
}

// The global npm bin is a SYMLINK to this file, so `process.argv[1]` (the
// symlink path, e.g. .../bin/frontx) never equals `import.meta.url` (the real
// path, .../dist/cli.js) under a plain URL comparison — which made the globally
// installed CLI silently no-op. Resolve BOTH to real paths before comparing so
// the CLI actually runs when invoked through a symlinked global bin.
let isMainModule: boolean;
try {
  isMainModule =
    !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
} catch {
  isMainModule = false;
}
if (isMainModule || process.env.FRONTX_CLI_FORCE_MAIN === '1') {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(EXIT_INTERNAL_ERROR);
  });
}
/* c8 ignore stop */
