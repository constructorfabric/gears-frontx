// The containment rule of the installer: a project-relative path stays inside
// the project when it, resolved through symbolic links, lies inside the real
// project directory. The install record's path guard and the planning of
// `frontx init` both apply this one function.
import path from 'node:path';

import type { AiContentFs } from './types';

/** Whether `candidate` lies strictly inside `root` (the root itself does not). */
export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * The real path the project-relative path resolves to when that is outside the
 * project, or `undefined` when the path stays inside. `realProject` is the
 * project directory resolved through symbolic links.
 */
export async function resolvedOutside(
  projectDir: string,
  realProject: string,
  relativePath: string,
  fs: AiContentFs,
): Promise<string | undefined> {
  const absolute = path.join(projectDir, ...relativePath.split('/'));
  if (!isInside(projectDir, absolute)) return absolute;
  const real = await fs.resolveReal(absolute);
  return isInside(realProject, real) ? undefined : real;
}
