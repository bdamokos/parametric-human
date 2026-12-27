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
# Like the fall of a collar: sewn to the coat somewhere, but clear of it.
fall = part('coat', 'linen', tube(.2, .55, .65, -.5, 1))
rows = np.sort(fall['faces'][:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
sides = lambda: np.linalg.norm(fall['position'][rows[:, 0]].astype(float)-fall['position'][rows[:, 1]], axis=1)
flat = sides()
cloth.hang([coat, fall, patch], (pillar[0], pillar[2]), shoes=[(boot[0], boot[2])], floor=0, steps=40)
x, f = coat['position'].astype(float), coat['faces']
f = f[:len(f)//2]  # The half of the triangles whose second edge runs down the coat.
f = f[(x[f, 2] > .3).all(1)]  # Clear of the boot, where it stays as it was put on.
length = lambda at: np.linalg.norm(at[f[:, 1]]-at[f[:, 2]], axis=1)
sheet = cloth.BVHTree.FromPolygons(x.tolist(), coat['faces'].tolist())
covered = [sheet.ray_cast(p.tolist(), (p*(1, 1, 0)).tolist())[0] is not None for p in patch['position'].astype(float)]
reach = np.hypot(x[:, 0], x[:, 1])
# A shirt front over trousers, all of it under a coat that covers more of the shirt.
layers = cloth.outwards(dict(coat=tube(.19, .4, 1), shirt=tube(.17, .6, .8, -.8, 1.6), trousers=tube(.15, 0, 1)))
# The strip that shows between the fronts, which follows the legs like the coat.
strip = {**part('open coat', 'oxford', tube(.17, .4, .9, -.8, 1.6), 1.08), 'structured': True, 'beneath': True}
laid = strip['position'].copy()
cloth.hang([strip], (pillar[0], pillar[2]), steps=10)
# An open coat with its edges turned in, over a panel that spans the opening.
shell, _, faces = tube(.18, .3, .8, .2, 2*np.pi-.4)
heights = np.linspace(.3, .8, 30)
sheets, n = [(shell, faces)], len(shell)
for side in (1, -1):
    rim = np.array([(r*np.sin(.2*side), -r*np.cos(.2), z) for z in heights for r in (.18, .16)])
    i = 2*np.arange(29)
    quads = np.concatenate((np.stack((i, i+1, i+3), 1), np.stack((i, i+3, i+2), 1)))
    # Both look across the opening.
    if cloth.frames(rim[quads[:1]])[0, 2, 0]*side > 0:
        quads = quads[:, ::-1]
    sheets.append((rim, quads+n))
    n += len(rim)
xyz, faces = np.concatenate([at for at, _ in sheets]), np.concatenate([of for _, of in sheets])
panel = part('shirt', 'cotton', tube(.17, .4, .7, -.6, 1.2))
was = panel['position'].copy()
cloth.keep(panel, was, xyz, xyz*(.99, .99, 1), faces, False)
middle = np.abs(was[:, 0]) < .02
result = dict(opening=float(np.abs(panel['position']-was)[middle].max()), layers=layers, strip=float(np.abs(strip['position']-laid).max()), stretch=float(np.median(length(x)/length(coat['cut']))), inside=float(reach.min()), folds=float(np.ptp(reach[(x[:, 2] > .3) & (x[:, 2] < .7)])),
              boot=float(reach[x[:, 2] < .13].min()), covered=float(np.mean(covered)), torn=float(np.abs(sides()/flat-1).max()), left=len(bpy.data.objects))
with open(out, 'w') as file:
    json.dump(result, file)
`;

test('cloth keeps its cut, folds, rests on the body and covers boots and what it covered', needsBlender, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'cloth-')), out = join(folder, 'result.json');
  t.after(() => rm(folder, { recursive: true }));
  runBlender(drape, [studio, out], { label: 'cloth' });
  const { opening, layers, strip, stretch, inside, folds, boot, covered, torn, left } = JSON.parse(await readFile(out, 'utf8'));
  // Hung before the trousers, the shirt front would lie under them.
  assert.deepEqual(layers, ['trousers', 'shirt', 'coat']);
  // The edge of the coat faces the middle, which never lay under it.
  assert.ok(opening < .001, 'what shows between the fronts is pulled aside by ' + opening + ' m');
  assert.ok(strip < .001, 'the strip under an open coat moves by ' + strip + ' m');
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
  // Folds turn the triangles below a collar, and it stands off by more than
  // they are wide. Following each turn tears it.
  assert.ok(torn < .15, 'what stands off the coat is pulled by ' + torn);
  assert.equal(left, 0, 'nothing of the simulation stays in the scene');
});

const seam = `
import json, sys
studio, out = sys.argv[-2:]
sys.path.insert(0, studio)
import numpy as np
import film

def piece(material, low, high, tilt, **layers):
    a, z = (at.ravel() for at in np.meshgrid(np.linspace(0, 2, 9), (low, high)))
    normal = np.stack((np.sin(a), -np.cos(a), np.full(len(a), tilt)), 1)
    i = np.arange(8)
    shape = dict(position=np.stack((.2*np.sin(a), -.2*np.cos(a), z), 1).astype(np.float32), normal=(normal/np.linalg.norm(normal, axis=1)[:, None]).astype(np.float32),
                 faces=np.concatenate((np.stack((i, i+1, i+10), 1), np.stack((i, i+10, i+9), 1))), layers=dict(layers))
    return dict(garment='shirt', material=material), dict(name='Garment_top', alpha=dict(mode='opaque')), shape, {}

plain, trimmed = piece(3, 0, .1, .6), piece(4, .1, .2, 0, metalness=np.ones((18, 1), np.float32))
shoe = piece(5, .2, .3, 0)
shoe[0]['garment'] = 'boot'
parts = film.joined([plain, trimmed, shoe])
shape = parts[0][2]
film.refine(shape, film.Sight(.001), .3, 1e9)
data = film.build('shirt', shape)
place = film.welded(shape['position'])
edges = np.sort(place[shape['faces'][:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)], 1)
_, back, uses = np.unique(edges, axis=0, return_inverse=True, return_counts=True)
high = np.zeros(place.max()+1)
high[place] = shape['position'][:, 2]
rim = edges[uses[back.ravel()] == 1]
middle = high[rim].mean(1)
index = np.empty(len(data.polygons), np.int32)
data.polygons.foreach_get('material_index', index)
level = shape['position'][shape['faces']][:, :, 2].mean(1)
metal = shape['layers']['metalness'][:, 0]
result = dict(parts=len(parts), split=len(shape['faces']) > 32, open=int(((middle > .06) & (middle < .14)).sum()), sorted=bool(((level > .1) == (index == 1)).all()),
              materials=[mesh['material'] for mesh, _ in shape['pieces']], metal=[float(metal[shape['layers']['piece'][:, 0] == k].mean()) for k in (0, 1)])
with open(out, 'w') as file:
    json.dump(result, file)
`;

test('the pieces of a garment close at their seams and keep their materials', needsBlender, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'seam-')), out = join(folder, 'result.json');
  t.after(() => rm(folder, { recursive: true }));
  runBlender(seam, [studio, out], { label: 'seam' });
  const { parts, split, open, sorted, materials, metal } = JSON.parse(await readFile(out, 'utf8'));
  assert.equal(parts, 2, 'the boot stays by itself');
  assert.ok(split, 'the curved shirt is divided');
  // Two pieces with normals of their own bulge and divide differently, and the
  // shirt opens at the waist.
  assert.equal(open, 0, open + ' edges of the seam have cloth on one side only');
  assert.deepEqual(materials, [3, 4]);
  assert.ok(sorted, 'each piece is drawn in its own material');
  assert.deepEqual(metal, [0, 1], 'an attribute of one piece is empty on the other');
});

const odd = `
import json, sys
from types import SimpleNamespace
from pathlib import Path
studio, out = sys.argv[-2:]
sys.path.insert(0, studio)
import bpy
import numpy as np
import film

def tube(garment, radius, low, high, start=0, turn=2*np.pi, inwards=False, step=.02, **extra):
    a, z = np.meshgrid(start+np.linspace(0, turn, int(turn*radius/step)+1), np.linspace(low, high, int((high-low)/step)+1))
    n, i = a.shape[1], (np.arange(a.shape[0]-1)[:, None]*a.shape[1]+np.arange(a.shape[1]-1)).ravel()
    normal = np.stack((np.sin(a), -np.cos(a), 0*a), 2).reshape(-1, 3).astype(np.float32)
    xyz = (radius*normal+np.stack((0*z, 0*z, z), 2).reshape(-1, 3)).astype(np.float32)
    faces = np.concatenate((np.stack((i, i+1, i+n+1), 1), np.stack((i, i+n+1, i+n), 1)))
    shape = dict(position=xyz, normal=-normal if inwards else normal, faces=faces[:, ::-1] if inwards else faces, layers=dict(rest=xyz.copy()))
    if garment != 'badge':
        shape['layers']['limb'] = np.ones((len(xyz), 1), np.float32)
    return dict(garment=garment, **extra), dict(name='Garment_top', extras=dict(textile='linen')), shape, {}

bpy.ops.wm.read_factory_settings(use_empty=True)
body = tube(None, .15, 0, 1)
del body[0]['garment']
body[0]['covered'], body[2]['covered'] = True, body[2]['faces'][:0]
coat, badge = tube('coat', .18, .05, .9), tube('badge', .183, .5, .56, -.15, .3)
# Turned inside out and with the skin between its two layers, so neither is its outside.
twisted = [tube('twisted', .153, .1, .5, inwards=True), tube('twisted', .147, .1, .5)]
film.hang([body, coat, badge, *twisted], SimpleNamespace(path=Path(out).parent), .02)
sheet = film.cloth.BVHTree.FromPolygons(coat[2]['position'].tolist(), coat[2]['faces'].tolist())
off = [sheet.find_nearest(p.tolist())[3] for p in badge[2]['position']]
with open(out, 'w') as file:
    json.dump(dict(badge=max(off), finite=all(bool(np.isfinite(part[2]['position']).all()) for part in (coat, badge, *twisted))), file)
`;

test('a badge no joint bends and a garment without an outside do not stop the clothes from hanging', needsBlender, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'odd-')), out = join(folder, 'result.json');
  t.after(() => rm(folder, { recursive: true }));
  runBlender(odd, [studio, out], { label: 'odd' });
  const { badge, finite } = JSON.parse(await readFile(out, 'utf8'));
  assert.ok(finite);
  assert.ok(badge < .008, 'the badge is ' + badge + ' m off the coat it was pinned to');
});
