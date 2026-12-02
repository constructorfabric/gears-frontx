// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1
//
// The kit spawns the `frontx` CLI without a shell. On Windows Node does not
// launch `.cmd`/`.bat` files that way (nodejs.org child_process docs, "Spawning
// .bat and .cmd files on Windows"), and `shell: true` would put the template
// name and origin on a command line, so the launcher resolves a shim to
// `node <entry.js>` instead. These tests run on any host: the Windows path
// semantics come from `path.win32` and the file system is a fixture map.
//
// Fixture provenance: every shim text below was written by the package manager's
// own writer, not by hand, on macOS with a target script starting `#!/usr/bin/env node`:
//   npm      cmd-shim 8.0.0 (the writer of npm 11.9)            `%dp0%` variable
//   pnpm     @zkochan/cmd-shim 9.0.8                            `%~dp0`
//   Yarn 1   the cmd-shim module inside yarn 1.22.22 lib/cli.js, run in isolation;
//            the global bin wrapper is the writer's output for a `.cmd` source,
//            renamed to `frontx.cmd` as Yarn's `initUpdateBins` does on win32.
// The shim BYTES are authentic; the install layouts around them (directory names)
// follow each manager's documented defaults. Nothing here ran on native Windows.
import { describe, it, expect } from 'vitest';
import { resolveLauncher, type LauncherEnv } from '../windows-launcher.js';

const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const ENTRY = '@gears-frontx\\cli\\dist\\cli.js';

const NPM_GLOBAL = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@gears-frontx\\cli\\dist\\cli.js\" %*\r\n";
const NPM_LOCAL = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\..\\@gears-frontx\\cli\\dist\\cli.js\" %*\r\n";
const PNPM_GLOBAL = "@SETLOCAL\r\n@IF EXIST \"%~dp0\\node.exe\" (\r\n  \"%~dp0\\node.exe\"  \"%~dp0\\global\\5\\node_modules\\.pnpm\\@gears-frontx+cli@0.4.0\\node_modules\\@gears-frontx\\cli\\dist\\cli.js\" %*\r\n) ELSE (\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  \"%~dp0\\global\\5\\node_modules\\.pnpm\\@gears-frontx+cli@0.4.0\\node_modules\\@gears-frontx\\cli\\dist\\cli.js\" %*\r\n)\r\n";
// Yarn 1: the shim of the package's own bin (used by a local install, and as the target of the global wrapper) ...
const YARN_BIN_SHIM = "@IF EXIST \"%~dp0\\node.exe\" (\r\n  \"%~dp0\\node.exe\"  \"%~dp0\\..\\@gears-frontx\\cli\\dist\\cli.js\" %*\r\n) ELSE (\r\n  @SETLOCAL\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  \"%~dp0\\..\\@gears-frontx\\cli\\dist\\cli.js\" %*\r\n)";
// ... and the wrapper in Yarn's global bin directory, which calls that shim.
const YARN_GLOBAL_WRAPPER = "@\"%~dp0\\..\\Data\\global\\node_modules\\.bin\\frontx.cmd\"   %*\r\n";

function envWith(files: Record<string, string>, pathEnv?: string, platform: NodeJS.Platform = 'win32'): LauncherEnv {
  return { platform, pathEnv, execPath: NODE, exists: (p) => p in files, readText: (p) => files[p]! };
}

const YARN_BIN = 'C:\\Users\\u\\AppData\\Local\\Yarn\\bin';
const YARN_GLOBAL_NM = 'C:\\Users\\u\\AppData\\Local\\Yarn\\Data\\global\\node_modules';

describe('resolveLauncher on Windows', () => {
  it.each([
    ['npm global', 'C:\\Users\\u\\AppData\\Roaming\\npm', NPM_GLOBAL, `C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\${ENTRY}`],
    ['npm local .bin', 'C:\\proj\\node_modules\\.bin', NPM_LOCAL, `C:\\proj\\node_modules\\${ENTRY}`],
    ['pnpm global', 'C:\\Users\\u\\AppData\\Local\\pnpm', PNPM_GLOBAL,
      `C:\\Users\\u\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\@gears-frontx+cli@0.4.0\\node_modules\\${ENTRY}`],
    ['Yarn classic local .bin', 'C:\\proj\\node_modules\\.bin', YARN_BIN_SHIM, `C:\\proj\\node_modules\\${ENTRY}`],
  ])('finds the CLI entry behind a %s shim on PATH and runs it with node', (_label, binDir, shim, expected) => {
    const files = { [`${binDir}\\frontx.cmd`]: shim, [expected]: '' };
    const out = resolveLauncher('frontx', ['upgrade', 'a', 'b', '--json'], envWith(files, `C:\\Windows;${binDir}`));
    expect(out).toEqual({ command: NODE, args: [expected, 'upgrade', 'a', 'b', '--json'] });
  });

  describe('Yarn classic global install (a wrapper in the bin directory that calls the shim in the global node_modules)', () => {
    const entry = `${YARN_GLOBAL_NM}\\${ENTRY}`;
    const files = {
      [`${YARN_BIN}\\frontx.cmd`]: YARN_GLOBAL_WRAPPER,
      [`${YARN_GLOBAL_NM}\\.bin\\frontx.cmd`]: YARN_BIN_SHIM,
      [entry]: '',
    };

    it('follows the wrapper to its shim and then to the JavaScript entry, keeping argv exactly', () => {
      const args = ['upgrade', 'a & calc', '"b" | x', '--json'];
      expect(resolveLauncher('frontx', args, envWith(files, YARN_BIN))).toEqual({ command: NODE, args: [entry, ...args] });
    });

    it('does the same for an explicit path to the wrapper', () => {
      expect(resolveLauncher(`${YARN_BIN}\\frontx.cmd`, ['x'], envWith(files))).toEqual({ command: NODE, args: [entry, 'x'] });
    });

    it('names the missing target shim instead of guessing', () => {
      const { [`${YARN_GLOBAL_NM}\\.bin\\frontx.cmd`]: _gone, ...rest } = files;
      expect(() => resolveLauncher('frontx', [], envWith(rest, YARN_BIN))).toThrow(/calls ".*\.bin\\frontx\.cmd", which does not exist.*frontxBin/s);
    });

    it('refuses a wrapper cycle', () => {
      const loop = {
        'C:\\a\\frontx.cmd': '@"%~dp0\\..\\b\\frontx.cmd"   %*\r\n',
        'C:\\b\\frontx.cmd': '@"%~dp0\\..\\a\\frontx.cmd"   %*\r\n',
      };
      expect(() => resolveLauncher('frontx', [], envWith(loop, 'C:\\a'))).toThrow(/leads back to it/);
    });

    it('stops after three shim files rather than following a long chain', () => {
      const chain = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((dir, i, all) => [
        `C:\\${dir}\\frontx.cmd`, i + 1 < all.length ? `@"%~dp0\\..\\${all[i + 1]}\\frontx.cmd"   %*\r\n` : YARN_BIN_SHIM,
      ]));
      expect(() => resolveLauncher('frontx', [], envWith(chain, 'C:\\a'))).toThrow(/does not name a JavaScript entry.*frontxBin/s);
    });

    it('does not interpret anything else a batch file can say', () => {
      for (const text of ['@echo hi\r\n', '@call "%~dp0\\..\\x\\frontx.cmd" %*\r\n', '@"%~dp0\\..\\x\\frontx.cmd" --flag %*\r\n']) {
        expect(() => resolveLauncher('frontx', [], envWith({ 'C:\\a\\frontx.cmd': text }, 'C:\\a'))).toThrow(/does not name a JavaScript entry/);
      }
    });
  });

  it('resolves an explicit frontx.cmd path the same way instead of spawning the .cmd', () => {
    const dir = 'C:\\tools\\frontx';
    const entry = `${dir}\\node_modules\\${ENTRY}`;
    const files = { [`${dir}\\frontx.cmd`]: NPM_GLOBAL, [entry]: '' };
    expect(resolveLauncher(`${dir}\\frontx.cmd`, ['x'], envWith(files))).toEqual({ command: NODE, args: [entry, 'x'] });
  });

  it('runs an explicit JavaScript entry with node and leaves an .exe alone', () => {
    expect(resolveLauncher('C:\\cli\\dist\\cli.js', ['x'], envWith({}))).toEqual({ command: NODE, args: ['C:\\cli\\dist\\cli.js', 'x'] });
    expect(resolveLauncher('C:\\cli\\frontx.exe', ['x'], envWith({}))).toEqual({ command: 'C:\\cli\\frontx.exe', args: ['x'] });
  });

  it('passes shell metacharacters through as one argv item each, never through a command line', () => {
    const dir = 'C:\\bin';
    const entry = `${dir}\\node_modules\\${ENTRY}`;
    const files = { [`${dir}\\frontx.cmd`]: NPM_GLOBAL, [entry]: '' };
    const out = resolveLauncher('frontx', ['upgrade', 'a & calc', '"b" | x', '--json'], envWith(files, dir));
    expect(out.command).toBe(NODE);
    expect(out.args).toEqual([entry, 'upgrade', 'a & calc', '"b" | x', '--json']);
  });

  it('names the gap instead of guessing when no shim is on PATH, the shim has no JS entry, or the entry is gone', () => {
    expect(() => resolveLauncher('frontx', [], envWith({}, 'C:\\a;C:\\b'))).toThrow(/Cannot find "frontx.cmd" on PATH/);
    const dir = 'C:\\bin';
    expect(() => resolveLauncher('frontx', [], envWith({ [`${dir}\\frontx.cmd`]: '@echo hi' }, dir))).toThrow(/JavaScript entry.*frontxBin/s);
    const gone = { [`${dir}\\frontx.cmd`]: NPM_GLOBAL };
    expect(() => resolveLauncher('frontx', [], envWith(gone, dir))).toThrow(/does not exist/);
  });

  it('leaves every command untouched on other platforms', () => {
    expect(resolveLauncher('frontx', ['a'], envWith({}, undefined, 'linux'))).toEqual({ command: 'frontx', args: ['a'] });
  });
});
