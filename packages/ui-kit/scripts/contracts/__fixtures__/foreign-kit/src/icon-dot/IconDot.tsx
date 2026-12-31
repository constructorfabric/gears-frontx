// Fixture for kit-config.e2e.test.ts: the one component of a kit that is NOT
// this package. Everything about it differs from this package's layout on
// purpose - the components directory is `src`, the entry file is PascalCase,
// and two of its props are declared by a library (`lucide-react`) that is on
// neither of the harness's default library lists, so they are the kit's API
// only because this kit's own configuration file names that library.
import { Circle, type LucideProps } from 'lucide-react';
import type { ComponentProps } from 'react';

export interface IconDotProps extends ComponentProps<'svg'>, Pick<LucideProps, 'size' | 'absoluteStrokeWidth'> {
  /** What the dot signals. */
  tone?: 'info' | 'danger';
}

export function IconDot({ tone = 'info', ...props }: IconDotProps) {
  return <Circle data-tone={tone} {...props} />;
}
