// Hands that hold on in a stretch, looked at from outside the solver: the skin of the
// hand against the skin and cloth of the limb, or against a wall.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createStretch } from 'parametric-human/solvers/athletic';
import { posing, smooth } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' }, degree = Math.PI / 180, other = { left: 'right', right: 'left' };
const adult = async (t, family, wardrobe = ['basic_top', 'joggers', 'runner']) => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe });
  t.after(() => human.dispose());
  return human;
};
const HAND = /^(hand|thumb|index|middle|ring|pinky)_/;
// The points of the meshes that `wanted` takes by the bone that moves them most.
function skinOf(human, names, wanted) {
  const list = [];
  human.root.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !names.test(mesh.material.name) || !mesh.visible) return;
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes, ids = [];
    for (let i = 0; i < position.count; i++) {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      if (wanted(mesh.skeleton.bones[skinIndex.getComponent(i, most)].name)) ids.push(i);
    }
    list.push({ mesh, ids });
  });
  return () => { human.root.updateMatrixWorld(true); return list.flatMap(({ mesh, ids }) => ids.map(i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld))); };
}
const nearest = (points, p) => Math.sqrt(points.reduce((least, q) => Math.min(least, q.distanceToSquared(p)), Infinity));
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

// What each hand holds: the hand of the stretched side or the other one, and the limb
// of the stretched side or the other one.
const HOLDS = { quad: [['own', 'own', /^(foot|calf|ball)/]], hamstring: [['own', 'own', /^(ball|foot)/], ['other', 'other', /^(thigh|calf)/]], calf: [['own', 'other', /^(thigh|calf)/], ['other', 'other', /^(thigh|calf)/]] };

// Fails when a hand floats beside what it should hold, or slides along it while the body sways.
for (const [family, side] of [['female', 'right'], ['male', 'left']]) for (const [kind, holds] of Object.entries(HOLDS))
  test(`in a ${kind} stretch the hands of a ${family} lie on the ${side === 'left' ? 'left' : 'right'} side they hold and stay there`, needs, async t => {
    const human = await adult(t, family), stretch = createStretch(human, { kind, side, hold: 3 }), of = who => (who === 'own' ? side : other[side])[0];
    for (const [hand, limb, bones] of holds) {
      const h = of(hand), l = of(limb), surface = skinOf(human, /^(Garment_|Human_skin)/, name => bones.test(name) && name.endsWith('_' + l)), seen = [];
      for (const part of [.04, .35, .7, .97]) {
        stretch.sample(stretch.deepest + part * 3);
        const points = surface();
        // Bones lie about a centimetre under the skin of a finger, a little more in the palm.
        const gaps = ['index_03_', 'middle_03_', 'ring_03_', 'pinky_03_'].map(name => nearest(points, at(human, name + h)));
        assert.ok(gaps.filter(gap => gap < .021).length >= 3, `fingers ${gaps.map(gap => (1000 * gap).toFixed(0))} mm off the limb`);
        assert.ok(nearest(points, at(human, 'middle_01_' + h)) < .04, 'the palm is off the limb');
        // The hand seen from the bone it holds on to.
        const bone = human.bones[(kind === 'quad' ? 'calf_' : kind === 'hamstring' && hand === 'own' ? 'ball_' : 'thigh_') + l];
        seen.push(['hand_', 'middle_02_'].map(name => bone.worldToLocal(at(human, name + h))));
      }
      for (const now of seen) now.forEach((p, i) => assert.ok(p.distanceTo(seen[0][i]) < .006, `the ${h} hand slips by ${(1000 * p.distanceTo(seen[0][i])).toFixed(1)} mm`));
    }
  });

// Fails when the heel comes up, which takes the stretch away, or the knees swap roles.
test('a calf is stretched with the heel down and the knee straight, over a bent front knee', needs, async t => {
  for (const [family, side, wall] of [['male', 'right', false], ['female', 'left', true]]) {
    const human = await adult(t, family), stretch = createStretch(human, { kind: 'calf', side, wall, hold: 1 }), { feet } = stretch.sample(stretch.deepest + .5), back = feet[side], front = feet[other[side]];
    assert.ok(Math.abs(back.pitch) < .5 * degree && back.kneeFlex < 12 * degree && front.kneeFlex > 45 * degree, `${back.pitch / degree}°, ${back.kneeFlex / degree}°, ${front.kneeFlex / degree}°`);
    // The shin leans over the foot, by which the calf gets longer.
    const shin = at(human, 'calf_' + side[0]).sub(at(human, 'foot_' + side[0]));
    assert.ok(Math.atan2(shin.z, shin.y) > 22 * degree, 'the shin stands upright');
  }
});

// Fails when fingers go through the wall on their way or the palms stop short of it.
test('hands come up to a wall from the front and lie flat on it', needs, async t => {
  const human = await adult(t, 'male'), stretch = createStretch(human, { kind: 'calf', wall: true, hold: 1 }), hands = skinOf(human, /^Human_skin/, name => HAND.test(name));
  for (let t = .5; t < stretch.duration; t += .15) {
    stretch.sample(t);
    const far = Math.max(...hands().map(p => p.z)) - stretch.wall;
    assert.ok(far < .005, `${(1000 * far).toFixed(1)} mm in the wall at ${t.toFixed(2)} s`);
  }
  stretch.sample(stretch.deepest + .5);
  const near = hands().filter(p => stretch.wall - p.z < .006);
  for (const k of [1, -1]) assert.ok(near.filter(p => p.x * k > 0).length > 40, 'a hand hardly touches the wall');
  assert.throws(() => createStretch(human, { kind: 'quad', wall: true }), /wall/);
});

// Fails when a long arm has no place to fold, when straight arms do not reach the
// thigh, or when a hand stays open on a shoe that is narrower than it is. A thumb may lie loose.
for (const [name, family, recipe, list] of [
  ['tall lean woman', 'female', { build: 'lean', stature: 'tall', wardrobe: ['athletic_jersey', 'track_shorts', 'runner'] }, [['calf', 'right'], ['hamstring', 'left']]],
  ['tall lean man', 'male', { build: 'lean', stature: 'tall', wardrobe: ['athletic_jersey', 'track_shorts', 'runner'] }, [['hamstring', 'left'], ['hamstring', 'right']]],
  ['short man', 'male', { stature: 'short', wardrobe: ['track_top', 'joggers', 'court_sneaker'] }, [['hamstring', 'right']]],
  ['man in a puffer jacket', 'male', { build: 'athletic', wardrobe: ['puffer_jacket', 'jeans', 'chelsea_boot'] }, [['calf', 'right'], ['calf', 'left']]],
  ['old man', 'male', { age: 72, wardrobe: ['cardigan', 'chinos', 'penny_loafer'] }, [['hamstring', 'right'], ['quad', 'left']]],
  ['old woman', 'female', { age: 72, wardrobe: ['long_sleeve', 'chinos', 'penny_loafer'] }, [['calf', 'right']]]])
  test(`the hands of a ${name} reach and close`, needs, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), recipe); t.after(() => human.dispose());
    for (const [kind, side] of list) {
      const stretch = createStretch(human, { kind, side });
      for (const [hand, { contacts, deep }] of Object.entries(stretch.holds)) assert.ok(deep < .003 && contacts.every(c => c.gap < .009 || c.patch === 'thumb.pad'), `${kind}: the ${hand} hand is ${(1000 * deep).toFixed(1)} mm in and ${contacts.map(c => (1000 * c.gap).toFixed(0))} mm off`);
      for (const [hand, arm] of Object.entries(stretch.sample(stretch.deepest + 1).arms)) if (stretch.holds[hand]) assert.ok(arm.positionError < .003 && arm.orientationError < .1, `${kind}: the ${hand} arm stops ${(1000 * arm.positionError).toFixed(0)} mm and ${(57.3 * arm.orientationError).toFixed(0)}° away`);
    }
  });

// Fails when two hands on one thigh go through each other.
test('two hands on one thigh leave each other room', needs, async t => {
  const human = await adult(t, 'female'), stretch = createStretch(human, { kind: 'calf', hold: 1 }), names = ['hand_', 'index_02_', 'index_03_', 'middle_01_', 'middle_03_', 'pinky_01_', 'pinky_03_', 'thumb_02_', 'thumb_03_'];
  for (let t = .4; t < stretch.duration; t += .1) {
    stretch.sample(t); human.root.updateMatrixWorld(true);
    const [l, r] = ['l', 'r'].map(s => names.map(name => at(human, name + s)));
    assert.ok(Math.min(...l.map(p => nearest(r, p))) > .016, 'the hands meet at ' + t.toFixed(1) + ' s');
  }
});

for (const [name, options] of [['a calf stretch', { kind: 'calf' }], ['a calf stretch at a wall', { kind: 'calf', wall: true, side: 'left' }], ['a hamstring stretch to the left', { kind: 'hamstring', side: 'left' }]])
  test(name + ' is continuous and the same each time', needs, async t => {
    const human = await adult(t, 'female', ['basic_top', 'trousers', 'shoes']), act = createStretch(human, { hold: .6, ...options });
    smooth(name, posing(human)(act.sample), { to: act.duration, step: 1 / 30, fastest: 8, jump: 4e-3 });
  });
