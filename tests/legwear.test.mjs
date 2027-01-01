import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, createLibrary, library } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { legwear, registerLegwear } from 'parametric-human/wardrobe/legwear';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps, planSitting } from 'parametric-human/solvers';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { createCard } from './support/card.mjs';
import { crossings, firstCrossing } from './support/clearance.mjs';
import { eye } from './support/eye.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const skip = folder ? false : 'set HUMAN_BASES to the adult bases';
const skin = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === 'Human_skin');
const worn = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name.startsWith('Garment_legwear_'));
const make = (base, recipe, wardrobe = library) => assembleHuman(base, { level: 'crowd', ...recipe }, { library: wardrobe });
const opacity = ({ geometry: { attributes: { color } } }) => Array.from({ length: color.count }, (_, i) => color.getW(i));

test('registering is explicit and repeatable and reserves only the legwear slot', () => {
  const local = createLibrary();
  assert.equal(library.wardrobe.has('sheer_tights'), false);
  assert.equal(registerLegwear(local), local);
  assert.equal(registerLegwear(local), local);
  assert.deepEqual(local.wardrobe.ids(), Object.keys(legwear));
  const parts = local.wardrobe.ids().map(id => local.wardrobe.get(id));
  assert.ok(parts.every(part => part.slots.length === 1 && part.slots[0] === 'legwear'));
  const base = syntheticHuman();
  assert.throws(() => make(base, { wardrobe: ['sheer_tights'] }), /Unknown garment/);
  assert.throws(() => make(base, { wardrobe: ['sheer_tights', 'leggings'] }, local), /both use slot legwear/);
});

test('hosiery rejects minor bases, minor ages and invalid material settings', () => {
  const local = registerLegwear(createLibrary()), base = syntheticHuman();
  const wardrobe = ['thigh_high_stockings'];
  assert.throws(() => make(base, { age: 17.99, wardrobe }, local), /Expected age from 18/);
  const minor = base.scene.clone(), key = contract.asset.userDataKey;
  minor.userData[key] = { ...minor.userData[key], kind: 'child', stage: 'child', age: 12 };
  assert.throws(() => make(minor, { wardrobe }, local), /Expected a decoded parametric human base/);
  for (const meta of [{ kind: 'child', stage: 'child' }, { kind: 'body', stage: 'child' }, { kind: 'baby', stage: 'baby' }]) {
    assert.throws(() => legwear.thigh_high_stockings.install({ meta, recipe: {} }), /adult base/);
  }
  assert.throws(() => legwear.thigh_high_stockings.install({ meta: { kind: 'body', stage: 'adult', age: 17 }, recipe: { age: 20 } }), /adult base/);
  for (const [options, error] of [[{ denier: 9.9 }, /denier from 10 to 120/], [{ denier: 121 }, /denier from 10 to 120/],
    [{ denier: '40' }, /finite legwear.denier/], [{ color: 'blue' }, /legwear.color/], [{ sheen: 2 }, /legwear.sheen/]]) {
    assert.throws(() => make(base, { wardrobe: [{ id: 'sheer_tights', ...options }] }, local), error);
  }
  const adult = make(base, { age: 18, wardrobe }, local);
  assert.ok(worn(adult));
  adult.dispose();
});

test('denier, stretch and grazing-angle data stay on cloth and export with per-vertex opacity', { skip }, async () => {
  registerLegwear();
  const base = await loadHuman(join(folder, 'female_base.glb'));
  let previous = 0;
  for (const denier of [15, 40.5, 100]) {
    const figure = make(base, { wardrobe: [{ id: 'sheer_tights', denier, sheen: 'satin' }] });
    const mesh = worn(figure);
    const alpha = opacity(mesh).filter(value => value < .985 - 1e-5), mean = alpha.reduce((sum, value) => sum + value, 0) / alpha.length;
    assert.ok(mean > previous + .13);
    previous = mean;
    const attributes = Object.keys(skin(figure).geometry.attributes);
    assert.ok(!attributes.some(name => /legwear|hosiery|strain/i.test(name)));
    assert.equal(mesh.material.map, null);
    assert.equal(mesh.material.alphaMap, null);
    if (denier === 40.5) {
      const knee = figure.bones.calf_l, before = opacity(mesh), { position } = mesh.geometry.attributes;
      const standing = position.array.slice();
      const pose = { joints: { hip_l: { raise: 70 }, knee_l: { flex: 90 }, ankle_l: { flex: -26 } } };
      figure.setPose(pose);
      const after = opacity(mesh), flexed = position.array.slice();
      const bindKnee = new Vector3().setFromMatrixPosition(figure.skeleton.boneInverses[figure.skeleton.bones.indexOf(knee)].clone().invert());
      assert.ok(after.some((value, i) => position.getX(i) > 0 && Math.abs(position.getY(i) - bindKnee.y) < .07 && before[i] - value > .04));
      const description = describeFigure(figure, { include: part => part === worn(figure, 1) });
      assert.equal(description.materials[0].alpha.mode, 'blend');
      assert.equal(description.materials[0].extras.hosieryCosineFloor, .24);
      assert.equal(description.meshes[0].color.size, 4);
      figure.setPose({});
      assert.deepEqual(position.array, standing);
      figure.setPose(pose);
      assert.deepEqual(position.array, flexed);
    }
    figure.dispose();
  }
});

test('both builds layer over shaped legs and shoes while preserving bare-foot toenails', { skip }, async () => {
  registerLegwear();
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const traits = { bodyFat: { distribution: -.7 }, glutes: { fullness: .55 }, feet: { arch: .35 } };
    const close = make(base, { ...traits, level: 'live', toenails: {}, wardrobe: ['basic_top', 'basic_shorts', 'footless_tights'] });
    for (const level of [0, 1]) {
      const { geometry } = worn(close, level);
      geometry.computeBoundingBox();
      const joint = close.skeleton.bones.indexOf(close.bones.foot_l);
      const ankle = close.skeleton.boneInverses[joint].clone().invert().elements[13];
      assert.ok(geometry.boundingBox.min.y > ankle + .01);
    }
    assert.ok(close.lod[0].some(mesh => mesh.name.endsWith('toenails')));
    close.dispose();
    const shod = make(base, { ...traits, wardrobe: ['basic_top', 'a_line_skirt', 'block_heel', 'opaque_tights'] });
    assert.ok(shod.lod[0].some(mesh => mesh.material.name === 'Garment_feet'));
    const low = worn(shod, 1);
    assert.ok(low.visible && !worn(shod, 0).visible);
    shod.setLOD(0);
    assert.ok(!low.visible && worn(shod, 0).visible);
    shod.dispose();
  }
});

test('seated knit clears the skin behind both knees at both detail levels', { skip }, async () => {
  registerLegwear();
  for (const [family, build, distribution] of [['female', 'soft', -.55], ['male', 'athletic', .5]]) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const figure = make(base, { level: 'live', age: 32, build, bodyFat: { distribution }, glutes: { fullness: .48 },
      wardrobe: ['rib_turtleneck', { id: 'basic_shorts', leg: .48 }, 'penny_loafer', 'sheer_tights'] });
    const standing = [0, 1].map(level => skin(figure, level).geometry.attributes.position.array.slice());
    const seated = planSitting(figure, { seed: 12, seat: .46, hands: 'thighs' }).pose;
    const deep = { joints: { hip_l: { raise: 70 }, hip_r: { raise: 70 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } };
    for (const [name, pose] of [['seated', seated], ['90 degrees', deep]]) {
      figure.setPose(pose);
      for (const side of ['l', 'r']) {
        const joint = name => figure.bones[name + '_' + side].getWorldPosition(new Vector3());
        const knee = joint('calf'), up = joint('thigh').sub(knee).normalize(), down = joint('foot').sub(knee).normalize();
        const inside = up.clone().add(down).normalize(), along = down.clone().sub(up).normalize();
        const across = along.clone().cross(inside), at = new Vector3();
        const rear = (_, ids, face) => face.some(corner => {
          at.subVectors(corner, knee);
          return at.dot(inside) > .022 && Math.abs(at.dot(along)) < .053 && Math.abs(at.dot(across)) < .08;
        });
        for (const level of [0, 1]) {
          const knit = [worn(figure, level)], region = { includeA: rear, includeB: rear };
          const label = [family, name, side, level].join(' ');
          assert.equal(firstCrossing(knit, knit, region), null, 'Fold at ' + label);
          assert.equal(firstCrossing([skin(figure, level)], knit, region), null, 'Skin at ' + label);
        }
      }
    }
    figure.setPose({});
    const knees = ['calf_l', 'calf_r'].map(name => {
      const bone = figure.skeleton.bones.indexOf(figure.bones[name]);
      return figure.skeleton.boneInverses[bone].clone().invert().elements[13];
    });
    for (const [level, before] of standing.entries()) {
      const { array } = skin(figure, level).geometry.attributes.position;
      const moved = array.findIndex((value, i) => value !== before[i] &&
        knees.some(y => Math.abs(before[3 * Math.floor(i / 3) + 1] - y) < .09));
      assert.equal(moved, -1, 'Standing skin at ' + family + ' ' + level);
    }
    figure.dispose();
  }
});

// Fault: the skin tucked under the knit of a bent knee stayed on screen after standing up, as a torn
// band of bare skin behind the knee. The points were right, but only those of the feet were sent.
test('skin behind the knee reaches the screen again after sitting', { skip }, async () => {
  registerLegwear();
  const figure = make(await loadHuman(join(folder, 'female_base.glb')), { level: 'live', build: 'soft', wardrobe: ['basic_top', 'leggings'] });
  const card = createCard([skin(figure, 0), worn(figure, 0)]);
  for (const pose of [planSitting(figure, { seat: .45, seed: 3 }).pose, {}]) {
    figure.setPose(pose);
    assert.equal(card.draw(), 0);
  }
  const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 6 } });
  evaluateLocomotionPose(figure.skeleton, plan, plan.duration / 2);
  figure.root.updateMatrixWorld(true);
  figure.followJoints();
  assert.equal(card.draw(), 0);
  figure.dispose();
});

// Fault: the points along the edges of the waistband sank into the bent hip, and patches of skin lay over the knit.
test('the waistband stays over the skin of a bent hip', { skip }, async () => {
  registerLegwear();
  for (const family of ['female', 'male']) {
    const figure = make(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', build: 'soft', wardrobe: ['leggings'] });
    figure.setPose(planSitting(figure, { seat: .45, seed: 3 }).pose);
    const { a: hip, b: side } = { a: figure.bones.thigh_l.getWorldPosition(new Vector3()), b: figure.bones.thigh_r.getWorldPosition(new Vector3()) };
    for (const level of [0, 1]) {
      // The outer side of the hips, where the belly does not lie on the thigh.
      const beside = (_, ids, face) => face.every(corner => (corner.x > hip.x + .05 || corner.x < side.x - .05) && corner.y > hip.y + .02);
      const through = crossings([skin(figure, level)], [worn(figure, level)], { includeA: beside, includeB: beside });
      assert.equal(through.length, 0, family + ' ' + level);
    }
    figure.dispose();
  }
});

// The bone that carries most of a point.
const boneOf = ({ skeleton, geometry: { attributes: { skinIndex, skinWeight } } }, i) => {
  const k = [1, 2, 3].reduce((most, j) => skinWeight.getComponent(i, j) > skinWeight.getComponent(i, most) ? j : most, 0);
  return skeleton.bones[skinIndex.getComponent(i, k)].name;
};

// Fault: the knit was cut from all of the skin, also from what shorts and trousers leave out under them. Where
// they are cut close it came through both buttocks and the thighs, standing and far more on a seat.
test('shorts and trousers lie over leggings in every bend', { skip }, async () => {
  registerLegwear();
  const sit = legs => figure => figure.setPose(planSitting(figure, { seat: .45, seed: 1, legs }).pose);
  const poses = { standing: figure => figure.setPose({}), 'on a chair': sit(), 'cross-legged': sit('ankle_over_knee'), 'on one knee': figure => createFloorPosture(figure, { posture: 'one_knee', side: 'right' }).pose() };
  const step = .005, area = cells => Math.round(cells.length * step ** 2 * 1e6);
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const id of ['track_shorts', 'bermuda_shorts', ...family === 'female' ? ['joggers', 'jeans'] : []]) {
      const figure = make(base, { level: 'live', wardrobe: ['basic_top', 'leggings', id] }), short = id.endsWith('shorts');
      const cloth = figure.lod[0].filter(mesh => mesh.material.name === 'Garment_bottom'), knit = worn(figure), body = skin(figure), whole = body.geometry.attributes.position;
      const knee = figure.skeleton.boneInverses[figure.skeleton.bones.indexOf(figure.bones.calf_l)].clone().invert().elements[13];
      for (const [name, pose] of Object.entries(poses).slice(0, short ? 4 : 2)) {
        pose(figure);
        figure.root.updateMatrixWorld(true);
        const at = [family, id, name].join(' ');
        // Nothing of leggings may be left under long trousers.
        if (knit) for (const from of [[0, .1, -1], [1, .1, 0], [-1, .1, 0]]) {
          const outside = eye(cloth, from, { step });
          // A shank may lie across the shorts, but not a hip or a thigh.
          const through = area([...eye([...cloth, knit], from, { step })].filter(([key, { mesh, id: i, near }]) => mesh === knit && /^(thigh|pelvis|spine)/.test(boneOf(knit, i)) && outside.get(key)?.outer && near < outside.get(key).near + .03));
          assert.ok(through <= 100, `${at}: ${through} mm2 of the knit from ${from}`);
        }
        // Up a leg of the shorts the knit is on the thigh as far in as one can look.
        if (short) for (const from of [[.2, -.1, 1], [-.5, -.3, 1]]) {
          const bare = area([...eye([...cloth, knit, body], from, { step })].filter(([, { mesh, id: i, outer }]) => mesh === body && outer && /^thigh/.test(boneOf(body, i)) && whole.getY(i) > knee + .1));
          assert.ok(bare <= 100, `${at}: ${bare} mm2 of bare thigh from ${from}`);
        }
      }
      figure.dispose();
    }
  }
});

// Faults: the elastic raised the skin above it, and on the large faces of the shin also in the band, where patches of
// skin lay over the knit. The band was eased like a knit that covers the knee, and stayed where it was when the calf and
// the thigh pushed the skin out of one another.
test('the band of knee-high stockings stays over the skin', { skip }, async () => {
  registerLegwear();
  const step = .002, bent = flex => ({ joints: Object.fromEntries(['l', 'r'].flatMap(side => [['hip_' + side, { raise: Math.min(flex, 90) }], ['knee_' + side, { flex }]])) });
  for (const family of ['female', 'male']) {
    const figure = make(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe: ['knee_high_stockings'] });
    const parts = [0, 1].map(level => {
      const knit = worn(figure, level), body = skin(figure, level), heights = new Map([knit, body].map(mesh => [mesh, mesh.geometry.attributes.position.array.filter((_, k) => k % 3 === 1)]));
      return { knit, body, heights, top: heights.get(knit).reduce((a, b) => Math.max(a, b)) };
    });
    for (const flex of [0, 90, 120]) {
      figure.setPose(bent(flex));
      figure.root.updateMatrixWorld(true);
      for (const [level, { knit, body, heights, top }] of parts.entries()) for (const from of [[0, 0, 1], [0, 0, -1], [1, 0, 0]]) {
        const use = (mesh, i) => Math.abs(heights.get(mesh)[i] - top) < .06, own = eye([knit], from, { step, use });
        const through = [...eye([knit, body], from, { step, use })].filter(([key, { mesh, near }]) => {
          const band = own.get(key);
          return mesh === body && band?.outer && heights.get(knit)[band.id] > top - .03 && near < band.near + .004;
        }).length * step ** 2 * 1e6;
        assert.ok(through <= 20, `${family}, level ${level}, knee ${flex}: ${Math.round(through)} mm2 of skin from ${from}`);
      }
    }
    figure.dispose();
  }
});

// Faults: the edge ran level through a base whose legs stand apart, so that it slanted by several degrees across a straight
// leg. The skin of a bent knee drew it up and down by 8 mm.
test('an elastic edge is a flat ring across the leg, however the knee bends', { skip }, async () => {
  registerLegwear();
  const bent = (raise, flex) => ({ joints: Object.fromEntries(['l', 'r'].flatMap(side => [['hip_' + side, { raise }], ['knee_' + side, { flex }]])) });
  const poses = { standing: {}, 'on a low seat': bent(105, 105), 'in a squat': bent(112, 135) };
  for (const family of ['female', 'male']) for (const [id, high, low, end] of [['knee_high_stockings', 'calf_l', 'foot_l', 1], ['thigh_high_stockings', 'thigh_l', 'calf_l', 1], ['leggings', 'calf_l', 'foot_l', -1]]) {
    const figure = make(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe: [id] }), knit = worn(figure), { position } = knit.geometry.attributes, index = knit.geometry.index.array, sides = new Map();
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const ends = [index[k + j], index[k + (j + 1) % 3]].sort((a, b) => a - b).join();
      sides.set(ends, (sides.get(ends) ?? 0) + 1);
    }
    const rim = [...new Set([...sides].filter(([, n]) => n === 1).flatMap(([ends]) => ends.split(',').map(Number)))].filter(i => position.getX(i) > 0), last = Math.max(...rim.map(i => end * position.getY(i)));
    const edge = rim.filter(i => end * position.getY(i) > last - .03), at = bone => new Vector3().setFromMatrixPosition(figure.bones[bone].matrixWorld);
    assert.ok(edge.length > 12);
    for (const [name, pose] of Object.entries(poses)) {
      figure.setPose(pose);
      figure.root.updateMatrixWorld(true);
      const axis = at(high).sub(at(low)).normalize(), along = edge.map(i => knit.localToWorld(knit.getVertexPosition(i, new Vector3())).dot(axis)), off = Math.max(...along) - Math.min(...along);
      assert.ok(off < .003, `${family} ${id} ${name}: the edge strays ${(1000 * off).toFixed(1)} mm along the leg`);
    }
    figure.dispose();
  }
});

// A skirt shows more of a raised thigh than of one that stands.
test('leggings cover the legs as far up as a skirt shows them', { skip }, async () => {
  registerLegwear();
  const base = await loadHuman(join(folder, 'female_base.glb')), step = .005;
  for (const id of ['a_line_skirt', 'pencil_skirt']) {
    const figure = make(base, { level: 'live', wardrobe: ['basic_top', 'leggings', id] }), body = skin(figure), whole = body.geometry.attributes.position;
    const cloth = figure.lod[0].filter(mesh => mesh.material.name === 'Garment_bottom'), ankle = figure.skeleton.boneInverses[figure.skeleton.bones.indexOf(figure.bones.foot_l)].clone().invert().elements[13];
    figure.setPose({ joints: { hip_l: { raise: 80 }, knee_l: { flex: 90 } } });
    figure.root.updateMatrixWorld(true);
    for (const from of [[.2, -.4, 1], [1, .1, .2]]) {
      const bare = [...eye([...cloth, worn(figure), body], from, { step }).values()].filter(({ mesh, id: i, outer }) => mesh === body && outer && /^(thigh|calf|pelvis)/.test(boneOf(body, i)) && whole.getY(i) > ankle + .1).length * step ** 2 * 1e6;
      assert.ok(bare <= 100, `${id}: ${Math.round(bare)} mm2 of bare leg from ${from}`);
    }
    figure.dispose();
  }
});

// They came out below the waistband at the back, and the skirt drew the skin of the bent knee through them.
test('leggings stay under the seat of a skirt and over the knee of somebody on one knee', { skip }, async () => {
  registerLegwear();
  const step = .004, area = hits => Math.round(hits.length * step ** 2 * 1e6);
  for (const [family, id] of [['female', 'a_line_skirt'], ['male', 'pleated_skirt']]) {
    const figure = make(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe: ['basic_top', 'leggings', id] });
    const body = skin(figure), legs = worn(figure), cut = legs.geometry.attributes.position.array.slice(), whole = body.geometry.userData.fullPosition.array.slice();
    const [hip, knee] = ['thigh_l', 'calf_l'].map(name => figure.skeleton.boneInverses[figure.skeleton.bones.indexOf(figure.bones[name])].clone().invert().elements[13]);
    createFloorPosture(figure, { posture: 'one_knee' }).pose();
    figure.root.updateMatrixWorld(true);
    // The floor lifted the knit off the kneecap that lies on it, and bare skin showed beside the knee.
    for (const from of [[0, .1, -1], [.8, .1, -.6], [-.8, .1, -.6], [-.6, .2, 1]]) {
      const seen = [...eye([...figure.lod[0].filter(mesh => mesh.material.name === 'Garment_bottom'), legs, body], from, { step }).values()].filter(({ outer }) => outer);
      const seat = area(seen.filter(({ mesh, id: i }) => mesh === legs && cut[3 * i + 1] > hip - .05)), bare = area(seen.filter(({ mesh, id: i }) => mesh === body && Math.abs(whole[3 * i + 1] - knee) < .12));
      assert.ok(seat <= 100, `${family} in ${id}: ${seat} mm2 of leggings through the seat from ${from}`);
      assert.ok(bare <= 100, `${family} in ${id}: ${bare} mm2 of skin through the leggings at a knee from ${from}`);
    }
    figure.dispose();
  }
});

test('elastic puts a small static relief on bare skin and zeroes it under trousers', { skip }, async () => {
  registerLegwear();
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const outer of ['basic_shorts', 'trousers', 'maxi_skirt']) {
    const outfit = [{ id: outer, ...(outer === 'basic_shorts' && { leg: .29 }) }];
    const ordinary = make(base, { wardrobe: outfit });
    const withBand = make(base, { wardrobe: [...outfit, 'thigh_high_stockings'] });
    const before = skin(ordinary, 1).geometry.attributes.position.array, after = skin(withBand, 1).geometry.attributes.position.array;
    const movement = before.reduce((max, value, i) => Math.max(max, Math.abs(value - after[i])), 0);
    if (outer === 'basic_shorts') assert.ok(movement > .0005 && movement < .002);
    else assert.equal(movement, 0, outer);
    withBand.dispose();
    ordinary.dispose();
  }
});
