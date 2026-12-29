import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Box3, Ray, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTongueMotion } from 'parametric-human/solvers/tongue';
import { createIceCream, createLollipop } from 'parametric-human/props/treats';
import { body, named } from './support/mouth.mjs';
import { skinFields } from '../src/skin/fields.mjs';

const vec = () => new Vector3();
const folder = process.env.HUMAN_BASES;
test('the surface of each sweet supports its tangent plane and owns its geometry', () => {
  for (const treat of [createLollipop(), createLollipop({ flat: true }), createIceCream()]) {
    const n = new Vector3(.3, .45, -.8).normalize(), point = treat.surface(n);
    const { position } = treat.root.children.find(m => ['Candy', 'Scoop'].includes(m.name)).geometry.attributes;
    let gap = Infinity;
    for (let i = 0; i < position.count; i++) gap = Math.min(gap, point.dot(n) - vec().fromBufferAttribute(position, i).dot(n));
    assert.ok(gap > -1e-6 && gap < .0001, gap);
    let freed = 0;
    for (const m of treat.root.children) m.geometry.addEventListener('dispose', () => freed++);
    treat.dispose();
    assert.equal(freed, treat.root.children.length);
  }
  assert.throws(() => createIceCream({ radius: -1 }), /radius/);
  assert.throws(() => createLollipop({ stickLength: Infinity }), /stickLength/);
});

// Sample the same triangles that are drawn, including identity, morphs and
// skinning. Choose topology once, then read the current positions at each pose.
function meshPart(mesh, keep = () => true) {
  const { index } = mesh.geometry, ids = new Map(), faces = [];
  const at = i => {
    if (!ids.has(i)) ids.set(i, vec());
    return ids.get(i);
  };
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (corners.every(keep)) faces.push(new Triangle(...corners.map(at)));
  }
  const points = [...ids.values()];
  assert.ok(faces.length);
  return () => {
    for (const [i, p] of ids) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    return { faces, points, bounds: new Box3().setFromPoints(points) };
  };
}

function gap(point, part) {
  const q = vec();
  let best = Infinity;
  for (const f of part.faces) best = Math.min(best, f.closestPointToPoint(point, q).distanceTo(point));
  return best * 1000;
}

// Map even a flat sweet to the unit sphere. A triangle can cut the sphere
// between vertices, especially beside the nose and under the lower lip.
function entersSweet(part, { root, radius, depth }) {
  const inverse = root.matrixWorld.clone().invert(), scale = new Vector3(1 / radius, 1 / radius, 1 / depth);
  const origin = vec(), near = vec(), tri = new Triangle();
  for (const f of part.faces) {
    tri.copy(f);
    for (const p of [tri.a, tri.b, tri.c]) p.applyMatrix4(inverse).multiply(scale);
    if (tri.closestPointToPoint(origin, near).lengthSq() < .9999) return true;
  }
  return false;
}

// A penetrating triangle can have all three corners outside the other mesh.
// Look for crossings along the edges of both surfaces.
function intersects(a, b) {
  if (!a.bounds.intersectsBox(b.bounds)) return false;
  const ray = new Ray(), hit = vec(), box = new Box3();
  const edge = (p, q, f) => {
    ray.origin.copy(p);
    ray.direction.subVectors(q, p).normalize();
    return ray.intersectTriangle(f.a, f.b, f.c, false, hit) && p.distanceToSquared(hit) < p.distanceToSquared(q);
  };
  const crosses = ({ a, b, c }, f) => edge(a, b, f) || edge(b, c, f) || edge(c, a, f);
  const local = a.faces.filter(f => b.bounds.intersectsTriangle(f)).map(f => [f, new Box3().setFromPoints([f.a, f.b, f.c])]);
  for (const f of b.faces) {
    box.setFromPoints([f.a, f.b, f.c]);
    if (!box.intersectsBox(a.bounds)) continue;
    for (const [other, bounds] of local) if (box.intersectsBox(bounds) && (crosses(f, other) || crosses(other, f))) return true;
  }
  return false;
}

function read(human, side) {
  const skin = body(human), { skinIndex } = skin.geometry.attributes, border = skinFields(skin).lips;
  const tongue = meshPart(named(human, 'LOD0_tongue')), teeth = meshPart(named(human, 'LOD0_teeth'));
  const lips = meshPart(skin, i => Math.abs(border.get(i)) < 14);
  const bone = i => human.skeleton.bones[skinIndex.getX(i)].name;
  const palm = meshPart(skin, i => /^(thumb|index|middle|ring|pinky|hand)/.test(bone(i)) && bone(i).endsWith('_' + side));
  const pad = meshPart(skin, i => bone(i) === 'index_03_' + side);
  const face = meshPart(skin, i => ['head', 'jaw'].includes(bone(i)));
  function clear(label) {
    const blade = tongue(), lip = lips();
    assert.equal(intersects(blade, teeth()), false, label + ' through teeth');
    assert.equal(intersects(blade, lip), false, label + ' through lip');
    return { blade, lip };
  }
  return { clear, palm, pad, face, tongue };
}

for (const family of ['female', 'male']) {
  test(family + ' the blade crosses the incisors above the crowns on a recessed mouth', { skip: !folder }, async t => {
    const face = { mouth_width: .82, mouth_projection: -.55, lips: -.76, jaw_width: .83, chin_projection: -.72 };
    const h = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { face });
    t.after(() => h.dispose());
    const { clear } = read(h, 'r'), motion = createTongueMotion(h);
    for (const protrusion of [.1, .2, .25, .3, .35, .4, .45, .55, .65]) {
      motion.pose({ protrusion });
      clear('protrusion ' + protrusion);
    }
  });

  test(family + ' tongue gestures clear both arches and return control to the resting mouth', { skip: !folder }, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const face = { mouth_width: -.75, lips: .8, jaw_width: -.65, mouth_projection: .6, chin_projection: .45 };
    const h = assembleHuman(base, { face, age: 48 });
    t.after(() => h.dispose());
    const readout = read(h, 'r'), rest = { morphs: { expr_smile_duchenne: .3 } };
    h.setPose(rest);
    const original = readout.tongue().points.map(p => p.clone()), skin = body(h);
    const expression = [...skin.morphTargetInfluences];
    const motion = createTongueMotion(h);
    const jaw = h.bones.jaw.quaternion.clone();
    const out = motion.pose({ protrusion: 1 });
    assert.ok(h.bones.jaw.quaternion.angleTo(jaw) > .15);
    for (let i = 0; i < 4; i++) {
      const joint = h.bones['tongue_0' + (i + 1)].getWorldPosition(vec());
      assert.ok(joint.distanceTo(out.path[i]) < 1e-5);
    }
    const up = motion.pose({ protrusion: 1, elevation: .65, curl: .5, sweep: 1 });
    readout.clear('raised');
    const down = motion.pose({ protrusion: 1, elevation: -.65, curl: -.5, sweep: -1 });
    readout.clear('lowered');
    assert.ok(up.tip.x > out.tip.x + .008 && down.tip.x < out.tip.x - .008);
    assert.ok(up.tip.y - down.tip.y > .012);
    // People who concentrate hold the tongue between their lips, with the mouth hardly open.
    const wide = name => (motion.gesture(name, .5), h.bones.jaw.quaternion.angleTo(jaw));
    assert.ok(wide('concentration') < .65 * wide('playful'), 'gapes in concentration');
    for (const name of ['upper', 'lower', 'playful', 'concentration']) {
      const samples = [];
      for (const phase of [.14, .32, .5, .68]) {
        const { target, tip } = motion.gesture(name, phase);
        const { blade, lip } = readout.clear(name + ' at ' + phase);
        if (target && phase >= .32) {
          const d = Math.min(...blade.points.map(p => gap(p, lip)));
          assert.ok(d < 1, name + ' stays ' + d + ' mm off lip');
          samples.push(tip.x);
        }
      }
      if (samples.length) assert.ok(samples.at(-1) - samples[0] > .014);
    }
    const target = out.tip.clone().add(new Vector3(.003, .002, .001));
    const { error } = motion.pose({ target });
    assert.ok(error < .0001 && gap(target, readout.tongue()) < .6);
    assert.ok(motion.pose({ target: target.clone().add(new Vector3(0, 0, 1)) }).error > .9);
    assert.throws(() => motion.pose({ sweep: 2 }), /sweep/);
    assert.throws(() => motion.gesture('playful', NaN), /phase/);
    motion.pose({}, rest);
    assert.deepEqual(readout.tongue().points, original);
    motion.gesture('playful', 1, rest);
    assert.deepEqual(skin.morphTargetInfluences, expression);
  });

  test(family + ' a tongue that is out ends round and lies on the lower lip', { skip: !folder }, async t => {
    const h = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    t.after(() => h.dispose());
    const { tongue, clear } = read(h, 'r'), { tip } = createTongueMotion(h).gesture('playful', .5);
    // Its width at a distance from the tip, in millimetres.
    const wide = far => {
      const xs = tongue().points.filter(p => Math.abs(1000 * p.distanceTo(tip) - far) < 1.5).map(p => 1000 * p.x);
      return Math.max(...xs) - Math.min(...xs);
    }, widths = [1, 3, 5, 9, 15, 21].map(wide);
    assert.ok(widths[0] < 7 && widths[1] < 12 && widths[2] < 15, 'a blunt end: ' + widths);
    for (let i = 1; i < widths.length; i++) assert.ok(widths[i] > widths[i - 1] - .3, 'a waist: ' + widths);
    assert.ok(widths[5] > 21 && widths[5] < 30, 'a strip: ' + widths);
    const { blade, lip } = clear('playful'), off = Math.min(...blade.points.map(p => gap(p, lip)));
    assert.ok(off < 2, 'hangs ' + off + ' mm above the lip');
  });

  test(family + ' the moving sweet and index finger meet the tongue and stay outside the face', { skip: !folder }, async t => {
    const h = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    t.after(() => h.dispose());
    const hand = family === 'female' ? 'right' : 'left';
    const motion = createTongueMotion(h), readout = read(h, hand[0]);
    for (const item of [createLollipop(), createLollipop({ flat: true }), createIceCream(), 'finger', 'papercut']) {
      const taste = motion.lick(item, { hand });
      const seen = [];
      for (const phase of [.26, .28, .32, .325, .33, .36, .4, .5, .6, .64, .67, .675, .68, .72, .76]) {
        const label = (item.depth !== item.radius ? 'flat lollipop' : item.kind ?? item) + ' at ' + phase;
        const { target } = taste(phase, { root: { yaw: 16, x: .28 } });
        const { blade } = readout.clear(label), palm = readout.palm(), face = readout.face();
        assert.equal(intersects(palm, face), false, label + ' hand in face');
        if (item.root) {
          assert.equal(entersSweet(blade, item), false, label + ' tongue through sweet');
          assert.equal(entersSweet(face, item), false, label + ' sweet in face');
        } else assert.equal(intersects(blade, palm), false, label + ' through fingertip');
        if (phase < .4 || phase > .6) continue;
        const d = gap(target, blade);
        assert.ok(d < .8, label + ' misses tongue by ' + d + ' mm');
        if (item.root) {
          const sweet = meshPart(item.root.children.find(m => ['Candy', 'Scoop'].includes(m.name)))();
          assert.ok(gap(target, sweet) < .1, label + ' off sweet');
          const { center, height, radius, taper = 0 } = item.handle;
          const distances = palm.points.map(p => item.root.worldToLocal(p.clone()))
            .filter(p => Math.abs(p.y - center[1]) < height / 2)
            .map(p => Math.hypot(p.x, p.z) - radius - taper * (p.y - center[1]));
          assert.ok(Math.abs(Math.min(...distances)) < .001, label + ' grip');
          seen.push(item.root.worldToLocal(target.clone()));
        } else {
          assert.ok(gap(target, readout.pad()) < .8, label + ' off fingertip');
        }
      }
      if (item.root) {
        assert.ok(seen[0].distanceTo(seen.at(-1)) > .005);
        item.dispose();
      }
    }
  });
}
