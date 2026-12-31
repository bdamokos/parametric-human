// The step of the builder that adds points where the source has too few. Runs in Blender for its numpy.
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { needsBlender, runBlender } from './support/blender.mjs';

const script = `
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[-1])
import numpy as np
from human import finer

n = 14
at = lambda i, j: i*n+j
points = np.array([(i*1., j*1.3, np.sin(.5*i)*np.cos(.4*j)) for i in range(n) for j in range(n)])
faces = [[at(i, j), at(i+1, j), at(i+1, j+1), at(i, j+1)] for i in range(n-1) for j in range(n-1)]
skin = finer.Skin(len(points), [list(f) for f in faces], [[points[v][:2] for v in f] for f in faces], points)
area = lambda: sum(.5*abs(np.dot(*(np.array(t).T[0], np.roll(np.array(t).T[1], -1)))-np.dot(np.array(t).T[1], np.roll(np.array(t).T[0], -1))) for t in skin.uv)
border = lambda: sum(len(k) == 1 for k in skin.around.values())
before = area(), border()
# One strip that ends inside, one that crosses it, and a patch split both ways beside a border.
a, b = at(5, 5), at(5, 6)
first = skin.split(skin.strip(a, b, 4, skin.around[finer.pair(a, b)][0]))
patch = {at(i, j) for i in range(3) for j in range(4, 9)}
second = skin.split([finer.pair(a, b) for f in skin.faces if patch.issuperset(f) for a, b in zip(f, f[1:]+f[:1])])
ones, weights = skin.carry(np.ones(len(points))), skin.carry(np.eye(len(points)), True)
bent, straight = skin.carry(points), skin.carry(points, True)
fine = max(abs(np.sin(.5*x)*np.cos(.4*y/1.3)-z) for x, y, z in bent[len(points):])
flat = max(abs(np.sin(.5*x)*np.cos(.4*y/1.3)-z) for x, y, z in straight[len(points):])
new = (*first, *second)
# Numbers of the source are stored all over the builder.
assert (bent[:len(points)] == points).all() and len(new) > 20, 'old points moved or were renumbered'
assert abs(ones-1).max() < 1e-9 and abs(weights.sum(axis=1)-1).max() < 1e-9, 'shares that do not add up to 1 move a new point off in every target'
assert weights.min() >= 0, 'a joint pushes a new point the wrong way'
# An edge split on one side only is a hole that opens as soon as the skin bends.
rim = sum(len(skin.around[finer.pair(e, v)]) == 1 for (e, _), v in [*first.items(), *second.items()])
assert border()-before[1] == rim, f'{border()-before[1]-rim} split edges without their twin'
assert abs(area()-before[0]) < 1e-9 and max(map(len, skin.around.values())) == 2, 'faces overlap or are missing'
assert {len(f) for f in skin.faces} == {3, 4}
assert fine < .4*flat, f'new points lie on the old flat faces: {fine} against {flat}'
`;

test('split skin keeps its old points and has no holes, and new points lie on its curve', needsBlender, () => {
  runBlender(script, [fileURLToPath(new URL('../blender', import.meta.url))]);
});
