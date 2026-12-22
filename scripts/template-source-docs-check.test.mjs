import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SOURCE_FILE,
  findSpecs,
  parseGithubSpec,
  runCli,
} from './template-source-docs-check.mjs';

/** @type {string | undefined} */
let workDir;

afterEach(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true });
  workDir = undefined;
});

/**
 * A repository root holding the address file and the guarded documents.
 *
 * @param {{ address?: unknown, addressFile?: string, documents?: Record<string, string | undefined> }} [shape]
 */
async function makeRepo({ address = 'github:acme/templates@main', addressFile, documents = {} } = {}) {
  workDir = await mkdtemp(path.join(tmpdir(), 'frontx-template-source-'));
  const sourceFile = path.join(workDir, DEFAULT_SOURCE_FILE);
  await mkdir(path.dirname(sourceFile), { recursive: true });
  await writeFile(sourceFile, addressFile ?? JSON.stringify({ address }));
  /** @type {Record<string, string | undefined>} */
  const contents = {
    'llms.txt': 'frontx source add github:acme/templates@main\n',
    'README.md': 'Run `frontx source add github:acme/templates@main`.\n',
    'QUICK_START.md': 'No source address here.\n',
    ...documents,
  };
  for (const [file, text] of Object.entries(contents)) {
    if (text !== undefined) await writeFile(path.join(workDir, file), text);
  }
  return workDir;
}

/** @param {string} repoRoot */
function run(repoRoot) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  const code = runCli({ repoRoot, stdout: (line) => out.push(line), stderr: (line) => err.push(line) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('parseGithubSpec', () => {
  it('reads the repository, the template subtree and the ref', () => {
    expect(parseGithubSpec('github:acme/templates@main')).toEqual({
      repository: 'acme/templates',
      subtree: undefined,
      ref: 'main',
    });
    expect(parseGithubSpec('github:acme/templates//template-shell@v1.2.0')).toEqual({
      repository: 'acme/templates',
      subtree: 'template-shell',
      ref: 'v1.2.0',
    });
  });

  it('reports a spec without a ref as having none', () => {
    expect(parseGithubSpec('github:acme/templates//template-shell')).toEqual({
      repository: 'acme/templates',
      subtree: 'template-shell',
      ref: undefined,
    });
  });

  it('refuses text that is not a source spec', () => {
    expect(parseGithubSpec('github:acme')).toBeUndefined();
    expect(parseGithubSpec('https://github.com/acme/templates')).toBeUndefined();
  });
});

describe('findSpecs', () => {
  it('finds a spec inside a code span, a sentence and a command line, with its line number', () => {
    const text = [
      'Intro.',
      'frontx install github:acme/templates//template-shell@main',
      'Use `github:acme/templates@main`, or github:acme/other@next.',
    ].join('\n');

    expect(findSpecs('doc.md', text)).toEqual([
      { file: 'doc.md', line: 2, spec: 'github:acme/templates//template-shell@main' },
      { file: 'doc.md', line: 3, spec: 'github:acme/templates@main' },
      { file: 'doc.md', line: 3, spec: 'github:acme/other@next' },
    ]);
  });

  it('drops the punctuation that closes a sentence or an emphasis after a spec', () => {
    expect(findSpecs('doc.md', 'Use **github:acme/templates@main**! Or github:acme/templates@main?')).toEqual([
      { file: 'doc.md', line: 1, spec: 'github:acme/templates@main' },
      { file: 'doc.md', line: 1, spec: 'github:acme/templates@main' },
    ]);
  });

  it('does not take a web link to the repository for a source spec', () => {
    expect(findSpecs('doc.md', '[templates](https://github.com/acme/templates)')).toEqual([]);
  });
});

describe('runCli', () => {
  it('passes when every spec names the repository and ref of the default source', async () => {
    const result = run(await makeRepo());

    expect(result.code).toBe(0);
    expect(result.out).toContain('2 source spec(s)');
    expect(result.out).toContain('github:acme/templates@main');
    expect(result.err).toBe('');
  });

  it('fails on a spec that names another ref, and says where', async () => {
    const result = run(
      await makeRepo({ documents: { 'README.md': 'ok\nfrontx source add github:acme/templates@next\n' } }),
    );

    expect(result.code).toBe(1);
    expect(result.err).toContain('README.md:2: github:acme/templates@next names the ref "next", not "main"');
  });

  it('fails on a spec that names another repository', async () => {
    const result = run(
      await makeRepo({ documents: { 'QUICK_START.md': 'frontx source add github:acme/old-templates@main\n' } }),
    );

    expect(result.code).toBe(1);
    expect(result.err).toContain('QUICK_START.md:1:');
    expect(result.err).toContain('names the repository "acme/old-templates", not "acme/templates"');
  });

  it('fails on a spec with no ref', async () => {
    const result = run(await makeRepo({ documents: { 'llms.txt': 'frontx source add github:acme/templates\n' } }));

    expect(result.code).toBe(1);
    expect(result.err).toContain('llms.txt:1:');
    expect(result.err).toContain('has no ref');
  });

  it('fails on a spec of the default owner that is not a well-formed spec', async () => {
    const result = run(await makeRepo({ documents: { 'llms.txt': 'frontx install github:acme/templates/template-shell@main\n' } }));

    expect(result.code).toBe(1);
    expect(result.err).toContain('llms.txt:1: github:acme/templates/template-shell@main is not a github:');
  });

  it('keeps a trailing underscore in a ref: `@main_` is another ref than `@main`', async () => {
    const result = run(await makeRepo({ documents: { 'llms.txt': 'frontx source add github:acme/templates@main_\n' } }));

    expect(result.code).toBe(1);
    expect(result.err).toContain('names the ref "main_", not "main"');
  });

  it('reads the owner and the repository without regard to case, and the ref as written', async () => {
    const stale = run(await makeRepo({ documents: { 'QUICK_START.md': 'frontx source add github:ACME/Templates@v0.9\n' } }));
    expect(stale.code).toBe(1);
    expect(stale.err).toContain('QUICK_START.md:1:');
    expect(stale.err).toContain('names the ref "v0.9", not "main"');

    const current = run(await makeRepo({ documents: { 'QUICK_START.md': 'frontx source add github:ACME/Templates@main\n' } }));
    expect(current.code).toBe(0);
    expect(current.out).toContain('3 source spec(s)');
  });

  it('follows the address file when the default source moves', async () => {
    const result = run(await makeRepo({ address: 'github:acme/templates@v2' }));

    expect(result.code).toBe(1);
    expect(result.err).toContain('llms.txt:1:');
    expect(result.err).toContain('README.md:1:');
  });

  it('leaves a spec of another owner alone: it is an example of templates of one\'s own', async () => {
    const result = run(
      await makeRepo({ documents: { 'QUICK_START.md': 'frontx install github:other/templates//shell@v1.0.0\nfrontx install github:other/starter\n' } }),
    );

    expect(result.code).toBe(0);
    expect(result.out).toContain('2 source spec(s)');
  });

  it('fails on a spec of the default owner that names a template subtree, and says where', async () => {
    const result = run(
      await makeRepo({ documents: { 'llms.txt': 'Start:\nfrontx install github:acme/templates//template-shell@main\n' } }),
    );

    expect(result.code).toBe(1);
    expect(result.err).toContain('the root documents leave the choice of templates to the installed FrontX skills');
    expect(result.err).toContain('llms.txt:2: github:acme/templates//template-shell@main names the template subtree "//template-shell"');
  });

  it('fails on a template subtree of the default owner even when its repository and ref match', async () => {
    const result = run(
      await makeRepo({ documents: { 'QUICK_START.md': 'Use `github:ACME/Templates//shell@main`.\n' } }),
    );

    expect(result.code).toBe(1);
    expect(result.err).not.toContain('differ from');
    expect(result.err).toContain('QUICK_START.md:1: github:ACME/Templates//shell@main names the template subtree "//shell"');
  });

  it('reports both the drift and the template of a spec that has both', async () => {
    const result = run(await makeRepo({ documents: { 'README.md': 'frontx install github:acme/templates//shell@next\n' } }));

    expect(result.code).toBe(1);
    expect(result.err).toContain('README.md:1: github:acme/templates//shell@next names the ref "next", not "main"');
    expect(result.err).toContain('README.md:1: github:acme/templates//shell@next names the template subtree "//shell"');
  });

  it('passes, and says so, when the guarded documents hold no spec of the default source\'s owner', async () => {
    const result = run(
      await makeRepo({
        documents: {
          'llms.txt': 'frontx install github:other/templates//shell@main\n',
          'README.md': 'nothing\n',
          'QUICK_START.md': 'nothing either\n',
        },
      }),
    );

    expect(result.code).toBe(0);
    expect(result.err).toBe('');
    expect(result.out).toContain('hold no github:acme/... source spec');
    expect(result.out).toContain('the documents name no template source; the installed skills register it');
  });

  it('fails with the file name when a guarded document is missing', async () => {
    const result = run(await makeRepo({ documents: { 'QUICK_START.md': undefined } }));

    expect(result.code).toBe(1);
    expect(result.err).toContain('QUICK_START.md: cannot be read');
  });

  it.each([
    ['is not JSON', '{ not json', 'cannot be read as JSON'],
    ['holds no string address', JSON.stringify({ address: 7 }), 'must hold a string'],
    ['holds an address with no ref', JSON.stringify({ address: 'github:acme/templates' }), 'is not a github:<owner>/<repo>@<ref> address'],
  ])('fails when the address file %s', async (_name, addressFile, message) => {
    const result = run(await makeRepo({ addressFile }));

    expect(result.code).toBe(1);
    expect(result.err).toContain(DEFAULT_SOURCE_FILE);
    expect(result.err).toContain(message);
  });
});

describe('this repository', () => {
  it('keeps its root documents on the default source and names no template of it', () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const result = run(repoRoot);

    expect(result.err).toBe('');
    expect(result.code).toBe(0);
  });
});
