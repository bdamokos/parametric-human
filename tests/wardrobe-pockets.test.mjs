import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Raycaster, Sphere, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { pieceOf } from './support/loose.mjs';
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

// Find both layers just outside the snap while the arm is down. Follow
// those two pieces when the shoulder pulls the corner of the flap up.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file));
  // With the hand forward the middle of the pleat used to pull all
  // the way past one of its outer folds while the ends stayed put.
  test(file + ' the field jacket box pleat stays between its folds on a reach', () => {
    const figure = assembleHuman(base, { level: 'live', wardrobe: ['oxford_shirt', 'field_jacket', 'trousers'] });
    release(figure);
    figure.setLOD(0);
    const at = name => figure.bones[name].getWorldPosition(new Vector3());
    const belt = at('spine_01').y + .012, sx = at('upperarm_l').x / .18;
    const x = -.080 * sx, y = belt + .25 * (at('neck_01').y - belt) / .47;
    const ray = new Raycaster(new Vector3(x, y, .5), new Vector3(0, 0, -1));
    const [hit] = ray.intersectObjects(figure.lod[0].filter(m => m.userData.coatInsert), false);
    const mesh = hit.object, piece = pieceOf(mesh), patch = piece(hit.face.a);
    const { position } = mesh.geometry.attributes, line = [];
    for (let i = 0; i < position.count; i++) {
      if (piece(i) === patch && Math.abs(position.getX(i) - x) < .0005) line.push(i);
    }
    assert.ok(line.length > 2, 'missing pleat');
    figure.setPose({ joints: { shoulder_r: { raise: 90, abduct: 14 }, elbow_r: { flex: 10 } } });
    const points = line.map(i => mesh.getVertexPosition(i, new Vector3())).sort((a, b) => a.y - b.y);
    const a = points[0], b = points.at(-1), half = .11 * .088 * sx;
    for (const p of points) {
      const centre = a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y);
      assert.ok(Math.abs(p.x - centre) < half, 'pleat bends outside its fold at ' + p.toArray());
    }
  });
  for (const [id, height] of [['denim_jacket', .315], ['field_jacket', .297]]) {
    test(file + ' ' + id + ' keeps the dark lining behind the flap on a reach', () => {
      const figure = assembleHuman(base, { level: 'live', wardrobe: ['oxford_shirt', id, 'trousers'] });
      release(figure);
      figure.setLOD(0);
      const at = name => figure.bones[name].getWorldPosition(new Vector3());
      const belt = at('spine_01').y + .012;
      const x = -.096 * at('upperarm_l').x / .18, y = belt + height * (at('neck_01').y - belt) / .47;
      const ray = new Raycaster(new Vector3(x, y, .5), new Vector3(0, 0, -1));
      const [face, back] = ray.intersectObjects(figure.lod[0].filter(m => m.userData.coatInsert), false);
      const mesh = face.object, piece = pieceOf(mesh);
      assert.equal(mesh, back.object);
      const outer = piece(face.face.a), lining = piece(back.face.a);
      assert.notEqual(outer, lining);
      for (const shoulder_r of [{ raise: 90, abduct: 14 }, { abduct: 90 }]) {
        figure.setPose({ joints: { shoulder_r, elbow_r: { flex: 10 } } });
        const hit = firstCrossing([mesh], [mesh], {
          includeA: (_, [i]) => piece(i) === outer,
          includeB: (_, [i]) => piece(i) === lining,
        });
        assert.ok(!hit, 'lining breaks through the flap at ' + hit?.point.toArray());
      }
    });
  }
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
