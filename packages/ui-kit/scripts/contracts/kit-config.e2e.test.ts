// End-to-end: a kit that is NOT this package, compiled by this harness through
// nothing but its own configuration file.
//
// The fixture kit (`__fixtures__/foreign-kit`) is copied to a temporary
// directory outside the repository, and the working directory is moved there
// before the harness modules are loaded - which is exactly how another kit
// runs the tooling. Everything asserted below therefore went through the real
// discovery (kit-config.ts walks up from the working directory), not through a
// stub of it.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { isValidGtsID } from '@globaltypesystem/gts-ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const packageRoot = process.cwd();
const contractsDir = join(packageRoot, 'scripts', 'contracts');
const require = createRequire(join(contractsDir, 'kit-config.e2e.test.ts'));

type Compile = typeof import('./compile');
type Freshness = typeof import('./freshness');

// A copy of the fixture kit with its dependencies linked in and the one
// hand-written input a kit owns - the surface of the element its component
// renders - written under the kit's own vendor namespace.
function materializeKit(configPatch: (config: Record<string, unknown>) => Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'contracts-foreign-kit-'));
  cpSync(join(contractsDir, '__fixtures__', 'foreign-kit'), root, { recursive: true });
  const configPath = join(root, 'contracts.config.json');
  writeFileSync(configPath, JSON.stringify(configPatch(JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>)));

  mkdirSync(join(root, 'node_modules', '@types'), { recursive: true });
  for (const name of ['react', 'lucide-react', '@types/react']) {
    symlinkSync(dirname(require.resolve(`${name}/package.json`)), join(root, 'node_modules', name), 'dir');
  }

  mkdirSync(join(root, 'contracts', 'elements'), { recursive: true });
  writeFileSync(join(root, 'contracts', 'attestation-claims.json'), readFileSync(join(contractsDir, 'attestation-claims.json'), 'utf8'));
  writeFileSync(
    join(root, 'contracts', 'elements', 'dom_svg.json'),
    readFileSync(join(contractsDir, 'elements', 'dom_svg.json'), 'utf8').replaceAll('frontx.uikit', 'acme.widgets'),
  );
  return root;
}

// The harness as a process started inside `root` would load it: a fresh
// module graph, so the configuration is read again from the new working
// directory.
async function loadHarnessIn(root: string): Promise<{ compile: Compile; freshness: Freshness }> {
  process.chdir(root);
  vi.resetModules();
  const compile = await import('./compile');
  const freshness = await import('./freshness');
  return { compile, freshness };
}

// What `contracts:compile -- --schemas` writes: the kit's own component type
// and vocabulary, which a compile validates against from disk.
function writeSharedSchemas(root: string, compile: Compile): void {
  mkdirSync(join(root, 'contracts', 'vocabulary'), { recursive: true });
  for (const type of compile.buildVocabularyTypes()) {
    writeFileSync(join(root, 'contracts', 'vocabulary', compile.vocabularyTypeFileName(type)), `${JSON.stringify(type, null, 2)}\n`);
  }
  writeFileSync(join(root, 'contracts', 'ui-component.meta.json'), `${JSON.stringify(compile.buildComponentType(), null, 2)}\n`);
}

const roots: string[] = [];
afterAll(() => {
  process.chdir(packageRoot);
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('a kit with its own configuration file', () => {
  let root: string;
  let compile: Compile;
  let freshness: Freshness;
  let contract: ReturnType<Compile['compileContract']>;

  beforeAll(async () => {
    root = materializeKit((config) => config);
    roots.push(root);
    ({ compile, freshness } = await loadHarnessIn(root));
    writeSharedSchemas(root, compile);
    contract = compile.compileContract('icon-dot');
  });

  it('owns a component type and vocabulary in its own vendor namespace', () => {
    const type = compile.buildComponentType() as { $id: string; title: string; properties: { $id: { pattern: string }; gts_type: { const: string } } };
    expect(type.$id).toBe('gts://gts.acme.widgets._.component.v1~');
    expect(type.title).toBe('Widgets component');
    expect(type.properties.gts_type.const).toBe('gts.acme.widgets._.component.v1~');
    const instance = new RegExp(type.properties.$id.pattern);
    expect(instance.test('gts.acme.widgets._.component.v1~acme.widgets._.icon_dot.v1')).toBe(true);
    // Neither this package's own components nor a hybrid of the two
    // namespaces is an instance of the other kit's type.
    expect(instance.test('gts.frontx.uikit._.component.v1~frontx.uikit._.button.v1')).toBe(false);
    expect(instance.test('gts.frontx.uikit._.component.v1~acme.widgets._.icon_dot.v1')).toBe(false);

    const vocabulary = compile.buildVocabularyTypes() as { $id: string; title: string }[];
    expect(vocabulary.length).toBeGreaterThan(0);
    for (const entry of vocabulary) {
      expect(entry.$id).toMatch(/^gts:\/\/gts\.acme\.widgets\.vocabulary\.[a-z_]+\.v1~$/);
      expect(entry.title).toMatch(/^Widgets /);
    }
    expect(JSON.stringify([type, vocabulary])).not.toContain('frontx.uikit');
    expect(JSON.stringify([type, vocabulary])).not.toContain('src/components');
  });

  it('compiles its component into an instance of that type, from its own layout', () => {
    expect(contract.$id).toBe('gts.acme.widgets._.component.v1~acme.widgets._.icon_dot.v1');
    expect(isValidGtsID(contract.$id)).toBe(true);
    expect(contract.gts_type).toBe('gts.acme.widgets._.component.v1~');
    expect(contract.component).toBe('icon-dot');
    expect(contract.forwards_to).toBe('gts.acme.widgets.element.dom_svg.v1~');
    expect(contract.props.title).toBe('Widgets IconDot');
    expect(JSON.stringify(contract)).not.toContain('frontx.uikit');
  });

  it("carries the props of the library its configuration names as the kit's API", () => {
    const properties = Object.keys(contract.props.properties);
    // `tone` is the kit's own; `size` and `absoluteStrokeWidth` are declared
    // by lucide-react, which only this kit's configuration lists.
    expect(properties).toEqual(expect.arrayContaining(['tone', 'size', 'absoluteStrokeWidth']));
    const extraction = compile.resolveTargetExtraction('icon-dot');
    expect(extraction.unclassifiedProps).toEqual([]);
    expect(extraction.apiProps.map((prop) => prop.name).sort()).toEqual(['absoluteStrokeWidth', 'size']);
    expect(extraction.apiProps.every((prop) => prop.declarationFile.startsWith('lucide-react/'))).toBe(true);
  });

  it('finds the committed contract and shared schemas fresh, in its own directories', () => {
    writeFileSync(join(root, 'src', 'icon-dot', 'icon-dot.contract.json'), `${JSON.stringify(contract, null, 2)}\n`);
    const report = freshness.checkComponentFreshness('icon-dot', 'icon-dot');
    expect(report.contractDiff).toEqual([]);
    expect(Object.keys(report.sharedSchemaDiffs)).toContain('ui-component.meta.json');
    expect(Object.values(report.sharedSchemaDiffs).flat()).toEqual([]);
  });
});

describe('the same kit without the library in its configuration', () => {
  it('is refused, naming the props and the package that declares them', async () => {
    const root = materializeKit(({ wrappedLibraries: _dropped, ...config }) => config);
    roots.push(root);
    const { compile } = await loadHarnessIn(root);
    writeSharedSchemas(root, compile);
    expect(() => compile.compileContract('icon-dot')).toThrow(/absoluteStrokeWidth.*lucide-react\//s);
  });
});
