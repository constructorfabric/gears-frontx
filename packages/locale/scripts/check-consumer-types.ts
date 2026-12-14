import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../package.json' with { type: 'json' };

const rootRequire = createRequire(new URL('../../../package.json', import.meta.url));
const compilers = [
  { tsc: rootRequire.resolve('typescript/bin/tsc'), sideEffectImports: false },
  { tsc: fileURLToPath(import.meta.resolve('typescript/bin/tsc')), sideEffectImports: true },
];
const { exports } = manifest;
const dist = new URL('../dist/', import.meta.url);

// The ESM build flattens entry points. Keep the same entry paths for types.
for (const [subpath, entry] of Object.entries(exports)) {
  const domain = subpath === '.' ? 'root' : subpath.slice(2);
  writeFileSync(
    new URL(entry.types, new URL('../', import.meta.url)),
    `export * from './${domain}/index.js';\n`,
  );
}

const consumerDir = mkdtempSync(join(tmpdir(), 'locale-consumer-'));
const installedPackage = join(consumerDir, 'node_modules', manifest.name);

try {
  mkdirSync(installedPackage, { recursive: true });
  cpSync(dist, join(installedPackage, 'dist'), { recursive: true });
  writeFileSync(
    join(installedPackage, 'package.json'),
    JSON.stringify({ name: manifest.name, type: manifest.type, exports }),
  );
  const specifiers = Object.keys(exports).map((subpath) => manifest.name + subpath.slice(1));
  writeFileSync(
    join(consumerDir, 'consumer.mts'),
    specifiers
      .map((specifier, index) => `export * as entry${index} from '${specifier}';\n`)
      .join(''),
  );
  writeFileSync(
    join(consumerDir, 'consumer.cts'),
    `export type LocaleModules = [\n${specifiers
      .map((specifier) => `  typeof import('${specifier}', { with: { 'resolution-mode': 'import' } }),\n`)
      .join('')}];\n`,
  );

  for (const { tsc, sideEffectImports } of compilers) {
    const version = execFileSync(process.execPath, [tsc, '--version'], { encoding: 'utf8' }).trim();
    for (const [module, moduleResolution] of [
      ['NodeNext', 'NodeNext'],
      ['ESNext', 'bundler'],
    ]) {
      writeFileSync(
        join(consumerDir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            lib: ['ES2023', 'DOM'],
            module,
            moduleResolution,
            strict: true,
            noEmit: true,
            ...(sideEffectImports ? { noUncheckedSideEffectImports: true } : {}),
            skipLibCheck: false,
            types: [],
          },
          files: module === 'NodeNext' ? ['consumer.mts', 'consumer.cts'] : ['consumer.mts'],
        }),
      );
      execFileSync(process.execPath, [tsc, '--project', consumerDir], { stdio: 'inherit' });
      console.log(`Locale declarations passed with TypeScript ${version.replace('Version ', '')}, ES2023 + DOM and ${moduleResolution} resolution.`);
    }
  }
} finally {
  rmSync(consumerDir, { recursive: true, force: true });
}
