import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

// Probe one grain line through the middle of each bag. The UVs fold
// back over the outseam, so distinguish front from back in the rest pose.
const pockets = {
  wide_leg_trousers: { grain: .50, top: .060, bottom: .34 },
  cargo_pants: { grain: .86, top: .24, bottom: .46, flap: true },
  jeans: { grain: 1.96, top: .085, bottom: .26 },
};

function bag(mesh, sign, { grain, top, bottom, flap }) {
  const { position, uv } = mesh.geometry.attributes;
  const cuts = new Map(), inside = [], edges = [[], []];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i), d = -v * .064;
    if (sign * position.getX(i) < .022 || d < top || d > bottom) continue;
    const turn = u * .064 / .151 - .5;
    const t = position.getZ(i) < -.020 ? 2 - turn : turn;
    if (Math.abs(t - grain) > .6) continue;
    const key = t + '/' + v;
    if (!cuts.has(key)) cuts.set(key, i);
    else {
      const a = cuts.get(key);
      cuts.delete(key); // A turned lip can repeat the front's first vertex.
      const p = new Vector3().fromBufferAttribute(position, a);
      const gap = p.distanceTo(new Vector3().fromBufferAttribute(position, i));
      if (Math.abs(t - grain) < .014 && gap > .00005) inside.push({ a, b: i, d });
      if (Math.abs(t - grain) > .25 && gap < 1e-6) edges[Number(t > grain)].push({ a, b: i, d });
    }
  }
  // Matching UVs alone could be the rolled binding on a flat panel.
  // Require two long sewn sides and a separate return at the bottom.
  for (const seam of edges) {
    const depths = seam.map(pair => pair.d);
    assert.ok(depths.length >= 5 && Math.max(...depths) - Math.min(...depths) > .060, 'open pocket side');
  }
  inside.sort((a, b) => a.d - b.d);
  assert.ok(inside.length > 4 && inside.at(-1).d - inside[0].d > .085, 'shallow pocket');
  const { a, b, d } = inside.at(-1);
  const neighbours = i => {
    const list = [], { index } = mesh.geometry;
    for (let j = 0; j < index.count; j++) if (index.getX(j) === i) {
      const k = index.getX(j - j % 3 + (j + 1) % 3);
      if (-uv.getY(k) * .064 > d) list.push(k);
    }
    return list;
  };
  const floor = neighbours(b), at = i => new Vector3().fromBufferAttribute(position, i);
  assert.ok(neighbours(a).some(i => floor.some(j => at(i).equals(at(j)))), 'missing bottom seam');
  const radius = i => Math.hypot(position.getX(i), position.getZ(i));
  const { a: first, b: second } = inside[0];
  const outward = radius(first) > radius(second) ? 1 : -1;
  return { inside, edges: edges.flat(), outward, flap };
}

// Follow a curved path from outside the garment down to the last
// separated course. A capped lip or a reversed lap obstructs the path
// even when all corresponding vertices are still far enough apart.
function checkPath(mesh, { inside, edges, outward, flap }) {
  const point = i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
  for (const { a, b } of edges) assert.ok(point(a).distanceTo(point(b)) < 1e-6, 'unstitched side');
  const path = inside.map(({ a, b }, i) => {
    const front = point(a), back = point(b);
    if (!i) assert.ok(front.distanceTo(back) > .008, 'closed pocket mouth');
    return front.lerp(back, .5);
  });
  const out = path[0].clone().sub(path[1]).normalize();
  path.unshift(path[0].clone().addScaledVector(out, .004));
  const { a, b } = inside[0];
  const normal = point(a).sub(point(b)).normalize().multiplyScalar(outward);
  if (flap) {
    // Reach up under the hanging flap, then curl over the rolled lip.
    const under = path[0].clone().addScaledVector(normal, .013);
    path.unshift(under.clone().addScaledVector(out, -.042), under);
  }
  path.unshift(path[0].clone().addScaledVector(normal, .060));
  const box = new Box3().setFromPoints(path), ray = new Ray(), hit = new Vector3();
  eachFace(mesh, (face, bounds) => {
    if (!box.intersectsBox(bounds)) return;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      ray.origin.copy(a);
      ray.direction.subVectors(b, a).normalize();
      if (ray.intersectTriangle(...face, false, hit) && hit.distanceTo(a) < b.distanceTo(a)) {
        assert.fail('blocked pocket at ' + hit.toArray());
      }
    }
  });
}

// Measure a leg laid flat. A flared ankle can look straight in a side
// view, so follow the fabric around both the knee and the bottom edge.
test('linen falls straight from a relaxed knee without flaring over the shoe', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['wide_leg_trousers'] });
  release(figure);
  for (const meshes of figure.lod) {
    const { position, uv } = meshes.find(m => m.material.name === 'Garment_bottom').geometry.attributes;
    const courses = new Map();
    for (let i = 0; i < position.count; i++) {
      const drop = -uv.getY(i) * .064;
      if (drop < .4 || position.getX(i) < 0) continue;
      if (!courses.has(drop)) courses.set(drop, []);
      courses.get(drop).push(new Vector3().fromBufferAttribute(position, i));
    }
    const flat = row => row.reduce((sum, p, i) => sum + .5 * p.distanceTo(row.at(i - 1)), 0);
    const knee = flat(courses.get([...courses.keys()].find(drop => drop >= .5)));
    const hem = flat(courses.get(Math.max(...courses.keys())));
    assert.ok(hem > .245 && hem < .30, 'linen hem width ' + hem);
    assert.ok(knee >= hem && knee - hem < .025, 'taper from ' + knee + ' to ' + hem);
  }
});

for (const [style, pattern] of Object.entries(pockets)) {
  test(style + ' pockets are open at the mouth and sewn on three sides through a bend', () => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [style] });
    release(figure);
    const seated = { hip_l: { raise: 100, abduct: 8 }, hip_r: { raise: 100, abduct: 8 },
      knee_l: { flex: 110 }, knee_r: { flex: 110 } };
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      figure.setPose({});
      const mesh = meshes.find(m => m.material.name === 'Garment_bottom');
      const pair = [-1, 1].map(sign => bag(mesh, sign, pattern));
      for (const joints of [{}, seated]) {
        figure.setPose({ joints });
        for (const pocket of pair) checkPath(mesh, pocket);
      }
    }
  });
}
