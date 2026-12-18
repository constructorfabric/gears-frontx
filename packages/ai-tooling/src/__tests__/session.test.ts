// @cpt-flow:cpt-frontx-flow-ai-content-packaging-session-availability:p1
// @cpt-state:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1
// @cpt-dod:cpt-frontx-dod-ai-content-packaging-install-and-activate:p1
import { describe, it, expect } from 'vitest';
import { loadContentSession, ContentLifecycleState } from '../session.js';

const projectRoot = '/fake/project';
const contentRoot = '/fake/project/.frontx/base';

const validManifestContent = JSON.stringify({
  manifestVersion: '1.0',
  resources: [
    { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
    { id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
  ],
});

describe('ContentLifecycleState', () => {
  // inst-transition-packaged-to-installed / inst-transition-installed-to-active / inst-transition-active-to-installed
  it('exports all three lifecycle states', () => {
    expect(ContentLifecycleState.PACKAGED).toBe('PACKAGED');
    expect(ContentLifecycleState.INSTALLED).toBe('INSTALLED');
    expect(ContentLifecycleState.SESSION_ACTIVE).toBe('SESSION_ACTIVE');
  });
});

describe('loadContentSession', () => {
  // inst-read-manifest / inst-if-manifest-invalid / inst-manifest-invalid-error / inst-return-invalid —
  // a missing content root or manifest counts as an absent manifest: PACKAGED, not installed.
  it('absent manifest or content root → PACKAGED with a diagnostic error', async () => {
    const result = await loadContentSession(
      projectRoot,
      async () => {
        throw new Error('ENOENT: no such file or directory');
      },
      async () => true,
    );
    expect(result.state).toBe(ContentLifecycleState.PACKAGED);
    expect(result.capabilities).toHaveLength(0);
    expect(result.errors[0]).toMatch(/not installed/i);
  });

  it('reads the manifest from the installed content root under the project root', async () => {
    const roots: string[] = [];
    await loadContentSession(
      projectRoot,
      async (root) => {
        roots.push(root);
        return validManifestContent;
      },
      async () => true,
    );
    expect(roots).toEqual([contentRoot]);
  });

  // inst-invoke-validation / inst-if-manifest-invalid / inst-return-invalid
  it('malformed manifest → INSTALLED with a diagnostic error and no capabilities', async () => {
    const result = await loadContentSession(projectRoot, async () => 'not-valid-json{{{', async () => true);
    expect(result.state).toBe(ContentLifecycleState.INSTALLED);
    expect(result.capabilities).toHaveLength(0);
    expect(result.errors[0]).toMatch(/malformed/i);
  });

  it('manifest failing validation → INSTALLED with every validation error and no capabilities', async () => {
    const invalid = JSON.stringify({
      manifestVersion: '1.0',
      resources: [{ id: 'Bad_id', path: '../x', kind: 'skill', entryPoint: false, userEditable: false }],
    });
    const result = await loadContentSession(projectRoot, async () => invalid, async () => true);
    expect(result.state).toBe(ContentLifecycleState.INSTALLED);
    expect(result.capabilities).toHaveLength(0);
    expect(result.errors.some((e) => e.includes('INVALID_ID_PATTERN'))).toBe(true);
    expect(result.errors.some((e) => e.includes('PATH_ESCAPES_CONTENT_ROOT'))).toBe(true);
  });

  // The installed manifest is JSON, so a well-formed one must not be reported malformed.
  it('well-formed JSON manifest is not reported malformed', async () => {
    const result = await loadContentSession(projectRoot, async () => validManifestContent, async () => true);
    expect(result.errors).toEqual([]);
    expect(result.state).toBe(ContentLifecycleState.SESSION_ACTIVE);
  });

  // inst-session-start / inst-read-manifest / inst-invoke-validation / inst-for-each-resource / inst-resolve-resource-path / inst-else-resource-present / inst-expose-resource / inst-return-session-active
  it('manifest valid and all resources present → SESSION_ACTIVE with all capabilities under their manifest ids', async () => {
    const result = await loadContentSession(projectRoot, async () => validManifestContent, async () => true);
    expect(result.state).toBe(ContentLifecycleState.SESSION_ACTIVE);
    expect(result.capabilities).toEqual([
      { id: 'frontx_skill', path: `${contentRoot}/SKILL.md`, kind: 'skill' },
      { id: 'frontx_agents', path: `${contentRoot}/AGENTS.md`, kind: 'rule' },
    ]);
    expect(result.errors).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  // inst-resolve-resource-path — each resource resolves as its manifest `path` under the installed content root.
  it('resolves each resource from its manifest path under the installed content root', async () => {
    const probed: string[] = [];
    await loadContentSession(
      projectRoot,
      async () =>
        JSON.stringify({
          manifestVersion: '1.0',
          resources: [{ id: 'frontx_guidelines', path: 'guidelines/', kind: 'directory', entryPoint: false, userEditable: false }],
        }),
      async (p) => {
        probed.push(p);
        return true;
      },
    );
    expect(probed).toEqual([`${contentRoot}/guidelines/`]);
  });

  // inst-if-resource-missing / inst-record-missing / inst-if-partial / inst-partial-warning
  it('one resource missing → partial capabilities with a warning listing it, session still active', async () => {
    let callCount = 0;
    const result = await loadContentSession(projectRoot, async () => validManifestContent, async () => callCount++ === 0);
    expect(result.state).toBe(ContentLifecycleState.SESSION_ACTIVE);
    expect(result.capabilities).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/unavailable/i);
    expect(result.warnings[0]).toContain('frontx_agents');
  });
});
