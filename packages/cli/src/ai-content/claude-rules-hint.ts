// The hint `frontx init` reports for a project that has its own Claude Code
// rules file (`cpt-frontx-flow-ai-content-install-init`, `inst-init-if-claude-rules`).
// Claude Code reads `AGENTS.md` only when the project has none of `CLAUDE.md`,
// `.claude/CLAUDE.md` and `CLAUDE.local.md`; with one, it reads those instead,
// and an `@AGENTS.md` import in `CLAUDE.md` makes it read the FrontX rules too.
// Only reads: every such file belongs to the project and is left untouched.
import path from 'node:path';

import { resolvedOutside } from './containment';
import { CLAUDE_RULES_FILES, ROOT_AGENTS_FILE } from './install-surface';
import { decodeBlockFile } from './marked-block';
import type { AiContentFs } from './types';

/** An `@` import of `AGENTS.md`, directly or through `./` and `../` segments. */
const IMPORTS_AGENTS = /@(?:\.\.?\/)*AGENTS\.md/;

const absolute = (projectDir: string, relativePath: string): string => path.join(projectDir, ...relativePath.split('/'));

/**
 * The hint naming each Claude Code rules file at the project root, or
 * `undefined` when there is none, or when one of them already imports
 * `AGENTS.md` or resolves to the same file as the project's `AGENTS.md`. A file
 * that resolves outside the project, cannot be read or is not valid UTF-8 is
 * skipped; nothing here throws for it.
 */
export async function claudeRulesHint(projectDir: string, fs: AiContentFs): Promise<string | undefined> {
  let realProject: string;
  let realAgents: string;
  try {
    realProject = await fs.resolveReal(projectDir);
    realAgents = await fs.resolveReal(absolute(projectDir, ROOT_AGENTS_FILE));
  } catch {
    return undefined;
  }
  const found: string[] = [];
  for (const file of CLAUDE_RULES_FILES) {
    let text: string | undefined;
    try {
      if ((await resolvedOutside(projectDir, realProject, file, fs)) !== undefined) continue;
      if ((await fs.resolveReal(absolute(projectDir, file))) === realAgents) return undefined;
      const bytes = await fs.readBytes(absolute(projectDir, file));
      text = bytes === undefined ? undefined : decodeBlockFile(bytes);
    } catch {
      continue;
    }
    if (text === undefined) continue;
    if (IMPORTS_AGENTS.test(text)) return undefined;
    found.push(file);
  }
  if (found.length === 0) return undefined;
  return (
    `Hint: Claude Code reads ${found.join(', ')} instead of ${ROOT_AGENTS_FILE}, which holds the FrontX rules. ` +
    `Add the line @${ROOT_AGENTS_FILE} to CLAUDE.md at the project root so Claude Code also reads them.`
  );
}
