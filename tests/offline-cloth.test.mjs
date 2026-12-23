// A tube of cloth, cut longer than it hangs, over a pillar with a patch of
// another garment in between. Runs in Blender, whose solver does the work.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const blender = process.env.BLENDER, studio = fileURLToPath(new URL('../scripts/studio', import.meta.url));
const drape = `
import json, sys
sys.path.insert(0, sys.argv[-1])
import bpy
import numpy as np
import cloth

def tube(radius, low, high, start=0, turn=2*np.pi, step=.014):
    rows, round_ = int((high-low)/step)+1, int(turn*radius/step)
    a, z = np.meshgrid(start+turn*np.arange(round_+1)/round_, np.linspace(low, high, rows))
    out = np.stack((np.sin(a), -np.cos(a), 0*a), 2).reshape(-1, 3)
    i = (np.arange(rows-1)[:, None]*(round_+1)+np.arange(round_)).ravel()
    n = round_+1
    return radius*out+np.stack((0*z, 0*z, z), 2).reshape(-1, 3), out, np.concatenate((np.stack((i, i+1, i+n+1), 1), np.stack((i, i+n+1, i+n), 1)))

def part(garment, textile, shape, longer=1):
    xyz, normal, faces = shape
    return dict(garment=garment, textile=textile, position=xyz.astype(np.float32), normal=normal, faces=faces, cut=xyz*(1, 1, longer), limb=np.ones(len(xyz)))

bpy.ops.wm.read_factory_settings(use_empty=True)
pillar = tube(.15, 0, 1)
coat, patch = part('coat', 'linen', tube(.18, .1, .9), 1.08), part('shirt', 'cotton', tube(.176, .4, .6, -.4, .8))
cloth.hang([coat, patch], (pillar[0], pillar[2]))
x, f = coat['position'].astype(float), coat['faces']
f = f[::2]  # The half of the triangles whose second edge runs down the coat.
length = lambda at: np.linalg.norm(at[f[:, 1]]-at[f[:, 2]], axis=1)
up = cloth.height(patch['position'], x, coat['faces'], .05)[0]
reach = np.hypot(x[:, 0], x[:, 1])
print('RESULT', json.dumps(dict(stretch=float(np.median(length(x)/length(coat['cut']))), inside=float(reach.min()), folds=float(np.ptp(reach[(x[:, 2] > .3) & (x[:, 2] < .7)])),
                                over=float(np.nanmax(up)), seen=float(np.isfinite(up).mean()), left=len(bpy.data.objects))))
`;

test('cloth keeps its cut, folds, rests on the body and covers what it covered', { skip: !blender && 'set BLENDER to the Blender program' }, () => {
  const run = spawnSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python-expr', drape, '--', studio], { encoding: 'utf8', maxBuffer: 1e8 });
  const line = run.stdout.split('\n').find(l => l.startsWith('RESULT'));
  assert.ok(line, run.stdout.slice(-2000) + run.stderr.slice(-2000));
  const { stretch, inside, folds, over, seen, left } = JSON.parse(line.slice(7));
  // The coat starts squeezed to .93 of its cut.
  assert.ok(stretch > .95 && stretch < 1.02, 'lengths are ' + stretch + ' of the cut');
  assert.ok(folds > .012, 'spare length shows as folds: ' + folds + ' m');
  assert.ok(inside > .147, 'cloth sinks into the body, to ' + inside + ' m from its axis');
  // Without keep() the patch comes out through the coat as it settles.
  assert.ok(seen > .9 && over < 0, 'the patch stays under the coat, highest point ' + over + ' m');
  assert.equal(left, 0, 'nothing of the simulation stays in the scene');
});
