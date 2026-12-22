// @cpt-dod:cpt-frontx-dod-ai-content-install-marked-blocks:p1
// Marked blocks: the text `frontx init` owns inside a file that also holds the
// user's own text. Only the text between a block's two markers is ever
// rewritten or removed; every byte outside the markers is kept.

export const beginMarker = (owner: string): string => `<!-- frontx:ai-content:${owner} begin -->`;
export const endMarker = (owner: string): string => `<!-- frontx:ai-content:${owner} end -->`;

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * The text of a file that holds a block, or `undefined` when its bytes are not
 * valid UTF-8. The decoding is exact - a byte order mark is kept as a character -
 * so encoding the edited text back writes every byte outside the markers as it was.
 */
export function decodeBlockFile(bytes: Uint8Array): string | undefined {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return undefined;
  }
}

const MARKER_LINE = /^<!-- frontx:ai-content:([A-Za-z0-9_-]+) (begin|end) -->$/;

export type MarkerProblemKind = 'unterminated begin marker' | 'orphaned end marker' | 'second block of one owner';

export interface MarkerProblem {
  /** 1-based line number of the offending marker. */
  line: number;
  kind: MarkerProblemKind;
  owner: string;
}

interface Span {
  /** Offset of the first character of the begin marker line, after a leading byte order mark. */
  outerStart: number;
  /** Offset of the first character after the end marker line, its line break included. */
  outerEnd: number;
  /** Offset of the first byte after the begin marker line, its line break included. */
  innerStart: number;
  /** Offset of the first byte of the end marker line. */
  innerEnd: number;
  /** The line break that follows the begin marker line. */
  eol: string;
}

interface Scan {
  problem: MarkerProblem | undefined;
  spans: Map<string, Span>;
}

function scan(text: string): Scan {
  const spans = new Map<string, Span>();
  const open = new Map<string, { line: number; outerStart: number; innerStart: number; eol: string }>();
  let offset = 0;
  let line = 0;
  while (offset <= text.length) {
    line += 1;
    const newline = text.indexOf('\n', offset);
    const lineEnd = newline === -1 ? text.length : newline;
    // A byte order mark at the start of the file is not part of its first line; it stays in the text.
    const bom = line === 1 && text.startsWith('\uFEFF') ? 1 : 0;
    const content = text.slice(offset + bom, lineEnd).replace(/\r$/, '');
    const next = newline === -1 ? text.length + 1 : newline + 1;
    const match = MARKER_LINE.exec(content);
    if (match !== null) {
      const [, owner, which] = match;
      if (which === 'begin') {
        if (open.has(owner) || spans.has(owner)) return { problem: { line, kind: 'second block of one owner', owner }, spans };
        open.set(owner, { line, outerStart: offset + bom, innerStart: next, eol: text.slice(offset + bom + content.length, lineEnd + (newline === -1 ? 0 : 1)) });
      } else {
        const begun = open.get(owner);
        if (begun === undefined) return { problem: { line, kind: 'orphaned end marker', owner }, spans };
        open.delete(owner);
        spans.set(owner, { outerStart: begun.outerStart, outerEnd: Math.min(next, text.length), innerStart: begun.innerStart, innerEnd: offset, eol: begun.eol });
      }
    }
    offset = next;
  }
  const [unterminated] = [...open.entries()].sort((a, b) => a[1].line - b[1].line);
  if (unterminated !== undefined) {
    return { problem: { line: unterminated[1].line, kind: 'unterminated begin marker', owner: unterminated[0] }, spans };
  }
  return { problem: undefined, spans };
}

/** The first malformed marker of any owner in the text, or `undefined` when the markers are well formed. */
export function findMarkerProblem(text: string): MarkerProblem | undefined {
  return scan(text).problem;
}

/** Whether the (well formed) text holds a block of the owner. */
export function hasBlock(text: string, owner: string): boolean {
  return scan(text).spans.has(owner);
}

/** The text between the owner's markers, or `undefined` when there is no such block. */
export function readBlock(text: string, owner: string): string | undefined {
  const span = scan(text).spans.get(owner);
  return span === undefined ? undefined : text.slice(span.innerStart, span.innerEnd);
}

export interface AppliedBlock {
  content: string;
  /** True when the file did not exist and is created to hold the block. */
  created: boolean;
}

/**
 * Writes the block text for the owner. `current` is the file's text, or
 * `undefined` when the file does not exist. The text must be well formed.
 * `blockText` joins its lines with `\n`; in a file that already holds the
 * block the lines are joined with the line break that ends the begin marker
 * line instead, so the file keeps one kind of line break between its markers.
 */
// @cpt-algo:cpt-frontx-algo-ai-content-install-apply-marked-block:p1
export function applyMarkedBlock(current: string | undefined, owner: string, blockText: string): AppliedBlock {
  const block = `${beginMarker(owner)}\n${blockText}\n${endMarker(owner)}\n`;
  // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-if-absent
  if (current === undefined) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-create
    return { content: block, created: true };
    // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-create
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-if-absent
  const span = scan(current).spans.get(owner);
  // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-if-block
  if (span !== undefined) {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-rewrite
    // The line break that ends the begin marker line is the one used between the markers.
    const eol = span.eol === '' ? '\n' : span.eol;
    const inner = `${blockText.split('\n').join(eol)}${eol}`;
    return { content: `${current.slice(0, span.innerStart)}${inner}${current.slice(span.innerEnd)}`, created: false };
    // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-rewrite
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-if-block
  // @cpt-begin:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-append
  if (current === '') return { content: block, created: false };
  const separator = current.endsWith('\n') ? '\n' : '\n\n';
  return { content: `${current}${separator}${block}`, created: false };
  // @cpt-end:cpt-frontx-algo-ai-content-install-apply-marked-block:p1:inst-mb-append
}

/**
 * Removes the text between the owner's two markers and keeps the markers and
 * every byte outside them. Returns the text unchanged when there is no block.
 */
export function removeBlockText(current: string, owner: string): string {
  const span = scan(current).spans.get(owner);
  return span === undefined ? current : `${current.slice(0, span.innerStart)}${current.slice(span.innerEnd)}`;
}

/**
 * Removes the owner's block whole: its begin marker line, the text between the
 * markers, its end marker line with its line break, and the one blank line
 * directly before the begin marker line when there is one, which an append
 * adds. Every other character is kept. Returns the text unchanged when there is
 * no block.
 */
export function removeWholeBlock(current: string, owner: string): string {
  const span = scan(current).spans.get(owner);
  if (span === undefined) return current;
  let start = span.outerStart;
  const before = current.slice(0, start);
  if (before.endsWith('\n')) {
    const previousLineStart = before.lastIndexOf('\n', before.length - 2) + 1;
    if (/^\r?\n$/.test(before.slice(previousLineStart))) start = previousLineStart;
  }
  return `${current.slice(0, start)}${current.slice(span.outerEnd)}`;
}
