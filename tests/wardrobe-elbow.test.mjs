import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateClosePose, planClosePose } from 'parametric-human/solvers/close-pose';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
import { worldPoint } from '../src/math.mjs';
import { motionPanels } from '../src/shared/cloth.mjs';
import { bends } from '../src/wardrobe/elbow-fit.mjs';
import { fabrics } from '../src/wardrobe/sleeve-fabric.mjs';
import { sleeveShell } from '../src/wardrobe/sleeve-shell.mjs';
import { crossings, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const standing = { shoulder_r: { abduct: 13 }, shoulder_l: { abduct: 13 } };
const reaching = { shoulder_r: { raise: 86, abduct: 14 }, elbow_r: { flex: 102 } };

// Find the sleeve itself, excluding separately sewn fastenings and shirt inserts.
function sleeve(figure) {
  const p = new Vector3();
  for (const { kind, mesh, data } of motionPanels(figure)) {
    if (kind !== 'sleeve' || !mesh.visible) continue;
    const { elbow, upper, axis } = data.find(d => d.side === 'r');
    const { position } = mesh.geometry.attributes;
    const patch = new Set();
    for (let i = 0; i < position.count; i++) {
      if (p.fromBufferAttribute(position, i).distanceTo(elbow) < .136) patch.add(i);
    }
    if (patch.size) {
      // The contacting sections move away from the hinge as the
      // forearm closes. Include both arms up to the cuff and sleeve cap.
      const bend = new Set(), rings = [[], []];
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i);
        if (data.some(arm => p.distanceTo(arm.elbow) < .238)) bend.add(i);
        p.sub(elbow);
        if (p.length() > .15) continue;
        if (Math.abs(p.dot(upper) + .115) < .013) rings[0].push(i);
        if (Math.abs(p.dot(axis) - .115) < .013) rings[1].push(i);
      }
      return { mesh, elbow, axis, patch, bend, rings, cut: data.find(d => d.side === 'r').cut };
    }
  }
  assert.fail('missing right sleeve');
}

// Measure the same two bands of fabric near peak contact. A sleeve
// flattened to a ribbon could pass the intersection checks.
function thickness({ bones }, { rings, mesh }) {
  const centre = worldPoint(bones.lowerarm_r);
  const upper = worldPoint(bones.upperarm_r).sub(centre).normalize();
  const lower = worldPoint(bones.hand_r).sub(centre).normalize();
  const side = upper.clone().cross(lower).normalize();
  return [upper, lower].map((along, j) => {
    const normal = along.cross(side);
    const depth = rings[j].map(i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).dot(normal));
    return Math.max(...depth) - Math.min(...depth);
  });
}

// Compare the draped sleeve with its cut under skinning alone, in the posed
// bend plane, independent of bone roll or the direction the character faces.
// A cuff translation cannot restore the profile at the point, or produce both
// ridges and valleys inside.
function settleBend({ bones }, { mesh, patch, cut }, cloth) {
  const elbow = worldPoint(bones.lowerarm_r);
  const upper = elbow.clone().sub(worldPoint(bones.upperarm_r)).normalize();
  const lower = worldPoint(bones.hand_r).sub(elbow).normalize();
  const outside = upper.clone().sub(lower).normalize();
  const side = upper.clone().cross(lower).normalize();
  const point = i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(elbow);
  const { position } = mesh.geometry.attributes, draped = position.array.slice();
  position.array.set(cut);
  const skinned = Array.from(patch, i => [i, point(i)]);
  position.array.set(draped);
  cloth.settle();
  let before = 0, tip = 0;
  const inner = [], biceps = [];
  for (const [i, p] of skinned) {
    const q = point(i);
    before = Math.max(before, p.dot(outside));
    tip = Math.max(tip, q.dot(outside));
    if (p.dot(outside) > -.005) continue;
    const change = Math.abs(q.dot(side)) - Math.abs(p.dot(side));
    if (p.length() < .072) inner.push(change);
    if (p.dot(upper) < -.068) biceps.push(change);
  }
  return { tip, gain: tip - before, inner, biceps };
}

test('the crook gathers and the upper sleeve buckles as the elbow bends', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt'] });
  release(figure);
  const cloth = createGarmentMotion(figure);
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const arm = sleeve(figure);
    const { position } = arm.mesh.geometry.attributes;
    const bend = flex => figure.setPose({ root: { yaw: .65 }, joints: { elbow_r: { flex } } });
    bend(0);
    const rest = position.array.slice();
    cloth.settle();
    // The hanging arm comes to rest again, to within a micrometre.
    assert.ok(position.array.every((v, i) => Math.abs(v - rest[i]) < 1e-6), 'a straight sleeve moved');
    bend(115);
    const laid = position.array.slice();
    const drape = settleBend(figure, arm, cloth);
    assert.ok(drape.gain > .004, 'flattened point');
    for (const zone of ['inner', 'biceps']) {
      const relief = drape[zone];
      assert.ok(Math.max(...relief) > .002 && Math.min(...relief) < -.001, zone + ' did not fold');
    }
    const deep = position.array.slice();
    bend(80);
    cloth.step(1 / 60);
    const peak = deep.reduce((k, v, i) => arm.patch.has(Math.floor(i / 3)) &&
      Math.abs(v - rest[i]) > Math.abs(deep[k] - rest[k]) ? i : k, 0);
    const fraction = (position.array[peak] - rest[peak]) / (deep[peak] - rest[peak]);
    assert.ok(fraction > .1 && fraction < .9, 'fold did not ease in');
    bend(115);
    cloth.step(1 / 60);
    assert.deepEqual(position.array, deep);
    // The bend alone shapes the sleeve. Only motion is dropped by a reset.
    cloth.reset();
    assert.deepEqual(position.array, laid);
    bend(0);
    assert.deepEqual(position.array, rest);
  }
});

// The right sleeve in the plane of its bend: u out of the crook, v from the
// upper arm to the forearm and s across, with the elbow at the origin.
function bentSleeve({ bones }, { mesh }) {
  const elbow = worldPoint(bones.lowerarm_r), upper = worldPoint(bones.upperarm_r).sub(elbow).normalize();
  const lower = worldPoint(bones.hand_r).sub(elbow).normalize(), hinge = upper.clone().cross(lower).normalize();
  const into = upper.clone().add(lower).normalize(), over = lower.clone().sub(upper).normalize();
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, forearm = [], arm = [];
  const names = mesh.skeleton.bones.map(b => b.name), point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    let turn = 0;
    for (let j = 0; j < 4; j++) if (/^lowerarm_(twist_0\d_)?r$/.test(names[skinIndex.getComponent(i, j)])) turn += skinWeight.getComponent(i, j);
    mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).sub(elbow);
    if (point.length() < .3) (turn > .5 ? forearm : arm).push({ u: point.dot(into), v: point.dot(over), s: point.dot(hinge) });
  }
  // How far the forearm stands off the upper arm on the way to the wrist.
  return Array.from({ length: 12 }, (_, i) => {
    const near = ({ u, s }) => Math.abs(u - .03 - .015 * i) < .008 && Math.abs(s) < .02;
    return Math.min(...forearm.filter(near).map(p => p.v)) - Math.max(...arm.filter(near).map(p => p.v));
  });
}

for (const top of ['long_sleeve', 'jacket']) test(top + ' gathers at a deep elbow bend and releases the same cut', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: [top] });
  release(figure);
  const { mesh, elbow } = sleeve(figure);
  const { position } = mesh.geometry.attributes;
  const pose = flex => figure.setPose({ joints: { ...standing, elbow_r: { flex } } });
  pose(0);
  const cut = position.array.slice();
  pose(115);
  // Compare the same cut positions. Skinning alone leaves this array in the
  // rest shape, regardless of how far the forearm turns.
  let changed = 0;
  for (let k = 0; k < cut.length; k += 3) {
    if (cut[k] >= 0 || Math.abs(cut[k + 1] - elbow.y) > .19) continue;
    const height = Math.hypot(position.array[k] - cut[k], position.array[k + 1] - cut[k + 1], position.array[k + 2] - cut[k + 2]);
    if (height > .002) changed++;
  }
  assert.ok(changed > 12, 'no relief was laid around the folded elbow');
  pose(0);
  assert.deepEqual(position.array, cut);
});

for (const top of ['oxford_shirt', 'puffer_jacket']) test(top + ' closes from the crook and hangs free under a raised arm', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: [top] });
  release(figure);
  const arm = sleeve(figure), { mesh } = arm;
  const bend = (flex, shoulder_r = { raise: 86, abduct: 14 }) => figure.setPose({ joints: { shoulder_r, elbow_r: { flex } } });
  for (const flex of [120, 140, 160]) {
    bend(flex);
    const gap = bentSleeve(figure, arm);
    // An opening inside the crook is a slot. Limbs that never part are slabs.
    // Of these 30 depths the quilted sleeve has no cloth at one, the first at 120
    // degrees. What is found further round lies 180 mm off.
    const bare = top === 'puffer_jacket' && flex === 120 ? 1 : 0;
    assert.ok(gap.slice(bare, 5).every(d => d < .007), 'slot in the crook at ' + flex);
    // Pressed flat the two limbs open by 20 degrees at the last bend, less what the
    // upper arm widens: the shirt parts by 7.3 mm there and the quilted sleeve by 8.7.
    // At 140 degrees that sleeve parts by 11.5: its batting begins gradually below the
    // shoulder, which leaves the inside of the upper arm half a millimetre fuller there.
    const apart = flex > 150 ? .007 : top === 'puffer_jacket' && flex === 140 ? .011 : .012;
    assert.ok(gap[8] - gap[4] > apart, 'flat forearm at ' + flex);
    for (let i = 5; i < 9; i++) assert.ok(gap[i] > gap[i - 1] - .006, 'lens between the limbs at ' + flex);
  }
  // Cloth below the axis of a raised arm, by distance from where the shoulder
  // rests. The joint itself moves towards the neck as the arm goes up.
  bend(20, {});
  const seat = worldPoint(figure.bones.upperarm_r);
  bend(20, { abduct: 90 });
  const names = mesh.skeleton.bones.map(b => b.name), { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const joint = worldPoint(figure.bones.upperarm_r), along = worldPoint(figure.bones.lowerarm_r).sub(joint).normalize(), moved = seat.sub(joint).dot(along);
  const down = new Vector3(0, -1, 0).addScaledVector(along, along.y).normalize(), p = new Vector3();
  const depth = [.05, .08, .11, .14].map(far => {
    const at = moved + far;
    let low = 0;
    for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let j = 0; j < 4; j++) if (/^upperarm.*_r$/.test(names[skinIndex.getComponent(i, j)])) share += skinWeight.getComponent(i, j);
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(joint);
      if (share > .3 && Math.abs(p.dot(along) - at) < .01) low = Math.max(low, p.dot(down));
    }
    return low;
  });
  // The arm lifts the side of the jacket, whose cloth then runs up to the sleeve in
  // one slope: 44 mm on the shirt, 56 on the quilted sleeve. A pocket hangs below it.
  assert.ok(depth[0] - depth.at(-1) < .06, 'pocket under the arm');
  for (let i = 1; i < 4; i++) assert.ok(depth[i] < depth[i - 1], 'pocket along the sleeve');
});

// A gathered crook has many ways to buckle. Between two solved bends the
// slack must travel, not jump from one to another.
test('the folds of every fabric travel evenly from one solved bend to the next', () => {
  const rows = Array.from({ length: 40 }, () => [.05, 0, 0, 0, 0]);
  for (const [name, fabric] of Object.entries(fabrics)) {
    const solve = sleeveShell({ from: -.32, step: .014, rows }, { cuff: .2, length: .29, fabric });
    let shape, slope;
    for (const [n, flex] of bends.entries()) {
      const next = solve((180 - flex) * Math.PI / 360).P.slice();
      const now = shape && next.map((v, k) => (v - shape[k]) / (flex - bends[n - 1]));
      let snap = 0;
      if (slope) for (let k = 0; k < next.length; k += 3) {
        snap = Math.max(snap, Math.hypot(...[k, k + 1, k + 2].map(e => now[e] - slope[e])));
      }
      assert.ok(snap < .005, name + ' snaps by ' + (1000 * snap).toFixed(1) + ' mm a degree at ' + bends[n - 1] + ' degrees');
      shape = next;
      slope = now;
    }
  }
});

// Catches a coat or a sweater that runs to a corner at a bent elbow, like paper.
test('thick cloth goes round the point of a bent elbow in a wide curve', () => {
  const rows = Array.from({ length: 40 }, () => [.05, 0, 0, 0, 0]);
  for (const weave of ['knit', 'rib', 'wool', 'cashmere', 'fleece', 'cotton', 'melton', 'hopsack', 'tweed', 'denim', 'canvas', 'leather']) for (const flex of [116, 143]) {
    const { P } = sleeveShell({ from: -.32, step: .014, rows }, { cuff: .2, length: .29, fabric: fabrics[weave] })((180 - flex) * Math.PI / 360);
    const points = Array.from({ length: P.length / 3 }, (_, i) => P.subarray(3 * i, 3 * i + 3)), tip = Math.min(...points.map(p => p[0]));
    // How wide the sleeve is a centimetre above that point, in the plane of the bend.
    const near = points.filter(p => p[0] < tip + .01 && Math.abs(p[2]) < .02).map(p => p[1]), wide = Math.max(...near) - Math.min(...near);
    assert.ok(wide > .05, `${weave} is ${(1000 * wide).toFixed(0)} mm wide above the point at ${flex} degrees`);
  }
});

test('refitting a sleeve without a new pose neither moves it nor marks the cut', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt'] });
  release(figure);
  const meshes = motionPanels(figure).map(({ mesh }) => mesh);
  const state = () => meshes.flatMap(({ geometry: { attributes: { position, normal } } }) => [position.array.slice(), normal.array.slice()]);
  const same = (now, then, message, slack = 0) => assert.ok(now.every((values, k) => values.every((v, i) => Math.abs(v - then[k][i]) <= slack)), message);
  figure.setPose({});
  const rest = state(), fit = figure.plugins.get('wardrobe/oxford_shirt');
  for (const joints of [{ shoulder_l: { abduct: 120 }, elbow_l: { flex: 120 } }, { shoulder_r: { raise: 150, abduct: 14 }, elbow_r: { flex: 90 } }]) {
    figure.setPose({ joints });
    const posed = state();
    for (let again = 0; again < 2; again++) {
      fit.sleeves.hang(0);
      // The free arm has come to rest on the clothes since the first fit.
      same(state(), posed, 'the sleeve moved when refitted', 5e-6);
    }
    figure.setPose({});
    same(state(), rest, 'the cut did not come back');
  }
});

test('a sleeve folds alike whether or not its bends were solved ahead', async () => {
  const [prepared, plain] = [0, 1].map(() => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt'] });
    release(figure);
    return figure;
  });
  // Workers solve them while this waits.
  for (const step of prepared.plugins.get('wardrobe/oxford_shirt').sleeves.ahead(0)) await step;
  const [now, then] = [prepared, plain].map(figure => {
    figure.setPose({ joints: { shoulder_r: { raise: 110 }, elbow_r: { flex: 95 } } });
    return sleeve(figure).mesh.geometry.attributes.position.array;
  });
  alike(now, then);
});

// A diff of two whole garments does not fit in memory.
const alike = (now, then) => assert.ok(now.every((v, i) => v === then[i]), 'the cloth took another shape');

for (const top of ['oxford_shirt', 'pique_polo']) test('raising the skeleton without a new pose brings the armhole of ' + top + ' along', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: [top] });
  release(figure);
  const cloth = createGarmentMotion(figure), { bones } = figure;
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const { position } = figure.lod[level].find(m => m.material.name === 'Garment_top').geometry.attributes;
    figure.setPose({ joints: { shoulder_r: { raise: 120, abduct: 14 }, elbow_r: { flex: 60 } } });
    const turns = Object.values(bones).map(b => [b, b.position.clone(), b.quaternion.clone()]);
    cloth.settle();
    const raised = position.array.slice();
    figure.setPose({});
    const hanging = position.array.slice();
    for (const [bone, at, turn] of turns) { bone.position.copy(at); bone.quaternion.copy(turn); }
    for (let again = 0; again < 2; again++) {
      cloth.settle();
      assert.ok(position.array.every((v, i) => Math.abs(v - raised[i]) < 1e-4), 'the armhole kept the last pose');
    }
    figure.setPose({});
    alike(position.array, hanging);
  }
});

for (const raise of [86, 175]) test('direct elbow motion releases without drift at shoulder raise ' + raise, () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt'] });
  release(figure);
  const { mesh } = sleeve(figure);
  const { position, normal } = mesh.geometry.attributes;
  const pose = flex => figure.setPose({ root: { yaw: .65 }, joints: { shoulder_r: { raise, abduct: 14 }, elbow_r: { flex } } });
  pose(0);
  const rest = position.array.slice(), shading = normal.array.slice();
  pose(150);
  const folded = position.array.slice();
  const elbow = figure.bones.lowerarm_r, rotation = elbow.quaternion.clone();
  // Install motion after the fit is already compressed.
  const cloth = createGarmentMotion(figure);
  cloth.settle();
  const settled = position.array.slice();
  cloth.reset();
  alike(position.array, folded);
  pose(0);
  alike(position.array, rest);
  alike(normal.array, shading);
  elbow.quaternion.copy(rotation);
  cloth.step(1 / 60);
  // A skeleton that moves by itself folds the whole sleeve as a pose does.
  alike(position.array, settled);
  cloth.reset();
  alike(position.array, folded);
  pose(0);
  alike(position.array, rest);
});

test('first closing the elbow while seated does not leave a raised coat when standing', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['blazer', 'oxford_shirt'] });
  release(figure);
  figure.setPose({ joints: standing });
  const { position, normal } = sleeve(figure).mesh.geometry.attributes;
  const cut = position.array.slice(), shading = normal.array.slice();
  figure.setPose({ joints: { hip_l: { raise: 93 }, hip_r: { raise: 93 }, elbow_r: { flex: 150 } } });
  figure.setPose({ joints: standing });
  assert.deepEqual(position.array, cut);
  assert.deepEqual(normal.array, shading);
});

const folder = process.env.HUMAN_BASES;
if (folder && ['female', 'male'].every(f => existsSync(join(folder, f + '_base.glb')))) {
  // Midway out of the seat both forearms have turned to take the
  // helper's hands. The two jackets used to buckle in different places.
  const rising = async (top, family) => {
    const other = family === 'male' ? 'female' : 'male';
    const helper = assembleHuman(await loadHuman(join(folder, other + '_base.glb')), {
      level: 'live', wardrobe: ['henley', 'bomber_jacket', 'jeans', 'derby'],
    });
    release(helper);
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      level: 'live', age: 33, wardrobe: ['oxford_shirt', top, 'trousers', 'derby'],
    });
    release(figure);
    const plan = planClosePose(helper, figure, { kind: 'assisted_rise', at: { yaw: 180 } });
    evaluateClosePose(plan, plan.duration / 2);
    figure.root.updateMatrixWorld(true);
    return figure;
  };

  test('the leather sleeve follows the upper arm without a ledge over the ribs on rising', async () => {
    const figure = await rising('biker_jacket', 'female');
    const mesh = figure.lod[0].find(m => m.material.name === 'Garment_outerwear');
    const shoulder = worldPoint(figure.bones.upperarm_r);
    const along = worldPoint(figure.bones.lowerarm_r).sub(shoulder).normalize();
    const below = new Vector3(1, 0, 0).cross(along).normalize(), point = new Vector3();
    // Take the outer slice through the right shoulder, clear of the ribs.
    // In profile the old underarm jutted down nearly twice as far as
    // the underside of the sleeve just beyond it.
    let underarm = 0, biceps = 0;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).sub(shoulder);
      const t = point.dot(along);
      if (point.x > .012 || point.length() > .23 || t <= .045 || t >= .18) continue;
      if (t < .135) underarm = Math.max(underarm, point.dot(below));
      else biceps = Math.max(biceps, point.dot(below));
    }
    assert.ok(underarm > 0 && underarm < 1.4 * biceps, 'underarm jutting out below the sleeve');
  });

  test('the zipped jacket turns in one arc across the point of the elbow on rising', async () => {
    const figure = await rising('jacket', 'male'), { mesh, patch } = sleeve(figure);
    const elbow = worldPoint(figure.bones.lowerarm_r);
    const upper = worldPoint(figure.bones.upperarm_r).sub(elbow).normalize();
    const lower = worldPoint(figure.bones.hand_r).sub(elbow).normalize();
    const hinge = upper.clone().cross(lower).normalize(), along = lower.clone().sub(upper).normalize();
    const outside = lower.add(upper).normalize().negate();
    const points = Array.from(patch, i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(elbow));
    // The lining spans the hollow between biceps and forearm. Losing
    // the depth at the point leaves a second knob on the forearm.
    const tip = Math.max(...points.filter(p => Math.abs(p.dot(along)) < .016).map(p => p.dot(outside)));
    const width = t => {
      const row = points.filter(p => Math.abs(p.dot(along) - t) < .012).map(p => p.dot(hinge));
      assert.ok(row.length, 'missing sleeve beside the elbow');
      return Math.max(...row) - Math.min(...row);
    };
    const radius = (width(-.06) + width(.06)) / 4;
    assert.ok(tip > .9 * radius, 'pinched between two bulges');
  });

  test('the wrap dress covers the inside of a bent elbow in a dance hold', async () => {
    const partner = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), {
      level: 'live', heightScale: 1.06, wardrobe: ['oxford_shirt', 'blazer', 'chinos', 'derby'],
    });
    release(partner);
    const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
      level: 'live', age: 34, heightScale: .92, wardrobe: ['wrap_dress', 'derby'],
    });
    release(figure);
    // The hand rests on the partner's shoulder. Its turn brings the inside
    // of the forearm against a fold that a simple hinge bend can miss.
    const plan = planClosePose(partner, figure, { kind: 'dance_hold' });
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const skin = meshes.filter(m => m.material.name === 'Human_skin');
      const sleeve = meshes.filter(m => m.material.name === 'Garment_top');
      for (const time of [.3, .6]) {
        evaluateClosePose(plan, plan.duration * time);
        figure.root.updateMatrixWorld(true);
        const elbow = worldPoint(figure.bones.lowerarm_l);
        const crook = (_, ids, face) => face.some(p => p.distanceTo(elbow) < .115);
        assert.ok(!firstCrossing(skin, sleeve, { includeA: crook }), 'bare elbow at ' + time + ' on level ' + level);
      }
    }
  });
}

for (const family of ['male', 'female']) {
  const file = folder && join(folder, family + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(family + ' sleeve clearance during sitting, standing and reaching', async t => {
    // Without the clothes that were sewn for the base: these are the folds of a tailored sleeve.
    const { scene: base } = await loadHuman(file);
    await t.test('the fitted knit follows the forearm at a deep bend', () => {
      const figure = assembleHuman(base, { level: 'live', wardrobe: [{ id: 'long_sleeve', cut: 'fitted' }] });
      release(figure);
      const { bones } = figure, band = sleeve(figure);
      const skin = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
      const fit = fittedPositions(skin), point = new Vector3();
      const forearm = new Set(figure.skeleton.bones.flatMap((bone, i) => /^lowerarm_(twist_0\d_)?r$/.test(bone.name) ? [i] : []));
      // Intersect the cut edges at the same station on both surfaces. A base
      // can have a long edge here and no vertex on the section itself.
      function section(mesh, cut, at) {
        const { geometry } = mesh, { skinIndex, skinWeight } = geometry.attributes;
        const index = (geometry.userData.fullIndex ?? geometry.index).array;
        const onForearm = i => [0, 1, 2, 3].reduce((sum, j) => sum + (forearm.has(skinIndex.getComponent(i, j)) ? skinWeight.getComponent(i, j) : 0), 0) > .5;
        const along = i => point.fromArray(cut, 3 * i).sub(band.elbow).dot(band.axis) - .115;
        const edges = new Set(), ring = [];
        for (let i = 0; i < index.length; i++) {
          const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1];
          if (!onForearm(a) || !onForearm(b)) continue;
          const from = along(a), to = along(b);
          if ((from >= 0) === (to >= 0)) continue;
          const key = Math.min(a, b) * cut.length + Math.max(a, b);
          if (edges.has(key)) continue;
          edges.add(key);
          ring.push(at(a).lerp(at(b), from / (from - to)).applyMatrix4(mesh.matrixWorld));
        }
        assert.ok(ring.length > 10, 'the forearm band must cover the full section');
        return ring;
      }
      figure.setPose({ joints: { shoulder_r: { raise: 67, abduct: 39, twist: 49 }, elbow_r: { flex: 110 } } });
      const flesh = section(skin, fit, i => skin.applyBoneTransform(i, new Vector3().fromArray(fit, 3 * i)));
      const cloth = section(band.mesh, band.cut, i => band.mesh.getVertexPosition(i, new Vector3()));
      const elbow = worldPoint(bones.lowerarm_r);
      const lower = worldPoint(bones.hand_r).sub(elbow).normalize();
      const upper = worldPoint(bones.upperarm_r).sub(elbow).normalize();
      const side = upper.cross(lower).normalize();
      for (const axis of [side, lower.cross(side).normalize()]) {
        const width = ring => {
          const depth = ring.map(p => p.dot(axis));
          return Math.max(...depth) - Math.min(...depth);
        };
        const gap = width(cloth) - width(flesh);
        assert.ok(gap > 0 && gap < .030, 'forearm diameter allowance ' + Math.round(1000 * gap) + ' mm');
      }
    });
    for (const top of ['peacoat', 'puffer_jacket']) await t.test(top + ' batting and inner folds', () => {
      const figure = assembleHuman(base, { level: 'live', wardrobe: [top, 'trousers'] });
      release(figure);
      const cloth = createGarmentMotion(figure);
      for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose({ joints: standing });
        const { mesh, bend } = sleeve(figure);
        const limb = figure.skeleton.bones.map(b => /^(upperarm|lowerarm)_/.test(b.name));
        const inside = (_, ids) => ids.some(i => bend.has(i) && limb[mesh.geometry.attributes.skinIndex.getX(i)]);
        for (const flex of [0, 100, 120, 140, 155, 160]) {
          figure.setPose({ joints: { ...reaching, elbow_r: { flex } } });
          for (const moving of [false, true]) {
            if (moving) cloth.step(1 / 60);
            assert.ok(!firstCrossing([mesh], [mesh], { includeA: inside, includeB: inside }),
              'overlapping folds at ' + flex + ' degrees on LOD' + level);
          }
        }
      }
    });
    for (const top of ['oxford_shirt', 'blazer', 'cable_sweater']) await t.test(top, () => {
      const wardrobe = top === 'blazer' ? [top, 'oxford_shirt'] : [top];
      const figure = assembleHuman(base, { level: 'live', wardrobe: [...wardrobe, 'trousers'] });
      release(figure);
      const cloth = createGarmentMotion(figure), { skeleton } = figure;
      const plan = planSitToStand({ skeleton, direction: 'sit', assistance: 'unassisted', seatHeight: .455 });
      const sleeveBone = skeleton.bones.map(b => /^(upperarm|lowerarm)_/.test(b.name));
      const onSleeve = (mesh, ids) => ids.some(i => sleeveBone[mesh.geometry.attributes.skinIndex.getX(i)]);
      for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose({ joints: standing });
        const arm = sleeve(figure), atElbow = (_, ids) => ids.some(i => arm.patch.has(i));
        const skin = figure.lod[level].filter(m => m.material.name === contract.asset.materials.skin);
        const panels = motionPanels(figure).filter(p => p.kind === 'sleeve' && p.mesh.visible).map(p => p.mesh);
        const bend = (mesh, ids) => onSleeve(mesh, ids) && ids.some(i => arm.bend.has(i));
        let reference;
        for (const flex of [-10, 0, 60, 90, 120, 130, 135, 140, 145, 150, 155, 160]) {
          figure.setPose({ joints: { ...standing, ...reaching, elbow_r: { flex }, elbow_l: { flex } } });
          for (const moving of [false, true]) {
            if (moving) cloth.settle();
            const label = 'LOD' + level + ' at ' + flex + ' degrees ' + (moving ? 'settled' : 'fitted');
            assert.ok(!firstCrossing(skin, panels, { includeB: onSleeve }), 'skin through sleeve ' + label);
            assert.ok(!firstCrossing([arm.mesh], [arm.mesh], { includeA: bend, includeB: bend }),
              'sleeve folded through itself ' + label);
          }
          if (flex === 120) reference = thickness(figure, arm);
          if (flex >= 140) {
            thickness(figure, arm).forEach((depth, j) => assert.ok(depth > .78 * reference[j] && depth < 1.15 * reference[j],
              'lost sleeve volume on segment ' + j + ' at ' + flex + ' degrees'));
          }
        }
        for (const frame of ['neutral', 'stand', 32, 36, 40, 'reach', 'deep']) {
          const label = 'LOD' + level + ' at ' + frame;
          const deep = { ...reaching, elbow_r: { flex: 130 } };
          const joints = { stand: standing, reach: reaching, deep }[frame] ?? {};
          figure.setPose({ joints });
          if (typeof frame === 'number') evaluateSitToStandPose(skeleton, plan, plan.duration * frame / 56);
          if (frame === 36 || frame === 'reach') {
            const { tip, gain } = settleBend(figure, arm, cloth);
            assert.ok(gain > .003 && tip < .075, 'elbow profile ' + label);
          } else cloth.settle();
          assert.ok(!firstCrossing(skin, panels, { includeB: onSleeve }), 'skin through sleeve ' + label);
          if (typeof frame === 'number') {
            // Reaching for the lap turns the upper arm out, so folds of thin
            // cloth meet at a slant. They may touch, not show through.
            const elbow = worldPoint(figure.bones.lowerarm_r);
            const depth = crossings([arm.mesh], [arm.mesh])
              .reduce((most, c) => c.point.distanceTo(elbow) < .136 ? Math.max(most, c.depth) : most, 0);
            assert.ok(depth < .0012, 'crook ' + (depth * 1000).toFixed(1) + ' mm through itself ' + label);
          } else assert.ok(!firstCrossing([arm.mesh], [arm.mesh], { includeA: atElbow, includeB: atElbow }),
            'crook folded through itself ' + label);
        }
      }
    });
  });
}
