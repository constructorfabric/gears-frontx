import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { arrayLiteral, objectLiteral } from './data-literals.ts';

type PersonNamePatterns = Record<string, Record<string, Record<string, Record<string, string>>>>;

type PersonNames = {
  personName: PersonNamePatterns;
  givenFirst: string[];
  surnameFirst: string[];
  sampleName?: unknown;
};

const { resolve } = createRequire(import.meta.url);
const version = '48.0.0';
const packageRoot = new URL('../', import.meta.url);
const generator = 'scripts/generate-person-names.ts';
const unicodeNotice =
  '// Copyright © 2004–2025 Unicode, Inc. Unicode-3.0 (see UNICODE-LICENSE.txt).\n';

function read<T>(path: string): T {
  return JSON.parse(readFileSync(resolve(path), 'utf8')) as T;
}

function intern(table: Map<string, number>, value: unknown) {
  const serialized = JSON.stringify(value);
  let index = table.get(serialized);
  if (index === undefined) {
    index = table.size;
    table.set(serialized, index);
  }
  return index;
}

function packPatterns(personName: PersonNamePatterns, patterns: Map<string, number>) {
  const entries: [string, number | number[]][] = [];
  for (const [order, lengths] of Object.entries(personName)) {
    if (order === 'sorting') {
      continue;
    }
    for (const [length, usages] of Object.entries(lengths)) {
      for (const [usage, formalities] of Object.entries(usages)) {
        for (const formality of ['formal', 'informal']) {
          const key = `${order}-${length}-${usage}-${formality}`;
          const choices = Object.entries(formalities)
            .filter(([variant]) => variant === formality || variant.startsWith(`${formality}-alt-`))
            .map(([, pattern]) => pattern)
            .sort()
            .map((pattern) => intern(patterns, pattern));
          if (choices.length === 0) {
            throw new Error(`Missing CLDR personNames pattern for ${key}`);
          }
          entries.push([key, choices.length === 1 ? choices[0] : choices]);
        }
      }
    }
  }
  return entries.sort(([left], [right]) => (left < right ? -1 : Number(left > right)));
}

function exportTable(name: string, type: string, table: Map<string, number>) {
  return `export const ${name}: ${type} = ${arrayLiteral([...table.keys()].map((value) => JSON.parse(value)))};`;
}

if (
  readFileSync(resolve('cldr-person-names-full/LICENSE'), 'utf8') !==
  readFileSync(new URL('UNICODE-LICENSE.txt', packageRoot), 'utf8')
) {
  throw new Error('The Unicode licence notice must match the name data licence');
}

const mainDirectory = join(dirname(resolve('cldr-person-names-full/package.json')), 'main');
const {
  supplemental: {
    parentLocales: { parentLocale },
  },
} = read<{ supplemental: { parentLocales: { parentLocale: Record<string, string> } } }>(
  'cldr-core/supplemental/parentLocales.json',
);
const locales = readdirSync(mainDirectory).sort();

const patterns = new Map<string, number>();
const patternSets = new Map<string, number>();
const configurations = new Map<string, number>();
const localeIndices: Record<string, number> = {};
let patternKeys: string[] | undefined;

for (const locale of locales) {
  const { main } = read<{ main: Record<string, { personNames: PersonNames }> }>(
    join(mainDirectory, locale, 'personNames.json'),
  );
  const { personName, ...configuration } = main[locale].personNames;
  for (const key of ['givenFirst', 'surnameFirst'] as const) {
    configuration[key] = configuration[key].map((tag) => tag.replaceAll('_', '-'));
  }
  delete configuration.sampleName;
  const entries = packPatterns(personName, patterns);
  const keys = entries.map(([key]) => key);
  patternKeys ??= keys;
  if (JSON.stringify(keys) !== JSON.stringify(patternKeys)) {
    throw new Error(`Unexpected pattern coverage for ${locale}`);
  }

  const patternSet = intern(
    patternSets,
    entries.map(([, index]) => index),
  );
  localeIndices[locale.replaceAll('_', '-')] = intern(configurations, {
    ...configuration,
    patternSet,
  });
}

const { scriptMetadata } = read<{ scriptMetadata: Record<string, unknown> }>(
  'cldr-core/scriptMetadata.json',
);
const scripts = Object.keys(scriptMetadata).filter(
  (script) => !['Zyyy', 'Zinh', 'Zzzz'].includes(script),
);

const filename = 'src/name/person-name-data.ts';
const content = [
  "import type { NameLocaleData, PatternKey, PatternSlot } from './name-types.js';",
  exportTable('patterns', 'readonly string[]', patterns),
  exportTable('patternSets', 'readonly (readonly PatternSlot[])[]', patternSets),
  exportTable('nameConfigurations', 'readonly NameLocaleData[]', configurations),
  `export const patternKeys: readonly PatternKey[] = ${arrayLiteral(patternKeys ?? [])};`,
  `export const localeIndices: Readonly<Record<string, number>> = ${objectLiteral(localeIndices)};`,
  `export const parentLocales: Readonly<Record<string, string>> = ${objectLiteral(parentLocale)};`,
  `export const nameScripts: readonly string[] = ${arrayLiteral(scripts)};`,
].join('\n\n');
const file = new URL(filename, packageRoot);
const generated = `// Generated by ${generator} from CLDR ${version}.\n${unicodeNotice}${content}\n`;
if (process.argv.includes('--check')) {
  if (!readFileSync(file).equals(Buffer.from(generated))) {
    throw new Error(`Generated file differs: ${filename}`);
  }
} else {
  writeFileSync(file, generated);
}
