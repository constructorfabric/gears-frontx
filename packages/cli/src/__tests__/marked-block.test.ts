// Unit tests of the marked-block writer (cpt-frontx-algo-ai-content-install-apply-marked-block).
import { describe, expect, it } from 'vitest';
import {
  applyMarkedBlock,
  beginMarker,
  endMarker,
  findMarkerProblem,
  hasBlock,
  readBlock,
  removeBlockText,
} from '../ai-content/marked-block';

const B = beginMarker('agents');
const E = endMarker('agents');

describe('markers', () => {
  it('has the documented form', () => {
    expect(B).toBe('<!-- frontx:ai-content:agents begin -->');
    expect(E).toBe('<!-- frontx:ai-content:agents end -->');
  });
});

describe('findMarkerProblem (cpt-frontx-algo-ai-content-install-plan-tool-files inst-pt-validate-markers)', () => {
  it('accepts a file with no markers, one block, and blocks of two owners', () => {
    expect(findMarkerProblem('')).toBeUndefined();
    expect(findMarkerProblem('user text\n')).toBeUndefined();
    expect(findMarkerProblem(`a\n${B}\nx\n${E}\nb\n`)).toBeUndefined();
    expect(findMarkerProblem(`${B}\nx\n${E}\n${beginMarker('claude')}\ny\n${endMarker('claude')}`)).toBeUndefined();
  });

  it('names an unterminated begin marker with its line', () => {
    expect(findMarkerProblem(`one\ntwo\n${B}\ntext\n`)).toEqual({ line: 3, kind: 'unterminated begin marker', owner: 'agents' });
  });

  it('names an orphaned end marker with its line, also one that stands before its begin marker', () => {
    expect(findMarkerProblem(`one\n${E}\n`)).toEqual({ line: 2, kind: 'orphaned end marker', owner: 'agents' });
    expect(findMarkerProblem(`${E}\n${B}\n`)).toEqual({ line: 1, kind: 'orphaned end marker', owner: 'agents' });
  });

  it('names a second block of one owner, nested or after the first', () => {
    expect(findMarkerProblem(`${B}\nx\n${E}\n\n${B}\ny\n${E}\n`)).toEqual({ line: 5, kind: 'second block of one owner', owner: 'agents' });
    expect(findMarkerProblem(`${B}\n${B}\n${E}\n`)).toEqual({ line: 2, kind: 'second block of one owner', owner: 'agents' });
  });

  it('does not take an end marker of another owner as the close', () => {
    expect(findMarkerProblem(`${B}\nx\n${endMarker('claude')}\n`)?.kind).toBe('orphaned end marker');
  });

  it('reads markers in a file with CRLF line breaks', () => {
    expect(findMarkerProblem(`a\r\n${B}\r\nx\r\n${E}\r\n`)).toBeUndefined();
    expect(findMarkerProblem(`a\r\n${B}\r\nx\r\n`)?.line).toBe(2);
  });

  it('ignores marker text that is not alone on its line', () => {
    expect(findMarkerProblem(`see ${B} in the docs\n`)).toBeUndefined();
  });
});

describe('applyMarkedBlock (cpt-frontx-algo-ai-content-install-apply-marked-block)', () => {
  it('creates an absent file holding the block only', () => {
    expect(applyMarkedBlock(undefined, 'agents', 'text')).toEqual({ content: `${B}\ntext\n${E}\n`, created: true });
  });

  it('appends to a file with user content after one blank line, keeping it unchanged', () => {
    const user = '# Mine\n\nsome text\n';
    const result = applyMarkedBlock(user, 'agents', 'text');
    expect(result.created).toBe(false);
    expect(result.content).toBe(`${user}\n${B}\ntext\n${E}\n`);
    expect(result.content.startsWith(user)).toBe(true);
  });

  it('appends after one blank line to a file that does not end with a line break', () => {
    expect(applyMarkedBlock('no newline', 'agents', 'text').content).toBe(`no newline\n\n${B}\ntext\n${E}\n`);
  });

  it('holds only the block in an empty existing file', () => {
    expect(applyMarkedBlock('', 'agents', 'text')).toEqual({ content: `${B}\ntext\n${E}\n`, created: false });
  });

  it('rewrites only the text between the markers and keeps every byte outside them', () => {
    const before = `top \u00e9\r\n\n${B}\nold\nmore old\n${E}\n\n  tail without newline`;
    const result = applyMarkedBlock(before, 'agents', 'new');
    expect(result.content).toBe(`top \u00e9\r\n\n${B}\nnew\n${E}\n\n  tail without newline`);
  });

  it('keeps the line break style of the file inside the block', () => {
    const result = applyMarkedBlock(`${B}\r\nold\r\n${E}\r\n`, 'agents', 'new');
    expect(result.content).toBe(`${B}\r\nnew\r\n${E}\r\n`);
  });

  it('is idempotent', () => {
    const first = applyMarkedBlock('user\n', 'agents', 'text').content;
    expect(applyMarkedBlock(first, 'agents', 'text').content).toBe(first);
  });

  it('keeps the block of another owner when it writes its own', () => {
    const claude = applyMarkedBlock('user\n', 'claude', 'c').content;
    const both = applyMarkedBlock(claude, 'agents', 'a').content;
    expect(readBlock(both, 'claude')).toBe('c\n');
    expect(readBlock(both, 'agents')).toBe('a\n');
  });
});

describe('removeBlockText', () => {
  it('removes the text between the markers only and keeps the markers and everything else', () => {
    const before = `user top\n\n${B}\ntext\n${E}\n\nuser bottom\n`;
    const after = removeBlockText(before, 'agents');
    expect(after).toBe(`user top\n\n${B}\n${E}\n\nuser bottom\n`);
    expect(hasBlock(after, 'agents')).toBe(true);
  });

  it('returns the text unchanged when the owner has no block', () => {
    expect(removeBlockText('plain\n', 'agents')).toBe('plain\n');
  });
});

describe('a byte order mark at the start of the file (cpt-frontx-algo-ai-content-install-plan-tool-files inst-pt-validate-markers)', () => {
  const BOM = '\uFEFF';

  it('does not make the begin marker on line 1 malformed, and keeps the mark when the block is rewritten', () => {
    const text = `${BOM}${B}\nold\n${E}\n`;
    expect(findMarkerProblem(text)).toBeUndefined();
    expect(hasBlock(text, 'agents')).toBe(true);
    expect(readBlock(text, 'agents')).toBe('old\n');
    const applied = applyMarkedBlock(text, 'agents', 'new');
    expect(applied.created).toBe(false);
    expect(applied.content).toBe(`${BOM}${B}\nnew\n${E}\n`);
    expect(applied.content.startsWith(BOM)).toBe(true);
  });

  it('keeps the offsets and the line break kind with CRLF and user text after the block', () => {
    const text = `${BOM}${B}\r\nold\r\n${E}\r\nuser\r\n`;
    expect(applyMarkedBlock(text, 'agents', 'a\nb').content).toBe(`${BOM}${B}\r\na\r\nb\r\n${E}\r\nuser\r\n`);
    expect(removeBlockText(text, 'agents')).toBe(`${BOM}${B}\r\n${E}\r\nuser\r\n`);
  });

  it('treats a byte order mark anywhere else as ordinary text', () => {
    expect(hasBlock(`user\n${BOM}${B}\nx\n${E}\n`, 'agents')).toBe(false);
    expect(findMarkerProblem(`user\n${BOM}${B}\nx\n${E}\n`)).toEqual({ line: 4, kind: 'orphaned end marker', owner: 'agents' });
    expect(findMarkerProblem(`${B}\nx\n${BOM}${E}\n`)).toEqual({ line: 1, kind: 'unterminated begin marker', owner: 'agents' });
  });
});
