// A tube of cloth, cut longer than the way to the floor, over a pillar with a
// patch of another garment in between, and a boot at the bottom that is wider
// than the tube. Runs in Blender, whose solver does the work.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { needsBlender, runBlender } from './support/blender.mjs';

const studio = fileURLToPath(new URL('../scripts/studio', import.meta.url));
const drape = `
import json, sys
studio, out = sys.argv[-2:]
sys.path.insert(0, studio)
import bpy
import numpy as np
import cloth

def tube(radius, low, high, start=0, turn=2*np.pi, step=.014):
    rows, round_ = int((high-low)/step)+1, int(turn*radius/step)
    a, z = np.meshgrid(start+turn*np.arange(round_+1)/round_, np.linspace(low, high, rows))
    out = np.stack((np.sin(a), -np.cos(a), 0*a), 2).reshape(-1, 3).round(6)
    i = (np.arange(rows-1)[:, None]*(round_+1)+np.arange(round_)).ravel()
    n = round_+1
    return radius*out+np.stack((0*z, 0*z, z), 2).reshape(-1, 3), out, np.concatenate((np.stack((i, i+1, i+n+1), 1), np.stack((i, i+n+1, i+n), 1)))

def part(garment, textile, shape, longer=1):
    xyz, normal, faces = shape
    return dict(garment=garment, textile=textile, position=xyz.astype(np.float32), normal=normal, faces=faces, cut=xyz*(1, 1, longer), limb=np.ones(len(xyz)))

bpy.ops.wm.read_factory_settings(use_empty=True)
pillar, boot = tube(.15, 0, 1), tube(.2, 0, .15)
coat, patch = part('coat', 'linen', tube(.18, .02, .9), 1.08), part('shirt', 'cotton', tube(.178, .4, .6, -.4, .8))
# Every other point looks sideways, as the edge of a pocket does.
patch['normal'] = np.where(np.arange(len(patch['normal']))[:, None] % 2, patch['normal'], np.cross(patch['normal'], (0, 0, 1)))
# As uneven as anything worn. An exact cylinder has no side to fold to.
at = coat['position']
at[:, :2] *= 1+.01*np.sin(3*np.arctan2(at[:, :1], -at[:, 1:2])+40*at[:, 2:])
cloth.hang([coat, patch], (pillar[0], pillar[2]), shoes=[(boot[0], boot[2])], floor=0)
x, f = coat['position'].astype(float), coat['faces']
f = f[:len(f)//2]  # The half of the triangles whose second edge runs down the coat.
f = f[(x[f, 2] > .3).all(1)]  # Clear of the boot, where it stays as it was put on.
length = lambda at: np.linalg.norm(at[f[:, 1]]-at[f[:, 2]], axis=1)
sheet = cloth.BVHTree.FromPolygons(x.tolist(), coat['faces'].tolist())
covered = [sheet.ray_cast(p.tolist(), (p*(1, 1, 0)).tolist())[0] is not None for p in patch['position'].astype(float)]
reach = np.hypot(x[:, 0], x[:, 1])
result = dict(stretch=float(np.median(length(x)/length(coat['cut']))), inside=float(reach.min()), folds=float(np.ptp(reach[(x[:, 2] > .3) & (x[:, 2] < .7)])),
              boot=float(reach[x[:, 2] < .13].min()), covered=float(np.mean(covered)), left=len(bpy.data.objects))
with open(out, 'w') as file:
    json.dump(result, file)
`;

test('cloth keeps its cut, folds, rests on the body and covers boots and what it covered', needsBlender, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'cloth-')), out = join(folder, 'result.json');
  t.after(() => rm(folder, { recursive: true }));
  runBlender(drape, [studio, out], { label: 'cloth' });
  const { stretch, inside, folds, boot, covered, left } = JSON.parse(await readFile(out, 'utf8'));
  // The coat starts squeezed to .93 of its cut, and Blender keeps it there if
  // it overlooks the rest shape.
  assert.ok(Math.abs(stretch - 1) < .02, 'lengths are ' + stretch + ' of the cut');
  assert.ok(folds > .008, 'spare length shows as folds: ' + folds + ' m');
  assert.ok(inside > .147, 'cloth sinks into the body, to ' + inside + ' m from its axis');
  // The coat is cut narrower than the boot. Unless held there, it pulls itself in over the rim.
  assert.ok(boot > .2, 'the boot shows through the coat, which is only ' + boot + ' m from its axis');
  // Without keep() the patch comes out through the coat as it settles. If it
  // follows the normals of the patch, the edges of pockets still do.
  assert.ok(covered > .98, 'only ' + covered + ' of the patch is still under the coat');
  assert.equal(left, 0, 'nothing of the simulation stays in the scene');
});
