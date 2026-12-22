// Nail plates, skin folds and knuckles of the hand, on built bases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveHandshape } from 'parametric-human/solvers';
import { nailOptions } from '../src/hands/nails.mjs';
import { handSurface, nailBeds } from '../src/hands/landmarks.mjs';

const skinOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
const nailsOf = human => human.lod[0].find(mesh => mesh.name === 'LOD0_nails');

test('nail settings are checked', () => {
  assert.deepEqual(nailOptions(), { length: 0, gloss: .4, color: undefined });
  assert.equal(nailOptions({ color: '#aa2233' }).gloss, 1);
  for (const bad of [{ length: -1 }, { length: 13 }, { gloss: 2 }, { gloss: 'matt' }, { color: 'red' }]) assert.throws(() => nailOptions(bad));
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  // Catches a knuckle whose middle points stay on the chord of the bend, and
  // skin that keeps the shape of the last pose.
  test(file + ' keeps the skin round over a bent joint and brings it back', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => human.dispose());
    const mesh = skinOf(human), { sourceEdges, sourceVertexCount, rounded } = mesh.geometry.userData, { position, normal } = mesh.geometry.attributes;
    const pose = shape => { solveHandshape(human.skeleton, 'left', shape); human.root.updateMatrixWorld(true); };
    pose('flat');
    const before = position.array.slice();
    pose('fist');
    const [p, q, m, n, o] = Array.from({ length: 5 }, () => new Vector3());
    let bent = 0, high = 0;
    for (const id of rounded) {
      const [a, b] = sourceEdges[id - sourceVertexCount];
      mesh.getVertexPosition(a, p); mesh.getVertexPosition(b, q); mesh.getVertexPosition(id, m);
      // The normals follow the same blend of joints as the points.
      for (const [v, i, at] of [[n, a, p], [o, b, q]]) {
        const tip = v.fromBufferAttribute(position, i).addScaledVector(new Vector3().fromBufferAttribute(normal, i), .001);
        mesh.applyBoneTransform(i, tip).sub(mesh.applyBoneTransform(i, new Vector3().fromBufferAttribute(position, i))).normalize();
      }
      const sag = q.clone().sub(p).dot(o.clone().sub(n)) / 8;
      if (sag < 4e-4 || sag > .0025) continue;
      bent++;
      if (m.addScaledVector(p.add(q), -.5).dot(n.add(o).normalize()) > .8 * sag) high++;
    }
    assert.ok(bent > 60 && high > .95 * bent, `${high} of ${bent} points over the bends are on the curve`);
    pose('flat');
    let off = 0;
    for (let i = 0; i < before.length; i++) off = Math.max(off, Math.abs(position.array[i] - before[i]));
    assert.ok(off < 1e-6, `${(off * 1e3).toFixed(3)} mm left over from the fist`);
  });

  test(file + ' carries ten nail plates on the beds of the skin', async t => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base), long = assembleHuman(base, { nails: { length: 6, color: '#8c1c2c' } });
    t.after(() => { human.dispose(); long.dispose(); });
    const mesh = nailsOf(human), { position, uv, skinIndex } = mesh.geometry.attributes, count = position.count / 10;
    assert.equal(count % 1, 0);
    const bones = Array.from({ length: 10 }, (_, k) => human.skeleton.bones[skinIndex.getX(k * count)].name);
    assert.equal(new Set(bones).size, 10);
    assert.ok(bones.every(name => /^(thumb|index|middle|ring|pinky)_03_[lr]$/.test(name)));
    for (const [s, side] of ['left', 'right'].entries()) {
      const surface = handSurface(skinOf(human), side), p = new Vector3();
      for (const [k, bed] of nailBeds(surface).entries()) {
        let sunk = 0, root = 0, low = 9;
        for (let i = (5 * s + k) * count; i < (5 * s + k + 1) * count; i++) {
          p.fromBufferAttribute(position, i).applyMatrix4(surface.model.toHand).divideScalar(surface.unit).sub(bed.joint.p);
          const u = (p.dot(bed.x) - bed.centre) / bed.half, v = (p.dot(bed.y) - bed.base) / (bed.edge - bed.base), rise = p.dot(bed.z) - bed.height(u, Math.min(.9, v));
          if (Math.abs(u) < .5 && v > .2 && v < .85) {
            assert.ok(rise > .2 && rise < 1 + bed.proud, `${side} ${bed.digit} plate ${rise.toFixed(2)} mm off its bed`);
            sunk++;
          }
          if (Math.abs(u) < .3 && v > .2 && v < .5) low = Math.min(low, rise);
          if (Math.abs(u) < .1 && uv.getY(i) < .03) root = Math.min(root, rise);
        }
        assert.ok(sunk > 5);
        assert.ok(low > bed.proud, `${side} ${bed.digit} skin ${bed.proud.toFixed(2)} mm proud under a plate ${low.toFixed(2)} mm up`);
        assert.ok(root < 0, side + ' ' + bed.digit + ' root lies under the cuticle');
      }
    }
    // A longer nail grows from the tip and keeps its root.
    const reach = h => { const a = nailsOf(h).geometry.attributes.position; return new Vector3().fromBufferAttribute(a, 6).distanceTo(new Vector3().fromBufferAttribute(a, 6 + 13 * 14)); };
    assert.ok(reach(long) - reach(human) > .004 && reach(long) - reach(human) < .007);
  });

  test(file + ' folds its skin with the joints and shares one relief', async t => {
    const base = await loadHuman(join(folder, file)), a = assembleHuman(base), b = assembleHuman(base);
    t.after(() => { a.dispose(); b.dispose(); });
    const { bend } = skinOf(a).material.userData.hands, { handSkin } = skinOf(a).geometry.attributes, still = bend.slice();
    a.setPose({ joints: { elbow_l: { flex: 60 } } });
    a.setPose({});
    assert.deepEqual(bend, still, 'a pose leaves nothing behind');
    assert.notEqual(skinOf(b).material.userData.hands.bend, bend);
    // The folds of a joint are drawn by the skin that lies on it.
    const slots = new Set();
    for (let i = 0; i < handSkin.count; i++) if (handSkin.getZ(i)) slots.add(handSkin.getZ(i));
    assert.equal(slots.size, 32);
    const shader = figure => {
      const made = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <map_fragment>#include <normal_fragment_maps>' };
      skinOf(figure).material.onBeforeCompile(made);
      return made.uniforms.handRelief.value;
    };
    assert.equal(shader(a), shader(b));
    // A renderer that moves the surface gets the folds of the pose it draws.
    const depth = () => {
      const { map, scale, mid } = skinOf(a).userData.film.displacement, { data, width, height } = map.image;
      assert.ok(width === 2 * height && scale > .0018 && scale < .0022 && mid === .5);
      const sum = [0, 0];
      for (let i = 0; i < width * height; i++) sum[i % width < height ? 0 : 1] += Math.abs(data[4 * i] - 128);
      return sum;
    };
    const flat = depth();
    assert.ok(Math.abs(flat[0] / flat[1] - 1) < .2, 'both hands carry the same relief');
    solveHandshape(a.skeleton, 'left', 'fist');
    const bent = depth();
    assert.ok(Math.abs(bent[0] / flat[0] - 1) > .02 && bent[1] === flat[1], 'only the bent hand changes');
  });

  test(file + ' raises the knuckles of a fist', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => human.dispose());
    const { bones, skeleton, root } = human, half = bones.middle_01_half_l, limb = bones.middle_01_l;
    const off = () => half.position.distanceTo(limb.position);
    assert.ok(off() < 1e-4);
    solveHandshape(skeleton, 'left', 'fist');
    root.updateMatrixWorld(true);
    const back = new Vector3(0, 0, -1).applyQuaternion(half.quaternion);
    assert.ok(off() > .002 && half.position.clone().sub(limb.position).dot(back) > .002);
    // Without it the closed finger leaves a tunnel behind its first link.
    assert.ok(bones.middle_01_pad_l.position.z - bones.middle_02_l.position.z > .005, 'flesh of the first link bulges');
  });

  test(file + ' drops the plates where hands are far away', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { quality: 'low' });
    t.after(() => human.dispose());
    assert.equal(nailsOf(human), undefined);
    assert.equal(skinOf(human).material.userData.hands, undefined);
  });
}
