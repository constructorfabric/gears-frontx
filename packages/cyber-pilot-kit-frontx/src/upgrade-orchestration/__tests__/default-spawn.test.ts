// @cpt-dod:cpt-frontx-dod-ai-upgrade-orchestration-single-engine:p1
//
// The default spawn must go through the launcher resolver: a regression here
// would put a Windows `.cmd` shim, or a shell, back on the spawn path.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

const spawn = vi.fn();
vi.mock('node:child_process', () => ({ spawn: (...a: unknown[]) => spawn(...a) }));
vi.mock('../windows-launcher.js', () => ({
  resolveLauncher: (command: string, args: string[]) => ({ command: `resolved:${command}`, args: ['entry.js', ...args] }),
}));

import { createInvokeUpgradeCommand } from '../invoke-upgrade-command.js';

describe('createInvokeUpgradeCommand default spawn', () => {
  beforeEach(() => spawn.mockReset());

  it('spawns what the launcher resolver returns, without a shell, in the project directory', async () => {
    const child = Object.assign(new EventEmitter(), { kill: vi.fn(), stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() });
    spawn.mockImplementation(() => {
      queueMicrotask(() => {
        child.stdout.write(JSON.stringify({ ok: true, data: { outcome: 'noop', at: { origin: 'o', version: '1.0.0' } } }));
        child.emit('close', 0);
      });
      return child;
    });
    const result = await createInvokeUpgradeCommand({ frontxBin: 'frontx' })('/project', 'tpl', 'ref', async () => 'declined');
    expect(result).toMatchObject({ status: 'noop' });
    expect(spawn).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawn.mock.calls[0]!;
    expect(command).toBe('resolved:frontx');
    expect(args).toEqual(['entry.js', 'upgrade', 'tpl', 'ref', '--json']);
    expect(options).toEqual({ cwd: '/project' });
    expect(options).not.toHaveProperty('shell');
  });
});
