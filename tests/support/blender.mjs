// Runs a Python script in the Blender that BLENDER names, for tests that need it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const blender = process.env.BLENDER;
export const needsBlender = { skip: !blender && 'set BLENDER to the Blender executable' };

// Blender waits for ever for an input that stays open. So it gets `input` and
// its end, or none at all, and `seconds` to finish.
export function runBlender(script, args, { input, seconds = 120, label = 'Blender' } = {}) {
  const { error, status, stdout, stderr } = spawnSync(blender, ['--background', '--factory-startup', '--threads', '2', '--python-exit-code', '1', '--python-expr', script, '--', ...args],
    { input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: seconds * 1000, killSignal: 'SIGKILL' });
  if (error) throw new Error(label + (error.code === 'ETIMEDOUT' ? ' did not finish within ' + seconds + ' s' : ': ' + error.message) + '\n' + (stdout ?? '').slice(-2000));
  assert.equal(status, 0, label + '\n' + stdout + stderr);
}
