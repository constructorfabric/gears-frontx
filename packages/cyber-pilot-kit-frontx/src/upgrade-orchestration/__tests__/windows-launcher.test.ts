// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1
//
// The kit spawns the `frontx` CLI without a shell. On Windows Node does not
// launch `.cmd`/`.bat` files that way (nodejs.org child_process docs, "Spawning
// .bat and .cmd files on Windows"), and `shell: true` would put the template
// name and origin on a command line, so the launcher resolves a shim to
// `node <entry.js>` instead. These tests run on any host: the Windows path
// semantics come from `path.win32` and the file system is a fixture map.
// Shim texts follow the cmd-shim template npm, pnpm and Yarn classic share;
// they are modeled on that template, not captured from native Windows installs.
import { describe, it, expect } from 'vitest';
import { resolveLauncher, type LauncherEnv } from '../windows-launcher.js';

const NODE = 'C:\\Program Files\\nodejs\\node.exe';

function shimOf(target: string, style: '%dp0%' | '%~dp0'): string {
  return [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    `IF EXIST "${style}\\node.exe" (`,
    `  SET "_prog=${style}\\node.exe"`,
    ') ELSE (',
    '  SET "_prog=node"',
    ')',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "${style}\\${target}" %*`,
  ].join('\r\n');
}

function envWith(files: Record<string, string>, pathEnv?: string, platform: NodeJS.Platform = 'win32'): LauncherEnv {
  return { platform, pathEnv, execPath: NODE, exists: (p) => p in files, readText: (p) => files[p]! };
}

const ENTRY = '@gears-frontx\\cli\\dist\\cli.js';

describe('resolveLauncher on Windows', () => {
  it.each([
    ['npm global', 'C:\\Users\\u\\AppData\\Roaming\\npm', `node_modules\\${ENTRY}`, '%dp0%', `C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\${ENTRY}`],
    ['npm local .bin', 'C:\\proj\\node_modules\\.bin', `..\\${ENTRY}`, '%dp0%', `C:\\proj\\node_modules\\${ENTRY}`],
    ['pnpm global', 'C:\\Users\\u\\AppData\\Local\\pnpm', `global\\5\\node_modules\\.pnpm\\@gears-frontx+cli@0.4.0\\node_modules\\${ENTRY}`, '%dp0%',
      `C:\\Users\\u\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\@gears-frontx+cli@0.4.0\\node_modules\\${ENTRY}`],
    ['Yarn classic global', 'C:\\Users\\u\\AppData\\Local\\Yarn\\bin', `..\\Data\\global\\node_modules\\${ENTRY}`, '%~dp0',
      `C:\\Users\\u\\AppData\\Local\\Yarn\\Data\\global\\node_modules\\${ENTRY}`],
  ])('finds the CLI entry behind a %s shim on PATH and runs it with node', (_label, binDir, target, style, expected) => {
    const files = { [`${binDir}\\frontx.cmd`]: shimOf(target, style as '%dp0%' | '%~dp0'), [expected]: '' };
    const out = resolveLauncher('frontx', ['upgrade', 'a', 'b', '--json'], envWith(files, `C:\\Windows;${binDir}`));
    expect(out).toEqual({ command: NODE, args: [expected, 'upgrade', 'a', 'b', '--json'] });
  });

  it('resolves an explicit frontx.cmd path the same way instead of spawning the .cmd', () => {
    const dir = 'C:\\tools\\frontx';
    const entry = `${dir}\\node_modules\\${ENTRY}`;
    const files = { [`${dir}\\frontx.cmd`]: shimOf(`node_modules\\${ENTRY}`, '%dp0%'), [entry]: '' };
    expect(resolveLauncher(`${dir}\\frontx.cmd`, ['x'], envWith(files))).toEqual({ command: NODE, args: [entry, 'x'] });
  });

  it('runs an explicit JavaScript entry with node and leaves an .exe alone', () => {
    expect(resolveLauncher('C:\\cli\\dist\\cli.js', ['x'], envWith({}))).toEqual({ command: NODE, args: ['C:\\cli\\dist\\cli.js', 'x'] });
    expect(resolveLauncher('C:\\cli\\frontx.exe', ['x'], envWith({}))).toEqual({ command: 'C:\\cli\\frontx.exe', args: ['x'] });
  });

  it('passes shell metacharacters through as one argv item each, never through a command line', () => {
    const dir = 'C:\\bin';
    const entry = `${dir}\\node_modules\\${ENTRY}`;
    const files = { [`${dir}\\frontx.cmd`]: shimOf(`node_modules\\${ENTRY}`, '%dp0%'), [entry]: '' };
    const out = resolveLauncher('frontx', ['upgrade', 'a & calc', '"b" | x', '--json'], envWith(files, dir));
    expect(out.command).toBe(NODE);
    expect(out.args).toEqual([entry, 'upgrade', 'a & calc', '"b" | x', '--json']);
  });

  it('names the gap instead of guessing when no shim is on PATH, the shim has no JS entry, or the entry is gone', () => {
    expect(() => resolveLauncher('frontx', [], envWith({}, 'C:\\a;C:\\b'))).toThrow(/Cannot find "frontx.cmd" on PATH/);
    const dir = 'C:\\bin';
    expect(() => resolveLauncher('frontx', [], envWith({ [`${dir}\\frontx.cmd`]: '@echo hi' }, dir))).toThrow(/JavaScript entry.*frontxBin/s);
    const gone = { [`${dir}\\frontx.cmd`]: shimOf(`node_modules\\${ENTRY}`, '%dp0%') };
    expect(() => resolveLauncher('frontx', [], envWith(gone, dir))).toThrow(/does not exist/);
  });

  it('leaves every command untouched on other platforms', () => {
    expect(resolveLauncher('frontx', ['a'], envWith({}, undefined, 'linux'))).toEqual({ command: 'frontx', args: ['a'] });
  });
});
