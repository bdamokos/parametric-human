import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps, solveHandChain } from 'parametric-human/solvers';
import {
  MUSCLE_GROUPS,
  createMuscleTissue,
  forearmTwistProfile,
  measureForearmTwist,
  sampleMuscleTension,
  sampleSeatedCompression,
} from 'parametric-human/solvers/muscle-tissue';
import { createTissueMotion } from 'parametric-human/solvers/soft-tissue';
import { syntheticHuman } from './support/synthetic.mjs';
import { baseGeometry, unposed } from '../src/shared/own-geometry.mjs';

const folder = process.env.HUMAN_BASES;
const DEG = Math.PI / 180;

// The clothes of a figure with a solver on lie in themselves as those of the `plain` one. `shown` looks at what is on display.
function sameCloth(plain, human, pose, shown) {
  plain.lod[0].forEach((mesh, k) => {
    if (!/^Garment_(top|bottom|outerwear)$/.test(mesh.material.name)) return;
    const { geometry } = human.lod[0][k], mine = (shown ? geometry : baseGeometry(geometry)).attributes.position.array;
    const far = mesh.geometry.attributes.position.array.reduce((far, x, i) => Math.max(far, Math.abs(x - mine[i])), 0);
    assert.ok(far < 1e-4, `${pose}: ${mesh.material.name} is ${(1000 * far).toFixed(1)} mm from where it lies without the solver`);
  });
}

function collectForearmVerts(human, body, side = 'l') {
  const idx = new Map(human.skeleton.bones.map((b, i) => [b.name, i]));
  const atBind = name => new Vector3().setFromMatrixPosition(human.skeleton.boneInverses[idx.get(name)].clone().invert());
  const elbowB = atBind('lowerarm_' + side), wristB = atBind('hand_' + side);
  const axisB = wristB.clone().sub(elbowB), lenB = axisB.length(), dirB = axisB.clone().divideScalar(lenB);
  const { position, skinIndex, skinWeight } = body.geometry.attributes;
  const forearmBones = new Set(['lowerarm_', 'hand_', 'lowerarm_half_', 'lowerarm_fold_', 'lowerarm_twist_00_', 'lowerarm_twist_01_', 'lowerarm_twist_02_'].map(n => idx.get(n + side)).filter(i => i !== undefined));
  const sign = side === 'l' ? 1 : -1;
  const verts = [], p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    unposed(body, i, p).applyMatrix4(body.bindMatrix);
    const rel = p.clone().sub(elbowB);
    const t = rel.dot(dirB) / lenB;
    const r = rel.clone().addScaledVector(dirB, -t * lenB).length();
    if (t >= 0 && t < 1 && r < 0.12 && sign * p.x > 0) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (forearmBones.has(skinIndex.getComponent(i, k))) w += skinWeight.getComponent(i, k);
      if (w > 0.5) verts.push({ i, t, rBind: r });
    }
  }
  return verts;
}

function measureBandRatios(human, body, verts, side = 'l') {
  human.root.updateMatrixWorld(true);
  const eW = new Vector3().setFromMatrixPosition(human.bones['lowerarm_' + side].matrixWorld);
  const wW = new Vector3().setFromMatrixPosition(human.bones['hand_' + side].matrixWorld);
  const dW = wW.clone().sub(eW).normalize();
  const p = new Vector3();
  const bins = Array.from({ length: 10 }, () => ({ sum: 0, min: Infinity, n: 0 }));
  for (const v of verts) {
    body.getVertexPosition(v.i, p).applyMatrix4(body.matrixWorld);
    const rel = p.sub(eW);
    const r = rel.addScaledVector(dW, -rel.dot(dW)).length();
    const ratio = r / v.rBind;
    const b = Math.min(9, Math.floor(v.t * 10));
    bins[b].sum += ratio;
    bins[b].min = Math.min(bins[b].min, ratio);
    bins[b].n++;
  }
  return bins.map(b => ({ mean: b.n ? b.sum / b.n : 1, min: b.n ? b.min : 1, n: b.n }));
}

// Goes over the skin from the elbow to the heel of the left hand in the current pose:
// degrees between the light and the surface at the points, and between faces that share an edge.
function surfaceOf(human, body) {
  const { bones, boneInverses } = human.skeleton, g = body.geometry, { normal, skinIndex, skinWeight } = g.attributes, faces = g.index.array;
  const rest = name => new Vector3().setFromMatrixPosition(boneInverses[bones.indexOf(human.bones[name])].clone().invert());
  const elbow = rest('lowerarm_l'), along = rest('hand_l').sub(elbow), length = along.length(), p = new Vector3(), points = new Map(), ids = new Map(), edges = new Map();
  along.divideScalar(length);
  human.root.updateMatrixWorld(true);
  const turns = bones.map((bone, i) => bone.matrixWorld.clone().multiply(boneInverses[i]));
  const point = i => {
    if (ids.has(i)) return ids.get(i);
    unposed(body, i, p).applyMatrix4(body.bindMatrix);
    const key = p.toArray().map(x => Math.round(1e5 * x)).join(), t = p.clone().sub(elbow).dot(along) / length;
    const near = t > .1 && t < 1.15 && p.x > 0 && p.sub(elbow).addScaledVector(along, -t * length).length() < .07;
    const found = !near ? null : points.get(key) ?? { t, at: body.getVertexPosition(i, new Vector3()).applyMatrix4(body.matrixWorld), facing: new Vector3(), light: new Vector3() };
    ids.set(i, found);
    if (!found || points.has(key)) return found;
    points.set(key, found);
    for (let k = 0; k < 4; k++) found.light.addScaledVector(p.fromBufferAttribute(normal, i).transformDirection(turns[skinIndex.getComponent(i, k)]), skinWeight.getComponent(i, k));
    return found;
  };
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map(k => point(faces[f + k]));
    if (!a || !b || !c) continue;
    const face = b.at.clone().sub(a.at).cross(c.at.clone().sub(a.at));
    if (face.length() < 1e-9) continue;
    for (const [m, n] of [[a, b], [b, c], [c, a]]) {
      const other = edges.get(n)?.get(m);
      if (other) other.push(face);
      else {
        if (!edges.has(m)) edges.set(m, new Map());
        edges.get(m).set(n, [face]);
      }
      m.facing.add(face);
    }
  }
  const top = list => list.sort((a, b) => a - b)[Math.floor(.98 * list.length)] / DEG;
  return {
    light: top([...points.values()].filter(q => q.facing.lengthSq() && (q.t < .3 || q.t > .85)).map(q => q.light.angleTo(q.facing))),
    fold: top([...edges.values()].flatMap(m => [...m]).filter(([n, pair]) => pair.length > 1 && n.t > .85).map(([, [a, b]]) => a.angleTo(b))),
  };
}

test('forearm twist profile is smooth, monotonic and free of endpoint kinks across -85..+85 deg', () => {
  for (const deg of [-85, -45, 0, 45, 85]) {
    const rad = deg * DEG;
    assert.equal(forearmTwistProfile(0, rad).share, 0);
    assert.equal(forearmTwistProfile(0.04, rad).share, 0);
    assert.equal(forearmTwistProfile(0.96, rad).share, 1);
    assert.equal(forearmTwistProfile(1, rad).share, 1);
    let prevShare = -1;
    let maxStep = 0;
    for (let k = 0; k <= 50; k++) {
      const t = k / 50;
      const { share, twist } = forearmTwistProfile(t, rad);
      assert.ok(share >= prevShare - 1e-12, `non-monotonic at t=${t}`);
      assert.ok(Math.abs(twist - rad * share) < 1e-12);
      if (prevShare >= 0) maxStep = Math.max(maxStep, share - prevShare);
      prevShare = share;
    }
    assert.ok(maxStep < 0.04, `step too sharp: ${maxStep}`);
  }
  assert.throws(() => forearmTwistProfile(NaN, 0));
  assert.throws(() => forearmTwistProfile(0.5, Infinity));
});

test('minor, foreign and disposed figures are rejected before touching any mesh', t => {
  const adult = assembleHuman(syntheticHuman(), { level: 'crowd' });
  t.after(() => adult.dispose());
  for (const stage of ['baby', 'child', 'teen']) {
    assert.throws(() => createMuscleTissue({ ...adult, meta: { stage } }), /adult/);
  }
  assert.throws(() => createMuscleTissue({ ...adult, recipe: { age: 17 } }), /adult/);
  assert.throws(() => createMuscleTissue({ meta: { stage: 'adult' }, root: adult.root, skeleton: adult.skeleton }), /adult/);

  const temp = assembleHuman(syntheticHuman(), { level: 'crowd' });
  const tissue = createMuscleTissue(temp);
  tissue.dispose();
  assert.throws(() => tissue.apply({ forearmTwist: true }), /disposed/);
  temp.dispose();
  assert.throws(() => createMuscleTissue(temp), /adult/);
});

test('muscle tension responds anatomically to pose, load, build and seated state', t => {
  const athletic = assembleHuman(syntheticHuman(), { level: 'crowd', build: 'athletic' });
  const soft = assembleHuman(syntheticHuman(), { level: 'crowd', build: 'soft' });
  t.after(() => { athletic.dispose(); soft.dispose(); });

  // Flexed loaded left arm + straight right arm + head turned left (activates contralateral right SCM)
  athletic.setPose({
    joints: {
      shoulder_l: { raise: 75, abduct: 18 },
      elbow_l: { flex: 95 },
      head: { yaw: 42 },
      knee_l: { flex: 50 },
      knee_r: { flex: 50 },
    },
  });
  const standing = sampleMuscleTension(athletic.skeleton, { load: 0.85, grip: 0.8, heelRaise: 0.9, athleticism: 0.85, bodyFat: 0.25 });
  assert.equal(Object.keys(standing.left).length, MUSCLE_GROUPS.length);
  assert.ok(standing.left.biceps > 0.7, 'flexed loaded biceps should activate');
  assert.ok(standing.left.biceps > standing.right.biceps + 0.4, 'straight arm biceps stays low');
  assert.ok(standing.left.deltoid > 0.75, 'raised arm deltoid should activate');
  assert.ok(standing.left.forearm > 0.65, 'grip should activate forearm flexors');
  assert.ok(standing.right.neck > standing.left.neck + 0.35, 'left yaw activates contralateral right SCM');
  assert.ok(standing.left.quadriceps > 0.4, 'standing squat activates quadriceps');
  assert.ok(standing.left.gastrocnemius > 0.75, 'heel raise activates gastrocnemius');

  // Seated state attenuates standing quad activation
  const seated = sampleMuscleTension(athletic.skeleton, { load: 0.85, seated: true, athleticism: 0.85, bodyFat: 0.25 });
  assert.equal(seated.left.quadriceps, 0);

  // Athletic build shows higher surface definition scale than soft build
  const softAct = sampleMuscleTension(soft.skeleton, { load: 0.85, athleticism: 0.3, bodyFat: 0.82 });
  assert.ok(standing.scale > softAct.scale * 1.4, 'athletic build should have sharper muscle definition than soft');

  // Explicit per-group / per-side overrides are respected and bounded
  const manual = sampleMuscleTension(athletic.skeleton, { biceps: { left: 1, right: 0 }, triceps: 0.5 });
  assert.equal(manual.left.biceps, 1);
  assert.equal(manual.right.biceps, 0);
  assert.equal(manual.left.triceps, 0.5);
  assert.equal(manual.right.triceps, 0.5);
  assert.throws(() => sampleMuscleTension(athletic.skeleton, { load: 1.5 }));
  assert.throws(() => sampleMuscleTension(athletic.skeleton, { bodyFat: -0.1 }));
});

test('calves and thighs tense in the leg that works', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), both = joints => ({ joints: Object.fromEntries(Object.entries(joints).flatMap(([name, angles]) => [[name + '_l', angles], [name + '_r', angles]])) });
  const legs = joints => { human.setPose(both(joints)); return sampleMuscleTension(human.skeleton).left; };
  assert.ok(legs({ ankle: { flex: 35 } }).gastrocnemius > .8, 'on tiptoe');
  assert.equal(legs({ ankle: { flex: -35 } }).gastrocnemius, 0, 'on the heels');
  assert.ok(legs({ hip: { raise: 95 }, knee: { flex: 110 }, ankle: { flex: -20 } }).quadriceps > .5, 'in a deep squat');
  assert.equal(legs({ hip: { raise: 90 }, knee: { flex: 90 } }).quadriceps, 0, 'on a chair');

  const knees = legs({ hip: { raise: 55 }, knee: { flex: 100 } }).quadriceps;
  human.root.rotation.x = -Math.PI / 2;
  human.root.updateMatrixWorld(true);
  assert.ok(knees > .3 && sampleMuscleTension(human.skeleton).left.quadriceps === 0, 'on the back with the knees up');
  human.root.rotation.x = 0;

  // In a walk the calf pushes the heel off the floor, and the thigh lets the shin swing.
  human.setPose({});
  const walk = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 4 }, seed: 1 }), most = { push: 0, swing: 0, thigh: 0 };
  for (let t = 0; t < walk.duration; t += 1 / 30) {
    evaluateLocomotionPose(human.skeleton, walk, t);
    human.root.updateMatrixWorld(true);
    const { gastrocnemius, quadriceps } = sampleMuscleTension(human.skeleton).left, at = name => new Vector3().setFromMatrixPosition(human.bones[name + '_l'].matrixWorld);
    const knee = at('calf').sub(at('thigh')).angleTo(at('foot').sub(at('calf'))) / DEG, phase = knee > 55 ? 'swing' : 'push';
    most[phase] = Math.max(most[phase], gastrocnemius);
    most.thigh = Math.max(most.thigh, quadriceps);
  }
  assert.ok(most.push > .5 && most.swing < .05 && most.thigh < .05, JSON.stringify(most));
  human.dispose();
});

test('determinism, reversibility, shader attribute invariance and disposal on synthetic human', t => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' });
  t.after(() => human.dispose());
  const body = human.lod[0].find(m => m.material.name === 'Human_skin');
  const source = body.geometry;
  const sourceAttrs = Object.keys(source.attributes).sort();
  const sourcePos = source.attributes.position.array.slice();
  const tissue = createMuscleTissue(human);

  human.setPose({ joints: { elbow_l: { flex: 85 }, wrist_l: { twist: 80 }, shoulder_l: { raise: 60 } } });
  const stateA = { forearmTwist: true, muscleTension: { load: 0.8, grip: 0.7 } };
  const stateB = { forearmTwist: true, muscleTension: { load: 0.2, grip: 0.1 } };

  tissue.apply(stateA);
  assert.deepEqual(Object.keys(body.geometry.attributes).sort(), sourceAttrs, 'no new vertex attributes');
  const snapA1 = body.geometry.attributes.position.array.slice();
  const normA1 = body.geometry.attributes.normal.array.slice();

  tissue.apply(stateB);
  tissue.apply(stateA);
  assert.deepEqual(body.geometry.attributes.position.array, snapA1, 'identical positions across arbitrary order');
  assert.deepEqual(body.geometry.attributes.normal.array, normA1, 'identical normals across arbitrary order');

  tissue.clear();
  assert.equal(body.geometry, source);
  assert.deepEqual(source.attributes.position.array, sourcePos, 'source geometry never mutated');

  tissue.apply(stateA);
  tissue.dispose();
  assert.equal(body.geometry, source);
  assert.deepEqual(source.attributes.position.array, sourcePos);
});

for (const family of ['male', 'female']) {
  test(`${family} adult: a bent wrist has no edge at the heel of the hand, and a turned forearm is lit by its shape`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live' });
    const tissue = createMuscleTissue(human);
    t.after(() => { tissue.dispose(); human.dispose(); });
    const body = human.lod[0].find(m => m.material.name === 'Human_skin');
    for (const wrist of [{ twist: -30, abduct: 30 }, { twist: 85 }, { twist: -85 }, { twist: -60, flex: 60 }]) {
      tissue.clear();
      human.setPose({ joints: { elbow_l: { flex: 80 }, wrist_l: wrist } });
      const before = surfaceOf(human, body);
      tissue.apply({ forearmTwist: true });
      const after = surfaceOf(human, body);
      const label = `${family} ${JSON.stringify(wrist)}`;
      // The joints of forearm and wrist take a turn and a far bend by themselves.
      // 17.4 on the male base, and no edge shows in a picture.
      if (!wrist.abduct) assert.ok(before.light < 18, `${label}: the joints alone leave the light ${before.light.toFixed(1)} degrees off`);
      assert.ok(after.light < 16, `${label}: light ${after.light.toFixed(1)} degrees off the surface`);
      // 19.3: the hand of the female base turned to -85 folds by 19.1, and no edge shows in a picture. The joints alone fold by 34 there.
      assert.ok(after.fold < 19.3, `${label}: faces fold by ${after.fold.toFixed(1)} degrees`);
    }
  });

  test(`${family} adult: forearm twist prevents wrist and elbow candy-wrapper collapse across setPose, hand-ik and lap-hands`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const human = assembleHuman(base, { level: 'live', build: 'athletic' });
    const tissue = createMuscleTissue(human);
    t.after(() => { tissue.dispose(); human.dispose(); });
    const body = human.lod[0].find(m => m.material.name === 'Human_skin');
    const verts = collectForearmVerts(human, body, 'l');

    // Reference at twist=0
    human.setPose({ joints: { elbow_l: { flex: 80 }, wrist_l: { twist: 0 } } });
    const ref = measureBandRatios(human, body, verts, 'l');

    // 1. setPose across -85..+85 deg: wrist radius collapse must be eliminated (surviving updateMatrixWorld!)
    //    and the distal carpal blend zone (t in [1.00, 1.12]) must stay continuous with no step ridge.
    const idx = new Map(human.skeleton.bones.map((b, i) => [b.name, i]));
    const atBind = name => new Vector3().setFromMatrixPosition(human.skeleton.boneInverses[idx.get(name)].clone().invert());
    const elbowB = atBind('lowerarm_l'), wristB = atBind('hand_l');
    const axisB = wristB.clone().sub(elbowB), lenB = axisB.length(), dirB = axisB.clone().divideScalar(lenB);
    const lowerI = idx.get('lowerarm_twist_02_l');
    const carpalVerts = [];
    {
      const { position, skinIndex, skinWeight } = body.geometry.attributes;
      const p = new Vector3();
      for (let i = 0; i < position.count; i++) {
        unposed(body, i, p).applyMatrix4(body.bindMatrix);
        const rel = p.clone().sub(elbowB);
        const t = rel.dot(dirB) / lenB;
        const r = rel.clone().addScaledVector(dirB, -t * lenB).length();
        if (t >= 1.0 && t <= 1.12 && r < 0.12 && p.x > 0) {
          let wl = 0;
          for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === lowerI) wl += skinWeight.getComponent(i, k);
          if (wl > 0.05) carpalVerts.push({ i, rBind: r });
        }
      }
    }
    for (const deg of [-85, -45, 45, 85]) {
      tissue.clear();
      human.setPose({ joints: { elbow_l: { flex: 80 }, wrist_l: { twist: deg } } });
      const before = measureBandRatios(human, body, verts, 'l');
      tissue.apply({ forearmTwist: true });
      const after = measureBandRatios(human, body, verts, 'l');
      if (Math.abs(deg) === 85) {
        assert.ok(before[9].mean >= 0.96, `${family} the joints alone pinch the wrist at ${deg} deg: ${before[9].mean}`);
      }
      assert.ok(after[9].mean >= 0.985, `${family} setPose ${deg} deg wrist mean ratio ${after[9].mean}`);
      assert.ok(after[9].min >= 0.96, `${family} setPose ${deg} deg wrist min ratio ${after[9].min}`);
      assert.ok(Math.abs(after[0].mean - ref[0].mean) < 0.025, `${family} elbow silhouette drifted at ${deg} deg`);
      if (carpalVerts.length) {
        const eW = new Vector3().setFromMatrixPosition(human.bones.lowerarm_l.matrixWorld);
        const wW = new Vector3().setFromMatrixPosition(human.bones.hand_l.matrixWorld);
        const dW = wW.clone().sub(eW).normalize();
        const p = new Vector3();
        let sum = 0;
        for (const v of carpalVerts) {
          body.getVertexPosition(v.i, p).applyMatrix4(body.matrixWorld);
          const rel = p.sub(eW);
          sum += rel.addScaledVector(dW, -rel.dot(dW)).length() / v.rBind;
        }
        assert.ok(sum / carpalVerts.length >= 0.96, `${family} carpal blend zone stepped at ${deg} deg: ${sum / carpalVerts.length}`);
      }
    }

    // 2. hand-ik extreme pronation (+85 deg): proximal elbow pinch eliminated
    tissue.clear();
    human.setPose({ joints: { elbow_l: { flex: 80 }, wrist_l: { twist: 0 } } });
    human.root.updateMatrixWorld(true);
    const handPos = new Vector3().setFromMatrixPosition(human.bones.hand_l.matrixWorld);
    const handQ = human.bones.hand_l.getWorldQuaternion(new Quaternion());
    const foreDir = handPos.clone().sub(new Vector3().setFromMatrixPosition(human.bones.lowerarm_l.matrixWorld)).normalize();
    const pronQ = new Quaternion().setFromAxisAngle(foreDir, 85 * DEG).multiply(handQ);
    solveHandChain(human.skeleton, 'left', { position: handPos, quaternion: pronQ }, { spine: false });
    human.followJoints?.();
    const beforeIK = measureBandRatios(human, body, verts, 'l');
    tissue.apply({ forearmTwist: true });
    const afterIK = measureBandRatios(human, body, verts, 'l');
    assert.ok(Math.min(...beforeIK.map(b => b.mean)) > 0.85, `${family} the joints alone pinch the forearm: ${beforeIK.map(b => b.mean.toFixed(2))}`);
    assert.ok(afterIK[0].mean >= ref[0].mean - 0.02, `${family} hand-ik elbow 0.0 ratio ${afterIK[0].mean}`);
    assert.ok(afterIK[1].mean >= ref[1].mean - 0.02, `${family} hand-ik elbow 0.1 ratio ${afterIK[1].mean}`);
    assert.ok(afterIK[9].mean >= 0.98, `${family} hand-ik wrist ratio ${afterIK[9].mean}`);

    // 3. lap-hands (seated resting hands): smooth forearm & wrist
    tissue.clear();
    human.setPose({ seat: true, surfaceY: 0.45, joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } });
    const twistInfo = measureForearmTwist(human.skeleton, 'left');
    assert.ok(Math.abs(twistInfo.degrees) > 25, 'seated lap-hands should have forearm pronation');
    tissue.apply({ forearmTwist: true });
    const afterLap = measureBandRatios(human, body, verts, 'l');
    assert.ok(afterLap[1].mean >= 0.94, `${family} lap-hands proximal ratio ${afterLap[1].mean}`);
    assert.ok(afterLap[9].mean >= 0.97, `${family} lap-hands wrist ratio ${afterLap[9].mean}`);
  });

  test(`${family} adult: thighs in trousers rest on the seat, and the cloth behind the knee hangs free`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe: ['basic_top', 'chinos'] });
    const tissue = createMuscleTissue(human);
    t.after(() => { tissue.dispose(); human.dispose(); });
    const trousers = human.lod[0].find(m => m.material.name === 'Garment_bottom'), p = new Vector3();
    const at = name => new Vector3().setFromMatrixPosition(human.bones[name].matrixWorld);
    human.setPose({ seat: true, surfaceY: .45, joints: { hip_l: { raise: 84 }, hip_r: { raise: 84 }, knee_l: { flex: 84 }, knee_r: { flex: 84 } } });
    human.root.updateMatrixWorld(true);
    const hip = at('thigh_l'), knee = at('calf_l'), where = i => trousers.getVertexPosition(i, new Vector3()).applyMatrix4(trousers.matrixWorld);
    const start = Array.from({ length: trousers.geometry.attributes.position.count }, (_, i) => where(i)), share = z => (z - hip.z) / (knee.z - hip.z);
    const gap = points => Math.min(...points.filter(q => q.x > 0 && share(q.z) > .4 && share(q.z) < .55).map(q => q.y)) - .464;
    assert.ok(gap(start) > .02, `${family}: the pose alone should leave the thigh off the seat, ${gap(start)}`);
    tissue.apply({ seat: { surfaceY: .464 } });
    human.root.updateMatrixWorld(true);
    const end = start.map((_, i) => where(i));
    assert.ok(gap(end) < .5 * gap(start), `${family}: thigh still ${(1000 * gap(end)).toFixed(1)} of ${(1000 * gap(start)).toFixed(1)} mm above the seat`);
    const lifted = Math.max(...end.map((q, i) => start[i].x > 0 && share(start[i].z) > .85 && start[i].y < .44 ? q.distanceTo(start[i]) : 0));
    assert.ok(lifted < .004, `${family}: cloth behind the knee moved ${(1000 * lifted).toFixed(1)} mm`);
  });

  // Catches a fit of the clothes that reads or folds the copy a solver shows on the mesh in place of the cloth
  // itself. A shoulder that was first raised with the solver on once threw.
  for (const wardrobe of [['breton', 'jeans'], ['blazer', 'basic_top', 'jeans']]) test(`${family} adult in ${wardrobe[0]}: an arm that goes up while the solver is on folds the cloth as it does without`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb')), [plain, human] = [0, 1].map(() => assembleHuman(base, { level: 'live', wardrobe }));
    const tissue = createMuscleTissue(human);
    t.after(() => { tissue.dispose(); plain.dispose(); human.dispose(); });
    const alike = (pose, shown) => sameCloth(plain, human, `${family}, ${pose}`, shown);
    const joints = raise => ({ shoulder_l: { raise }, shoulder_r: { abduct: raise / 2 } });
    for (const raise of [0, 34, 68, 102, 136, 170]) {
      for (const one of [plain, human]) one.setPose({ joints: joints(raise) });
      // Twice, as a figure that holds still is updated again.
      for (let again = 0; again < 2; again++) tissue.apply({ muscleTension: { load: 1 } });
      alike(raise + '° up');
    }
    tissue.dispose();
    alike('170° up, without the solver again', true);
    for (const one of [plain, human]) one.setPose({ joints: joints(90) });
    alike('90° up after the solver', true);
  });

  // Catches folds that go into the copy a solver shows, where the next update loses them, or that stay when it goes.
  for (const [wardrobe, solver] of [[['breton', 'jeans'], 'muscles'], [['blazer', 'basic_top', 'jeans'], 'muscles'], [['breton', 'jeans'], 'breath']]) test(`${family} adult in ${wardrobe[0]}: a lap and a bent waist fold the cloth under the solver of the ${solver} as they do without`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb')), [plain, human] = [0, 1].map(() => assembleHuman(base, { level: 'live', wardrobe }));
    const muscles = solver === 'muscles', seat = { surfaceY: .45 }, sitting = { hip_l: { raise: 86 }, hip_r: { raise: 86 }, knee_l: { flex: 86 }, knee_r: { flex: 86 } };
    const tissue = muscles ? createMuscleTissue(human) : createTissueMotion(human.lod[0].filter(m => /^Garment_top$/.test(m.material.name)));
    const update = state => tissue.apply(muscles ? state : { abdomen: .002, chest: .002, lift: .001 });
    t.after(() => { tissue.dispose(); plain.dispose(); human.dispose(); });
    for (const [name, pose, state] of [
      ['standing', {}, {}], ['sitting', { seat: true, ...seat, joints: sitting }, { seat }], ['leaning', { joints: { spine: { lean: 40 } } }, {}],
      ['sitting again', { seat: true, ...seat, joints: sitting }, { seat }], ['leaning again', { joints: { spine: { lean: 40 } } }, {}],
    ]) {
      for (const one of [plain, human]) one.setPose(pose);
      update(state);
      sameCloth(plain, human, `${family}, ${name}`);
    }
    tissue.dispose();
    sameCloth(plain, human, `${family}, leaning without the solver again`, true);
    for (const one of [plain, human]) one.setPose({ joints: { shoulder_l: { raise: 90 }, shoulder_r: { raise: 90 } } });
    sameCloth(plain, human, `${family}, the arms up after the solver`, true);
  });

  // Catches a seat that floats: the rounding of the flesh once held everybody 3 to 6 mm above the bench.
  for (const [build, wear] of [['lean', 'jeans'], ['soft', 'track_shorts']]) test(`${family} adult, ${build}: ${wear} touch a hard bench under the sitting bones and stay out of it`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', build, wardrobe: ['basic_top', wear] });
    const tissue = createMuscleTissue(human), p = new Vector3(), top = .45;
    t.after(() => { tissue.dispose(); human.dispose(); });
    human.setPose({ seat: true, surfaceY: top, joints: { hip_l: { raise: 86, abduct: 6 }, hip_r: { raise: 86, abduct: 6 }, knee_l: { flex: 86 }, knee_r: { flex: 86 } } });
    // The lowest skin or cloth round the hip joints, in mm above the bench.
    const lowest = () => {
      human.root.updateMatrixWorld(true);
      const hip = human.bones.thigh_l.getWorldPosition(new Vector3()).lerp(human.bones.thigh_r.getWorldPosition(new Vector3()), .5);
      let low = Infinity;
      for (const mesh of human.lod[0]) if (/^(Human_skin|Garment_bottom)$/.test(mesh.material.name)) for (const i of new Set(mesh.geometry.index.array)) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        if (Math.abs(p.x - hip.x) < .13 && p.z > hip.z - .11 && p.z < hip.z + .04) low = Math.min(low, p.y);
      }
      return 1000 * (low - top);
    };
    const posed = lowest();
    // Without a seat nothing moves.
    tissue.apply({ muscleTension: { load: 0 }, forearmTwist: false });
    assert.equal(lowest(), posed);
    tissue.apply({ forearmTwist: false, seat: { surfaceY: top } });
    const gap = lowest();
    assert.ok(gap < 1, `${family}: ${gap.toFixed(1)} mm of air under the sitting bones, ${posed.toFixed(1)} mm in the pose alone`);
    assert.ok(gap > -.1, `${family}: ${(-gap).toFixed(1)} mm inside the bench`);
  });

  test(`${family} adult: muscle tension stays within anatomical volume bounds and seated compression never penetrates seat plane`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const human = assembleHuman(base, { level: 'live', build: 'athletic', wardrobe: ['basic_top', 'basic_shorts'] });
    const tissue = createMuscleTissue(human);
    t.after(() => { tissue.dispose(); human.dispose(); });
    const body = human.lod[0].find(m => m.material.name === 'Human_skin');
    const shorts = human.lod[0].find(m => m.material.name === 'Garment_bottom');
    const p = new Vector3();

    // Muscle tension bounds check
    human.setPose({ joints: { shoulder_l: { raise: 70, abduct: 15 }, elbow_l: { flex: 95 }, head: { yaw: 35 }, knee_l: { flex: 40 }, knee_r: { flex: 40 } } });
    const nVerts = body.geometry.attributes.position.count;
    const beforeP = new Float32Array(nVerts * 3);
    for (let i = 0; i < nVerts; i++) body.getVertexPosition(i, p).applyMatrix4(body.matrixWorld).toArray(beforeP, 3 * i);
    tissue.apply({ forearmTwist: false, muscleTension: { load: 0.9, grip: 0.85, heelRaise: 0.85 } });
    let maxDisp = 0;
    for (let i = 0; i < nVerts; i++) {
      body.getVertexPosition(i, p).applyMatrix4(body.matrixWorld);
      const d = Math.hypot(p.x - beforeP[3 * i], p.y - beforeP[3 * i + 1], p.z - beforeP[3 * i + 2]);
      assert.ok(Number.isFinite(d));
      if (d > maxDisp) maxDisp = d;
    }
    assert.ok(maxDisp > 0.002 && maxDisp < 0.011, `${family} muscle displacement out of anatomical bounds: ${(maxDisp * 1000).toFixed(2)} mm`);

    // Seated compression at rotated yaw (yaw-independence!) with 15 mm seat press
    tissue.clear();
    const yaw = 0.75;
    human.setPose({
      root: { yaw },
      seat: true,
      surfaceY: 0.45,
      joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } },
    });
    const seatY = 0.465; // 15 mm into seated buttocks/thighs
    const seatBone = human.skeleton.bones.map(b => /^(pelvis|thigh(_half)?_[lr])$/.test(b.name));
    const pelvisW = new Vector3().setFromMatrixPosition(human.bones.pelvis.matrixWorld);
    const kneeMid = new Vector3().setFromMatrixPosition(human.bones.calf_l.matrixWorld)
      .lerp(new Vector3().setFromMatrixPosition(human.bones.calf_r.matrixWorld), 0.5);
    const fwd = kneeMid.clone().sub(pelvisW).setY(0).normalize();
    const left = new Vector3(0, 1, 0).cross(fwd).normalize();
    const frontCut = kneeMid.dot(fwd) - 0.08;

    const measureSeated = mesh => {
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      let minY = Infinity, maxSpread = 0;
      for (let i = 0; i < position.count; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (seatBone[skinIndex.getComponent(i, k)]) w += skinWeight.getComponent(i, k);
        if (w < 0.5) continue;
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        if (p.dot(fwd) <= frontCut && p.y < seatY + 0.07) {
          minY = Math.min(minY, p.y);
          maxSpread = Math.max(maxSpread, Math.abs((p.x - pelvisW.x) * left.x + (p.z - pelvisW.z) * left.z));
        }
      }
      return { minY, maxSpread };
    };

    const skinBefore = measureSeated(body);
    const shortsBefore = measureSeated(shorts);
    const seatInfo = sampleSeatedCompression(human.skeleton, { surfaceY: seatY, bodyFat: 0.5 });
    assert.ok(seatInfo.depth > 0.005);

    tissue.apply({ forearmTwist: false, seat: { surfaceY: seatY } });
    human.root.updateMatrixWorld(true);
    const skinAfter = measureSeated(body);
    const shortsAfter = measureSeated(shorts);

    assert.ok(skinAfter.minY >= seatY - 1e-4, `${family} bare skin penetrated seat: ${skinAfter.minY} < ${seatY}`);
    assert.ok(shortsAfter.minY >= seatY - 1e-4, `${family} shorts penetrated seat: ${shortsAfter.minY} < ${seatY}`);
    assert.ok(skinAfter.maxSpread > skinBefore.maxSpread + 0.001, `${family} skin should spread laterally when compressed`);
    assert.ok(shortsAfter.maxSpread > shortsBefore.maxSpread + 0.001, `${family} shorts should spread laterally with skin`);
    assert.ok(shortsAfter.maxSpread >= skinAfter.maxSpread - 0.002, `${family} skin must not poke laterally outside shorts`);
  });
}
