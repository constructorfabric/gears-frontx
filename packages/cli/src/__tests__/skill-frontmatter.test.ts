// Unit tests of the skill frontmatter reader and the pointer frontmatter writer
// (cpt-frontx-algo-ai-content-install-plan-tool-files inst-pt-read-frontmatter).
import { describe, expect, it } from 'vitest';
import { parseSkillFrontmatter, pointerFrontmatter } from '../ai-content/skill-frontmatter';

const skill = (...lines: string[]): string => `---\n${lines.join('\n')}\n---\n\n# Body\n`;

describe('parseSkillFrontmatter', () => {
  it('reads a plain name and a plain description', () => {
    expect(parseSkillFrontmatter(skill('name: setup', 'description: Sets things up'))).toEqual({
      ok: true,
      name: 'setup',
      description: 'Sets things up',
    });
  });

  it('reads a double-quoted description holding a colon, a hash and escaped quotes', () => {
    const result = parseSkillFrontmatter(skill('name: ecosystem', 'description: "Routes: a \\"request\\" # now - safely."'));
    expect(result).toEqual({ ok: true, name: 'ecosystem', description: 'Routes: a "request" # now - safely.' });
  });

  it('reads CRLF line breaks', () => {
    expect(parseSkillFrontmatter('---\r\nname: a\r\ndescription: b\r\n---\r\n')).toEqual({ ok: true, name: 'a', description: 'b' });
  });

  it.each([
    ['no frontmatter', '# Title\n'],
    ['an unclosed block', '---\nname: a\ndescription: b\n'],
    ['no name', skill('description: b')],
    ['no description', skill('name: a')],
    ['an empty description', skill('name: a', 'description: ""')],
    ['an empty plain name', skill('name:', 'description: b')],
    ['another key', skill('name: a', 'description: b', 'license: MIT')],
    ['a repeated key', skill('name: a', 'name: c', 'description: b')],
    ['a single-quoted value', skill('name: a', "description: 'b'")],
    ['a block scalar', skill('name: a', 'description: >')],
    ['a plain value holding a colon and a space', skill('name: a', 'description: Routes: here')],
    ['a plain value holding a comment', skill('name: a', 'description: here # there')],
    ['a flow sequence', skill('name: a', 'description: [b]')],
    ['a broken double-quoted value', skill('name: a', 'description: "b')],
    ['a continued line', skill('name: a', 'description: b', '  more')],
  ])('fails on %s', (_what, text) => {
    const result = parseSkillFrontmatter(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
  });

  it('reads the frontmatter of the four shipped skills', async () => {
    const { readFileSync } = await import('node:fs');
    const root = new URL('../../../ai-tooling/', import.meta.url);
    const names = ['SKILL.md', 'skills/project-scaffolding/SKILL.md', 'skills/setup/SKILL.md', 'skills/ui-verification/SKILL.md'].map((rel) => {
      const result = parseSkillFrontmatter(readFileSync(new URL(rel, root), 'utf8'));
      expect(result.ok).toBe(true);
      return result.ok ? result.name : '';
    });
    expect(names).toEqual(['ecosystem', 'project-scaffolding', 'setup', 'ui-verification']);
  });
});

describe('pointerFrontmatter', () => {
  it('writes the name and the description as a double-quoted string', () => {
    expect(pointerFrontmatter('frontx-setup', 'A: "b"')).toBe('---\nname: frontx-setup\ndescription: "A: \\"b\\""\n---\n');
  });

  it.each(['plain', 'has: a colon', 'has "quotes" and \\ slash', "it's # not a comment", 'caf\u00e9 - dash'])(
    'round-trips the description %j through the reader',
    (description) => {
      const text = `${pointerFrontmatter('frontx-x', description)}\nbody\n`;
      expect(parseSkillFrontmatter(text)).toEqual({ ok: true, name: 'frontx-x', description });
    },
  );
});
