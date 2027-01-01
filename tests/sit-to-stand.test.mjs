import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fitPerson } from 'parametric-human/population/bodies';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
import { seatBottom } from '../src/shared/seat-contact.mjs';
import { sinking } from './support/sinking.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const base = syntheticHuman();
const at = b => b.getWorldPosition(new Vector3());
const degrees = 180 / Math.PI;

test('the trunk advances before seat-off and the ankles peak before extension', () => {
  const human = assembleHuman(base, { heightScale: .87 });
  const { skeleton, bones } = human;
  const options = { skeleton, yaw: .82, position: { x: .6, y: .18, z: 1.2 }, duration: 2 };
  const plan = planSitToStand(options);
  const forward = new Vector3(-Math.sin(plan.yaw), 0, Math.cos(plan.yaw));
  const up = new Vector3(0, 1, 0), phases = new Set(), samples = [];
  for (let i = 0; i <= 40; i++) {
    const pose = evaluateSitToStandPose(skeleton, plan, i / 20);
    phases.add(pose.phase);
    const hip = at(bones.thigh_l), knee = at(bones.calf_l), ankle = at(bones.foot_l);
    const shin = knee.clone().sub(ankle);
    for (const side of ['left', 'right']) {
      const off = at(bones['foot_' + side[0]]).sub(plan.ankles[side]);
      // The feet start a little ahead of the knees and come back before the hips lift.
      assert.ok(i > 9 ? off.length() < 1e-6 : off.dot(forward) < .11 && off.y < .015 && off.y > -1e-6, `the ${side} foot is off by ${off.length()} at ${i}`);
      assert.ok(at(bones['calf_' + side[0]]).distanceTo(pose.feet[side].knee) < 1e-6);
    }
    const trunk = at(bones.neck_01).sub(pose.pelvis);
    samples.push({ y: hip.y, lean: trunk.dot(forward), dorsiflexion: shin.angleTo(up) * degrees,
      bend: shin.angleTo(hip.sub(knee)) * degrees, pose });
  }
  assert.deepEqual([...phases], ['flexion_momentum', 'momentum_transfer', 'extension', 'stabilization']);
  const initial = samples[0], loaded = samples[12], transfer = samples[19], extended = samples[30], final = samples[40];
  assert.ok(initial.pose.seated && loaded.pose.seated && !transfer.pose.seated);
  assert.ok(Math.abs(initial.y - loaded.y) < .02 && loaded.lean - initial.lean > .12);
  assert.ok(transfer.dorsiflexion > loaded.dorsiflexion && transfer.dorsiflexion > extended.dorsiflexion);
  assert.ok(transfer.bend > 65 && extended.bend < 28 && final.bend < 12);
  assert.ok(final.y - loaded.y > .26 && final.lean < .06);
  human.dispose();
});

test('both directions share endpoints and remain continuous through hand release', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  const links = [bones.pelvis, bones.calf_r, bones.lowerarm_l, bones.hand_l, bones.middle_03_l];
  const sample = (plan, t) => {
    evaluateSitToStandPose(skeleton, plan, t);
    return links.map(at);
  };
  for (const assistance of ['unassisted', 'thigh_push', 'armrest_push']) {
    const rise = planSitToStand({ skeleton, assistance, duration: 1 });
    const sit = planSitToStand({ skeleton, assistance, duration: 1, direction: 'sit' });
    const seated = sample(rise, 0);
    for (const t of [.05, .1, .2, .24, .33, .37, .42, .48, .5, .58, .68, .75, .82, .94]) {
      for (const [plan, seconds] of [[rise, t], [rise, t - .008], [sit, t], [sit, t + .008]]) {
        const earlier = sample(plan, seconds - 1e-7), later = sample(plan, seconds + 1e-7);
        earlier.forEach((v, i) => assert.ok(v.distanceTo(later[i]) < .0001, assistance + ' jumped at ' + t));
      }
    }
    const standing = sample(rise, 1), start = sample(sit, 0);
    standing.forEach((v, i) => assert.ok(v.distanceTo(start[i]) < 1e-6));
    const end = sample(sit, 2);
    seated.forEach((v, i) => assert.ok(v.distanceTo(end[i]) < 1e-6));
  }
  human.dispose();
});

// The hands go from one moment at which they feel for the clothes to the next. What
// was shown before must not decide which moments these are, or a clip would look
// different forwards, backwards and at another rate.
test('a moment looks the same in whatever order it is shown', () => {
  const human = assembleHuman(base), { skeleton, bones } = human, links = [bones.hand_l, bones.thumb_03_l, bones.lowerarm_r, bones.pinky_02_r];
  for (const assistance of ['thigh_push', 'armrest_push']) {
    const plan = () => planSitToStand({ skeleton, assistance }), whole = plan(), times = Array.from({ length: 20 }, (_, i) => .1 * i + .013);
    const sample = (plan, t) => { evaluateSitToStandPose(skeleton, plan, t); return links.map(at); };
    const on = times.map(t => sample(whole, t)), back = times.toReversed().map(t => sample(whole, t)).reverse();
    times.forEach((t, i) => {
      const alone = i % 4 ? back[i] : sample(plan(), t);
      on[i].forEach((v, k) => assert.ok(Math.max(v.distanceTo(back[i][k]), v.distanceTo(alone[k])) < 1e-6, `${assistance}: ${links[k].name} is elsewhere at ${t} s`));
    });
  }
  human.dispose();
});

test('a seed gives somebody the same habits on every chair, and nobody in particular has none', t => {
  const human = assembleHuman(base), { skeleton } = human, plan = options => planSitToStand({ skeleton, ...options });
  t.after(() => human.dispose());
  const plain = plan(), of = (seed, options) => { const { lean, duration, firstFoot } = plan({ seed, ...options }); return { lean, duration, firstFoot }; };
  assert.equal(plain.firstFoot, 'left');
  const people = Array.from({ length: 16 }, (_, seed) => of(seed));
  assert.deepEqual(new Set(people.map(({ firstFoot }) => firstFoot)), new Set(['left', 'right']));
  for (const key of ['lean', 'duration']) assert.equal(new Set(people.map(own => own[key])).size, 16, key);
  for (const { lean, duration } of people) assert.ok(Math.abs(lean - plain.lean) <= 3.5 && Math.abs(duration / plain.duration - 1) <= .07);
  // A habit is the same share on another chair and on the way down.
  const own = of('Inez'), low = of('Inez', { seatHeight: .42 * plain.legLength }), down = of('Inez', { direction: 'sit' });
  assert.deepEqual(low, own);
  assert.deepEqual([down.lean, down.firstFoot], [own.lean, own.firstFoot]);
  assert.deepEqual(of('Inez', { lean: 37, duration: 1.4 }), { ...own, lean: 37, duration: 1.4 });
});

test('each foot lifts its heel before moving and the opposite sole stays planted', t => {
  const human = assembleHuman(base), { skeleton } = human;
  t.after(() => human.dispose());
  for (const direction of ['rise', 'sit']) {
    const plan = planSitToStand({ skeleton, direction, seed: 'Inez', duration: 1 });
    const feet = { left: [], right: [] };
    const [start, end] = direction === 'rise' ? [0, .25] : [.65, 1];
    for (let k = 0; k <= 50; k++) {
      const pose = evaluateSitToStandPose(skeleton, plan, start + (end - start) * k / 50);
      assert.ok(pose.feet.left.planted || pose.feet.right.planted);
      for (const side of ['left', 'right']) feet[side].push(pose.feet[side]);
    }
    for (const side of ['left', 'right']) {
      const frames = feet[side], air = frames.findIndex(foot => !foot.planted);
      const firstHeel = frames.findIndex(foot => foot.patch === 'ball' && foot.pitch < 0);
      const lastHeel = frames.findIndex(foot => foot.patch === 'heel' && foot.pitch > 0);
      const starting = frames[0].ankle, ending = frames.at(-1).ankle;
      assert.ok(firstHeel >= 0 && air > firstHeel && lastHeel > air);
      assert.ok(Math.max(...frames.filter(foot => !foot.planted).map(foot => foot.ankle.y)) > starting.y + .01);
      assert.ok(ending.distanceTo(starting) > .09 * plan.legLength);
    }
  }
});

test('standing up is not sitting down backwards, and the hips land with some speed', () => {
  const human = assembleHuman(base), { skeleton, bones } = human, D = 1 / 60;
  const seen = (plan, t) => { const { trunkLean, seated } = evaluateSitToStandPose(skeleton, plan, t); return { lean: trunkLean * degrees, seated, hip: at(bones.pelvis).y, hands: at(bones.hand_l).add(at(bones.hand_r)).multiplyScalar(.5) }; };
  const rise = planSitToStand({ skeleton }), sit = planSitToStand({ skeleton, direction: 'sit' });
  const up = Array.from({ length: Math.floor(rise.duration / D) }, (_, i) => seen(rise, i * D)), down = Array.from({ length: Math.floor(sit.duration / D) }, (_, i) => seen(sit, i * D));
  const lift = up.findIndex(f => !f.seated), land = down.findIndex(f => f.seated), low = down.at(-1).hip, high = up.at(-1).hip;
  // Up: the trunk swings forward on the seat, and is upright after the hips are up.
  const started = up.findIndex(f => f.lean > 9), tall = up.findIndex(f => f.hip > high - .03 * (high - low)), upright = up.findLastIndex(f => f.lean > 6);
  assert.ok((lift - started) * D > .3 && (lift - started) * D < .7 && up[lift].lean > 30, `the trunk leans ${up[lift].lean} degrees after ${(lift - started) * D} s`);
  assert.ok(upright > tall, 'the trunk is upright before the hips are');
  // Down: the last 6 cm go quickly, and the trunk gives under the landing.
  const near = down.findIndex(f => f.hip < low + .06), speed = .06 / ((land - near) * D);
  assert.ok(speed > .25 && speed < .6, `the hips land at ${speed} m/s`);
  const give = Math.max(...down.slice(land, land + 20).map(f => f.lean)) - down[land - 2].lean;
  assert.ok(give > 2 && give < 7, `the trunk gives ${give} degrees`);
  human.dispose();
});

test('unassisted hands return before seat contact and settle gently onto the lap', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  const plan = planSitToStand({ skeleton, direction: 'sit', assistance: 'unassisted', duration: 1.8, lean: 41 });
  const frames = [];
  for (let frame = 0; frame <= 108; frame++) {
    const { seated } = evaluateSitToStandPose(skeleton, plan, frame / 60);
    frames.push({ seated, left: at(bones.hand_l), right: at(bones.hand_r) });
  }
  for (const side of ['left', 'right']) {
    const hands = frames.map(f => f[side]);
    const peak = Math.max(...hands.map(p => p.z));
    const onSeat = frames.find(f => f.seated)[side];
    assert.ok(peak > hands[0].z + .1 && onSeat.z < peak - .1, 'late counterbalance');
    const speeds = hands.slice(1).map((p, i) => p.distanceTo(hands[i]) * 60);
    assert.ok(Math.max(...speeds) < 1.15 && Math.max(...speeds.slice(-12)) < .3);
    assert.ok(Math.max(...frames.filter(f => f.seated).map(f => f[side].y)) < hands.at(-1).y + .035,
      'wrist rises above the lap after seat contact');
  }
  human.dispose();
});

// Hands, lean and pace follow what rising costs a person: strength against the
// height of the seat, and a habit of their own. Age says nothing by itself.
test('strength, seat height and habit choose the hands, the lean and the pace', () => {
  const human = assembleHuman(base), { skeleton } = human, plan = (walker, options) => planSitToStand({ skeleton, walker, ...options }), L = planSitToStand({ skeleton }).legLength;
  const parts = ({ lean, duration, effort, reach }) => ({ lean, duration, effort, reach }), push = { assistance: 'thigh_push' };
  // Weaker, and lower: every step costs more, and nothing jumps in between.
  for (const [what, list] of [['strength', Array.from({ length: 41 }, (_, i) => plan({ strength: 2.4 - .04 * i }, push))], ['seat', Array.from({ length: 41 }, (_, i) => plan({ strength: 1.2 }, { ...push, seatHeight: (.70 - .0075 * i) * L }))],
    ['age', Array.from({ length: 41 }, (_, i) => plan({ age: 40 + 1.3 * i, sex: 'male' }, push))]]) {
    for (let i = 1; i < list.length; i++) for (const [key, step] of [['lean', 1.1], ['duration', .12], ['effort', .08], ['reach', .012]]) {
      const more = list[i][key] - list[i - 1][key];
      assert.ok(more >= -1e-9 && more < step, `${what}: ${key} goes from ${list[i - 1][key]} to ${list[i][key]}`);
    }
    const [first, last] = [list[0], list.at(-1)];
    assert.ok(last.lean > first.lean + 4 && last.duration > 1.1 * first.duration && last.reach > first.reach + .03, what);
  }
  // Older adults of 74 on average leaned 4 degrees further and took 6 % longer on
  // a seat at 80 % of the usual height (van Lummel et al. 2018).
  const older = [1, .8].map(k => plan({ age: 74 }, { seatHeight: k * .55 * L }));
  assert.ok(older[1].lean - older[0].lean > 2 && older[1].lean - older[0].lean < 7 && older[1].duration > 1.03 * older[0].duration);
  assert.deepEqual(parts(plan({ age: 85, strength: 1.7 })), parts(plan({ age: 25, strength: 1.7 })), 'a strong old person gets up as a young one does');
  assert.ok(plan({ strength: 1.8, weaker: { side: 'left', strength: .5 } }).effort > 1.3 * plan({ strength: 1.8 }).effort);
  // How many of a hundred people use their hands.
  const using = (walker, options) => Array.from({ length: 100 }, (_, seed) => plan(walker, { seed, ...options }).assistance).filter(way => way !== 'unassisted').length;
  const young = using({ age: 25 }), old = using({ age: 75 }), low = using({ age: 75 }, { seatHeight: .42 * L }), rests = using({ age: 75 }, { armrestHeight: .22 });
  assert.ok(young < 30 && old > young + 10 && old < 90 && low > old + 10 && rests > old + 5 && using({ age: 85, strength: .6 }) === 100, [young, old, low, rests].join());
  assert.equal(plan({ age: 85, strength: .6 }, { armrestHeight: .22 }).assistance, 'armrest_push');
  // Whatever is given stays, and nobody in particular gets up as ever.
  const given = { assistance: 'unassisted', lean: 33, duration: 1.4 }, own = plan({ age: 90 }, given);
  assert.deepEqual(Object.fromEntries(Object.keys(given).map(key => [key, own[key]])), given);
  const { assistance, lean, duration, effort } = planSitToStand({ skeleton });
  assert.deepEqual([assistance, lean, duration, effort], ['unassisted', 41, 2 * Math.sqrt(L / .82), undefined]);
  assert.throws(() => plan({ strenght: 1 }), /strenght/);
  human.dispose();
});

test('who finds it hard sets the hands nearer the knees, pushes there and keeps them there for longer', () => {
  const human = assembleHuman(base), { skeleton, bones } = human;
  const share = side => { const hip = at(bones['thigh_' + side]), thigh = at(bones['calf_' + side]).sub(hip); return at(bones['hand_' + side]).sub(hip).dot(thigh) / thigh.lengthSq(); };
  const bent = side => { const elbow = at(bones['lowerarm_' + side]); return 180 - at(bones['upperarm_' + side]).sub(elbow).angleTo(at(bones['hand_' + side]).sub(elbow)) * 180 / Math.PI; };
  const look = walker => {
    const plan = planSitToStand({ skeleton, assistance: 'thigh_push', walker }), n = 120, places = [], pushing = [];
    for (let i = 0; i <= n; i++) {
      const pose = evaluateSitToStandPose(skeleton, plan, plan.duration * i / n);
      places.push(share('l'));
      if (!pose.seated && pose.hands.left.contact) {
        pushing.push(i / n);
        assert.ok(bent('l') > 10, `the elbow locks at ${i / n}`);
      }
    }
    for (let i = 2; i <= .5 * n; i++) assert.ok(Math.abs(places[i] - 2 * places[i - 1] + places[i - 2]) < .02, 'the hand hops at ' + i);
    return { start: places[0], push: places[.32 * n | 0], until: pushing.at(-1), plan };
  };
  const strong = look({ strength: 2.4 }), weak = look({ strength: .8 });
  assert.ok(Math.abs(strong.start - weak.start) < 1e-6 && Math.abs(strong.push - strong.start) < .02);
  assert.ok(weak.push > weak.start + .06, `the hand goes from ${weak.start} to ${weak.push} of the thigh`);
  assert.ok(weak.until > strong.until + .04, `the hands push until ${weak.until} and ${strong.until}`);
  const sit = planSitToStand({ skeleton, assistance: 'thigh_push', walker: { strength: .8 }, direction: 'sit' });
  evaluateSitToStandPose(skeleton, sit, sit.duration);
  assert.ok(Math.abs(share('l') - weak.start) < 1e-6, 'sitting down ends as standing up begins');
  human.dispose();
});

test('the pose bridge restores the original pelvis after an absolute transfer', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  const entry = { joints: { hip_l: { raise: 84 }, knee_l: { flex: 90 } } };
  human.setPose(entry);
  const knee = at(bones.calf_l);
  evaluateSitToStandPose(skeleton, planSitToStand({ skeleton }), 0);
  human.setPose(entry);
  assert.ok(at(bones.calf_l).distanceTo(knee) < 1e-6);
  human.dispose();
});

test('a chair rise keeps crowd clothes in their cut while measuring the seat', t => {
  const human = assembleHuman(base, { level: 'crowd', wardrobe: ['breton', 'chinos'] });
  t.after(() => human.dispose());
  const { skeleton } = human, plan = planSitToStand({ skeleton });
  const positions = [...new Set(human.lod.flat())].filter(mesh => /^Garment_/.test(mesh.material.name))
    .map(mesh => mesh.geometry.attributes.position.array);
  const cut = positions.map(array => array.slice());
  assert.ok(cut.length);

  for (const progress of [0, .2, .4, .6, .8, 1]) evaluateSitToStandPose(skeleton, plan, progress * plan.duration);
  const unchanged = () => positions.every((array, mesh) => array.every((value, i) => value === cut[mesh][i]));
  assert.ok(unchanged(), 'the solver deformed the crowd cloth buffers');
  human.setPose({});
  assert.ok(unchanged(), 'the crowd cloth buffers changed after returning to rest');
});

test('invalid chair, timing and scale changes fail before sampling', () => {
  const human = assembleHuman(base);
  const { skeleton, root } = human;
  for (const options of [{ duration: 0 }, { assistance: 'pull' }, { seatHeight: 2 }, { armrestWidth: -1 },
    { yaw: NaN }, { position: { z: Infinity } }, { direction: 'stand' }, { walker: { strength: 0 } }, { walker: { strength: Infinity } }, { seed: 1.5 }])
    assert.throws(() => planSitToStand({ skeleton, ...options }), RangeError);
  const plan = planSitToStand({ skeleton });
  assert.throws(() => evaluateSitToStandPose(skeleton, plan, NaN), TypeError);
  root.scale.multiplyScalar(1.1);
  assert.throws(() => evaluateSitToStandPose(skeleton, plan, 0), RangeError);
  human.dispose();
});

test('armrest support stays on the rail and the elbows unfold continuously after release', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  const plan = planSitToStand({ skeleton, duration: 1, assistance: 'armrest_push',
    yaw: -1.15, position: { x: 2, z: -1 }, armrestWidth: .51, armrestHeight: .215 });
  const pose = t => evaluateSitToStandPose(skeleton, plan, t);
  assert.equal(pose(0).hands.right.contact, 'thigh');
  assert.equal(pose(.25).hands.right.contact, 'armrest');
  const held = at(bones.middle_01_r);
  for (const t of [.3, .35, .4, .45, .48]) {
    const hand = pose(t).hands.right;
    assert.equal(hand.contact, 'armrest');
    // The knuckles stay, and the heel of the hand comes up before the wrist bends too far.
    const knuckle = at(bones.middle_01_r), wrist = at(bones.hand_r), bend = knuckle.clone().sub(wrist).angleTo(wrist.clone().sub(at(bones.lowerarm_r))) * 180 / Math.PI;
    assert.ok(Math.hypot(knuckle.x - held.x, knuckle.z - held.z) < .001, 'the hand slides along the rail at ' + t);
    assert.ok(bend < 78, 'the wrist bends ' + bend + ' degrees at ' + t);
    assert.ok(Math.abs(hand.gap) < .0001);
  }
  let elbow = (pose(29 / 60), at(bones.lowerarm_r));
  for (let frame = 30; frame <= 48; frame++) {
    assert.equal(pose(frame / 60).hands.right.contact, null);
    const next = at(bones.lowerarm_r);
    assert.ok(next.distanceTo(elbow) < .075, 'elbow flipped at ' + frame);
    elbow = next;
  }
  human.dispose();
});

// Dressed figures cost seconds each. So every outfit is on one sex, and one figure shows all that its clothes can spoil.
const folder = process.env.HUMAN_BASES;
const joints = Object.entries({ 'left hand': 'hand_l', 'right hand': 'hand_r', 'left elbow': 'lowerarm_l', 'right elbow': 'lowerarm_r', 'left finger': 'index_03_l', 'right finger': 'index_03_r', 'left thumb': 'thumb_03_l', 'right thumb': 'thumb_03_r' });
for (const family of folder ? ['male', 'female'] : []) {
  const real = await loadHuman(join(folder, family + '_base.glb'));
  const figure = (build, wardrobe) => {
    const human = assembleHuman(real, { family, build, wardrobe });
    release(human);
    return human;
  };
  const seat = (raise, flex, lean) => ({ seat: true, surfaceY: .45, joints: { spine: { lean },
    hip_l: { raise, abduct: 6 }, hip_r: { raise, abduct: 6 }, knee_l: { flex }, knee_r: { flex } } });
  const rests = human => {
    const { skeleton } = human;
    for (const pose of [seat(88, 88, 0), seat(80, 80, 18)]) {
      human.setPose(pose);
      const { hands, sleeves } = sinking(human);
      // 11.6 mm in a peacoat over a shirt, leaning forward.
      assert.ok(hands < .005 && sleeves < .012, 'seated arms sink ' + hands + ', ' + sleeves);
    }
    human.setPose({});
    for (const assistance of ['unassisted', 'thigh_push', 'armrest_push']) {
      const plan = planSitToStand({ skeleton, assistance, duration: 1 });
      for (const time of assistance === 'thigh_push' ? [0, .2, .42] : [.03, .1, .12]) {
        evaluateSitToStandPose(skeleton, plan, time);
        const { hands, sleeves } = sinking(human);
        // A few stitches inside the forearm may brush deeper into a thick coat in passing.
        assert.ok(hands < .005 && sleeves < .014, assistance + ' at ' + time + ' sinks ' + hands + ', ' + sleeves);
      }
    }
  };
  // The pelvis must not hop on the seat. Arms that searched for the clothes anew in
  // every frame flung the elbows out by 14 cm and hopped the hands 3 cm up and down again.
  const sits = ({ skeleton, bones }, assistance) => {
    const plan = planSitToStand({ skeleton, direction: 'sit', assistance: assistance ?? 'unassisted' });
    const frames = Array.from({ length: Math.floor(60 * plan.duration) + 1 }, (_, i) => {
      evaluateSitToStandPose(skeleton, plan, i / 60);
      return [at(bones.pelvis), ...joints.map(([, bone]) => at(bones[bone]))];
    });
    for (let i = 2; i < frames.length; i++) {
      const [a, b, c] = [frames[i - 2], frames[i - 1], frames[i]], hop = Math.abs(c[0].y - 2 * b[0].y + a[0].y);
      assert.ok(hop < .0025, 'the pelvis hops by ' + hop + ' at frame ' + i);
      if (assistance) for (const [k, [name]] of joints.entries()) {
        const change = c[k + 1].clone().sub(b[k + 1]).sub(b[k + 1].clone().sub(a[k + 1])).length();
        // Thumbs that felt for the lap in every picture hopped by 2 cm.
        assert.ok(change < (name.endsWith('thumb') ? .012 : .022), name + ' jumps by ' + (1e3 * change).toFixed(1) + ' mm at frame ' + i);
      }
    }
    // The clothes round the arms of the frame before have no say in the next.
    const middle = frames.length >> 1;
    evaluateSitToStandPose(skeleton, plan, middle / 60);
    assert.ok(at(bones.hand_l).distanceTo(frames[middle][1]) < .0005, 'the same moment gives the same pose after any other');
  };
  // All the way up and down, over the folds of a skirt and the hem of a shirt: thumbs
  // stay out of the cloth and do not flick as they leave it, and no arm is flung round the skirt.
  const thumbs = ({ skeleton, bones, root, lod }) => {
    for (const [direction, options] of [['rise', { assistance: 'thigh_push' }], ['sit', {}], ['rise', { assistance: 'thigh_push', walker: { strength: .8 }, seatHeight: .42 }]]) {
      const plan = planSitToStand({ skeleton, direction, ...options }), before = [];
      for (let i = 0; i <= 60 * plan.duration; i++) {
        evaluateSitToStandPose(skeleton, plan, i / 60);
        const when = `${direction} ${JSON.stringify(options)} at ${(i / 60).toFixed(2)} s`, now = ['l', 'r'].map(s => ({ hand: at(bones['hand_' + s]), turn: bones['thumb_02_' + s].quaternion.clone().multiply(bones['thumb_03_' + s].quaternion) }));
        for (const [k, { hand, turn }] of now.entries()) if (before.length === 2) {
          const flick = turn.angleTo(before[1][k].turn) * degrees, fling = hand.clone().add(before[0][k].hand).addScaledVector(before[1][k].hand, -2).length();
          assert.ok(flick < 11, `a thumb flicks by ${flick} degrees in a frame, ${when}`);
          assert.ok(fling < .015, `a hand is flung by ${fling} m, ${when}`);
        }
        before.push(now);
        if (before.length > 2) before.shift();
        if (i % 6) continue;
        const { thumbs } = sinking({ skeleton, bones, root, lod });
        assert.ok(thumbs < .003, `a thumb is ${thumbs} m deep in the clothes, ${when}`);
      }
    }
  };
  for (const [build, wardrobe, checks] of {
    male: [
      ['athletic', ['jeans', 'oxford_shirt'], rests],
      ['athletic', ['hoodie', 'jeans'], human => sits(human, 'thigh_push')],
      ['soft', ['peacoat', 'oxford_shirt', 'chinos'], human => sits(human, 'armrest_push')],
    ],
    female: [
      ['broad', ['a_line_skirt', 'oxford_shirt', 'peacoat'], rests],
      ['athletic', ['trousers', 'peacoat'], human => sits(human)],
      ['athletic', ['pleated_skirt', 'cable_sweater'], human => sits(human)],
      ['athletic', ['pleated_skirt', 'oxford_shirt'], thumbs],
      ['soft', ['a_line_skirt', 'cable_sweater'], thumbs],
    ],
  }[family]) test([family, build, checks === rests ? 'rests on' : checks === thumbs ? 'keeps the thumbs out of' : 'sits down smoothly in', wardrobe.join(', ')].join(' '), () => checks(figure(build, wardrobe)));

  test(family + ' rolls on to the knuckles on an armrest, and they stay down', () => {
    const human = assembleHuman(real, { family, wardrobe: [] }), { skeleton, bones } = human, held = new Vector3();
    release(human);
    const plan = planSitToStand({ skeleton, duration: 1, assistance: 'armrest_push' });
    for (const t of [.26, .3, .35, .4, .45, .48]) {
      assert.equal(evaluateSitToStandPose(skeleton, plan, t).hands.right.contact, 'armrest');
      if (t === .26) held.copy(at(bones.middle_01_r));
      const lifted = at(bones.middle_01_r).distanceTo(held);
      assert.ok(lifted < .008, 'the knuckles move ' + lifted + ' at ' + t);
    }
  });

  test(family + ' holds the front end of an armrest with the fingers round its edge', () => {
    const human = assembleHuman(real, { family, wardrobe: [] }), { skeleton, bones } = human;
    release(human);
    const plan = planSitToStand({ skeleton, assistance: 'armrest_push', armrestFront: .27 }), front = plan.seat.z + .27, top = plan.armrests.left.y;
    assert.equal(evaluateSitToStandPose(skeleton, plan, .4 * plan.duration).hands.left.contact, 'armrest');
    for (const finger of ['index', 'middle', 'ring', 'pinky']) {
      const root = at(bones[finger + '_01_l']), last = at(bones[finger + '_03_l']);
      // The pad lies about as far beyond the last joint as the one before it.
      const end = last.clone().multiplyScalar(2).sub(at(bones[finger + '_02_l']));
      assert.ok(root.y > top && root.z < front, `the ${finger} finger does not start on the armrest`);
      assert.ok(end.y < top - .008 && end.z > front && end.z < front + .03, `the ${finger} finger ends ${end.z - front} m ahead of the edge and ${top - end.y} m below it`);
    }
    const finger = bones.middle_02_l, held = finger.quaternion.clone();
    assert.equal(evaluateSitToStandPose(skeleton, plan, .57 * plan.duration).hands.left.contact, null);
    const lifted = finger.quaternion.clone();
    evaluateSitToStandPose(skeleton, plan, .85 * plan.duration);
    const released = finger.quaternion;
    assert.ok(held.angleTo(released) > .3 && lifted.angleTo(released) < .35 * held.angleTo(released),
      'the middle finger opens early in the release');
  });

  // Slack cloth under the thighs once carried a sitter in jeans 4 cm above the seat.
  const bottom = family === 'male' ? 'jeans' : 'chinos';
  test(family + ' sits as low in ' + bottom + ' as in a skirt', () => {
    const height = bottom => {
      const { skeleton, bones } = figure('athletic', [bottom]), plan = planSitToStand({ skeleton, direction: 'sit' });
      const read = () => evaluateSitToStandPose(skeleton, plan, plan.duration) && at(bones.pelvis).y;
      const y = read();
      // The seat does not depend on the pose before.
      evaluateSitToStandPose(skeleton, plan, .4 * plan.duration);
      assert.ok(Math.abs(read() - y) < 1e-5);
      // On a taller chair the underside of the thigh slopes over the front
      // edge. Contact can be between vertices exactly where they cross the rim.
      for (const direction of ['sit', 'rise']) {
        const yaw = .37, forward = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
        const high = planSitToStand({ skeleton, direction, yaw, seatHeight: .68 * plan.legLength });
        for (const share of direction === 'sit' ? [.581, .69, .82, 1] : [0, .1, .2, .329]) {
          const pose = evaluateSitToStandPose(skeleton, high, share * high.duration);
          const gap = seatBottom(skeleton, high.seat, forward, high.legLength) - high.seat.y;
          assert.ok(pose.seated && Math.abs(gap) < .00035, `${bottom} ${direction} has a ${1000 * gap} mm seat gap at ${share}`);
        }
      }
      return y;
    };
    const higher = height(bottom) - height('a_line_skirt');
    assert.ok(higher < .026, bottom + ' sits ' + higher + ' higher');
  });

  // On a high chair the thighs slope, and slack at the front edge once held a slim woman 7 cm up.
  test(family + ' of slim build sits on a high chair in any trousers and does not drop as the rise begins', () => {
    const height = bottom => {
      const human = figure('lean', ['basic_top', bottom]), { skeleton, bones } = human, plan = planSitToStand({ skeleton, seatHeight: .5 }), { seat, legLength: L } = plan, p = new Vector3();
      const [first, later] = [0, .4].map(t => {
        evaluateSitToStandPose(skeleton, plan, t);
        human.root.updateMatrixWorld(true);
        for (const mesh of human.lod[0]) if (bottom !== 'a_line_skirt' && mesh.material.name === 'Garment_bottom') {
          let low = 0;
          for (const i of new Set(mesh.geometry.index.array)) {
            mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(seat);
            if (Math.abs(p.x) < .28 * L && Math.abs(p.z) < .24 * L) low = Math.min(low, p.y);
          }
          assert.ok(low > -.002, `${bottom} goes ${-1000 * low} mm into the seat at ${t} s`);
        }
        return at(bones.thigh_l).y;
      });
      assert.ok(Math.abs(later - first) < .012, `in ${bottom} the hips move ${1000 * (later - first)} mm before they leave the seat`);
      return first;
    };
    const skirt = height('a_line_skirt');
    for (const bottom of ['joggers', 'trousers']) {
      const higher = height(bottom) - skirt;
      assert.ok(Math.abs(higher) < .016, `in ${bottom} the hips are ${1000 * higher} mm higher than in a skirt`);
    }
  });

  // Soft thighs at the front edge once held a heavy woman 11 cm above a high chair, out of reach of her own lap.
  const heavy = { sex: family, age: 50, dimensions: { stature: family === 'male' ? 1.78 : 1.66, bmi: 34 } };
  for (const [who, recipe] of Object.entries({ 'of 75 years': { age: 75 }, 'with a BMI of 34': fitPerson(real, heavy).recipe })) test(`${family} ${who} sits on the sitting bones, low chair or high, with the hands on the lap`, () => {
    const human = assembleHuman(real, { family, ...recipe, wardrobe: ['basic_top', 'joggers'] }), { skeleton, bones } = human, p = new Vector3();
    release(human);
    for (const seatHeight of [.43, .5]) {
      const plan = planSitToStand({ skeleton, seatHeight }), { hands } = evaluateSitToStandPose(skeleton, plan, 0);
      human.root.updateMatrixWorld(true);
      const [left, right] = [bones.thigh_l, bones.thigh_r].map(at), apart = Math.abs(left.x - right.x) / 2;
      let low = Infinity;
      for (const mesh of human.lod[0]) if (mesh.material.name === 'Human_skin') for (const i of new Set((mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array)) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        const ahead = p.z - left.z, beside = Math.abs(p.x - plan.seat.x) / apart;
        if (ahead > -.07 && ahead < .03 && beside > .3 && beside < 1.3) low = Math.min(low, p.y - plan.seat.y);
      }
      assert.ok(Math.abs(low) < .009, `the sitting bones are ${1000 * low} mm above a seat of ${seatHeight} m`);
      for (const side of ['left', 'right']) assert.equal(hands[side].contact, 'thigh', `${side} hand on a seat of ${seatHeight} m`);
    }
  });
}
