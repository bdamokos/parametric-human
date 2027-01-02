// Hands on faces, clothes and each other, measured on the meshes as drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Box3, Quaternion, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChannelMixer, createTissueMotion, createTouch, TOUCH_GRIPS, TOUCH_PLACES } from 'parametric-human/solvers';
import { handSkin, poseSkin } from '../src/shared/hand-contact.mjs';
import { meet } from '../src/solvers/touch-settle.mjs';
import { drawn } from './support/drawn-contact.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

test('places that a figure does not have are refused', () => {
  const human = assembleHuman(syntheticHuman());
  let touch;
  try { touch = createTouch(human); } catch { return; } // a figure without modelled hands
  assert.throws(() => touch.plan({ place: 'elbows' }), RangeError);
});

// A cut from one touch to another cannot blend two wrist targets in one frame:
// the hand would pass through the head between a chin and a crown.
test('the mixer hands a touch over joint by joint, and strokes in place', () => {
  const layers = { low: { priority: 1 }, high: { priority: 2 } }, spec = (position, frame = 'head') => ({ hands: { hand_r: { frame, position, quaternion: [0, 0, 0, 1], digits: [0, 1], weight: 1 } } });
  const mix = (low, high) => {
    const mixer = createChannelMixer({ layers });
    mixer.claim('low', { channels: ['hand_r'], at: 0 });
    mixer.claim('high', { channels: ['hand_r'], at: 1, fadeIn: .4 });
    return mixer.mix(1.2, {}, { low, high }).hands.hand_r;
  };
  const apart = mix(spec([0, 0, 0]), spec([0, .2, 0]));
  assert.deepEqual(apart.position, [0, .2, 0]);
  assert.deepEqual(apart.under.position, [0, 0, 0]);
  const close = mix(spec([0, 0, 0]), spec([0, .02, 0]));
  assert.equal(close.under, undefined);
  assert.ok(close.position[1] > .001 && close.position[1] < .019);
});

const folder = process.env.HUMAN_BASES;
const front = { before: 'sternum', distance: .11, at: [0, .06], facing: [1, 0, 0] };
const layered = { build: 'lean', hair: 'short', wardrobe: ['oxford_shirt', 'peacoat', 'chinos'], accessories: ['glasses', 'hearing_aid'] };
// The hard pairs: a place under two coats, a place beside glasses, a head that
// moves with the hand, two hands on each other.
for (const [family, recipe, touches] of folder ? [
  ['female', layered, { heart: { out: [0, 0, 1], place: 'heart', using: 'palm' }, temple: { out: [-1, 0, 0], place: 'temple', using: 'index', path: [[0, -.006], [0, .008]] } }],
  ['male', { build: 'broad', wardrobe: ['basic_top', 'jeans'] }, { chin: { out: [0, -1, 1], place: 'under_chin', using: 'knuckles' }, prayer: [{ out: [1, 0, 0], hand: 'left', place: front, using: 'flat' }, { out: [-1, 0, 0], place: 'palm', using: 'flat' }] }],
] : []) test(`hands rest on ${family} skin and clothes and leave no trace`, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), recipe), touch = createTouch(human);
  t.after(() => human.dispose());
  const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), pose = { joints: { head: { yaw: 8 } } };
  const state = () => [human.bones.hand_r, human.bones.index_03_r, human.bones.head].flatMap(bone => bone.matrixWorld.elements).concat(...[skin, ...human.lod[0].filter(m => /^Garment/.test(m.material.name))].map(m => Array.from(m.geometry.attributes.position.array)));
  const same = (now, then, what) => assert.ok(now.length === then.length && now.every((x, i) => Math.abs(x - then[i]) < 1e-6), what);
  human.setPose(pose);
  const before = state();
  for (const [name, asked] of Object.entries(touches)) {
    // `out` is the way into the air, for the check alone.
    const list = [asked].flat(), outs = list.map(({ out }) => out), plan = touch.plan(list.map(({ out, ...one }) => one), { pose }), track = plan.tracks.at(-1), hold = track.contact + .1;
    assert.ok(plan.tracks.every(one => one.reached), name + ' is out of reach');
    same(state(), before, name + ': planning moves the figure');
    human.setPose(plan.pose(hold));
    const there = state();
    // The second palm aimed for the hollow of the first, started inside it and came
    // out 4 cm too low, with each finger on the neighbour of its partner and the thumb wide.
    if (name === 'prayer') {
      const at = (bone, side) => human.bones[bone + '_' + side].getWorldPosition(new Vector3()), forward = new Vector3(0, 0, 1).transformDirection(human.root.matrixWorld);
      const off = Object.fromEntries(['index_03', 'middle_03', 'ring_03', 'pinky_03', 'thumb_03'].map(bone => { const d = at(bone, 'l').sub(at(bone, 'r')); return [bone, [d.y, d.dot(forward)]]; }));
      t.diagnostic(`prayer: one hand above and before the other, in mm: ${Object.entries(off).map(([bone, d]) => bone + ' ' + d.map(x => (x * 1e3).toFixed(0)).join('/')).join(', ')}`);
      for (const [bone, [up, ahead]] of Object.entries(off)) {
        assert.ok(Math.abs(up) < .02, `${bone} of one praying hand lies ${up} m above the other`);
        assert.ok(Math.abs(ahead) < .01, `${bone} of one praying hand lies ${ahead} m before the other`);
      }
    }
    for (const [i, { name: hand }] of plan.tracks.entries()) {
      const { sink, gap, into } = drawn(human, hand.at(-1), outs[i]);
      t.diagnostic(`${name} ${hand}: sinks ${(sink * 1e3).toFixed(1)} mm into ${into}, nearest ${(gap * 1e3).toFixed(1)} mm`);
      assert.ok(sink < .002, `${name}: ${hand} sinks in by ${sink} m`);
      assert.ok(gap < .002, `${name}: ${hand} hovers ${gap} m away`);
    }
    // On the way in and out nothing is cut, and no frame jumps.
    const at = time => { human.setPose(plan.pose(time)); return human.bones.hand_r.getWorldPosition(new Vector3()); };
    const course = Array.from({ length: Math.ceil(12 * plan.duration) + 2 }, (_, i) => ({ time: i / 12, p: at(i / 12) }));
    let [from, to] = course.slice(1).map((next, i) => [course[i], next]).reduce((a, b) => b[0].p.distanceTo(b[1].p) > a[0].p.distanceTo(a[1].p) ? b : a);
    // Close in on the fastest moment: a jump would not shrink with the step.
    for (let i = 0; i < 6; i++) {
      const time = (from.time + to.time) / 2, middle = { time, p: at(time) };
      if (from.p.distanceTo(middle.p) > middle.p.distanceTo(to.p)) to = middle; else from = middle;
    }
    assert.ok(from.p.distanceTo(to.p) < .008, `${name}: the hand jumps ${from.p.distanceTo(to.p)} m at ${from.time} s`);
    for (const time of [track.contact - .15, track.release + .15]) {
      human.setPose(plan.pose(time));
      const { sink } = drawn(human, 'r', outs.at(-1));
      assert.ok(sink < .008, `${name}: cuts in by ${sink} m at ${time} s`);
    }
    human.setPose(plan.pose(hold, { ...pose, morphs: { jaw_open: .6 } }));
    human.setPose(plan.pose(hold));
    same(state(), there, name + ' depends on what was shown before');
    human.setPose(plan.pose(plan.duration + 1));
    same(state(), before, name + ' leaves a trace');
  }
});

// Fails when a flat hand goes to the back of a finger from the side of the palm, or when
// it does not face the way it is asked to on the other palm.
test('a flat hand lies on the back of a finger, and keeps the way that it is asked to face', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {}), touch = createTouch(human);
  t.after(() => human.dispose());
  const facing = side => handSkin(human.skeleton, side).model.palm.normal.clone().applyQuaternion(human.bones['hand_' + side[0]].getWorldQuaternion(new Quaternion()));
  const lay = second => { const plan = touch.plan([{ hand: 'left', place: front, using: 'flat' }, { using: 'flat', ...second }], { pose: {}, rounds: 1 }), { reached, contact } = plan.tracks.at(-1); human.setPose(plan.pose(contact + .1)); human.root.updateMatrixWorld(true); assert.ok(reached); };
  lay({ place: 'ring.middle.back' });
  assert.ok(facing('right').dot(facing('left')) > .5, 'the palm comes from the wrong side of the finger');
  lay({ place: 'palm', palm: [-1, 0, .3], turn: 0 });
  const off = facing('right').angleTo(new Vector3(1, 0, .3)) * 180 / Math.PI;
  assert.ok(off < 6, `the palm faces ${off.toFixed(0)} degrees away from where it is asked to`);
});

// A headscarf counted as hard, and the hand stopped in the air over it. The ends
// of a scarf hang before the throat: the hand belongs in front of them.
test('a hand lies on a headscarf and in front of a scarf', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { build: 'soft', wardrobe: ['hoodie', 'chinos'], accessories: ['headscarf', 'knit_scarf'] }), touch = createTouch(human);
  t.after(() => human.dispose());
  const crown = touch.hold({ place: 'crown', using: 'palm' }, { pose: {} });
  assert.ok(crown.reached && crown.at.kind === 'cloth', 'the hand does not rest on the headscarf');
  const throat = touch.hold({ place: 'throat' }, { pose: {} }), scarf = human.lod[0].filter(mesh => /knit_scarf/.test(mesh.material.name));
  human.setPose(throat.pose);
  human.root.updateMatrixWorld(true);
  const ahead = human.bones.spine_03.getWorldDirection(new Vector3()).setY(0).normalize();
  const hidden = Object.values(human.bones).filter(bone => /^(hand|(index|middle|ring|pinky|thumb)_0\d)_r$/.test(bone.name) && new Raycaster(bone.getWorldPosition(new Vector3()), ahead, 0, .1).intersectObjects(scarf).length);
  assert.ok(throat.reached && !hidden.length, `behind the scarf: ${hidden.map(bone => bone.name).join(', ')}`);
});

// The middle finger of a hand on a thick shoulder found no cloth within its reach.
// It pointed into the air, straight between two bent ones.
test('all fingers bend over the shoulder of a peacoat', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['henley', 'peacoat', 'chinos'] }), touch = createTouch(human);
  t.after(() => human.dispose());
  const { pose, reached } = touch.hold({ place: 'shoulder_l', using: 'palm' }, { pose: {} });
  assert.ok(reached);
  human.setPose(pose);
  human.root.updateMatrixWorld(true);
  const at = name => human.bones[name + '_r'].getWorldPosition(new Vector3());
  const bends = ['index', 'middle', 'ring', 'pinky'].map(digit => at(digit + '_01').sub(at('hand')).angleTo(at(digit + '_03').sub(at(digit + '_02'))) * 180 / Math.PI);
  t.diagnostic('bent by ' + bends.map(Math.round).join(', ') + ' degrees');
  for (let i = 1; i < 4; i++) assert.ok(Math.abs(bends[i] - bends[i - 1]) < 30, `neighbours bend ${Math.round(bends[i - 1])} and ${Math.round(bends[i])} degrees`);
});

// Glasses stood still while a finger pushed at them, and a pulled collar let
// the fingers slide off it.
test('glasses and a pinched collar go with the fingers and come back', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), layered), touch = createTouch(human);
  t.after(() => human.dispose());
  for (const [name, asked, material, way] of [
    ['glasses', { place: 'glasses', path: [[0, 0], [0, .005]], cycles: .5, period: 1.2 }, /glasses/, .005],
    ['collar', { place: 'collar', using: 'pinch', path: [[0, 0], [0, -.016]], cycles: .5, period: 1.2 }, /outerwear/, .016],
  ]) {
    const plan = touch.plan(asked, { pose: {} }), [track] = plan.tracks, meshes = human.lod[0].filter(mesh => material.test(mesh.material.name));
    const at = time => {
      human.setPose(JSON.parse(JSON.stringify(plan.pose(time))));
      human.root.updateMatrixWorld(true);
      return { tip: human.bones.index_03_r.getWorldPosition(new Vector3()), points: meshes.flatMap(mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld))) };
    };
    const [before, touched, moved, after] = [0, track.contact, track.release, plan.duration].map(at);
    const near = touched.points.map((p, i) => ({ i, d: p.distanceTo(touched.tip) })).sort((a, b) => a.d - b.d).slice(0, 20).map(({ i }) => moved.points[i].distanceTo(touched.points[i])).sort((a, b) => a - b), hand = moved.tip.distanceTo(touched.tip);
    t.diagnostic(`${name}: the finger goes ${(hand * 1e3).toFixed(1)} mm and what it holds ${(near[10] * 1e3).toFixed(1)} mm`);
    assert.ok(hand > .7 * way, `${name}: the finger only goes ${hand} m`);
    assert.ok(Math.abs(near[10] - hand) < .25 * way, `${name}: the finger goes ${hand} m and what it holds ${near[10]} m`);
    assert.ok(after.points.every((p, i) => p.distanceTo(before.points[i]) < 1e-5), `${name} does not come back`);
  }
});

test('every place finds skin on a real body', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { build: 'soft' }), touch = createTouch(human);
  t.after(() => human.dispose());
  const seen = new Map();
  assert.throws(() => touch.resolve(touch.anchor('glasses', 'r'), 'r'), /no glasses/);
  for (const place of TOUCH_PLACES) {
    if (place === 'glasses') continue;
    const { point, normal, bone } = touch.resolve(touch.anchor(place, 'r'), 'r'), at = point.clone().applyMatrix4(human.bones[bone].matrixWorld);
    assert.ok(Math.abs(normal.length() - 1) < 1e-6, place);
    for (const [other, p] of seen) assert.ok(at.distanceTo(p) > .012, `${place} is the same spot as ${other}`);
    seen.set(place, at);
  }
  // Skin tucks under a nail and folds through itself there. Points in front of a
  // fingertip counted as deep inside it, and the finger stopped short of the lips.
  const hand = handSkin(human.skeleton, 'right'), box = new Box3(), spots = [], inside = [];
  poseSkin(hand, hand.model.measure());
  for (let i = 0; i < hand.count; i++) if (hand.model.hinges[hand.link[i]]?.name === 'index_03') box.expandByPoint(new Vector3().fromArray(hand.posed, 3 * i));
  const { min, max } = box;
  for (let x = 0; x <= 1; x += .1) for (let z = 0; z <= 1.4; z += .1) for (let up = -.004; up < .007; up += .001) if (up > 0 || z > 1) spots.push(min.x + x * (max.x - min.x), max.y + up, min.z + z * (max.z - min.z));
  meet(hand, [{ kind: 'spots', faces: [], points: spots, vertices: spots.slice(0, spots.length / 3).map((_, i) => i), grid: { x0: 0, y0: 0, z0: 0, sx: 0, sy: 0, sz: 0, start: [0], list: [] }, seen: [] }], { p: new Vector3(), q: new Quaternion() }, 0, (part, gap) => inside.push(gap));
  assert.equal(inside.length, 0, 'points in front of a fingertip count as inside it');
  // Two touches on one hand: that hand stays until the second one has gone.
  const both = touch.plan([{ hand: 'left', place: front, using: 'flat' }, { place: 'palm', using: 'flat', start: .5, hold: 2 }, { place: 'palm', using: 'flat', start: 3.2, hold: 2 }], { rounds: 1 }).tracks;
  assert.ok(both[0].release > both[2].release - 1e-6, 'the hand below leaves while the other one rests on it');
  // The next touch of a hand takes over on the way back from the one before, at
  // 2.5 m/s. That is half a millimetre in .2 ms, and a whole one is a jump.
  // The continuity test limits the speed itself.
  const plan = touch.plan([{ place: 'cheek', hold: .8 }, { place: 'sternum', using: 'palm', start: 1.9 }]), at = t => { human.setPose(plan.pose(t)); return human.bones.hand_r.getWorldPosition(new Vector3()); };
  assert.ok(at(1.8999).distanceTo(at(1.9001)) < .001, 'the hand jumps where one touch takes over from another');
  assert.equal(createTouch(human), touch);
  assert.throws(() => touch.plan({ place: 'chin', holds: 2 }), /holds.*hold/);
  // These gave a course without an end, or hands at NaN.
  for (const wrong of [[], { place: 'chin', path: [] }, { place: 'chin', path: [[0, 0], [0, .01]], period: 0 }, { place: 'chin', hold: -1 }, { place: 'chin', offset: [.01] }]) assert.throws(() => touch.plan(wrong), RangeError, JSON.stringify(wrong));
  // A touch without a pose of its own goes on top of the one on show.
  human.setPose({ joints: { head: { yaw: 40 } } });
  const ahead = () => human.bones.head.getWorldDirection(new Vector3()), turned = ahead(), grips = JSON.stringify(TOUCH_GRIPS);
  const held = touch.hold({ place: 'cheek', nod: false }, { rounds: 1 });
  human.setPose(held.pose);
  assert.ok(ahead().angleTo(turned) < .01, 'a touch forgets the pose it is made in');
  // What one hand knows of its own skin is wrong for the other.
  assert.equal(JSON.stringify(TOUCH_GRIPS), grips, 'a touch writes to the ways to touch that all figures share');
  // The touch gave the skin buffers of its own. The breath has to leave those too.
  const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), points = () => Float32Array.from(skin.geometry.attributes.position.array);
  const breath = createTissueMotion([skin]);
  human.setPose({});
  const plain = points();
  human.setPose(held.pose);
  breath.apply({ abdomen: .01, chest: .006, lift: .004 });
  breath.dispose();
  human.setPose({});
  assert.ok(points().every((x, i) => Math.abs(x - plain[i]) < 1e-6), 'the skin stays breathed in');
  // Finer skin has other points. Kept entries named those of the skin they were
  // made on: they threw, or bent the wrong places.
  const finer = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { build: 'soft', level: 'still' }), kept = JSON.parse(JSON.stringify(held.pose));
  t.after(() => finer.dispose());
  createTouch(finer);
  const shown = [human, finer].map(figure => {
    const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), points = () => Float32Array.from(skin.geometry.attributes.position.array);
    figure.setPose({});
    const flat = points();
    figure.setPose(kept);
    const pressed = points(), depth = Array.from({ length: flat.length / 3 }, (_, i) => Math.hypot(pressed[3 * i] - flat[3 * i], pressed[3 * i + 1] - flat[3 * i + 1], pressed[3 * i + 2] - flat[3 * i + 2]));
    return { hand: figure.bones.index_03_r.getWorldPosition(new Vector3()), depth, deepest: Math.max(...depth) };
  }), [live, still] = shown, source = finer.lod[0].find(mesh => mesh.material.name === 'Human_skin').geometry.userData.sourceVertexCount;
  t.diagnostic(`${shown.map(({ depth }) => depth.filter(d => d > 2e-4).length).join(' and ')} points give way, by up to ${shown.map(({ deepest }) => (deepest * 1e3).toFixed(1)).join(' and ')} mm`);
  assert.ok(live.hand.distanceTo(still.hand) < 1e-4, 'the hand goes elsewhere on finer skin');
  assert.ok(live.deepest > 5e-4, 'the cheek does not give way');
  // The flesh of the hands is left out: only a still figure works it out in every pose.
  const hands = ['left', 'right'].map(side => handSkin(human.skeleton, side).ids);
  assert.ok(still.depth.slice(0, source).every((d, i) => hands.some(ids => ids[i] >= 0) || Math.abs(d - live.depth[i]) < 1e-4), 'the skin gives way elsewhere on finer skin');
  assert.ok(still.depth.slice(source).some(d => d > still.deepest / 2), 'the points between stay behind on finer skin');
  assert.ok(seen.get('nose').z > seen.get('cheek').z && seen.get('crown').y > seen.get('forehead').y && seen.get('chin').y < seen.get('lips').y);
});
