import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../package.json' with { type: 'json' };

const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const { exports } = manifest;
const dist = new URL('../dist/', import.meta.url);

// The ESM build flattens entry points. Keep the same entry paths for types.
for (const [subpath, entry] of Object.entries(exports)) {
  const domain = subpath === '.' ? 'root' : subpath.slice(2);
  writeFileSync(
    new URL(entry.import.types, new URL('../', import.meta.url)),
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
  writeFileSync(
    join(consumerDir, 'consumer.mts'),
    ['', '/date', '/number', '/name']
      .map((subpath) => `import '${manifest.name}${subpath}';\n`)
      .join(''),
  );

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
          noUncheckedSideEffectImports: true,
          skipLibCheck: false,
          types: [],
        },
        files: ['consumer.mts'],
      }),
    );
    execFileSync(process.execPath, [tsc, '--project', consumerDir], { stdio: 'inherit' });
    console.log(`Locale declarations passed with ES2023 + DOM and ${moduleResolution} resolution.`);
  }
} finally {
  rmSync(consumerDir, { recursive: true, force: true });
}
