// A purpose-built reader for the frontmatter of the shipped skills, and the
// writer of a pointer's frontmatter. It handles what the skills use: a `name`
// and a `description` scalar, plain or double-quoted, on one line each, and
// fails on anything else. It is not a YAML parser.

export type FrontmatterResult =
  | { ok: true; name: string; description: string }
  | { ok: false; reason: string };

const FENCE = '---';
const PLAIN_FORBIDDEN_START = /^[\s"'[\]{}|>&*!#%@`,?:-]/;

function parseScalar(raw: string): { ok: true; value: string } | { ok: false; reason: string } {
  const text = raw.trim();
  if (text.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(text);
      return typeof value === 'string' ? { ok: true, value } : { ok: false, reason: `value ${text} is not a string` };
    } catch {
      return { ok: false, reason: `the double-quoted value ${text} is not a one-line string with valid escapes` };
    }
  }
  if (PLAIN_FORBIDDEN_START.test(text) || text.includes(': ') || text.includes(' #') || text.endsWith(':')) {
    return { ok: false, reason: `the value ${text} is not a plain one-line scalar; quote it with double quotes` };
  }
  return { ok: true, value: text };
}

/** Reads `name` and `description` from the frontmatter block at the top of a skill file. */
export function parseSkillFrontmatter(text: string): FrontmatterResult {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== FENCE) return { ok: false, reason: 'the file does not start with a frontmatter block' };
  const end = lines.indexOf(FENCE, 1);
  if (end === -1) return { ok: false, reason: 'the frontmatter block is not closed' };

  const found = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const match = /^(name|description):(.*)$/.exec(line);
    if (match === null) return { ok: false, reason: `the frontmatter line "${line}" is not a one-line name or description` };
    if (found.has(match[1])) return { ok: false, reason: `the frontmatter holds ${match[1]} twice` };
    const scalar = parseScalar(match[2]);
    if (!scalar.ok) return { ok: false, reason: `${match[1]}: ${scalar.reason}` };
    found.set(match[1], scalar.value);
  }
  const name = found.get('name');
  const description = found.get('description');
  if (name === undefined || name === '') return { ok: false, reason: 'the frontmatter has no name' };
  if (description === undefined || description.trim() === '') return { ok: false, reason: 'the frontmatter has no non-empty description' };
  return { ok: true, name, description };
}

/**
 * The frontmatter of a pointer. The description is always written as a
 * double-quoted string so a colon or a quote in it round-trips.
 */
export function pointerFrontmatter(name: string, description: string): string {
  return `${FENCE}\nname: ${name}\ndescription: ${JSON.stringify(description)}\n${FENCE}\n`;
}
