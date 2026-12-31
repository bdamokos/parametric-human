// A load changes the whole walk, by published measurements, and what is in a hand
// stays in it, plumb and clear of the legs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createMeetingActor, describeWalker, evaluateLocomotionPose, groundStairs, measureOutline, planFootsteps, planPassing } from 'parametric-human/solvers';
import { createCarriedThing } from 'parametric-human/props/carried';
import { carriedLoad, evaluateCarrying, planCarrying } from 'parametric-human/solvers/carrying';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3()), deg = 180 / Math.PI, targetPos = { x: 0, z: 9 };
const folder = process.env.HUMAN_BASES, wardrobe = ['basic_top', 'trousers', 'shoes'], people = {
  'stand-in': () => assembleHuman(syntheticHuman(), { level: 'crowd' }),
  ...folder && Object.fromEntries(['female', 'male'].map(sex => [sex, async () => assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live', wardrobe })])),
};

// One stride in the middle of a walk, in degrees: how far the left side of the
// pelvis is up, how far trunk and pelvis lean and turn, and where the arms swing.
function stride(human, loads) {
  const { skeleton, bones } = human;
  human.setPose({});
  const plan = planFootsteps({ skeleton, targetPos, variability: 0, ...loads && { carrying: carriedLoad(loads) } }), i = plan.steps.findIndex(({ side, start }) => side === 'left' && start > .35 * plan.duration), [a, b] = [plan.steps[i], plan.steps[i + 2]];
  const rows = Array.from({ length: 48 }, (_, n) => {
    const t = a.start + (b.start - a.start) * n / 48;
    evaluateLocomotionPose(skeleton, plan, t);
    const [hips, shoulders] = ['thigh_', 'upperarm_'].map(name => [at(bones[name + 'l']), at(bones[name + 'r'])]), across = hips[0].clone().sub(hips[1]);
    const up = shoulders[0].clone().add(shoulders[1]).sub(hips[0]).sub(hips[1]), arm = side => { const d = at(bones['lowerarm_' + side]).sub(at(bones['upperarm_' + side])); return Math.atan2(d.z, -d.y) * deg; };
    // The first half of this stride stands on the right leg.
    return { over: n < 24 ? 'right' : 'left', left: Math.atan2(across.y, Math.hypot(across.x, across.z)) * deg, turn: Math.atan2(-across.z, across.x) * deg, aside: Math.atan2(up.x, up.y) * deg, chest: Math.atan2(shoulders[0].y - shoulders[1].y, shoulders[0].x - shoulders[1].x) * deg, ahead: Math.atan2(up.z, up.y) * deg, arms: { left: arm('l'), right: arm('r') } };
  });
  const range = read => { const all = rows.map(read); return Math.max(...all) - Math.min(...all); };
  const mean = read => rows.reduce((sum, row) => sum + read(row), 0) / rows.length;
  const over = side => rows.filter(row => row.over === side);
  return { plan, rows, over, turn: range(row => row.turn) / 2, rocks: range(row => row.chest), ahead: mean(row => row.ahead), swing: side => range(row => row.arms[side]), aside: mean(row => row.aside), stance: 1 - (a.land - a.lift) / (b.start - a.start) };
}

for (const [who, make] of Object.entries(people)) test(`a load at one side holds up the hip next to it and tips the trunk away, ${who}`, async () => {
  const human = await make(), free = stride(human), left = stride(human, { as: 'hand', side: 'left', share: .175 }), right = stride(human, { as: 'hand', side: 'right', share: .175 });
  // Graber et al. 2021, with 15 to 20 % of body mass in one hand. Over the other
  // leg the pelvis dropped 1.2 instead of 3.3 degrees towards the weight and the
  // trunk leaned 3.6 instead of 1.4 away. Over the near leg neither pelvis nor
  // trunk came down further.
  const drop = ({ over }, stance) => Math.max(...over(stance).map(({ left }) => stance === 'right' ? -left : left));
  assert.ok(Math.abs(drop(left, 'right') / drop(free, 'right') - 1.2 / 3.3) < .2, 'the pelvis drops towards the weight by ' + drop(left, 'right'));
  assert.ok(Math.abs(drop(left, 'left') - drop(free, 'left')) < .5, 'the other side of the pelvis moves by ' + (drop(left, 'left') - drop(free, 'left')));
  const lean = ({ over }, stance) => over(stance).reduce((most, { aside }) => Math.min(most, aside), Infinity);
  const more = lean(free, 'right') - lean(left, 'right');
  assert.ok(more > 1.4 && more < 3.2, 'the trunk leans away by ' + more);
  assert.ok(left.swing('left') < .55 * free.swing('left') && left.swing('right') > .85 * free.swing('right'), 'the loaded arm swings');
  // A load on the right is the mirror image.
  assert.ok(Math.abs(left.aside + right.aside - 2 * free.aside) < .15 && Math.abs(left.turn - right.turn) < .15, 'left and right differ');
  human.dispose();
});

for (const [who, make] of Object.entries(people)) test(`the pelvis turns less under a load and both feet stay down longer, ${who}`, async () => {
  const human = await make(), free = stride(human);
  // Share of the free rotation at 15 % of body mass: Hyung et al. 2016, table 2.
  for (const [as, share] of [['backpack', 4.15 / 5.25], ['shoulder', 3.98 / 5.25], ['crossbody', 4.08 / 5.25], ['hand', 4.82 / 5.25]]) {
    const own = stride(human, { as, share: .15 });
    assert.ok(Math.abs(own.turn / free.turn - share) < .06, `${as}: the pelvis turns ${own.turn / free.turn} of its usual way instead of ${share}`);
  }
  // Middleton et al. 2022: the stance grows by about one per cent of the stride for each 20 % of body mass, and the pace hardly falls.
  const heavy = stride(human, { as: 'backpack', share: .4 });
  assert.ok(Math.abs(heavy.stance - free.stance - .02) < .006, 'stance grows by ' + (heavy.stance - free.stance));
  assert.ok(Math.abs(heavy.plan.speed / free.plan.speed - .97) < .015 && heavy.plan.preferred < .98 * free.plan.preferred, 'pace and step');
  // Lim and D'Souza 2020: with 9 to 14 kg shared by both hands the chest rocks
  // from side to side by 3.8 instead of 5.6 degrees.
  const pair = stride(human, ['left', 'right'].map(side => ({ as: 'hand', side, share: .1 }))), rocks = pair.rocks / free.rocks;
  assert.ok(rocks > .55 && rocks < .85 && Math.abs(pair.aside - free.aside) < .05, `the chest rocks by ${rocks} of its usual way`);
  human.dispose();
});

test('a load that only has a weight still moves neither feet nor arms', () => {
  // The table must stay out of plans that do not ask for it.
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), plan = carrying => planFootsteps({ skeleton: human.skeleton, targetPos, ...carrying && { carrying } }), free = plan(), plain = plan([{ share: .2 }, { share: .05, behind: -.2 }]);
  assert.deepEqual(plain.steps.map(({ start, land }) => [start, land]), free.steps.map(({ start, land }) => [start, land]));
  assert.equal(plain.bearing, undefined);
  for (const wrong of [{ as: 'hat', share: .1 }, { as: 'hand', share: 2 }, { as: 'hand', share: .1, side: 'both' }, { as: 'hand', shares: .1 }]) assert.throws(() => carriedLoad(wrong), RangeError);
  assert.throws(() => planCarrying({ skeleton: human.skeleton, targetPos, loads: [{ as: 'box', share: .1 }, { as: 'hand', share: .1 }] }), /both hands/);
  human.dispose();
});

// The deepest that skin or clothes go into the thing, in metres.
function inside(human, { position, quaternion, thing: { size: [length, height, thick], grip } }) {
  const back = quaternion.clone().invert(), p = new Vector3();
  let most = 0;
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0]) {
    if (!mesh.skeleton) continue;
    const { position: points, skinIndex, skinWeight } = mesh.geometry.attributes, arms = mesh.skeleton.bones.map(({ name }) => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name));
    for (let i = 0; i < points.count; i++) {
      if (arms[skinIndex.getX(i)] && skinWeight.getX(i) > .3) continue;
      mesh.getVertexPosition(i, p);
      mesh.localToWorld(p).sub(position).applyQuaternion(back);
      // The edges are round.
      const depth = Math.min(thick / 2 - Math.abs(p.x), length / 2 - .02 - Math.abs(p.z), p.y + grip + height, -grip - .02 - p.y);
      if (depth > most) most = depth;
    }
  }
  return most;
}

for (const [who, make] of Object.entries(people)) test(`a case and a tote hang plumb from closed hands, clear of legs and floor, ${who}`, async () => {
  const human = await make(), { skeleton, bones } = human;
  human.setPose({});
  const plan = planCarrying({ skeleton, targetPos: { x: 0, z: 4 }, loads: [{ as: 'hand', side: 'left', share: .15 }, { as: 'hand', side: 'right', share: .05, item: 'tote' }] });
  const local = {};
  for (let i = 0; i <= 40; i++) {
    const t = plan.duration * i / 40, { things, feet } = evaluateCarrying(skeleton, plan, t), floor = Math.min(...['left', 'right'].map(side => feet[side].ankle.y - plan.rig[side].height));
    for (const own of things) {
      const { side, position, quaternion, thing: { size, grip } } = own, hand = bones['hand_' + side[0]], up = new Vector3(0, 1, 0).applyQuaternion(quaternion);
      assert.ok(up.y > Math.cos(12 / deg), 'the ' + side + ' one tips over at ' + t);
      assert.ok(position.y - grip - size[1] > floor + .05, 'the ' + side + ' one drags at ' + t);
      const deep = inside(human, own);
      assert.ok(deep < .012, `the ${side} one goes ${deep} m into the leg at ${t}`);
      // The handle does not slip in the hand.
      const held = hand.worldToLocal(position.clone());
      local[side] ??= held.clone();
      assert.ok(held.distanceTo(local[side]) < 1e-6, 'the handle slips at ' + t);
      const flex = at(bones['lowerarm_' + side[0]]).sub(at(bones['upperarm_' + side[0]])).angleTo(at(hand).sub(at(bones['lowerarm_' + side[0]]))) * deg;
      if (side === 'left') assert.ok(flex < 9, 'the elbow under the case bends by ' + flex);
    }
  }
  human.dispose();
});

for (const [who, make] of Object.entries(people)) test(`the arm bends to keep a tote off the stairs and a tall case off the floor, ${who}`, async () => {
  const human = await make(), { skeleton, bones } = human, tall = { size: [.3, .66, .14], grip: .04, radius: .011 };
  for (const [name, rise, item] of [['up', .17, 'tote'], ['down', -.17, 'tote'], ['level', 0, tall]]) {
    const ground = rise ? groundStairs({ rise, run: .29, count: 4, start: .9 }) : undefined, plan = () => { human.setPose({}); return planCarrying({ skeleton, targetPos: { x: 0, z: 3.4 }, ...ground && { ground }, loads: { as: 'hand', side: 'right', share: .05, item } }); };
    const walk = plan(), hz = 60, handles = [];
    let held = null;
    for (let i = 0; i <= walk.duration * hz; i++) {
      const { things: [{ position, quaternion, thing: { size: [length, height, thick], grip } }] } = evaluateCarrying(skeleton, walk, i / hz);
      for (const x of [-.5, .5]) for (let j = 0; j <= 10; j++) {
        const p = new Vector3(x * thick, -grip - height, (j / 10 - .5) * length).applyQuaternion(quaternion).add(position), gap = p.y - (ground?.(p.x, p.z) ?? 0);
        assert.ok(gap > .03, `${name}: ${gap} m over the ground at ${i / hz}`);
      }
      const own = bones.hand_r.worldToLocal(position.clone());
      held ??= own;
      assert.ok(own.distanceTo(held) < 1e-6, name + ': the handle slips at ' + i / hz);
      handles.push(position.clone());
    }
    for (let i = 1; i < handles.length - 1; i++) {
      const rate = handles[i + 1].clone().add(handles[i - 1]).addScaledVector(handles[i], -2).length() * hz * hz;
      assert.ok(rate < 25, `${name}: the hand jumps by ${rate} m/s² at ${i / hz}`);
    }
    // Any second can come first.
    const again = plan(), n = Math.round(handles.length * .6);
    assert.ok(evaluateCarrying(skeleton, again, n / hz).things[0].position.distanceTo(handles[n]) < 1e-9, name + ': another order gives another pose');
  }
  human.setPose({});
  assert.throws(() => planCarrying({ skeleton, targetPos, loads: { as: 'hand', share: .1, item: { ...tall, size: [.3, 1.1, .14] } } }), /too tall/);
  human.dispose();
});

for (const [who, make] of Object.entries(people)) test(`the feet stay where the plan puts them under heavy loads, ${who}`, async () => {
  // Hips that go too far over one leg would pull the other foot along the floor.
  const human = await make(), { skeleton, bones } = human;
  for (const loads of [[{ as: 'hand', side: 'left', share: .35 }], [{ as: 'backpack', share: .4 }, { as: 'shoulder', side: 'right', share: .15 }]]) {
    human.setPose({});
    const plan = planCarrying({ skeleton, targetPos: { x: -1, z: 4 }, loads });
    for (let i = 0; i <= 150; i++) {
      const { feet, time } = evaluateCarrying(skeleton, plan, plan.duration * i / 150);
      for (const side of ['left', 'right']) {
        const off = at(bones['foot_' + side[0]]).distanceTo(feet[side].ankle);
        assert.ok(off < 1e-3, `the ${side} foot is ${off} m from its place at ${time}`);
      }
    }
  }
  human.dispose();
});

test('a hand opens again in the walk after a case', () => {
  // The fist stayed closed for as long as the figure walked on without the case.
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { skeleton } = human;
  human.setPose({});
  const walk = planFootsteps({ skeleton, targetPos }), plan = planCarrying({ skeleton, targetPos, loads: { as: 'hand', side: 'left', share: .1 } });
  const fingers = skeleton.bones.filter(({ name }) => /^(thumb|index|middle|ring|pinky)_.*_l$/.test(name)), read = () => fingers.map(bone => bone.quaternion.clone());
  const apart = (a, b) => Math.max(...a.map((q, i) => q.angleTo(b[i]))) * deg;
  evaluateLocomotionPose(skeleton, walk, 2);
  const free = read();
  for (const t of [1, 2]) evaluateCarrying(skeleton, plan, t);
  assert.ok(apart(read(), free) > 20, 'the hand does not close round the handle');
  evaluateLocomotionPose(skeleton, walk, 2);
  assert.ok(apart(read(), free) < .01, `a finger stays bent by ${apart(read(), free)} degrees`);
  human.dispose();
});

test('a thing of your own is not drawn, and the error says what to do', () => {
  assert.throws(() => createCarriedThing({ size: [.4, .3, .1], grip: .05, radius: .01 }), /suitcase and tote.*mesh/);
});

test('a hand that holds a strap needs one', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), plan = loads => () => planCarrying({ skeleton: human.skeleton, targetPos, loads });
  assert.throws(plan({ as: 'backpack', share: .1, holds: 'both' }), /No strap/);
  assert.throws(plan([{ as: 'backpack', share: .1, holds: 'left' }, { as: 'hand', share: .1, side: 'left' }]), /One hand/);
  human.dispose();
});

if (folder) for (const [sex, accessory, load] of [['female', 'backpack', { as: 'backpack', share: .15, holds: 'both' }], ['male', 'crossbody_bag', { as: 'crossbody', side: 'left', share: .06, holds: 'right' }]]) test(`fists close round the straps of a ${accessory}, thumbs up, ${sex}`, async () => {
  const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live', wardrobe, accessories: [accessory] }), { skeleton, bones } = human, p = new Vector3();
  human.setPose({});
  const plan = planCarrying({ skeleton, targetPos: { x: 0, z: 4 }, loads: load }), first = {};
  assert.equal(plan.straps.length, load.holds === 'both' ? 2 : 1);
  const webbing = [];
  human.root.traverse(mesh => /^Accessory_.*_strap_/.test(mesh.name) && webbing.push(mesh));
  for (let i = 0; i <= 12; i++) {
    const { straps } = evaluateCarrying(skeleton, plan, plan.duration * i / 12);
    human.root.updateMatrixWorld(true);
    for (const { side, point, positionError, orientationError } of straps) {
      const s = side[0], hand = bones['hand_' + s], up = at(bones['index_01_' + s]).sub(at(bones['pinky_01_' + s])).normalize();
      assert.ok(positionError < .003 && orientationError < .05, `the ${side} hand stops short: ${positionError} m, ${orientationError} rad`);
      assert.ok(up.y > .7, `the ${side} fist is turned over: ${up.toArray()}`);
      // Knuckles before the webbing and fingertips at it.
      let near = Infinity;
      for (const mesh of webbing) for (let j = 0; j < mesh.geometry.attributes.position.count; j++) near = Math.min(near, mesh.localToWorld(mesh.getVertexPosition(j, p)).distanceTo(point));
      assert.ok(near < .025, `the ${side} fist is ${near} m from the strap`);
      const held = bones.spine_03.worldToLocal(at(hand));
      first[side] ??= held;
      assert.ok(held.distanceTo(first[side]) < .01, `the ${side} hand slides along the strap by ${held.distanceTo(first[side])}`);
    }
  }
  human.dispose();
});

if (folder) for (const sex of ['female', 'male']) for (const [accessory, load] of [['messenger_bag', { as: 'shoulder', side: 'left', share: .08 }], ['crossbody_bag', { as: 'crossbody', side: 'left', share: .06 }], ['document_bag', { as: 'crossbody', side: 'left', share: .08 }]]) test(`the arm swings clear of a ${accessory}, which hangs still, ${sex}`, async () => {
  // An arm with its usual swing goes through the one and knocks the other from hip to belly at every step.
  const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live', wardrobe, accessories: [accessory] }), { skeleton, bones } = human, p = new Vector3();
  human.setPose({});
  const plan = planCarrying({ skeleton, targetPos: { x: 0, z: 4 }, loads: load }), bag = human.lod[0].filter(({ name }) => name.startsWith('Accessory_' + accessory) && !name.includes('strap')), places = [];
  for (let i = 0; i < 16; i++) {
    evaluateCarrying(skeleton, plan, plan.duration * (.35 + .3 * i / 16));
    human.root.updateMatrixWorld(true);
    const arm = ['lowerarm_l', 'hand_l', 'middle_01_l'].map(name => at(bones[name])), line = [0, 1].flatMap(j => [0, .25, .5, .75, 1].map(u => arm[j].clone().lerp(arm[j + 1], u))), middle = new Vector3();
    let near = Infinity, count = 0;
    for (const mesh of bag) for (let j = 0; j < mesh.geometry.attributes.position.count; j++, count++) {
      middle.add(mesh.localToWorld(mesh.getVertexPosition(j, p)));
      for (const point of line) near = Math.min(near, point.distanceTo(p));
    }
    assert.ok(near > .025, `the bones of the arm are ${near} m from the bag`);
    places.push(middle.divideScalar(count).x - at(bones.pelvis).x);
  }
  const moves = Math.max(...places) - Math.min(...places);
  assert.ok(moves < .045, `the bag moves by ${moves} m from side to side`);
  // The bag makes way for the arms in the walk. An arm that gave way to where it hangs at rest swung less than half as far.
  const usual = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, carrying: carriedLoad(load, { always: true }) }).bearing.left.swing, { swing } = plan.walk.bearing.left;
  assert.ok(swing > .8 * usual, `the arm keeps ${(100 * swing / usual).toFixed()} % of its swing`);
  human.dispose();
});

test('a box stays level before the chest, in both palms', async () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { skeleton, bones } = human;
  const plan = planCarrying({ skeleton, targetPos: { x: 0, z: 4 }, loads: { as: 'box', share: .15 } });
  for (let i = 0; i <= 30; i++) {
    const { box } = evaluateCarrying(skeleton, plan, plan.duration * i / 30), back = box.quaternion.clone().invert();
    for (const [side, k] of [['left', 1], ['right', -1]]) {
      const hand = at(bones['hand_' + side[0]]).sub(box.position).applyQuaternion(back);
      assert.ok(k * hand.x > .5 * box.size.x - .005 && k * hand.x < .5 * box.size.x + .06 && Math.abs(hand.y) < .5 * box.size.y, side + ' hand leaves the box: ' + hand.toArray());
    }
    assert.ok(new Vector3(0, 1, 0).applyQuaternion(box.quaternion).y > .9999, 'the box tips');
  }
  human.dispose();
});

test('somebody who meets others walks under the bags they wear', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { bones } = human, outline = measureOutline(human);
  const pass = loads => {
    const people = ['start', 'end'].map((from, i) => ({ ...describeWalker(human, outline, { seed: 4 + i, ...!i && loads && { loads } }), from }));
    const { people: tracks } = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 12 }], width: 3 }), [track] = tracks, draw = createMeetingActor(human, track, { people: tracks }), { start, plan } = track.walks.findLast(({ start }) => start > -Infinity);
    const lean = Array.from({ length: 40 }, (_, i) => {
      draw(start + plan.duration * (.4 + .2 * i / 40));
      const up = at(bones.neck_01).sub(at(bones.pelvis));
      return Math.atan2(up.z, up.y) * deg;
    }).reduce((sum, v) => sum + v / 40, 0);
    return { lean, step: tracks.map(({ walks }) => Math.max(...walks.map(({ plan }) => plan.preferred ?? 0))) };
  };
  const free = pass(), laden = pass({ as: 'backpack', share: .3 });
  assert.ok(laden.lean - free.lean > 6, `the trunk leans ${laden.lean - free.lean} degrees more under a heavy pack`);
  assert.ok(laden.step[0] < .99 * free.step[0] && laden.step[1] === free.step[1], 'steps under the pack, and of the other one: ' + [laden.step, free.step]);
  assert.throws(() => describeWalker(human, outline, { loads: { as: 'hand', share: .1 } }), /worn/);
  human.dispose();
});
