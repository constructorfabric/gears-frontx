// The install surface of `frontx init` (`cpt-frontx-feature-ai-content-install`, section 1.5):
// where each supported coding tool reads its skills. The same table is written
// in the FEATURE with the evidence for each row.
import type { ToolKey } from './types';

/**
 * How one tool is served. `skills`: a pointer per entry-point skill in
 * `<folder>/frontx-<skill>/SKILL.md`. `rules-file`: one entry per skill inside
 * a marked block of the tool's rules file. `owner` is the install record owner
 * of the files written; tools that read the same location share one owner.
 */
export type SurfaceEntry =
  | { form: 'skills'; owner: string; folder: string }
  | { form: 'rules-file'; owner: string; file: string };

/** A tool absent from the table has no recorded location and is left out. */
export type InstallSurface = Partial<Record<ToolKey, SurfaceEntry>>;

/** The shared skills location read by the five tools other than `claude`. */
const SHARED_SKILLS: SurfaceEntry = { form: 'skills', owner: 'agents', folder: '.agents/skills' };

export const INSTALL_SURFACE: InstallSurface = {
  windsurf: SHARED_SKILLS,
  cursor: SHARED_SKILLS,
  claude: { form: 'skills', owner: 'claude', folder: '.claude/skills' },
  copilot: SHARED_SKILLS,
  openai: SHARED_SKILLS,
  opencode: SHARED_SKILLS,
};

/** The root files that receive the rules block, and the record owner of each block. */
export const ROOT_AGENTS_FILE = 'AGENTS.md';
export const ROOT_CLAUDE_FILE = 'CLAUDE.md';
export const AGENTS_OWNER = 'agents';
export const CLAUDE_OWNER = 'claude';

/** Each root rules file and the owner of the block `frontx init` writes into it. */
export const ROOT_RULES_FILE_OWNERS: ReadonlyMap<string, string> = new Map([
  [ROOT_AGENTS_FILE, AGENTS_OWNER],
  [ROOT_CLAUDE_FILE, CLAUDE_OWNER],
]);
