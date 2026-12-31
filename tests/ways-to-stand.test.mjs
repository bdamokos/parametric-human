// Ordinary ways to stand: feet that stay where they are put, and hands that
// stay on what they hold while the weight moves.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChannelMixer, createIdleLife, measureLegs, planArmMotion, planRecovery, planStanding, sampleRecovery } from 'parametric-human/solvers';
import { createBodyEnvelope } from '../src/shared/body-envelope.mjs';
import { planHandUse } from '../src/solvers/standing-hands.mjs';
import { leadingHand } from '../src/solvers/ways-to-stand.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3()), turned = (human, name) => human.bones[name].getWorldQuaternion(new Quaternion());
const show = (human, pose) => (human.setPose(pose), human.root.updateMatrixWorld(true));
const human = assembleHuman(syntheticHuman());

test('everybody stands in a way of their own and keeps it', () => {
  const plans = Array.from({ length: 300 }, (_, seed) => planStanding(human, { seed, uses: 0 }));
  assert.deepEqual(planStanding(human, { seed: 7, uses: 0 }), plans[7]);
  assert.equal(new Set(plans.map(p => JSON.stringify(p.feet))).size, 300);
  // 262 people who were asked to stand for a measurement: 17 cm between the heels
  // and 14 degrees between the feet. People who wait stand a little less evenly.
  const size = (plans[0].legs.thigh + plans[0].legs.shank) / .86, gap = plans[0].legs.hips.l[0] - plans[0].legs.hips.r[0], mean = f => plans.reduce((sum, p) => sum + f(p), 0) / 300;
  const width = mean(({ feet: { left, right } }) => gap + left.x - right.x) / size, open = mean(({ feet: { left, right } }) => left.turn - right.turn);
  assert.ok(width > .17 && width < .2 && open > 14 && open < 26, `${width} m and ${open} degrees`);
  const carried = plans.filter(p => p.habit > 0).length;
  assert.ok(carried > 110 && carried < 190, carried + ' of 300 favour the left leg');
});

// Nearly everybody with the right arm on top, or a hand that is not the one drawn on top.
test('the left arm is on top as often as people fold and clasp them', () => {
  for (const [use, low, high] of [['crossed', .45, .65], ['clasp', .4, .6], ['hip', .2, .4]]) for (const k of [0, 1]) {
    const share = Array.from({ length: 600 }, (_, seed) => leadingHand(seed, use, k)).filter(side => side === 'left').length / 600;
    assert.ok(share > low && share < high, `${use}: left in ${(100 * share).toFixed(0)} %`);
  }
  for (const side of ['left', 'right']) {
    const seed = Array.from({ length: 50 }, (_, i) => i).find(i => leadingHand(i, 'crossed') === side), { ways: [, way], ...standing } = planStanding(human, { seed, uses: ['crossed'] });
    show(human, createIdleLife({ seed, standing: { ...standing, first: 1, ways: [way, way] }, restlessness: 0 }).sample(0, { pose: {} }).pose);
    const [l, r] = ['l', 'r'].map(s => at(human, 'lowerarm_' + s).lerp(at(human, 'hand_' + s), .7).z);
    assert.ok((side === 'left' ? l - r : r - l) > .02, `the ${side} forearm lies ${(100 * Math.abs(l - r)).toFixed(1)} cm under the other one`);
  }
});

test('soles stay flat and still where they were put, whichever leg carries', () => {
  show(human, { surfaceY: 0 });
  const rest = ['foot_l', 'foot_r'].map(name => ({ p: at(human, name), q: turned(human, name) }));
  for (const seed of [1, 2, 3]) {
    const standing = planStanding(human, { seed, uses: 0 }), idle = createIdleLife({ seed, standing });
    const loads = [];
    for (let t = 0; t < 60; t += .9) {
      const { pose, shift } = idle.sample(t, { pose: { root: { x: .2 } } });
      show(human, pose);
      loads.push(shift);
      ['left', 'right'].forEach((side, i) => {
        const { x, z, turn } = standing.feet[side], name = 'foot_' + side[0];
        const p = rest[i].p.clone().add(new Vector3(x + .2, 0, z)), q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn * Math.PI / 180).multiply(rest[i].q);
        const off = at(human, name).setY(0).distanceTo(p.setY(0)), tilt = turned(human, name).angleTo(q) * 180 / Math.PI;
        assert.ok(off < 2e-4 && tilt < .05, `${name} of ${seed} is ${1000 * off} mm and ${tilt} degrees off at ${t} s`);
      });
    }
    assert.ok(Math.max(...loads) - Math.min(...loads) > .02, 'the hips never moved');
  }
});

// A hip that drops too far looks thrown out to the side. In ordinary standing it
// drops by 4 to 6 degrees, and by up to 8 when somebody sinks right into it.
test('the hip over the free leg drops, but is never thrown out', () => {
  const drop = pose => {
    show(human, pose);
    const l = at(human, 'thigh_l'), r = at(human, 'thigh_r');
    return Math.asin((l.y - r.y) / l.distanceTo(r)) * 180 / Math.PI;
  };
  const usual = [];
  for (let seed = 0; seed < 40; seed++) {
    const standing = planStanding(human, { seed, uses: 0 }), idle = createIdleLife({ seed, standing });
    for (let t = 5; t < 60; t += 9) usual.push(Math.abs(drop(idle.sample(t, { pose: {} }).pose)));
  }
  usual.sort((a, b) => a - b);
  const middle = usual[Math.floor(.5 * usual.length)];
  assert.ok(usual.at(-1) < 8.05 && usual.at(-1) > 7 && middle > 4 && middle < 6.5, `${middle.toFixed(1)}, at most ${usual.at(-1).toFixed(1)} degrees`);
  // Somebody who leans to a neighbour on top, with an arm out or both folded.
  for (const side of [1, -1]) for (const [name, uses, pose] of [['an arm out', 0, { joints: { ['shoulder_' + (side > 0 ? 'l' : 'r')]: { abduct: 90 } } }], ['folded arms', ['crossed'], {}]]) {
    const idle = createIdleLife({ seed: 4, standing: planStanding(human, { seed: 4, uses }), restlessness: 0, habit: side, lean: () => ({ load: side }) });
    const by = drop(idle.sample(8, { pose }).pose) * side;
    assert.ok(by > 6 && by < 8.05, `with ${name} the hip drops by ${by.toFixed(1)} degrees`);
  }
});

test('each sole lies on its own ground, on a ramp, across a slope and on a kerb', async () => {
  // The sole of a shoe is flat. The bare foot of the stand-in is a little round.
  const shod = process.env.HUMAN_BASES, human = shod ? assembleHuman(await loadHuman(join(shod, 'female_base.glb')), { level: 'crowd', wardrobe: ['jeans', 'derby'] }) : assembleHuman(syntheticHuman());
  const slope = (pitch, roll) => (x, z) => Math.tan(pitch / 57.29578) * z + Math.tan(roll / 57.29578) * x, kerb = (x, z) => z > .3 ? .15 : 0;
  // The feet of the stand-in are not flat below, so on a slope they rest askew.
  const rests = ground => {
    const mark = { surfaceY: 0 }, standing = planStanding(human, { seed: 4, uses: 0, ground, mark });
    show(human, createIdleLife({ seed: 4, standing }).sample(0, { pose: mark }).pose);
    return { flat: { l: turned(human, 'foot_l').invert(), r: turned(human, 'foot_r').invert() }, ankle: at(human, 'foot_l').y };
  };
  const level = rests(() => 0), tilted = rests(slope(.001, 0));
  for (const [ground, normal, options] of [
    [slope(9, 0), [0, 1, -Math.tan(9 / 57.29578)]], [slope(-6, 7), [-Math.tan(7 / 57.29578), 1, Math.tan(6 / 57.29578)]],
    [kerb, [0, 1, 0], { leftFoot: { position: { x: .4, z: .45 }, yaw: 0 } }],
  ]) {
    const mark = { root: { x: .3, z: 0, yaw: options ? 0 : .5 }, surfaceY: ground(.3, 0) }, standing = planStanding(human, { seed: 4, uses: 0, ground, mark, ...options }), idle = createIdleLife({ seed: 4, standing });
    const first = {}, { flat, ankle } = options ? level : tilted;
    for (let t = 0; t < 40; t += 4) {
      show(human, idle.sample(t, { pose: mark }).pose);
      for (const side of ['l', 'r']) {
        const p = at(human, 'foot_' + side), lean = new Vector3(0, 1, 0).applyQuaternion(turned(human, 'foot_' + side).multiply(flat[side]));
        const n = new Vector3(...normal).normalize(), over = (p.y - ground(p.x, p.z)) * n.y;
        assert.ok(lean.angleTo(n) < (shod ? .02 : .08), `foot_${side} leans ${lean.angleTo(n) * 57.3} degrees off the ground`);
        assert.ok(Math.abs(over - ankle) < .002, `foot_${side} hovers ${1000 * (over - ankle)} mm`);
        assert.ok(p.setY(0).distanceTo(first[side] ??= p) < 2e-4, `foot_${side} slides`);
      }
    }
    if (options) assert.ok(standing.habit < 0, 'the leg on the kerb carries');
  }
  // Half of a sole over an edge: the foot looks for a place that holds it.
  const { feet } = planStanding(human, { seed: 4, uses: 0, ground: (x, z) => z > .05 ? -.12 : 0, mark: { surfaceY: 0 } });
  assert.ok(Math.abs(feet.left.y - feet.right.y) < .01 && Math.abs(feet.left.z) > .05, JSON.stringify(feet));
});

test('people stand with their weight over the middle of the feet, not over the ankles', async () => {
  const bases = process.env.HUMAN_BASES, figures = bases ? await Promise.all(['female', 'male'].map(async sex => assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { level: 'crowd' }))) : [human];
  // Segment masses and centres as in solveWholeBodyReach.
  const parts = [['pelvis', 'spine_01', .25, .142], ['spine_01', 'spine_03', .56, .138], ['spine_03', 'neck_01', .5, .217], ['head', 'head', 0, .081],
    ...['_l', '_r'].flatMap(s => [['thigh', 'calf', .433, .1], ['calf', 'foot', .433, .0465], ['foot', 'ball', .5, .0145], ['upperarm', 'lowerarm', .436, .028], ['lowerarm', 'hand', .43, .016], ['hand', 'hand', 0, .006]].map(([a, b, ...rest]) => [a + s, b + s, ...rest]))];
  for (const figure of figures) {
    const z = name => at(figure, name).z, ankles = () => (z('foot_l') + z('foot_r')) / 2, legs = measureLegs(figure.skeleton);
    const straight = (show(figure, { surfaceY: 0 }), z('neck_01') - (z('thigh_l') + z('thigh_r')) / 2);
    for (const planned of [false, true]) {
      let weight = 0, trunk = 0;
      for (let seed = 0; seed < 24; seed++) {
        show(figure, createIdleLife({ seed, ...planned ? { standing: planStanding(figure, { seed, uses: 0 }) } : { legs } }).sample(3 + seed, { pose: { surfaceY: 0 } }).pose);
        weight += parts.reduce((sum, [a, b, share, mass]) => sum + mass * (z(a) + share * (z(b) - z(a))), -ankles()) / 24;
        trunk += (z('neck_01') - (z('thigh_l') + z('thigh_r')) / 2 - straight) / 24;
      }
      assert.ok(weight > .03 && weight < .065, `the centre of mass is ${100 * weight} cm ahead of the ankles`);
      assert.ok(Math.abs(trunk) < .02, `the trunk leans by ${100 * trunk} cm`);
    }
    if (figure !== human) figure.dispose();
  }
});

test('hands have something to do until somebody needs an arm', () => {
  const standing = planStanding(human, { seed: 3, uses: ['hip'] }), mixer = createChannelMixer({ layers: { wave: {} } }), idle = createIdleLife({ seed: 3, standing, way: 1 });
  const [side] = standing.ways[1].sides, s = side[0], o = s === 'l' ? 'r' : 'l';
  mixer.claim('wave', { channels: ['arm_' + o], at: 2, until: 4 });
  const frame = t => idle.sample(t, { mixer, layers: { wave: () => ({ joints: { ['shoulder_' + o]: { abduct: 70 }, ['elbow_' + o]: { flex: 90 } } }) } }).pose;
  assert.ok(frame(0).joints['elbow_' + s].flex > 40 && (frame(0).armShare?.[side] ?? 1) === 1);
  assert.ok(Math.abs(frame(3.2).joints['shoulder_' + o].abduct - 70) < 1 && !((frame(3.2).armShare?.[side] ?? 0) > .01), 'the hand stays on the hip while the other arm waves');
  assert.deepEqual(Object.keys(idle.sample(0, { pose: { joints: { elbow_l: { flex: 30 } } } }).pose.joints).filter(name => /shoulder/.test(name)), []);
  assert.throws(() => planStanding(human, { uses: ['juggling'] }), /Expected .*crossed/);
});

// A reach that starts behind the back goes round it, and the hands that nobody
// asked for whip or twitch as a claim begins and ends.
test('hands come from behind the back before one of them reaches, and nothing jumps', () => {
  const standing = planStanding(human, { seed: 3, uses: ['behind'] }), idle = createIdleLife({ seed: 3, standing, way: 1 }), names = ['hand_l', 'hand_r'];
  const layers = { task: { hands: { hand_l: { position: [.06, 1.25, .3], palmNormal: [0, 0, -1], fingerDir: [-1, .15, 0] } } } };
  for (const live of [false, true]) {
    const mixer = createChannelMixer({ layers: { task: {} }, live });
    let before = null, most = 0, late = 0;
    for (let i = 0; i < 540; i++) {
      const t = 9 + i / 60;
      if (i === (live ? 60 : 0)) mixer.claim('task', { channels: ['hand_l'], at: 10, until: 13 });
      const { pose } = idle.sample(t, { pose: { surfaceY: 0 }, mixer, layers }), weight = pose.hands?.hand_l?.weight ?? 0;
      show(human, pose);
      const now = names.map(name => at(human, name));
      if (weight > .05) assert.ok(now[0].z > at(human, 'pelvis').z - .1 * now[0].distanceTo(at(human, 'upperarm_l')), `the left hand is behind the back at ${t} s when it reaches with ${weight}`);
      if (before) most = Math.max(most, ...now.map((p, k) => 60 * p.distanceTo(before[k])));
      before = now;
      if (weight > .99) late ||= t;
    }
    assert.ok(most < 3, `a hand goes at ${most} m/s`);
    assert.ok(late && late < (live ? 12 : 10.75), `the hand is there at ${late} s`);
  }
});

test('a wrist target in the pose takes its arm as far as its weight says', () => {
  const standing = planStanding(human, { seed: 3, uses: ['clasp'] }), idle = createIdleLife({ seed: 3, standing, way: 1 }), places = [0, .001].map(weight => {
    show(human, idle.sample(5, { pose: { surfaceY: 0, hands: { hand_l: { position: [.1, 1.4, .3], weight } } } }).pose);
    return ['hand_l', 'hand_r'].map(name => at(human, name));
  });
  show(human, idle.sample(5, { pose: { surfaceY: 0 } }).pose);
  for (const place of places) ['hand_l', 'hand_r'].forEach((name, k) => assert.ok(place[k].distanceTo(at(human, name)) < .002, name));
});

test('who waits looks from place to place and rests on each, and a portrait keeps its look', () => {
  const standing = planStanding(human, { seed: 3, uses: 0 }), look = options => {
    const idle = createIdleLife({ seed: 3, ...options }), eyes = Array.from({ length: 3000 }, (_, i) => idle.sample(i / 50, { pose: { surfaceY: 0 } }).pose.eyes);
    const steps = eyes.slice(1).map((e, i) => Math.hypot(e.yaw - eyes[i].yaw, e.pitch - eyes[i].pitch));
    return { round: Math.max(...eyes.map(e => e.yaw)) - Math.min(...eyes.map(e => e.yaw)), rests: steps.filter(d => d < .06).length / steps.length };
  };
  const waits = look({ standing }), sits = look({});
  assert.ok(waits.round > 8 && waits.round < 30 && waits.rests > .8, JSON.stringify(waits));
  assert.ok(sits.round < 8, JSON.stringify(sits));
});

test('elbows stay beside the trunk while clasped hands go with the weight', () => {
  const body = createBodyEnvelope(human.skeleton), out = new Vector3();
  let least = Infinity, where;
  for (const seed of [101, 12]) {
    const standing = planStanding(human, { seed, uses: ['clasp'] }), idle = createIdleLife({ seed, standing, way: 1 });
    for (let t = 0; t < 40; t += 4) {
      show(human, idle.sample(t, { pose: { surfaceY: 0 } }).pose);
      const trunk = body.read([], 1);
      for (const a of ['l', 'r']) for (const u of [0, .25]) {
        const gap = body.distance(trunk, at(human, 'lowerarm_' + a).lerp(at(human, 'hand_' + a), u), out);
        if (gap < least) [least, where] = [gap, `${a} of ${seed} at ${t} s`];
      }
    }
  }
  assert.ok(least > .015, `the middle of an arm is ${1000 * least} mm from the trunk: ${where}`);
});

test('misspelt options and ways that do not exist are refused', () => {
  const standing = planStanding(human, { uses: 0 });
  assert.throws(() => planStanding(human, { sead: 3 }), /sead/);
  assert.throws(() => planStanding(human, { leftFoot: { x: .1, z: .2 } }), /leftFoot/);
  assert.throws(() => planStanding(human, { leftFoot: { position: { x: .1, z: 2 } } }), /out of reach/);
  assert.throws(() => createIdleLife({ standing, way: 5 }), /way/);
});

const bases = process.env.HUMAN_BASES;
if (!bases) test('hands stay on what they hold', { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
else for (const [file, uses, recipe] of [
  ['female', ['wrist', 'strap'], { wardrobe: ['blazer', 'oxford_shirt', 'trousers', 'derby'], accessories: ['messenger_bag'] }],
  ['male', ['crossed', 'pocket'], { build: 'broad', wardrobe: ['hoodie', 'jeans', 'court_sneaker'] }],
]) test(`${file} in ${recipe.wardrobe[0]}: ${uses.join(' and ')} hold while the weight moves, and come and go smoothly`, async t => {
  const human = assembleHuman(await loadHuman(join(bases, file + '_base.glb')), { level: 'crowd', ...recipe });
  t.after(() => human.dispose());
  const standing = planStanding(human, { seed: 5, uses });
  uses.forEach((use, k) => {
    const idle = createIdleLife({ seed: 5, standing, way: k + 1 }), [side, other] = standing.ways[k + 1].sides, on = use === 'wrist' ? 'hand_' + other[0] : use === 'pocket' ? 'pelvis' : 'spine_03', places = [];
    for (let s = 0; s < 60; s += 10) {
      show(human, idle.sample(s, { pose: { surfaceY: 0 } }).pose);
      places.push(human.bones[on].worldToLocal(at(human, 'hand_' + side[0])));
      for (const a of use === 'strap' ? [] : ['l', 'r']) assert.ok(at(human, 'upperarm_' + a).y - at(human, 'lowerarm_' + a).y > .15, `${use}: an elbow comes up at ${s} s`);
    }
    const middle = places.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(places.length), off = Math.max(...places.map(p => p.distanceTo(middle)));
    assert.ok(off < .01, `${use}: the hand slips ${1000 * off} mm on ${on}`);
  });
  // At the end of the way there and at the start of the way back.
  const idle = createIdleLife({ seed: 5, standing }), names = ['hand_l', 'hand_r', 'lowerarm_l', 'lowerarm_r'], { every, ways } = standing, begin = 3.5 - standing.first;
  let jolt = 0, when;
  for (const start of [begin * every + ways[1].seconds - .4, (begin + 1) * every - .1]) for (let i = 0, before = null, speed = null; i < 48; i++) {
    show(human, idle.sample(start + i / 60, { pose: { surfaceY: 0 } }).pose);
    const now = names.map(name => at(human, name)), moved = before && now.map((p, k) => p.clone().sub(before[k]));
    if (speed) moved.forEach((d, k) => { const by = d.distanceTo(speed[k]); if (by > jolt) [jolt, when] = [by, `${names[k]} at ${(start + i / 60 - begin * every).toFixed(2)} s`]; });
    [before, speed] = [now, moved];
  }
  assert.ok(jolt < .005, `${when} jolts by ${1000 * jolt} mm between pictures`);
  if (uses[0] !== 'crossed') return;
  // Each arm goes in one go, there and back, and takes another way back: both
  // let go at once and fall apart sooner than they folded. Then one goes on to the
  // pocket.
  const { lead, seconds, leaves, sides } = ways[1], chest = human.bones.spine_03, take = (from, long) => {
    const path = Array.from({ length: Math.ceil(30 * long) }, (_, i) => { show(human, idle.sample(from + i / 30, { pose: { surfaceY: 0 } }).pose); return sides.map(side => chest.worldToLocal(at(human, 'hand_' + side[0]))); });
    return sides.map((_, k) => path.map(hands => hands[k]));
  };
  const there = take(begin * every, lead + seconds + .3), back = take((begin + 1) * every, leaves);
  assert.ok(leaves < .8 * seconds, `opening takes ${leaves} s, folding ${seconds} s`);
  for (const [k, side] of sides.entries()) {
    for (const [name, path] of [['folds', there[k]], ['opens', back[k]]]) {
      const speed = path.slice(1).map((p, i) => 30 * p.distanceTo(path[i])), most = Math.max(...speed), top = speed.indexOf(most);
      const stops = [speed.slice(0, top).reverse(), speed.slice(top + 1)].map(list => { let low = most, dip = 0; for (const x of list) { low = Math.min(low, x); dip = Math.max(dip, x - low); } return dip; });
      assert.ok(Math.max(...stops) < .15 * most, `the ${side} arm ${name} in two goes: ${speed.map(x => x.toFixed(2)).join(' ')}`);
    }
    const apart = Math.max(...back[k].map(p => Math.min(...there[k].map(q => p.distanceTo(q)))));
    assert.ok(apart > .025, `the ${side} arm opens ${1000 * apart} mm from where it folded`);
  }
  const starts = back.map(path => path.findIndex(p => p.distanceTo(path[0]) > .02));
  assert.ok(Math.abs(starts[0] - starts[1]) < 7, `one arm falls ${starts} pictures after the arms let go`);
});

// Left outside, the thumb came through the front of a coat and tore the hem of a shirt.
if (bases) test('a thumb stays outside a pocket only where nothing hangs over it', async () => {
  const base = await loadHuman(join(bases, 'female_base.glb'));
  for (const [thumb, ...wardrobe] of [['in', 'peacoat', 'chinos'], ['in', 'oxford_shirt', 'jeans'], ['out', 'hoodie', 'jeans']]) {
    const human = assembleHuman(base, { level: 'crowd', wardrobe });
    assert.equal(planHandUse(human, 'pocket', { side: 'left' }).pockets.left.thumb, thumb, wardrobe[0]);
    human.dispose();
  }
});

// The head leans and turns while people stand. A target on it goes along. One in
// the room ended up inside the neck for this seed, and the elbow jumped 44 cm.
const toEar = [['oxford_shirt', 'crossed', 5], ['denim_jacket', 'crossed', 5], ['oxford_shirt', 'behind', 1]];
for (const [jacket, use, seed] of bases ? toEar : []) test(`${use} in ${jacket}: a hand goes to the ear and back without a jump`, async t => {
  const human = assembleHuman(await loadHuman(join(bases, 'male_base.glb')), { level: 'crowd', wardrobe: [jacket, 'chinos', 'derby'] });
  t.after(() => human.dispose());
  show(human, {});
  const { head } = human.bones, inHead = head.matrixWorld.clone().invert(), eye = at(human, 'eye_l'), towards = (...d) => new Vector3(...d).transformDirection(inHead).toArray();
  const ear = { frame: 'head', position: head.worldToLocal(new Vector3(.13, eye.y - .13, eye.z - .06)).toArray(), palmNormal: towards(-1, 0, .1), fingerDir: towards(-.15, 1, -.25) };
  const standing = planStanding(human, { seed, uses: [use] }), idle = createIdleLife({ seed, standing, way: 1 }), mixer = createChannelMixer({ layers: { task: {} } });
  mixer.claim('task', { channels: ['hand_l'], at: 21, until: 23 });
  const pose = seconds => idle.sample(20 + seconds, { pose: { surfaceY: 0 }, mixer, layers: { task: { hands: { hand_l: ear } } } }).pose;
  const plan = planArmMotion(human.skeleton, seconds => pose(seconds).hands, { to: 5, pose: seconds => show(human, pose(seconds)) });
  const step = rate => {
    let most = 0;
    for (let i = use === 'behind' ? 0 : .9 * rate, before, previous; i <= 4.5 * rate; i++) {
      show(human, pose(i / rate));
      plan.solve(i / rate);
      const now = at(human, 'lowerarm_l');
      if (use === 'behind') {
        const wrist = at(human, 'hand_l');
        if (previous) assert.ok(wrist.distanceTo(previous) * rate < 3.9, 'the wrist rushes around the hip');
        previous = wrist;
      }
      if (before) most = Math.max(most, now.distanceTo(before));
      before = now;
    }
    return most;
  };
  const coarse = step(60), fine = step(240);
  assert.ok(coarse < .06, `the elbow moves ${100 * coarse} cm in a 60th of a second`);
  assert.ok(fine < .35 * coarse, `the elbow moves ${100 * coarse} cm in a 60th and ${100 * fine} cm in a 240th of a second`);
});

if (bases) test('people of any build fold their arms one way or another, elbows at their sides', async () => {
  const base = await loadHuman(join(bases, 'male_base.glb')), seen = new Set();
  for (const [build, seeds] of [['lean', [1, 3]], ['broad', [4, 7]]]) {
    const human = assembleHuman(base, { build, level: 'crowd', wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
    for (const seed of seeds) {
      const standing = planStanding(human, { seed, uses: ['crossed'] }), { manner, sides: [over, under] } = standing.ways[1];
      seen.add(manner);
      show(human, createIdleLife({ seed, standing, way: 1 }).sample(0, { pose: { surfaceY: 0 } }).pose);
      const [chest, left, right] = ['spine_03', 'lowerarm_l', 'lowerarm_r'].map(name => at(human, name)), across = left.x - right.x, label = `${build} ${seed} ${manner}`;
      assert.ok(across > .25 && Math.abs(chest.y - (left.y + right.y) / 2) < .1, `${label}: elbows ${across} m apart, ${left.y} and ${right.y} m high`);
      const hands = [over, under].map(side => at(human, 'hand_' + side[0])), sign = over === 'left' ? -1 : 1;
      assert.ok(sign * (hands[0].x - hands[1].x) > .05, `${label}: the forearms do not cross`);
      assert.ok(hands[0].z > hands[1].z - .02, `${label}: the wrong arm is on top`);
      // The inner hand is beside or behind the outer arm, the outer one in front of the arm it holds.
      const along = (side, u) => at(human, 'lowerarm_' + side[0]).lerp(at(human, 'upperarm_' + side[0]), u), nearest = (p, side) => Math.min(...[.2, .3, .4, .5, .6, .7].map(u => p.distanceTo(along(side, u))));
      const knuckle = side => at(human, 'middle_01_' + side[0]), tip = at(human, 'middle_03_' + under[0]);
      assert.ok(tip.z < along(over, .4).z && nearest(tip, over) < .16, `${label}: the inner hand is not under the arm`);
      if (manner === 'tucked') assert.ok(nearest(knuckle(over), under) < .12 && knuckle(over).z > along(under, .3).z, `${label}: the outer hand does not hold the arm`);
      for (const side of ['left', 'right']) assert.ok(at(human, 'lowerarm_' + side[0]).z - at(human, 'upperarm_' + side[0]).z < .27, `${label}: the ${side} elbow is in front of the chest`);
    }
    human.dispose();
  }
  assert.ok(seen.size > 1, [...seen].join());
});

// Folded arms ride on the ribs. Where the hang of a spent body rides with them,
// the trunk bends by 37 degrees and swings by 17 with every breath.
if (bases) test('somebody out of breath with folded arms hangs forward a little and does not pump', async () => {
  for (const family of ['female', 'male']) {
    const human = assembleHuman(await loadHuman(join(bases, family + '_base.glb')), { level: 'crowd', wardrobe: ['basic_top', 'joggers', 'court_sneaker'] });
    const standing = planStanding(human, { seed: 4, uses: ['crossed'] }), idle = createIdleLife({ seed: 4, standing, way: 1 }), recovery = planRecovery({ exertion: .95, seed: 7 });
    const lean = breath => t => idle.sample(t, { pose: { surfaceY: 0 }, ...breath && { breath: sampleRecovery(recovery, t) } }).pose.joints.spine.lean;
    const over = f => Array.from({ length: 41 }, (_, i) => f(i / 10)), mean = list => list.reduce((a, b) => a + b, 0) / list.length;
    const spent = over(lean(true)), hang = mean(spent) - mean(over(lean(false))), swing = Math.max(...spent) - Math.min(...spent);
    assert.ok(hang > 4 && hang < 12 && swing < 9, `${family}: hangs by ${hang.toFixed(1)} degrees and swings by ${swing.toFixed(1)}`);
    human.dispose();
  }
});

// A skirt in front of the lap hangs on the legs, and hands planned on the trunk
// alone sink into it.
if (bases) test('folded hands lie in front of a skirt', async t => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { level: 'crowd', wardrobe: ['wrap_dress', 'evening_pump'] }), p = new Vector3();
  t.after(() => human.dispose());
  for (const use of ['clasp', 'wrist']) for (const seed of [-5, 12]) {
    const standing = planStanding(human, { seed, uses: [use] });
    show(human, createIdleLife({ seed, standing, way: 1 }).sample(8, { pose: { surfaceY: 0 } }).pose);
    const joints = ['hand_', 'middle_01_', 'middle_03_'].flatMap(name => ['l', 'r'].map(s => at(human, name + s))), front = joints.map(() => -Infinity);
    for (const mesh of human.lod[0]) if (mesh.material.name === 'Garment_bottom') for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      joints.forEach((q, k) => { if (Math.abs(q.x - p.x) < .012 && Math.abs(q.y - p.y) < .012) front[k] = Math.max(front[k], p.z); });
    }
    const deep = Math.max(...joints.map((q, k) => front[k] - q.z));
    assert.ok(deep < .005, `${use} ${seed}: a hand is ${1000 * deep} mm in the skirt`);
  }
});

test('after a long stand the free foot lifts, settles in a new place and stays put', () => {
  const standing = planStanding(human, { seed: 3, uses: 0 }), { side, at: start, duration, period } = standing.change;
  const idle = createIdleLife({ standing, seed: 3 }), free = 'foot_' + side[0], support = side === 'left' ? 'foot_r' : 'foot_l';
  const read = t => {
    show(human, idle.sample(t, { pose: { surfaceY: 0 } }).pose);
    return { free: at(human, free), support: at(human, support), hips: at(human, 'pelvis') };
  };
  const still = read(start - 2), landed = read(start + 4), up = read(start + .45 * duration);
  assert.ok(up.free.y > still.free.y + .015);
  assert.ok(landed.free.distanceTo(still.free) > .035);
  assert.ok(read(start + period - 4).free.distanceTo(landed.free) < .001);
  assert.ok(read(start + period + 2).free.distanceTo(still.free) < .001);
  assert.ok(Math.abs(up.hips.x - up.support.x) < Math.abs(up.hips.x - up.free.x));
  const held = createIdleLife({ standing, seed: 3, restlessness: 0 });
  show(human, held.sample(start + .45 * duration, { pose: { surfaceY: 0 } }).pose);
  assert.ok(at(human, free).distanceTo(still.free) < .001, 'a fixed stance must keep both feet on the floor');
  for (let k = -40; k < 60; k++) {
    const p = read(start + k / 30);
    assert.ok(p.support.distanceTo(still.support) < .001, 'the supporting foot slides');
    assert.ok(p.free.y > still.free.y - .001, 'the free foot goes through the floor');
  }
});
