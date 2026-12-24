// The one place the contract tooling learns WHICH kit it is describing.
//
// Everything the harness used to assume about this package - the vendor
// namespace its identifiers are built on, the libraries whose props count as
// the kit's API, where components and the kit-owned contract data live, which
// tsconfig the extractor reads - is a field of KitConfig. With no
// configuration file the fields are this package's own values, so the kit the
// harness was written for needs no file and compiles to what it always did.
//
// Another kit states its own values in ONE file at its root,
// `contracts.config.json`, read once per process. The kit root is the nearest
// directory holding that file, walking up from the working directory no
// further than the package the working directory is in, and this package when
// there is none. Nothing else in the tooling reads an environment variable, a flag or a
// second file to decide any of this.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT_CONFIG_FILE = 'contracts.config.json';

// How a component directory's entry file is named: after the directory itself
// (`button/button.tsx`) or after the directory in PascalCase (`chip/Chip.tsx`).
export type ComponentFileNaming = 'kebab' | 'pascal';

export interface KitConfig {
  // Absolute path of the kit package. Never written in the file: it is where
  // the file was found.
  kitRoot: string;
  // The `vendor.package` every identifier of this kit is built on - the
  // component type, each component instance, the props, element and
  // vocabulary types.
  vendorPackage: string;
  // The word every schema title starts with (`UiKit Button`).
  titlePrefix: string;
  // Kit-relative directory holding one directory per component.
  componentsDir: string;
  componentFile: ComponentFileNaming;
  // Kit-relative directory holding the contract data the KIT owns: the
  // component type, `vocabulary/`, `elements/`, the enrolled list and the
  // attestation claim list. For this package it is also where the tooling
  // lives; for another kit the tooling is a dependency and this is not.
  contractsDir: string;
  // Kit-relative tsconfig whose compiler options the extractor reads.
  tsconfig: string;
  // Package path prefixes (`@base-ui/react/`) whose declared props are the
  // kit's API. A prop declared in a package on neither list stays refused.
  primitiveLibraries: string[];
  wrappedLibraries: string[];
}

// What a configuration file may state. The two identity fields are required:
// a file exists because the kit is not this one, and a kit that left either
// out would publish contracts under this package's name.
export interface KitConfigFile {
  vendorPackage: string;
  titlePrefix: string;
  componentsDir?: string;
  componentFile?: ComponentFileNaming;
  contractsDir?: string;
  tsconfig?: string;
  // ADDED to the built-in lists, never replacing them.
  primitiveLibraries?: string[];
  wrappedLibraries?: string[];
}

const HARNESS_KIT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-defaults
export const DEFAULT_PRIMITIVE_LIBRARIES: readonly string[] = ['@base-ui/react/', '@shadcn/react/'];
export const DEFAULT_WRAPPED_LIBRARIES: readonly string[] = ['recharts/', 'react-day-picker/', 'cmdk/', 'react-resizable-panels/'];

export function defaultKitConfig(kitRoot: string = HARNESS_KIT_ROOT): KitConfig {
  return {
    kitRoot,
    vendorPackage: 'frontx.uikit',
    titlePrefix: 'UiKit',
    componentsDir: 'src/components',
    componentFile: 'kebab',
    contractsDir: 'scripts/contracts',
    tsconfig: 'tsconfig.src.json',
    primitiveLibraries: [...DEFAULT_PRIMITIVE_LIBRARIES],
    wrappedLibraries: [...DEFAULT_WRAPPED_LIBRARIES],
  };
}
// @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-defaults

// @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-refuse
const VENDOR_PACKAGE_GRAMMAR = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;
const TITLE_PREFIX_GRAMMAR = /^[A-Za-z][A-Za-z0-9]*$/;
const KNOWN_KEYS = new Set<string>([
  'vendorPackage',
  'titlePrefix',
  'componentsDir',
  'componentFile',
  'contractsDir',
  'tsconfig',
  'primitiveLibraries',
  'wrappedLibraries',
]);

function refuse(path: string, problem: string): never {
  throw new Error(`${path}: ${problem}`);
}

function requiredString(path: string, raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.length === 0) refuse(path, `"${key}" is required and must be a non-empty string`);
  return value;
}

// A kit-relative path, in forward slashes, that stays inside the kit: the
// change guard matches these against the paths git reports, which are
// kit-relative and forward-slashed on every platform.
function relativePath(path: string, raw: Record<string, unknown>, key: string, fallback: string): string {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length === 0) refuse(path, `"${key}" must be a non-empty string`);
  const segments = value.split('/');
  if (value.startsWith('/') || value.includes('\\') || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    refuse(path, `"${key}" must be a path relative to the kit root, in forward slashes, with no "." or ".." segment - got "${value}"`);
  }
  return value;
}

// A library is named the way a declaration file's path under node_modules
// starts, and the trailing slash is what stops `cmdk/` matching `cmdk-extra/`.
function libraryPrefixes(path: string, raw: Record<string, unknown>, key: string): string[] {
  const value = raw[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !/^[^/\s]+(\/[^/\s]+)*\/$/.test(entry))) {
    refuse(path, `"${key}" must be a list of package path prefixes, each ending in "/" (for example "@scope/name/")`);
  }
  return value as string[];
}
// @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-refuse

// The configuration a parsed file states, with this package's values for
// every layout field it leaves out. Pure: `kitRoot` and `path` are what the
// caller found, and nothing here touches a disk.
// @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-merge
export function parseKitConfig(kitRoot: string, raw: unknown, path: string = join(kitRoot, KIT_CONFIG_FILE)): KitConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) refuse(path, 'must be a JSON object');
  const file = raw as Record<string, unknown>;
  // @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-refuse
  const unknown = Object.keys(file).filter((key) => !KNOWN_KEYS.has(key));
  if (unknown.length > 0) refuse(path, `unknown key(s) ${unknown.join(', ')} - known keys are ${[...KNOWN_KEYS].join(', ')}`);
  const vendorPackage = requiredString(path, file, 'vendorPackage');
  if (!VENDOR_PACKAGE_GRAMMAR.test(vendorPackage)) {
    refuse(path, `"vendorPackage" must be <vendor>.<package> in snake_case tokens (for example "acme.widgets") - got "${vendorPackage}"`);
  }
  const titlePrefix = requiredString(path, file, 'titlePrefix');
  if (!TITLE_PREFIX_GRAMMAR.test(titlePrefix)) refuse(path, `"titlePrefix" must be one word of letters and digits - got "${titlePrefix}"`);
  const componentFile = file.componentFile ?? 'kebab';
  if (componentFile !== 'kebab' && componentFile !== 'pascal') refuse(path, '"componentFile" must be "kebab" or "pascal"');
  // @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-refuse
  const defaults = defaultKitConfig(kitRoot);
  return {
    kitRoot,
    vendorPackage,
    titlePrefix,
    componentsDir: relativePath(path, file, 'componentsDir', defaults.componentsDir),
    componentFile,
    contractsDir: relativePath(path, file, 'contractsDir', defaults.contractsDir),
    tsconfig: relativePath(path, file, 'tsconfig', defaults.tsconfig),
    primitiveLibraries: [...new Set([...defaults.primitiveLibraries, ...libraryPrefixes(path, file, 'primitiveLibraries')])],
    wrappedLibraries: [...new Set([...defaults.wrappedLibraries, ...libraryPrefixes(path, file, 'wrappedLibraries')])],
  };
}
// @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-merge

// The nearest directory at or above `from` that holds a configuration file,
// looking no higher than the root of the package `from` is in. A kit is a
// package, so its file sits beside its package.json; a file of the same name
// further up - in a monorepo root, a consumer's repository or the directory a
// checkout happens to sit in - belongs to something else and must not decide
// which kit a run describes.
// @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-locate
export function findKitRoot(from: string): string | undefined {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, KIT_CONFIG_FILE))) return dir;
    if (existsSync(join(dir, 'package.json'))) return undefined;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

// The configuration for whichever kit `from` sits in: that kit's own file
// when one is found, this package's defaults when none is.
// @cpt-algo:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2
// @cpt-dod:cpt-frontx-ui-kit-dod-component-contracts-kit-configuration:p2
export function loadKitConfig(from: string = process.cwd()): KitConfig {
  const kitRoot = findKitRoot(from);
  if (kitRoot === undefined) return defaultKitConfig();
  const path = join(kitRoot, KIT_CONFIG_FILE);
  // The refusal is raised after the catch, not in it: this file is also read
  // by the root type-check, whose ES2020 library has no `cause` option on
  // Error, and the message already carries the parser's own text.
  let raw: unknown;
  let unreadable: string | undefined;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    unreadable = error instanceof Error ? error.message : String(error);
  }
  if (unreadable !== undefined) throw new Error(`${path}: not readable as JSON - ${unreadable}`);
  return parseKitConfig(kitRoot, raw, path);
}
// @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-locate

// Read once per process. Every identifier, schema and path the tooling builds
// is a function of this value, and several of them are built when their
// module loads - so one process describes one kit, and a second answer here
// partway through a run would leave half of them built for another.
// @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-once
let active: KitConfig | undefined;

export function activeKit(): KitConfig {
  active ??= loadKitConfig();
  return active;
}
// @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-once

// The paths the configuration implies, in one place so no caller joins
// `src`, `components` by hand again. Each takes the kit root as an argument
// because the change guard runs against a root of its own choosing (a
// temporary repository in its tests) while keeping the kit's layout.
// @cpt-begin:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-paths
export function componentsRoot(kit: KitConfig = activeKit(), kitRoot: string = kit.kitRoot): string {
  return join(kitRoot, ...kit.componentsDir.split('/'));
}

export function contractsRoot(kit: KitConfig = activeKit(), kitRoot: string = kit.kitRoot): string {
  return join(kitRoot, ...kit.contractsDir.split('/'));
}

export function tsconfigPath(kit: KitConfig = activeKit()): string {
  return join(kit.kitRoot, ...kit.tsconfig.split('/'));
}

// The name of a component directory's entry file, without its directory.
export function componentEntryFileName(directory: string, kit: KitConfig = activeKit()): string {
  if (kit.componentFile === 'kebab') return `${directory}.tsx`;
  const pascal = directory
    .split('-')
    .filter(Boolean)
    .map((segment) => segment[0].toUpperCase() + segment.slice(1))
    .join('');
  return `${pascal}.tsx`;
}

export function componentEntryFile(directory: string, kit: KitConfig = activeKit(), kitRoot: string = kit.kitRoot): string {
  return join(componentsRoot(kit, kitRoot), directory, componentEntryFileName(directory, kit));
}
// @cpt-end:cpt-frontx-ui-kit-algo-component-contracts-kit-configuration:p2:inst-kc-paths
