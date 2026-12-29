import assert from 'node:assert/strict';
import test from 'node:test';
import { Ray, Raycaster, Sphere, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

// An empty chest pocket needs room behind the snap, but the outside
// corner of the flap should fall back against the cloth. A flap as
// deep at the side as at the snap looks like a box in profile.
for (const [id, x, y] of [['denim_jacket', .114, .315], ['field_jacket', .120, .287]]) {
  test(id + ' chest flap lies close at its outside corners', () => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [id], level: 'live' });
    release(figure);
    const at = name => figure.bones[name].getWorldPosition(new Vector3());
    const belt = at('spine_01').y + .012;
    const sx = at('upperarm_l').x / .18, sy = (at('neck_01').y - belt) / .47;
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const coat = meshes.filter(m => m.material.name === 'Garment_outerwear');
      for (const side of [-1, 1]) {
        const origin = new Vector3(side * x * sx, belt + y * sy, .5);
        const hits = new Raycaster(origin, new Vector3(0, 0, -1)).intersectObjects(coat, false);
        const shell = hits.find(h => !h.object.userData.coatInsert);
        assert.ok(shell && hits[0].object.userData.coatInsert, 'missing flap');
        const depth = shell.distance - hits[0].distance;
        assert.ok(depth < .013, 'flap stands off by ' + depth);
      }
    }
  });
}

// Probe the finished garment, including the flap, snaps, yoke and any
// seams crossing behind the pocket. The lowest pair rides on the tails.
function checkPocket(figure, meshes, [x, top, width, height], side, gap, label) {
  const bone = name => figure.bones[name].getWorldPosition(new Vector3());
  const belt = bone('spine_01').y + .012;
  const sx = bone('upperarm_l').x / .18, sy = (bone('neck_01').y - belt) / .47;
  const X = side * x * sx, Y = belt + top * sy;
  const faces = [];
  for (const mesh of meshes) {
    if (!mesh.material.name.startsWith('Garment_')) continue;
    eachFace(mesh, (face, box) => {
      if (box.max.z < 0 || box.min.y > Y + .025 || box.max.y < Y - height * sy - .015) return;
      if (box.min.x > X + width * .75 || box.max.x < X - width * .75) return;
      faces.push({ box, triangle: new Triangle(...face) });
    });
  }
  const hit = new Vector3();
  function section(dx, drop) {
    const origin = new Vector3(X + side * dx * sx, Y - drop * sy, 0);
    const ray = new Ray(origin, new Vector3(0, 0, 1)), layers = [];
    for (const { box, triangle } of faces) {
      if (origin.x < box.min.x || origin.x > box.max.x || origin.y < box.min.y || origin.y > box.max.y) continue;
      if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) layers.push(hit.z);
    }
    layers.sort((a, b) => a - b);
    assert.ok(layers.length, label + ' missing shell');
    return { point: lift => origin.clone().setZ(layers[0] + lift), layers };
  }

  // Feed a 6 mm bead from outside, entering under the inboard end of
  // each flap before turning down through the mouth. The extra 0.5 mm
  // radius covers the whole sweep between samples at most 1 mm apart.
  const bead = new Sphere(new Vector3(), .0035);
  const flap = Boolean(gap), start = flap ? -width / 2 - .008 : 0, entry = flap ? .010 : -.009;
  let prev = section(start, entry).point(.04);
  function move(dx, drop) {
    const next = section(dx, drop).point(gap || .0055);
    const steps = Math.max(1, Math.ceil(prev.distanceTo(next) / .001));
    for (let i = 0; i <= steps; i++) {
      bead.center.lerpVectors(prev, next, i / steps);
      for (const { triangle, box } of faces) {
        if (box.intersectsSphere(bead) && bead.containsPoint(triangle.closestPointToPoint(bead.center, hit))) {
          assert.fail(label + ' blocked at ' + bead.center.toArray());
        }
      }
    }
    prev = next;
  }
  for (let dx = start; dx < 0; dx += .004) move(dx, entry);
  for (let d = entry; d < height - .020; d += .004) move(0, d);
  move(0, height - .020);
  const { layers } = section(0, height - .020);
  assert.ok(layers.some(z => z > prev.z + .003 && z < prev.z + .025), label + ' missing pocket front');

  // Just below the lip the facing doubles back behind the patch. A
  // snap pocket has two more layers here, on either side of the flap.
  const depths = section(.004, flap ? .022 : .007).layers;
  const turns = depths.filter((z, i) => !i || z - depths[i - 1] > .0001);
  assert.ok(turns[1] - turns[0] > .008, label + ' flat mouth');
  assert.ok(turns[2] - turns[1] > .0007 && turns[2] - turns[1] < .003, label + ' missing facing');
  if (flap) assert.ok(turns[4] - turns[3] > .0007, label + ' missing flap lining');

  // A floating panel passes the bead test too. Just above the shell,
  // a needle following the cloth must hit each return on its way out.
  function closed(dx, drop, ux, uy) {
    let p = section(dx, drop).point(.0013);
    for (let i = 1; i <= 10; i++) {
      const q = section(dx + i * ux, drop + i * uy).point(.0013);
      const ray = new Ray(p, q.clone().sub(p).normalize());
      for (const { triangle } of faces) {
        if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit) &&
          p.distanceToSquared(hit) <= p.distanceToSquared(q)) return true;
      }
      p = q;
    }
    return false;
  }
  assert.ok(closed(0, height - .012, 0, .002), label + ' open bottom');
  for (const end of [-1, 1]) {
    assert.ok(closed(end * (width / 2 - .012), height * .65, .002 * end, 0), label + ' open side ' + end);
  }
}

for (const [id, gap, ...pockets] of [
  ['oxford_shirt', 0, [.081, .308, .086, .106]],
  ['camp_shirt', 0, [.081, .308, .090, .106]],
  ['cardigan', 0, [.100, -.036, .096, .124]],
  ['western_shirt', .0055, [.081, .299, .086, .114]],
  ['denim_jacket', .0085, [.084, .334, .078, .094]],
  ['field_jacket', .009, [.080, .316, .088, .115], [.092, -.034, .110, .137]],
]) {
  test(id + ' admits a bead through the mouth and closes both sides and the foot', () => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [id], level: 'live' });
    release(figure);
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      for (const pocket of pockets) for (const side of gap || id === 'cardigan' ? [-1, 1] : [1]) {
        checkPocket(figure, meshes, pocket, side, gap, [id, level, pocket[1], side].join(' '));
      }
    }
  });
}
