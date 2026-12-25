// Nail plates, skin folds and knuckles of the hand, on built bases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PerspectiveCamera, ShaderLib, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createPhone } from 'parametric-human/props/phones';
import { createPhoneInteraction, evaluatePassenger, evaluateSitToStandPose, planHandTransition, planPassenger, planSitToStand, solveFingerGrasp, solveHandshape } from 'parametric-human/solvers';
import { handSurface, nailBeds } from '../src/hands/landmarks.mjs';
import { roundHands } from '../src/hands/round.mjs';
import { handFlesh } from '../src/shared/hand-flesh.mjs';
import { handSkin, patch, patchPoint } from '../src/shared/hand-contact.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
import { comparedInBranches } from './support/branches.mjs';
import { digitDepth } from './support/digits.mjs';

const skinOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
const nailsOf = human => human.lod[0].find(mesh => mesh.name === 'LOD0_nails');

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
    // Bent as far as the fingers go without touching the palm. Where the flesh
    // of a fold gives way, the curve is no longer the measure.
    const hook = { angles: Object.fromEntries(['index', 'middle', 'ring', 'pinky'].map((digit, k) => [digit, { mcp: 50, pip: 85, dip: 40, spread: 12 - 8 * k }])) };
    pose(hook);
    const flesh = handFlesh(human.skeleton, 'left'), given = flesh.update();
    const gives = i => i < sourceVertexCount ? flesh.skin.ids[i] >= 0 && Math.hypot(...given.subarray(3 * flesh.skin.ids[i], 3 * flesh.skin.ids[i] + 3)) > 1e-5 : sourceEdges[i - sourceVertexCount].some(gives);
    const [p, q, m, n, o] = Array.from({ length: 5 }, () => new Vector3());
    let bent = 0, high = 0;
    for (const id of rounded) {
      const [a, b] = sourceEdges[id - sourceVertexCount];
      if (gives(a) || gives(b)) continue;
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
    pose('fist');
    pose('flat');
    let off = 0;
    for (let i = 0; i < before.length; i++) off = Math.max(off, Math.abs(position.array[i] - before[i]));
    assert.ok(off < 5e-6, `${(off * 1e3).toFixed(3)} mm left over from the fist`);
    // A hand that closes too slowly to see gets the same skin as one that
    // closes at once.
    const joints = human.skeleton.bones.filter(({ name }) => /^(thumb|index|middle|ring|pinky)_.*_l$/.test(name)), turns = () => joints.map(joint => joint.quaternion.clone()), open = turns();
    pose(hook);
    const closed = turns(), bow = position.array.slice();
    for (let k = 0; k <= 800; k++) {
      joints.forEach((joint, i) => joint.quaternion.slerpQuaternions(open[i], closed[i], k / 800));
      human.root.updateMatrixWorld(true);
    }
    off = 0;
    for (const id of rounded) for (let i = 3 * id; i < 3 * id + 3; i++) off = Math.max(off, Math.abs(position.array[i] - bow[i]));
    assert.ok(off < 3e-5, `${(off * 1e3).toFixed(3)} mm behind`);
    // A caller may let the hands rest while nobody sees them. Then they keep the
    // skin they have, and catch up when they are seen again.
    const last = position.array.slice();
    mesh.userData.stillness = Infinity;
    pose('fist');
    pose('flat');
    assert.ok(position.array.every((x, i) => x === last[i]), 'skin worked out although nobody sees it');
    delete mesh.userData.stillness;
    human.root.updateMatrixWorld(true);
    off = 0;
    for (let i = 0; i < before.length; i++) off = Math.max(off, Math.abs(position.array[i] - before[i]));
    assert.ok(off < 5e-6, `${(off * 1e3).toFixed(3)} mm left over from before the rest`);
  });

  // Catches a hand that searches its own skin for contact in every frame while it
  // closes, which takes up to half a second each time. Counts the steps of the
  // work, because its time depends on the machine.
  test(file + ' closes a hand in a few steps per frame', async t => {
    const base = await loadHuman(join(folder, file)), most = (level, first) => {
      const human = assembleHuman(base, { level });
      t.after(() => human.dispose());
      const shape = finish(roundHands(human, skinOf(human), () => false)), close = planHandTransition(human.skeleton, 'right', 'open', 'fist');
      let steps = 0;
      for (let frame = first; frame <= 30; frame++) {
        close.apply(frame / 30);
        human.root.updateWorldMatrix(true, true);
        steps = Math.max(steps, [...shape()].length);
      }
      return steps;
    };
    const steps = most('live', 0);
    assert.ok(steps > 0 && steps <= 2, `${steps} steps in one frame`);
    assert.ok(most('preview', 30) > 20, 'the flesh of a closed hand gives way where there is time for it');
  });

  // Catches fingers that end in the air beside a bar that lies aslant in the
  // hand, or inside it, and an index finger in the side of the strap's handle.
  test(file + ' closes the fingers round a pole and a strap', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => human.dispose());
    const mesh = skinOf(human), { position, skinIndex, skinWeight } = mesh.geometry.attributes, p = new Vector3();
    const part = Array.from({ length: position.count }, (_, i) => [0, 1, 2, 3].reduce((most, k) => skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most) ? k : most, 0)).map((k, i) => human.skeleton.bones[skinIndex.getComponent(i, k)].name);
    for (const hold of ['pole', 'strap']) {
      const plan = planPassenger({ human, motion: { duration: 1, at: () => ({ x: 0, z: 0 }) }, hold, hand: 'right' }), { hold: { point } } = evaluatePassenger(human, plan, 0), axis = new Vector3(...plan.hold.axis), gaps = {};
      let far = 0;
      human.root.updateMatrixWorld(true);
      part.forEach((name, i) => {
        if (!/^(index|middle|ring|pinky)_0[23]_r$/.test(name)) return;
        const along = mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(point).dot(axis);
        far = Math.max(far, Math.abs(along));
        gaps[name] = Math.min(gaps[name] ?? 1, p.addScaledVector(axis, -along).length() - plan.hold.radius);
      });
      for (const [name, gap] of Object.entries(gaps)) assert.ok(gap > -.002 && gap < (/_03/.test(name) ? .002 : .008), `${hold}: ${name} is ${(gap * 1e3).toFixed(1)} mm from it`);
      assert.ok(far < .053, `${hold}: a finger is ${(far * 1e3).toFixed(1)} mm from its middle`);
    }
  });

  test(file + ' carries ten nail plates on the beds of the skin', async t => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base), long = assembleHuman(base, { nails: { length: 6, color: '#8c1c2c' } });
    t.after(() => { human.dispose(); long.dispose(); });
    const mesh = nailsOf(human), { position, skinIndex } = mesh.geometry.attributes, count = position.count / 10;
    assert.equal(count % 1, 0);
    const bones = Array.from({ length: 10 }, (_, k) => human.skeleton.bones[skinIndex.getX(k * count)].name);
    assert.equal(new Set(bones).size, 10);
    assert.ok(bones.every(name => /^(thumb|index|middle|ring|pinky)_03_[lr]$/.test(name)));
    for (const [s, side] of ['left', 'right'].entries()) {
      const surface = handSurface(skinOf(human), side), p = new Vector3();
      for (const [k, bed] of nailBeds(surface).entries()) {
        // The skin as it is drawn, seen from above the nail.
        const seen = i => { p.fromArray(surface.points, 3 * i).sub(bed.joint.p); return [p.dot(bed.x), p.dot(bed.y), p.dot(bed.z)]; }, faces = [];
        for (let i = 0; i < surface.triangles.length; i += 3) {
          const face = [0, 1, 2].map(j => surface.triangles[i + j]);
          if (face.every(j => surface.digit[5 * j + k] > .5)) faces.push(face.map(seen));
        }
        const skin = (x, y) => faces.reduce((top, [a, b, c]) => {
          const area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
          const f = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / area, g = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / area;
          return f >= -1e-6 && g >= -1e-6 && f + g <= 1 + 1e-6 ? Math.max(top, f * a[2] + g * b[2] + (1 - f - g) * c[2]) : top;
        }, -Infinity);
        let sunk = 0, covered = 0;
        for (let i = (5 * s + k) * count; i < (5 * s + k + 1) * count; i++) {
          p.fromBufferAttribute(position, i).applyMatrix4(surface.model.toHand).divideScalar(surface.unit).sub(bed.joint.p);
          const u = (p.dot(bed.x) - bed.centre) / bed.half, v = (p.dot(bed.y) - bed.base) / (bed.edge - bed.base);
          if (Math.abs(u) < .5 && v > .2 && v < .85) {
            const gap = p.dot(bed.z) - skin(p.dot(bed.x), p.dot(bed.y));
            assert.ok(gap > .2 && gap < 1, `${side} ${bed.digit} plate ${gap.toFixed(2)} mm off its bed`);
            sunk++;
          }
          if (Math.abs(u) < .5 && p.dot(bed.y) < bed.base - .5) {
            const lip = skin(p.dot(bed.x), p.dot(bed.y)) - p.dot(bed.z);
            assert.ok(lip > .2 && lip < 1.3, `${side} ${bed.digit} fold lies ${lip.toFixed(2)} mm over the root of the plate`);
            covered++;
          }
        }
        assert.ok(sunk > 5);
        assert.ok(covered > 2, side + ' ' + bed.digit + ' root lies under the cuticle');
        // Catches a nail that sits in a socket: behind the fold the back of the finger runs on without a trench.
        const line = Array.from({ length: 30 }, (_, i) => skin(bed.centre, bed.base - .6 - .3 * i));
        let trench = 0;
        for (let i = 0; i < line.length; i++) trench = Math.max(trench, Math.min(Math.max(...line.slice(0, i + 1)), Math.max(...line.slice(i))) - line[i]);
        assert.ok(trench < .3, `${side} ${bed.digit} skin drops ${trench.toFixed(2)} mm behind the nail`);
      }
    }
    // A longer nail grows from the tip and keeps its root.
    const p = new Vector3();
    const reach = h => {
      const { position } = nailsOf(h).geometry.attributes, root = new Vector3().fromBufferAttribute(position, 6);
      return Math.max(...Array.from({ length: position.count / 10 }, (_, i) => p.fromBufferAttribute(position, i).distanceTo(root)));
    };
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
    for (let i = 0; i < handSkin.count; i++) if (handSkin.getZ(i)) slots.add(Math.floor(handSkin.getZ(i)));
    assert.equal(slots.size, 32);
    // Catches a point between two fingers that folds with a third one, and a
    // point of the palm that takes the folds of the back.
    const { sourceEdges, sourceVertexCount } = skinOf(a).geometry.userData;
    let strays = 0;
    sourceEdges.forEach(([i, j], k) => {
      const [p, q, m] = [i, j, sourceVertexCount + k].map(n => [handSkin.getZ(n), handSkin.getW(n) % 2]);
      if (m[0] !== p[0] && m[0] !== q[0] && Math.abs(p[0] - q[0]) !== 1) strays++;
      if (Math.abs(m[1] - (p[1] + q[1]) / 2) > 1e-4) strays++;
    });
    assert.equal(strays, 0);
    const shader = figure => {
      const made = { ...ShaderLib.physical, uniforms: {} };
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
      return { sum, data: data.slice(), width, height };
    };
    const flat = depth();
    assert.ok(Math.abs(flat.sum[0] / flat.sum[1] - 1) < .2, 'both hands carry the same relief');
    solveHandshape(a.skeleton, 'left', 'fist');
    // Folds of the palm deepen while those of the back flatten, so compare point by point.
    const bent = depth(), change = [0, 0];
    for (let i = 0; i < flat.width * flat.height; i++) change[i % flat.width < flat.height ? 0 : 1] += Math.abs(bent.data[4 * i] - flat.data[4 * i]);
    assert.ok(change[0] > .1 * flat.sum[0], `the bent hand changes by ${(100 * change[0] / flat.sum[0]).toFixed(1)} %`);
    assert.equal(change[1], 0, 'the other hand keeps its relief');
  });

  // Catches black points round the wrist: a pixel of the hand beside one of the
  // arm, compared inside a branch that only the hand takes, has no slope to go by
  // on some graphics cards.
  test(file + ' compares no neighbouring pixels inside a branch of a shader', async t => {
    assert.equal(comparedInBranches('float f(float x) { return fwidth(x); } void main() { if (a > 0.) { b = f(a); } else b = dFdx(a); float c = dFdx(a); }').length, 2);
    const base = await loadHuman(join(folder, file)), male = file.startsWith('male');
    for (const skin of ['mapped', 'layered']) {
      const human = assembleHuman(base, { level: { name: 'live', skin }, age: 70, hair: 'short', ...male && { facialHair: 'stubble' } });
      t.after(() => human.dispose());
      const materials = new Set(human.lod.flat().flatMap(mesh => mesh.material));
      for (const material of materials) {
        const made = { ...ShaderLib[material.isMeshDepthMaterial ? 'depth' : 'physical'], uniforms: {} };
        material.onBeforeCompile(made, {});
        assert.deepEqual(comparedInBranches(made.fragmentShader), [], `${skin}: ${material.name}`);
      }
    }
  });

  // Catches folds that are read when a pose is set, but not when a solver bends
  // the fingers after it.
  test(file + ' draws the folds that every solver leaves and seats the hands with room between the fingers', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => human.dispose());
    const { material } = skinOf(human), made = { ...ShaderLib.physical, uniforms: {} }, camera = new PerspectiveCamera();
    material.onBeforeCompile(made);
    const drawn = () => {
      material.onBeforeRender(null, null, camera);
      return made.uniforms.handBend.value.slice();
    };
    const { skeleton } = human, phone = createPhone('smartphone_pro'), change = planHandTransition(skeleton, 'left', 'fist', 'relaxed');
    t.after(() => phone.dispose());
    human.setPose({});
    const rest = drawn(), far = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
    for (const [name, bend] of Object.entries({
      handshape: () => solveHandshape(skeleton, 'left', 'fist'),
      grasp: () => solveFingerGrasp(skeleton, 'left', { type: 'cylinder', radius: .015 }),
      transition: () => change.apply(.2),
      phone: () => createPhoneInteraction(human, phone).sample(0, { mode: 'type', method: 'one_finger_index', hand: 'left' }),
    })) {
      human.setPose({});
      assert.ok(far(drawn(), rest) < 1e-6, 'the rest pose has its own folds');
      bend();
      assert.ok(far(drawn(), rest) > .3, name + ' leaves the folds of straight fingers');
      assert.deepEqual(material.userData.hands.bend.slice(), drawn());
    }
    // Catches fingers that lean on each other where a thigh or an armrest bends
    // one more than the next, and on the way from one to the other.
    for (const [assistance, times] of [['unassisted', [0, .24, .3, .36]], ['armrest_push', [.12, .24, .54, .6]]]) {
      const plan = planSitToStand({ skeleton: skeleton, duration: 1, seatHeight: .455, assistance });
      for (const time of times) {
        evaluateSitToStandPose(human.skeleton, plan, time);
        human.root.updateMatrixWorld(true);
        const { depth, pair } = digitDepth(human.skeleton, 'left');
        assert.ok(depth < .0005, `${assistance} at ${time}: ${pair} by ${(1e3 * depth).toFixed(2)} mm`);
      }
    }
  });

  // Catches a hand that hangs in the angles found on another body.
  test(file + ' keeps the fingers of other bodies apart', async t => {
    const base = await loadHuman(join(folder, file));
    for (const recipe of [{ morphs: { weight: -1 } }, { build: 'soft' }]) {
      const human = assembleHuman(base, recipe);
      t.after(() => human.dispose());
      for (const grasp of [null, { type: 'cylinder', radius: .0125 }, 'pinch']) {
        if (grasp) solveFingerGrasp(human.skeleton, 'left', grasp);
        human.root.updateMatrixWorld(true);
        const { depth, pair } = digitDepth(human.skeleton, 'left');
        assert.ok(depth < .0005, `${JSON.stringify(recipe)} ${grasp?.type ?? grasp}: ${pair} by ${(1e3 * depth).toFixed(2)} mm`);
      }
      const skin = handSkin(human.skeleton, 'left');
      const gap = patchPoint(skin, patch(skin, 'thumb.distal.pad')).distanceTo(patchPoint(skin, patch(skin, 'index.distal.pad')));
      assert.ok(gap < .0015, `${JSON.stringify(recipe)} pinches ${(1e3 * gap).toFixed(1)} mm open`);
    }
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
    const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'crowd' });
    t.after(() => human.dispose());
    assert.equal(nailsOf(human), undefined);
    assert.equal(skinOf(human).material.userData.hands, undefined);
  });
}
