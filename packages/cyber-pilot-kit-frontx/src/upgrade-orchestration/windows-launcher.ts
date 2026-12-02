// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1
// Turns the `frontx` command into something `spawn` can start without a shell.
// On Windows Node does not launch `.cmd`/`.bat` files that way (nodejs.org
// child_process docs, "Spawning .bat and .cmd files on Windows"), and a shell
// would put the template name and origin on a command line. The shims the
// package managers write name the package's JavaScript entry relative to
// themselves (`%dp0%` in npm's, `%~dp0` in pnpm's and Yarn classic's), so the
// entry is read from there and run with the current Node. Yarn classic's global
// bin directory holds a one-line wrapper that calls the `.cmd` shim in its global
// `node_modules\.bin`; that wrapper is followed (at most MAX_SHIM_HOPS files,
// cycles refused) until a shim names the entry. Nothing else in a batch file is
// interpreted. Not verified on native Windows; the tests use shim text produced
// by the package managers' own writers.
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
// Yarn classic's global wrapper, exactly: `@"%~dp0\..\Data\global\node_modules\.bin\frontx.cmd"   %*`.
const SHIM_HOP = /^@?"%~?dp0%?[\\/]+([^"\r\n]+?\.cmd)"[ \t]*%\*[ \t]*\r?$/im;
const MAX_SHIM_HOPS = 3;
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
  const seen: string[] = [];
  for (let current = shim; ; ) {
    seen.push(current.toLowerCase());
    const text = env.readText(current);
    for (const match of text.matchAll(SHIM_ENTRY)) {
      const entry = win.resolve(win.dirname(current), match[1]!);
      if (!SCRIPT_EXTENSIONS.has(win.extname(entry).toLowerCase())) continue;
      if (!env.exists(entry)) throw new Error(`The JavaScript entry "${entry}" named by "${current}" does not exist; reinstall the CLI or ${JS_ENTRY_HINT}.`);
      return { command: env.execPath, args: [entry, ...args] };
    }
    const hop = SHIM_HOP.exec(text);
    if (hop === null || seen.length > MAX_SHIM_HOPS) {
      throw new Error(`"${current}" does not name a JavaScript entry this kit can run without a shell; ${JS_ENTRY_HINT}.`);
    }
    const next = win.resolve(win.dirname(current), hop[1]!);
    if (seen.includes(next.toLowerCase())) throw new Error(`"${current}" calls "${next}", which leads back to it; ${JS_ENTRY_HINT}.`);
    if (!env.exists(next)) throw new Error(`"${current}" calls "${next}", which does not exist; reinstall the CLI or ${JS_ENTRY_HINT}.`);
    current = next;
  }
}
// @cpt-end:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1:inst-spawn-command-surface
