// Unit tests for the kit configuration: what a file may state, what is
// refused, and what the defaults are. The end-to-end half - a whole kit that
// is not this package, compiled through the real discovery - is
// kit-config.e2e.test.ts.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { mapChangedFilesToComponents, touchesAnyOverlay, touchesEnrollmentList, touchesSharedContractTooling, findRemovedContracts } from './check-lib';
import { classifyDeclarationSite } from './extract';
import {
  activeKit,
  componentEntryFile,
  componentsRoot,
  contractsRoot,
  defaultKitConfig,
  findKitRoot,
  KIT_CONFIG_FILE,
  loadKitConfig,
  parseKitConfig,
  tsconfigPath,
} from './kit-config';

const packageRoot = resolve(process.cwd());
const FOREIGN = {
  vendorPackage: 'acme.widgets',
  titlePrefix: 'Widgets',
  componentsDir: 'src',
  componentFile: 'pascal',
  contractsDir: 'contracts',
  tsconfig: 'tsconfig.lib.json',
  wrappedLibraries: ['@acme/primitives/'],
};

describe('kit configuration: defaults', () => {
  it('describes this package when no configuration file is found', () => {
    expect(findKitRoot(packageRoot)).toBeUndefined();
    expect(loadKitConfig(packageRoot)).toEqual({
      kitRoot: packageRoot,
      vendorPackage: 'frontx.uikit',
      titlePrefix: 'UiKit',
      componentsDir: 'src/components',
      componentFile: 'kebab',
      contractsDir: 'scripts/contracts',
      tsconfig: 'tsconfig.src.json',
      primitiveLibraries: ['@base-ui/react/', '@shadcn/react/'],
      wrappedLibraries: ['recharts/', 'react-day-picker/', 'cmdk/', 'react-resizable-panels/'],
    });
    expect(activeKit()).toEqual(defaultKitConfig());
  });

  it('builds the paths this package always used', () => {
    const kit = defaultKitConfig();
    expect(componentsRoot(kit)).toBe(join(packageRoot, 'src', 'components'));
    expect(contractsRoot(kit)).toBe(join(packageRoot, 'scripts', 'contracts'));
    expect(tsconfigPath(kit)).toBe(join(packageRoot, 'tsconfig.src.json'));
    expect(componentEntryFile('data-table', kit)).toBe(join(packageRoot, 'src', 'components', 'data-table', 'data-table.tsx'));
  });
});

describe('kit configuration: a file for another kit', () => {
  const kit = parseKitConfig('/kits/widgets', FOREIGN);

  it('takes identity and layout from the file', () => {
    expect(kit).toMatchObject({
      kitRoot: '/kits/widgets',
      vendorPackage: 'acme.widgets',
      titlePrefix: 'Widgets',
      componentsDir: 'src',
      componentFile: 'pascal',
      contractsDir: 'contracts',
      tsconfig: 'tsconfig.lib.json',
    });
    expect(componentsRoot(kit)).toBe(join('/kits/widgets', 'src'));
    expect(contractsRoot(kit)).toBe(join('/kits/widgets', 'contracts'));
    expect(tsconfigPath(kit)).toBe(join('/kits/widgets', 'tsconfig.lib.json'));
    expect(componentEntryFile('data-table', kit)).toBe(join('/kits/widgets', 'src', 'data-table', 'DataTable.tsx'));
  });

  it('keeps a root the caller supplies while using the kit layout', () => {
    expect(componentsRoot(kit, '/tmp/repo')).toBe(join('/tmp/repo', 'src'));
    expect(contractsRoot(kit, '/tmp/repo')).toBe(join('/tmp/repo', 'contracts'));
  });

  it('leaves out layout fields as this package has them', () => {
    const minimal = parseKitConfig('/kits/widgets', { vendorPackage: 'acme.widgets', titlePrefix: 'Widgets' });
    expect(minimal).toEqual({ ...defaultKitConfig('/kits/widgets'), vendorPackage: 'acme.widgets', titlePrefix: 'Widgets' });
  });

  it('adds its libraries to the default lists and drops none of them', () => {
    expect(kit.wrappedLibraries).toEqual(['recharts/', 'react-day-picker/', 'cmdk/', 'react-resizable-panels/', '@acme/primitives/']);
    expect(kit.primitiveLibraries).toEqual(['@base-ui/react/', '@shadcn/react/']);
    const withPrimitive = parseKitConfig('/kits/widgets', { ...FOREIGN, primitiveLibraries: ['@acme/headless/', '@base-ui/react/'] });
    expect(withPrimitive.primitiveLibraries).toEqual(['@base-ui/react/', '@shadcn/react/', '@acme/headless/']);
  });

  it('files a prop of a library it names as the kit API, and still files an unnamed package nowhere', () => {
    const declared = '@acme/primitives/dist/chip.d.ts';
    expect(classifyDeclarationSite(declared)).toBe('elsewhere');
    expect(classifyDeclarationSite(declared, kit)).toBe('wrapped-library');
    expect(classifyDeclarationSite('@base-ui/react/accordion/root/AccordionRoot.d.mts', kit)).toBe('primitive-library');
    expect(classifyDeclarationSite('cmdk/dist/index.d.ts', kit)).toBe('wrapped-library');
    expect(classifyDeclarationSite('@types/react/index.d.ts', kit)).toBe('react-dom');
    expect(classifyDeclarationSite('@radix-ui/react-accordion/dist/index.d.ts', kit)).toBe('elsewhere');
    // A prefix ends in `/`, so a package that merely starts with the same
    // characters is a different package.
    expect(classifyDeclarationSite('@acme/primitives-extra/dist/chip.d.ts', kit)).toBe('elsewhere');
  });

  it('maps a change set through the kit layout', () => {
    const changed = ['src/chip/Chip.tsx', 'src/chip/chip.contract.yaml', 'contracts/enrolled.json', 'src/components/button/button.tsx'];
    expect([...mapChangedFilesToComponents(changed, kit)].sort()).toEqual(['chip', 'components']);
    expect(touchesAnyOverlay(changed, kit)).toBe(true);
    expect(touchesAnyOverlay(['src/components/button/button.contract.yaml'], kit)).toBe(false);
    expect(touchesEnrollmentList(changed, kit)).toBe(true);
    expect(touchesEnrollmentList(['scripts/contracts/enrolled.json'], kit)).toBe(false);
    expect(touchesSharedContractTooling(['contracts/elements/dom_div.json'], kit)).toBe(true);
    expect(touchesSharedContractTooling(['scripts/contracts/compile.ts'], kit)).toBe(false);
    expect(
      findRemovedContracts({
        baseContracts: [{ path: 'src/chip/chip-label.contract.json', id: 'x', stem: 'chip-label' }],
        comparedBasePaths: [],
        enrolled: ['chip'],
        layout: kit,
      }),
    ).toEqual([{ path: 'src/chip/chip-label.contract.json', stem: 'chip-label', directory: 'chip', acknowledged: false }]);
  });
});

describe('kit configuration: refusals', () => {
  const refused = (raw: unknown): (() => unknown) => () => parseKitConfig('/kits/widgets', raw);

  it('refuses a file that is not an object', () => {
    expect(refused([])).toThrow(/contracts\.config\.json: must be a JSON object/);
    expect(refused('acme.widgets')).toThrow(/must be a JSON object/);
  });

  it('refuses a key it does not define, by name', () => {
    expect(refused({ ...FOREIGN, vendor: 'acme' })).toThrow(/unknown key\(s\) vendor/);
  });

  it('refuses a file that leaves out either identity field', () => {
    expect(refused({ titlePrefix: 'Widgets' })).toThrow(/"vendorPackage" is required/);
    expect(refused({ vendorPackage: 'acme.widgets' })).toThrow(/"titlePrefix" is required/);
  });

  it('refuses a vendor namespace outside the identifier grammar', () => {
    for (const vendorPackage of ['acme', 'acme.widgets.more', 'Acme.Widgets', 'acme.ui-kit', 'acme.widgets~']) {
      expect(refused({ ...FOREIGN, vendorPackage }), vendorPackage).toThrow(/"vendorPackage" must be <vendor>\.<package>/);
    }
  });

  it('refuses a title word that is not one word of letters and digits', () => {
    for (const titlePrefix of ['Ui Kit', 'Ui-Kit', 'Widgets.', '']) {
      expect(refused({ ...FOREIGN, titlePrefix }), titlePrefix).toThrow(/"titlePrefix" (must be one word of letters and digits|is required)/);
    }
    expect(refused({ ...FOREIGN, titlePrefix: 'Ui Kit' })).toThrow(/"titlePrefix" must be one word of letters and digits - got "Ui Kit"/);
  });

  it('refuses a path that leaves the kit root', () => {
    expect(refused({ ...FOREIGN, componentsDir: '../other/src' })).toThrow(/"componentsDir" must be a path relative to the kit root/);
    expect(refused({ ...FOREIGN, contractsDir: '/abs/contracts' })).toThrow(/"contractsDir" must be a path relative to the kit root/);
    expect(refused({ ...FOREIGN, tsconfig: 'config\\tsconfig.json' })).toThrow(/"tsconfig" must be a path relative to the kit root/);
  });

  it('refuses an entry-file naming it does not know and a library that is not a path prefix', () => {
    expect(refused({ ...FOREIGN, componentFile: 'camel' })).toThrow(/"componentFile" must be "kebab" or "pascal"/);
    expect(refused({ ...FOREIGN, wrappedLibraries: ['@acme/primitives'] })).toThrow(/"wrappedLibraries" must be a list of package path prefixes/);
    expect(refused({ ...FOREIGN, primitiveLibraries: '@acme/headless/' })).toThrow(/"primitiveLibraries" must be a list/);
  });
});

describe('kit configuration: discovery', () => {
  const root = mkdtempSync(join(tmpdir(), 'kit-config-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('finds the nearest configuration file at or above a directory, and reads it', () => {
    const nested = join(root, 'src', 'chip');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(root, KIT_CONFIG_FILE), JSON.stringify(FOREIGN));
    expect(findKitRoot(nested)).toBe(root);
    expect(loadKitConfig(nested)).toMatchObject({ kitRoot: root, vendorPackage: 'acme.widgets', componentsDir: 'src' });
  });

  it('looks no higher than the package the directory is in', () => {
    // A file of the same name above a package root belongs to something else.
    const outer = join(root, 'outer');
    const pkg = join(outer, 'packages', 'kit');
    const nested = join(pkg, 'src', 'chip');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(outer, KIT_CONFIG_FILE), JSON.stringify(FOREIGN));
    writeFileSync(join(pkg, 'package.json'), '{}');
    expect(findKitRoot(nested)).toBeUndefined();
    expect(findKitRoot(pkg)).toBeUndefined();
    expect(loadKitConfig(nested)).toEqual(defaultKitConfig());
    // The same package with its own file beside its package.json is found.
    writeFileSync(join(pkg, KIT_CONFIG_FILE), JSON.stringify(FOREIGN));
    expect(findKitRoot(nested)).toBe(pkg);
  });

  it('names the file when it is not JSON', () => {
    const broken = join(root, 'broken');
    mkdirSync(broken);
    writeFileSync(join(broken, KIT_CONFIG_FILE), '{ vendorPackage: ');
    expect(() => loadKitConfig(broken)).toThrow(new RegExp(`${KIT_CONFIG_FILE}: not readable as JSON`));
  });
});
