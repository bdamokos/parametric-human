// The abaya, the kilt, the kimono, the sari and the cape for wheelchair users: what
// makes each of them that garment, and that they cover what they are worn to cover.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { walking } from 'parametric-human/export/formats';
import { createAid, moveAid } from 'parametric-human/props/aids';
import { createIdleLife, evaluatePropel, planBalanceRecovery, planFootsteps, planPropel, planSitting, planStanding } from 'parametric-human/solvers';
import { planFall } from 'parametric-human/solvers/fall';
import { evaluateGetUp, planGetUp } from 'parametric-human/solvers/get-up';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { registerHeadwraps } from 'parametric-human/accessories/headwear';
import { registerWorld, world } from 'parametric-human/wardrobe/world';
import { patternPoint } from '../src/shared/body-rounds.mjs';
import { bareSkin } from './support/clearance.mjs';
import { cover } from './support/cover.mjs';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Whoever does not ask for them must not have to download them.
for (const id of Object.keys(world)) assert.ok(!library.wardrobe.has(id), id + ' is registered on demand');
registerWorld();

const folder = process.env.HUMAN_BASES, on = { skip: !folder };
const outfits = { abaya: ['abaya'], kilt: ['oxford_shirt', 'kilt'], kimono: ['kimono'], sari: ['sari'], cape: ['long_sleeve', 'trousers', 'wheelchair_cape'] };
const builds = { lean: { build: 'lean' }, average: {}, broad: { build: 'broad' }, soft: { build: 'soft' } };
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const reach = { joints: { shoulder_l: { raise: 85, abduct: 10 }, elbow_l: { flex: 25 }, shoulder_r: { abduct: 12 } } };
const clothes = /^Garment_(top|bottom|sleeves)$/;

// The trunk and the legs down to the knee, and the upper arms. Hands and forearms go in
// and out of a wide sleeve, and a sari leaves the waist bare.
const hidden = human => {
  const inside = human.skeleton.bones.map(b => /^(pelvis|spine|thigh|upperarm|clavicle|scapula)/.test(b.name));
  return ({ geometry: { attributes: { skinIndex, skinWeight } } }, ids) => ids.every(i => {
    let share = 0;
    for (let j = 0; j < 4; j++) if (inside[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
    return share > .9;
  });
};

// A knee through the pleats, a shoulder blade through the end of a sari or a thigh
// through a kimono on a chair is what people see first.
for (const family of ['female', 'male']) test('no skin comes through in a stride, on a chair or with an arm held out: ' + family, on, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb')), chair = createAid('wheelchair'), faults = [];
  t.after(() => chair.dispose?.());
  // The inner arm in a kimono sleeve depends on the build, and only some of them showed it.
  const cases = [...cover({ outfit: Object.keys(outfits).filter(o => o !== 'kimono'), build: Object.keys(builds) }, { pairs: [] }), ...Object.keys(builds).map(build => ({ outfit: 'kimono', build }))];
  for (const { outfit, build } of cases) {
    const human = assembleHuman(base, { ...builds[build], wardrobe: outfits[outfit] }), motion = createGarmentMotion(human);
    const check = (pose, lod = 0) => {
      motion.settle();
      human.setLOD(lod);
      human.root.updateMatrixWorld(true);
      const shown = human.lod[lod].filter(m => m.visible), cloth = shown.filter(m => clothes.test(m.material.name));
      assert.ok(cloth.length >= 2, outfit + ' is worn');
      // The apron of a kilt covers the one below it, and a wide sleeve the armhole. What comes
      // through there is under cloth all the same, so only skin that can be seen counts. A
      // speck of it is seen from a few sides, a hole from dozens.
      const bare = bareSkin(shown.filter(m => m.material.name === 'Human_skin'), cloth, hidden(human), shown);
      if (bare.length > 10) faults.push([family, build, outfit, pose, 'LOD' + lod, bare.length, bare[0].toArray().map(v => v.toFixed(3)).join(' ')].join(' '));
      human.setLOD(0);
    };
    human.setPose({ surfaceY: 0 });
    for (const lod of [0, 1]) check('standing', lod);
    human.setPose(reach);
    check('one arm forward');
    const walk = walking(human);
    walk.begin();
    for (const phase of [.05, .3, .55]) { walk.pose(phase * walk.duration); check('walking ' + phase); }
    human.setPose(planSitting(human, { seat: .45, legs: 'even', seed: 4, hands: 'thighs' }).pose);
    check('seated');
    if (outfit === 'cape' && family === 'male') {
      const plan = planPropel({ rider: human, chair: 'wheelchair', route: [[0, 0], [0, 4]] });
      for (const time of [0, 1]) { moveAid(chair, evaluatePropel(human, plan, time).thing); check('wheelchair ' + time); }
    }
    motion.dispose();
    human.dispose();
  }
  assert.deepEqual(faults, []);
});

// The net of a sleeve is coarser than an elbow is sharp, and the elbow came out of it.
test('a bent elbow stays inside a kimono sleeve', on, async () => {
  const bend = (raise, abduct, flex) => ({ joints: { ...both('shoulder', { raise, abduct }), ...both('elbow', { flex }) } });
  const poses = { 'hands in front': bend(18, 12, 78), 'hands on the hips': bend(-15, 40, 80), 'hands at the chin': bend(45, 10, 115) }, faults = [];
  for (const [family, build] of [['male', 'broad'], ['female', 'lean']]) {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build, wardrobe: ['kimono'] }), motion = createGarmentMotion(human), p = new Vector3();
    const ofArm = human.skeleton.bones.map(b => /^(upper|lower)arm/.test(b.name)), arms = ['l', 'r'].map(side => ['lowerarm_', 'hand_'].map(name => patternPoint(human, name + side)));
    // Past the middle of the forearm it may be seen from the hand.
    const covered = ({ geometry: { attributes: { position, skinIndex, skinWeight } } }, ids) => ids.every(i => {
      const [elbow, wrist] = arms[+(p.fromBufferAttribute(position, i).x * arms[0][0].x < 0)];
      let share = 0;
      for (let j = 0; j < 4; j++) if (ofArm[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
      return share > .9 && p.distanceTo(wrist) > .5 * elbow.distanceTo(wrist);
    });
    for (const [name, pose] of Object.entries(poses)) {
      human.setPose(pose);
      motion.settle();
      human.root.updateMatrixWorld(true);
      const shown = human.lod[0].filter(m => m.visible), bare = bareSkin(shown.filter(m => m.material.name === 'Human_skin'), shown.filter(m => clothes.test(m.material.name)), covered, shown);
      if (bare.length > 10) faults.push([family, build, name, bare.length].join(' '));
    }
    motion.dispose();
    human.dispose();
  }
  assert.deepEqual(faults, []);
});

// Bent more tightly, the arm came out of the sleeve at the elbow, or all along the upper
// arm where the seam had turned further than the cloth.
test('an arm stays inside a kimono sleeve with folded arms, a hand on the hip and hands behind the back', on, async () => {
  const faults = [];
  for (const [family, build, uses, levels] of [['female', undefined, ['crossed', 'hip', 'behind'], [0, 1]], ['female', 'lean', ['crossed', 'hip', 'behind'], [0]], ['male', 'broad', ['crossed', 'behind'], [0]]]) {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build, wardrobe: ['kimono'] }), motion = createGarmentMotion(human), p = new Vector3();
    const ofArm = human.skeleton.bones.map(b => /^(upper|lower)arm/.test(b.name)), arms = ['l', 'r'].map(side => ['upperarm_', 'lowerarm_', 'hand_'].map(name => patternPoint(human, name + side)));
    // From below the seam to the middle of the forearm.
    const covered = ({ geometry: { attributes: { position, skinIndex, skinWeight } } }, ids) => ids.every(i => {
      let share = 0;
      for (let j = 0; j < 4; j++) if (ofArm[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
      const [shoulder, elbow, wrist] = arms[+(p.fromBufferAttribute(position, i).x * arms[0][0].x < 0)];
      return share > .9 && p.distanceTo(shoulder) > .13 && p.distanceTo(wrist) > .5 * elbow.distanceTo(wrist);
    });
    const { ways, ...standing } = planStanding(human, { seed: 2, uses });
    for (const way of ways.slice(1)) {
      const { pose } = createIdleLife({ seed: 2, standing: { ...standing, first: 1, ways: [way, way] }, restlessness: 0 }).sample(0, { pose: { surfaceY: 0 } });
      for (const lod of levels) {
        human.setLOD(lod);
        human.setPose(pose);
        motion.settle();
        human.root.updateMatrixWorld(true);
        const shown = human.lod[lod].filter(m => m.visible), bare = bareSkin(shown.filter(m => m.material.name === 'Human_skin'), shown.filter(m => clothes.test(m.material.name)), covered, shown);
        // The large triangles of the simple cloth leave a gap in the crook of the arm, in the shade.
        if (bare.length > (lod ? 60 : 10)) faults.push([family, build, way.use, 'LOD' + lod, bare.length].join(' '));
      }
      human.setLOD(0);
    }
    motion.dispose();
    human.dispose();
  }
  assert.deepEqual(faults, []);
});

// Bent so tightly, the elbows come out of the sleeves or fling a cape open, and people who
// stand about folded their arms or put a hand on the hip by themselves.
test('nobody bends the arms unasked where the clothes do not follow', on, async () => {
  const planned = async (family, wardrobe, uses) => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe }), { ways } = planStanding(human, { seed: 2, uses });
    human.dispose();
    return ways.filter(Boolean).map(way => way.use);
  };
  // As many as there are, so that it does not depend on the draw.
  for (const [family, outfit, never] of [['female', 'abaya', /hip/], ['female', 'cape', /crossed|hip/], ['male', 'kimono', /hip/], ['female', 'kimono', /crossed/]]) {
    const uses = await planned(family, outfits[outfit], 6);
    assert.ok(uses.length && !uses.some(use => never.test(use)), `${family} ${outfit}: ${uses}`);
    if (family === 'female' && outfit === 'kimono') assert.ok(uses.includes('hip'), `${family} ${outfit}: ${uses}`);
  }
  assert.deepEqual(await planned('female', ['abaya'], ['crossed', 'hip']), ['crossed', 'hip']);
});

// A bag that starts out square behind the arm stays there, as if the wind held it up.
test('the bag of a kimono sleeve hangs down beside an arm that hangs', on, async () => {
  for (const family of ['female', 'male']) {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['kimono'] }), motion = createGarmentMotion(human), box = new Box3();
    human.setPose({ surfaceY: 0 });
    motion.settle();
    human.root.updateMatrixWorld(true);
    for (const mesh of human.lod[0]) if (mesh.userData.sewn && mesh.material.name === 'Garment_sleeves' && mesh.geometry.attributes.position.count > 5000) box.expandByObject(mesh, true);
    const behind = human.bones.lowerarm_l.getWorldPosition(new Vector3()).z - box.min.z;
    assert.ok(behind > 0 && behind < .22, `${family}: the sleeve stands out ${Math.round(100 * behind)} cm behind the elbow`);
    motion.dispose();
    human.dispose();
  }
});

// Leather that bends with the cloth breaks up on a lap, and one that takes the wrong side
// of the apron is gone.
test('a sporran keeps its shape on a lap and lies on the kilt', on, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { wardrobe: ['basic_top', 'kilt'] }), motion = createGarmentMotion(human), ray = new Raycaster();
  const pouch = human.lod[0].find(m => m.userData.sewn), apron = human.lod[0].find(m => m.material.name === 'Garment_bottom'), { count } = pouch.geometry.attributes.position;
  const corners = pose => {
    human.setPose(pose);
    motion.settle();
    human.root.updateMatrixWorld(true);
    // Along the upper edge and down the middle of the front.
    return [0, 13, 26, 27 * 11 + 13, 27 * 22 + 13, count - 1].map(i => pouch.getVertexPosition(i, new Vector3()).applyMatrix4(pouch.matrixWorld));
  };
  const sizes = p => p.flatMap((a, i) => p.slice(i + 1).map(b => a.distanceTo(b)));
  const stands = sizes(corners({ surfaceY: 0 })), p = corners(planSitting(human, { seat: .45, legs: 'even', seed: 4 }).pose);
  sizes(p).forEach((d, i) => assert.ok(Math.abs(d - stands[i]) < .001, `${Math.round(1000 * Math.abs(d - stands[i]))} mm out of shape`));
  const out = p[2].clone().sub(p[0]).cross(p[4].clone().sub(p[1])).normalize().negate();
  for (const at of [p[1], p[3]]) {
    ray.set(at.clone().addScaledVector(out, .1), out.clone().negate());
    assert.equal(ray.intersectObjects([pouch, apron], false)[0]?.object, pouch, 'the pouch lies on the outside');
  }
  motion.dispose();
  human.dispose();
});

// Solvers that took them for trousers sat people down with the knees wide apart, or with
// an ankle on the other knee, which opens what they wear.
test('nobody sits in a way that opens a kilt, a sari, a kimono or an abaya', on, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const id of ['kilt', 'sari', 'kimono', 'abaya']) {
    const human = assembleHuman(base, { wardrobe: [id] });
    assert.throws(() => planSitting(human, { seat: .45, legs: 'ankle_over_knee' }), /opens a skirt/, id);
    human.dispose();
  }
});

// The finer cloth round a thumb took the leather and the chain for cloth and cut holes in them.
test('the straps and the chain stay whole with the thumbs in the waistband', on, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { wardrobe: ['basic_top', 'kilt'] }), motion = createGarmentMotion(human);
  const { geometry } = human.lod[0].find(m => m.material.name === 'Garment_bottom'), whole = geometry.index.array.slice(), corners = ({ array }, k) => array.slice(k, k + 3).join();
  const standing = planStanding(human, { seed: 2, uses: ['hooked'] }), way = standing.ways[1];
  human.setPose(createIdleLife({ seed: 2, standing: { ...standing, first: 1, ways: [way, way] }, restlessness: 0 }).sample(0, { pose: { surfaceY: 0 } }).pose);
  motion.settle();
  const drawn = new Set(), { index, userData } = geometry;
  for (let k = 0; k < index.count; k += 3) drawn.add(corners(index, k));
  let cloth = 0, trims = 0;
  for (let k = 0; k < whole.length; k += 3) if (!drawn.has(corners({ array: whole }, k))) k < userData.sheet ? cloth++ : trims++;
  assert.ok(cloth, 'the thumbs are in the waistband');
  assert.equal(trims, 0, 'triangles of the trims are missing');
  motion.dispose();
  human.dispose();
});

// Loose cloth that remembered the last pose would look different each time a clip is
// drawn, and in a different order of frames.
test('loose cloth lies the same way in a pose, whatever came before it', on, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const outfit of ['abaya', 'kimono', 'sari', 'cape']) {
    const human = assembleHuman(base, { wardrobe: outfits[outfit] }), motion = createGarmentMotion(human), loose = human.lod[0].filter(m => m.userData.sewn);
    assert.ok(loose.length, outfit + ' has loose cloth');
    const read = pose => { human.setPose(pose); human.root.updateMatrixWorld(true); motion.settle(); return loose.map(m => m.geometry.attributes.position.array.slice()); };
    const poses = [{ surfaceY: 0 }, reach, { joints: both('shoulder', { abduct: 60 }) }], there = poses.map(read), back = [...poses].reverse().map(read).reverse();
    there.forEach((meshes, n) => meshes.forEach((points, k) => {
      let most = 0;
      points.forEach((v, i) => { most = Math.max(most, Math.abs(v - back[n][k][i])); });
      assert.ok(most < 1e-5, outfit + ' pose ' + n + ' moved by ' + most);
    }));
    motion.dispose();
    human.dispose();
  }
});

// Before the skirt had swung the end was laid where it had been, and a stride swallowed it.
test('the end of a sari lies on the skirt in a stride', on, async () => {
  for (const family of ['female', 'male']) {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['sari'] }), motion = createGarmentMotion(human), walk = walking(human), ray = new Raycaster(), p = new Vector3();
    const [end, skirt] = ['sleeves', 'bottom'].map(slot => human.lod[0].find(m => m.material.name === 'Garment_' + slot));
    walk.begin();
    for (const phase of [.05, .3, .55]) {
      walk.pose(phase * walk.duration);
      motion.settle();
      human.root.updateMatrixWorld(true);
      let sunk = 0, all = 0;
      for (let i = 0; i < end.geometry.attributes.position.count; i += 7) {
        end.getVertexPosition(i, p).applyMatrix4(end.matrixWorld);
        ray.set(new Vector3(p.x, p.y, p.z - 1), new Vector3(0, 0, 1));
        const hit = ray.intersectObject(skirt, false)[0];
        all++;
        if (hit && hit.distance < .997) sunk++;
      }
      assert.ok(sunk < .06 * all, `${family} at ${phase}: ${sunk} of ${all} points of the end are inside the skirt`);
    }
    motion.dispose();
    human.dispose();
  }
});

// Somebody who was pushed over gets up again.
function gettingUp({ skeleton }) {
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3 });
  let fall;
  try { planBalanceRecovery({ skeleton, route, events: [{ type: 'push', at: 2.3, force: { x: 0, z: -900 } }] }); } catch (error) { ({ fall } = error); }
  return planGetUp({ skeleton, from: planFall({ skeleton, fall }) });
}

// The weight of the bag drew the sleeve off the elbow of an arm that hung a little bent, so
// that it was in two pieces.
test('the elbows stay inside the sleeves of a kimono that somebody gets up from the floor in', on, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { age: 33, wardrobe: ['kimono'] }), motion = createGarmentMotion(human), { skeleton } = human, up = gettingUp(human), p = new Vector3();
  const ofArm = skeleton.bones.map(b => /^(upper|lower)arm/.test(b.name)), elbows = ['l', 'r'].map(side => patternPoint(human, 'lowerarm_' + side));
  const near = ({ geometry: { attributes: { position, skinIndex, skinWeight } } }, ids) => ids.every(i => {
    let share = 0;
    for (let j = 0; j < 4; j++) if (ofArm[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
    p.fromBufferAttribute(position, i);
    return share > .9 && elbows.some(elbow => p.distanceTo(elbow) < .1);
  });
  for (const time of ['step', 'push']) {
    evaluateGetUp(skeleton, up, up.times[time]);
    motion.settle();
    human.root.updateMatrixWorld(true);
    const shown = human.lod[0].filter(m => m.visible), bare = bareSkin(shown.filter(m => m.material.name === 'Human_skin'), shown.filter(m => clothes.test(m.material.name)), near, shown);
    assert.ok(bare.length <= 10, `${time}: ${bare.length} bare points`);
  }
  motion.dispose();
  human.dispose();
});

// One raised thigh passed for a seat, on which the end lay flat in the air, and on all fours
// it went on through the floor.
test('the end of a sari hangs down behind somebody who gets up from the floor', on, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['sari'] }), motion = createGarmentMotion(human), { skeleton } = human, box = new Box3();
  const end = human.lod[0].find(m => m.userData.sewn && m.material.name === 'Garment_sleeves'), up = gettingUp(human);
  for (const time of ['fours', 'step', 'kneel']) {
    evaluateGetUp(skeleton, up, up.times[time]);
    motion.settle();
    human.root.updateMatrixWorld(true);
    const low = box.setFromObject(end, true).min.y, hips = human.bones.pelvis.getWorldPosition(new Vector3()).y;
    assert.ok(low > -.03 && low < hips - .25, `${time}: the end reaches down to ${low.toFixed(2)} m, with the hips at ${hips.toFixed(2)} m`);
  }
  motion.dispose();
  human.dispose();
});

// Cloth that lay on a lap went with the shins alone, so that whole feet stuck out of the
// back of the skirt on all fours, and out of its front on one knee.
test('feet do not come through a sari or a kimono that somebody gets up from the floor in', on, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), ray = new Raycaster(), p = new Vector3();
  for (const id of ['sari', 'kimono']) {
    const human = assembleHuman(base, { wardrobe: [id] }), motion = createGarmentMotion(human), { skeleton } = human, up = gettingUp(human);
    const skin = human.lod[0].find(m => m.material.name === 'Human_skin'), skirt = human.lod[0].find(m => m.material.name === 'Garment_bottom'), { skinIndex, skinWeight } = skin.geometry.attributes;
    const feet = [...new Set(skin.geometry.index.array)].map(i => [i, skeleton.bones[skinIndex.getX(i)]]).filter(([i, bone]) => /^(foot|ball)_/.test(bone.name) && skinWeight.getX(i) > .5).filter((_, n) => !(n % 60));
    assert.ok(feet.length > 100, 'bare feet');
    for (const [time, later] of [['fours', .2], ['step', .2], ['kneel', 0]]) {
      evaluateGetUp(skeleton, up, up.times[time] + later);
      motion.settle();
      human.root.updateMatrixWorld(true);
      skirt.geometry.boundingSphere = skirt.boundingSphere = null;
      // On the way from the bone to the skin there is no cloth.
      const out = feet.filter(([i, bone]) => {
        bone.getWorldPosition(ray.ray.origin);
        skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld);
        ray.far = p.distanceTo(ray.ray.origin) - .005;
        ray.ray.direction.subVectors(p, ray.ray.origin).normalize();
        return ray.far > 0 && ray.intersectObject(skirt, false).length;
      }).length;
      assert.ok(out < .05 * feet.length, `${id}, ${time}: ${out} of ${feet.length} points of the feet are outside the skirt`);
    }
    motion.dispose();
    human.dispose();
  }
});

// The end that hangs goes through the back of a chair. Tucked in, none of it may be there.
test('a sari with its end tucked in leaves room for the back of a chair', on, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), human = assembleHuman(base, { wardrobe: [{ id: 'sari', end: 'waist' }] }), motion = createGarmentMotion(human), p = new Vector3();
  human.setPose(planSitting(human, { seat: .45, legs: 'even', seed: 4, hands: 'thighs' }).pose);
  motion.settle();
  human.root.updateMatrixWorld(true);
  const rear = name => {
    let z = Infinity;
    for (const m of human.lod[0].filter(m => name.test(m.material.name))) for (let i = 0; i < m.geometry.attributes.position.count; i++) {
      m.getVertexPosition(i, p).applyMatrix4(m.matrixWorld);
      if (p.y > .5 && p.y < 1.1) z = Math.min(z, p.z);
    }
    return z;
  };
  assert.ok(!human.lod[0].some(m => m.userData.sewn), 'nothing hangs loose');
  const out = rear(/^Human_skin$/) - rear(clothes);
  assert.ok(out < .07, `the cloth reaches ${(100 * out).toFixed(1)} cm behind the back`);
  motion.dispose();
  human.dispose();
});

// Cloth solved anew in every pose may fall into another fold each time, which flickers.
// An end that lies on the chest goes with the trunk, and the cape comes through it as soon
// as the hands or the knees lift the front.
test('a hijab ends at the neckline of the cape', on, async () => {
  registerHeadwraps();
  for (const family of ['female', 'male']) {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: outfits.cape, accessories: [{ id: 'hijab', style: 'draped' }] });
    human.root.updateMatrixWorld(true);
    const box = new Box3(), scarf = human.lod[0].filter(m => /^Accessory_hijab_/.test(m.material.name));
    assert.ok(scarf.length, 'the hijab is worn');
    for (const mesh of scarf) box.expandByObject(mesh, true);
    const neck = patternPoint(human, 'neck_01').y;
    assert.ok(box.min.y > neck - .09, `${family}: the scarf reaches ${Math.round(1000 * (neck - box.min.y))} mm below the neck`);
    human.dispose();
  }
});

test('loose cloth moves evenly from one frame of a walk to the next', on, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const outfit of ['abaya', 'kimono', 'sari', 'cape']) {
    const human = assembleHuman(base, { wardrobe: outfits[outfit] }), motion = createGarmentMotion(human), walk = walking(human), loose = human.lod[0].filter(m => m.userData.sewn), p = new Vector3(), frames = [], jumps = [];
    walk.begin();
    for (let f = 0; f < 14; f++) {
      walk.pose(f / 60);
      human.root.updateMatrixWorld(true);
      motion.settle();
      const root = at(human, 'pelvis');
      frames.push(loose.flatMap(m => Array.from({ length: Math.floor(m.geometry.attributes.position.count / 5) }, (_, i) => m.getVertexPosition(5 * i, p).applyMatrix4(m.matrixWorld).sub(root).clone())));
    }
    for (let f = 2; f < frames.length; f++) frames[f].forEach((now, i) => jumps.push(p.copy(now).addScaledVector(frames[f - 1][i], -2).add(frames[f - 2][i]).length()));
    jumps.sort((a, b) => a - b);
    const most = jumps[Math.floor(.99 * jumps.length)];
    assert.ok(most < .02, `${outfit} jumps by ${(1000 * most).toFixed(1)} mm`);
    motion.dispose();
    human.dispose();
  }
});

const dressed = (wardrobe, base = syntheticHuman()) => {
  const human = assembleHuman(base, { wardrobe });
  release(human);
  human.root.updateMatrixWorld(true);
  return human;
};
const at = (human, bone) => human.bones[bone].getWorldPosition(new Vector3());
const box = (human, slot) => human.lod[0].filter(m => m.material.name === 'Garment_' + slot).reduce((all, m) => all.expandByObject(m, true), new Box3());

// Only the dead are dressed right over left. A mirrored pattern would do that to everybody.
for (const style of ['women', 'men']) test('a kimono closes left over right: ' + style, () => {
  const human = dressed([{ id: 'kimono', style }]), ray = new Raycaster(), cloth = human.lod[0].filter(m => /^Garment_(top|bottom)$/.test(m.material.name)), hip = at(human, 'thigh_l'), knee = at(human, 'calf_l');
  // Going across the shin from the wearer's right to the left, the front steps outwards
  // where the edge of the upper layer is.
  const line = [];
  for (let x = -.16; x <= .16; x += .002) {
    ray.set(new Vector3(x, .6 * knee.y + .4 * hip.y, 1), new Vector3(0, 0, -1));
    const hit = ray.intersectObjects(cloth, false)[0];
    if (hit) line.push([x, hit.point.z]);
  }
  const steps = line.slice(1).map(([x, z], i) => [Math.abs(z - line[i][1]), x]).sort((a, b) => b[0] - a[0]);
  const inner = steps.filter(([, x]) => Math.abs(x) < .14)[0];
  assert.ok(inner[1] < -.02, 'the edge of the upper layer lies at ' + inner);
});

test('the sari hangs over the left shoulder, the cape ends above the seat and the kilt at the knee', () => {
  const sari = dressed(['sari']), end = box(sari, 'sleeves'), shoulder = at(sari, 'upperarm_l');
  assert.ok(end.min.x > -.05 && end.max.y > shoulder.y - .12 && end.max.z < shoulder.z + .05, 'the end of the sari is at ' + JSON.stringify(end));
  // Cloth that reaches the wheels gets caught in the spokes.
  const cape = dressed(outfits.cape), hem = { back: Infinity, front: Infinity }, p = new Vector3(), neck = at(cape, 'neck_01'), hip = at(cape, 'thigh_l'), knee = at(cape, 'calf_l');
  for (const m of cape.lod[0].filter(m => m.material.name === 'Garment_sleeves')) for (let i = 0; i < m.geometry.attributes.position.count; i++) {
    m.getVertexPosition(i, p).applyMatrix4(m.matrixWorld);
    if (Math.abs(p.x) > .08) continue;
    const side = p.z > neck.z ? 'front' : 'back';
    hem[side] = Math.min(hem[side], p.y);
  }
  assert.ok(hem.back > hip.y - .12, 'the back of the cape reaches down to ' + hem.back);
  assert.ok(hem.front < (hip.y + knee.y) / 2, 'the front of the cape ends at ' + hem.front);
  const kilt = dressed(outfits.kilt), low = box(kilt, 'bottom').min.y, cap = at(kilt, 'calf_l').y;
  assert.ok(Math.abs(low - cap) < .06, 'the kilt ends at ' + low + ' and the knee is at ' + cap);
});

// A typing mistake in a recipe should be told, not dressed.
test('unknown styles and options are refused', () => {
  const base = syntheticHuman();
  for (const piece of [{ id: 'kimono', style: 'short' }, { id: 'kilt', colour: 'red' }, { id: 'sari', end: 'front' }, { id: 'wheelchair_cape', length: 2 }]) {
    assert.throws(() => assembleHuman(base, { wardrobe: [piece] }), RangeError);
  }
  assert.throws(() => assembleHuman(base, { wardrobe: ['basic_top', { id: 'easy_jacket', closure: 'glue' }] }), RangeError);
});
