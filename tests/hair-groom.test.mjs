// The renderer replaces the posed brow and lash tubes with finer curves.
// Check the actual geometry given to Cycles with Blender's Python runtime.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Color, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eachSurface } from '../scripts/studio/surfaces.mjs';
import { catalog } from '../src/accessories/eyewear.mjs';

const folder = process.env.HUMAN_BASES, blender = process.env.BLENDER;
const renderer = fileURLToPath(new URL('../scripts/studio/style-render.py', import.meta.url));

function capture(human, pose) {
  human.setPose(pose);
  human.refinePaused();
  const meshes = [];
  eachSurface(human, mesh => {
    const material = mesh.material.name;
    if (!/^(Human_(skin|waterline|sclera|cornea|brow_fibres|lash_fibres)$|Accessory_)/.test(material)) return;
    const positions = [], colors = [], { attributes, index } = mesh.geometry;
    const p = new Vector3(), color = new Color();
    for (let i = 0; i < attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      positions.push(p.x, -p.z, p.y);
      if (material.endsWith('_fibres')) {
        color.fromBufferAttribute(attributes.color, i).multiply(mesh.material.color);
        colors.push(color.r, color.g, color.b, 1);
      }
    }
    meshes.push({ material, positions, indices: Array.from(index.array), colors });
  });
  return { meshes };
}

// Independently of the renderer's hull test, bound the speed of a cubic
// by the largest of the three control vectors of its quadratic derivative.
// The distance to the nearest triangle can decrease by at most that speed
// times half the sampling interval. Refine intervals until all are clear.
const verify = `
import json, sys, runpy
import numpy as np
from mathutils.bvhtree import BVHTree
renderer = sys.argv[-1]
sys.argv = ['blender', '--', '.', '^$']
groom = runpy.run_path(renderer)['face_groom']
frame = json.load(sys.stdin)
assert any(m['material'].startswith('Accessory_') for m in frame['meshes'])
assert {'Human_sclera', 'Human_cornea', 'Human_waterline'} <= {m['material'] for m in frame['meshes']}
v, f = [], []
for mesh in frame['meshes']:
    if mesh['material'].endswith('_fibres'):
        continue
    f.extend((np.array(mesh['indices']).reshape(-1, 3) + len(v)).tolist())
    v.extend(np.array(mesh['positions']).reshape(-1, 3).tolist())
tree = BVHTree.FromPolygons(v, f, all_triangles=True)
skin = next(m for m in frame['meshes'] if m['material'] == 'Human_skin')
face = BVHTree.FromPolygons(np.array(skin['positions']).reshape(-1, 3).tolist(),
                            np.array(skin['indices']).reshape(-1, 3).tolist(), all_triangles=True)
result = groom(frame)
for name, minimum in [('Human_lash_fibres', 300), ('Human_brow_fibres', 900)]:
    steps, points, radius, tint = result[name]
    assert len(points) > minimum and np.isfinite(points).all(), (name, len(points))
    assert np.all(radius[:, 0] > 4*radius[:, -1]) and np.std(tint) > .1
    # A row of parallel duplicates can meet the count without forming a fan.
    directions = points[:, -1] - points[:, 0]
    directions /= np.linalg.norm(directions, axis=1, keepdims=True)
    spread = np.median(np.linalg.norm(np.diff(directions, axis=0), axis=1))
    assert spread > .06, (name, spread)
    # Fibres must start on the skin, even in a blink or an expression.
    offsets = np.array([face.find_nearest(p)[3] for p in points[:, 0]])
    assert np.quantile(offsets, .99) < .00024, (name, offsets.max())
    a, b, c, d = [x.reshape(-1, 3) for x in np.lib.stride_tricks.sliding_window_view(
        np.pad(points, ((0,0), (1,1), (0,0)), 'edge'), 4, axis=1).transpose(3,0,1,2)]
    u, w = (c-a)/2, (d-b)/2
    speed = np.max(np.linalg.norm([u, 3*(c-b)-u-w, w], axis=2), axis=0)
    r = np.maximum(radius[:, :-1], radius[:, 1:]).ravel()
    t = np.full((len(r), 1), .5)
    for k in range(12):
        p = b + t*(u + t*(3*(c-b)-2*u-w + t*(2*(b-c)+u+w)))
        margin = np.array([tree.find_nearest(q)[3] for q in p]) - r
        assert np.all(margin > 0), (name, 'overlap in microns', -margin.min()*1e6)
        close = margin <= speed * .5**(k+1)
        if not close.any():
            break
        b,c,u,w,r,speed,t = [np.repeat(x[close], 2, axis=0) for x in (b,c,u,w,r,speed,t)]
        t[::2] -= .5**(k+2)
        t[1::2] += .5**(k+2)
    assert not close.any(), (name, 'uncertain spans', close.sum())
`;

for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' Cycles brows and lashes clear skin, corneas and glasses', { skip: !blender && 'Set BLENDER to the Blender executable' }, async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const blink = { morphs: { blink: 1 } };
    const turned = { joints: { head: { yaw: 30 } }, eyes: { pitch: 25 }, morphs: { expr_brow_raise: 1 } };
    for (const { id } of catalog) {
      if (id === 'glasses_chain') continue;
      const human = assembleHuman(base, { quality: 'studio', accessories: [id] });
      for (const pose of id === 'glasses' ? [{}, blink, turned] : [{}]) {
        const result = spawnSync(blender, ['--background', '--factory-startup', '--threads', '2',
          '--python-exit-code', '1', '--python-expr', verify, '--', renderer],
        { input: JSON.stringify(capture(human, pose)), encoding: 'utf8' });
        if (result.error) throw result.error;
        assert.equal(result.status, 0, id + ' ' + JSON.stringify(pose) + '\n' + result.stdout + result.stderr);
      }
      human.dispose();
    }
  });
}

// Deformation changes a card's apparent width. Redistributing the fibres
// each frame would make even a stationary neighbouring lock flicker.
test('a stretched ribbon keeps the same fibres as its resting shape', { skip: !blender && 'Set BLENDER to the Blender executable' }, () => {
  const script = `
import sys, runpy
import numpy as np
renderer = sys.argv[-1]
sys.argv = ['blender', '--', '.', '^$']
comb = runpy.run_path(renderer)['comb']
xyz, uv, faces = [], [], []
for x in (0, .05):
    for i in range(10):
        j = len(xyz)
        xyz.extend([(x, 0, -.01*i), (x+.01, 0, -.01*i)])
        uv.extend([(.01, i/9), (.24, i/9)])
        if i:
            faces.extend([(j-2, j-1, j), (j, j-1, j+1)])
rest = np.array(xyz)
posed = rest.copy()
posed[1:20:2, 0] += .005
def fibres(points):
    return comb(dict(positions=points, rest=rest, indices=faces, maps={'uv': uv}, colors=[]))
_, a, ra, ta = fibres(rest)
_, b, rb, tb = fibres(posed)
assert len(a) > 10 and len(a) == len(b)
assert np.array_equal(ra, rb) and np.array_equal(ta, tb)
assert not np.array_equal(a[0], b[0])
assert np.array_equal(a[-1], b[-1])
`;
  const result = spawnSync(blender, ['--background', '--factory-startup', '--threads', '2',
    '--python-exit-code', '1', '--python-expr', script, '--', renderer], { encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
