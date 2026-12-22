// The install surface of `frontx init` (`cpt-frontx-feature-ai-content-install`, section 1.5):
// where each supported coding tool reads its skills. The same table is written
// in the FEATURE with the evidence for each row.
import type { ToolKey } from './types';

/**
 * How one tool is served: a pointer per entry-point skill in
 * `<folder>/frontx-<skill>/SKILL.md`. `owner` is the install record owner of
 * the files written; tools that read the same location share one owner.
 */
export interface SurfaceEntry {
  owner: string;
  folder: string;
}

/** A tool absent from the table has no recorded location and is left out. */
export type InstallSurface = Partial<Record<ToolKey, SurfaceEntry>>;

/** The shared skills location read by the five tools other than `claude`. */
const SHARED_SKILLS: SurfaceEntry = { owner: 'agents', folder: '.agents/skills' };

export const INSTALL_SURFACE: InstallSurface = {
  windsurf: SHARED_SKILLS,
  cursor: SHARED_SKILLS,
  claude: { owner: 'claude', folder: '.claude/skills' },
  copilot: SHARED_SKILLS,
  openai: SHARED_SKILLS,
  opencode: SHARED_SKILLS,
};

/**
 * The one root rules file `frontx init` writes its block into, on every run
 * whatever the selection, and the record owner of that block. All six tools
 * read it; Claude Code reads it when the project has no `CLAUDE.md` of its own.
 */
export const ROOT_AGENTS_FILE = 'AGENTS.md';
export const AGENTS_OWNER = 'agents';

/**
 * A block of owner `claude` in `CLAUDE.md`, which a record may list although
 * `frontx init` writes none: the record guard accepts it, and a run removes it
 * (`inst-pt-if-claude-block`).
 */
export const CLAUDE_BLOCK_FILE = 'CLAUDE.md';
export const CLAUDE_BLOCK_OWNER = 'claude';

/** The root file a record may list for each tool owner, in `files` and in `blocks`. */
export const RECORDED_ROOT_FILES: ReadonlyMap<string, string> = new Map([
  [AGENTS_OWNER, ROOT_AGENTS_FILE],
  [CLAUDE_BLOCK_OWNER, CLAUDE_BLOCK_FILE],
]);

/**
 * Claude Code's root rules files, which belong to the project: when one exists
 * Claude Code reads them instead of `AGENTS.md`. `frontx init` writes none of
 * them and only reads them for its hint (`inst-init-if-claude-rules`).
 */
export const CLAUDE_RULES_FILES: readonly string[] = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'];
