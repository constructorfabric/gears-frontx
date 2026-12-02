// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1
// Turns the `frontx` command into something `spawn` can start without a shell.
// On Windows Node does not launch `.cmd`/`.bat` files that way (nodejs.org
// child_process docs, "Spawning .bat and .cmd files on Windows"), and a shell
// would put the template name and origin on a command line. npm, pnpm and Yarn
// classic all install `frontx` as a cmd-shim whose last line names the package's
// JavaScript entry relative to the shim, so the entry is read from there and run
// with the current Node. Not verified on native Windows; see the unit tests.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface LauncherEnv {
  platform: NodeJS.Platform;
  /** The `PATH` value, searched for a bare command name. */
  pathEnv: string | undefined;
  /** The Node that runs the entry; the CLI requires the same engine range as this kit. */
  execPath: string;
  exists(file: string): boolean;
  readText(file: string): string;
}

export interface ResolvedLauncher {
  command: string;
  args: string[];
}

export const processLauncherEnv = (): LauncherEnv => ({
  platform: process.platform,
  pathEnv: process.env.PATH,
  execPath: process.execPath,
  exists: existsSync,
  readText: (file) => readFileSync(file, 'utf8'),
});

const SCRIPT_EXTENSIONS = new Set(['.js', '.cjs', '.mjs']);
// `"%dp0%\…\cli.js"` (npm, pnpm) or `"%~dp0\…\cli.js"` (older cmd-shim, Yarn classic).
const SHIM_ENTRY = /"%~?dp0%?[\\/]+([^"\r\n]+?\.[cm]?js)"/gi;
const JS_ENTRY_HINT = 'pass frontxBin as the path of the CLI package\'s JavaScript entry (for example <package>\\dist\\cli.js)';

// @cpt-begin:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1:inst-spawn-command-surface
function locate(shim: string, env: LauncherEnv): string | undefined {
  const win = path.win32;
  if (win.dirname(shim) !== '.') return env.exists(win.resolve(shim)) ? win.resolve(shim) : undefined;
  for (const directory of (env.pathEnv ?? '').split(';')) {
    const candidate = directory === '' ? undefined : win.join(directory, shim);
    if (candidate !== undefined && env.exists(candidate)) return candidate;
  }
  return undefined;
}
// @cpt-end:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1:inst-spawn-command-surface

// @cpt-begin:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1:inst-spawn-command-surface
export function resolveLauncher(command: string, args: string[], env: LauncherEnv = processLauncherEnv()): ResolvedLauncher {
  if (env.platform !== 'win32') return { command, args };
  const win = path.win32;
  const extension = win.extname(command).toLowerCase();
  if (SCRIPT_EXTENSIONS.has(extension)) return { command: env.execPath, args: [command, ...args] };
  if (extension === '.exe' || extension === '.com') return { command, args };

  const shimName = extension === '.cmd' || extension === '.bat' ? command : `${command}.cmd`;
  const shim = locate(shimName, env);
  if (shim === undefined) throw new Error(`Cannot find "${shimName}" on PATH; ${JS_ENTRY_HINT}.`);
  const text = env.readText(shim);
  for (const match of text.matchAll(SHIM_ENTRY)) {
    const entry = win.resolve(win.dirname(shim), match[1]!);
    if (!SCRIPT_EXTENSIONS.has(win.extname(entry).toLowerCase())) continue;
    if (!env.exists(entry)) throw new Error(`The JavaScript entry "${entry}" named by "${shim}" does not exist; reinstall the CLI or ${JS_ENTRY_HINT}.`);
    return { command: env.execPath, args: [entry, ...args] };
  }
  throw new Error(`"${shim}" does not name a JavaScript entry this kit can run without a shell; ${JS_ENTRY_HINT}.`);
}
// @cpt-end:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1:inst-spawn-command-surface
