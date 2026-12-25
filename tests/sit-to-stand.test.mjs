import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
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
  const plan = planSitToStand({ skeleton, direction: 'sit', duration: 1.8 });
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

test('invalid chair, timing and scale changes fail before sampling', () => {
  const human = assembleHuman(base);
  const { skeleton, root } = human;
  for (const options of [{ duration: 0 }, { assistance: 'pull' }, { seatHeight: 2 }, { armrestWidth: -1 },
    { yaw: NaN }, { position: { z: Infinity } }, { direction: 'stand' }])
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
      assert.ok(hands < .005 && sleeves < .011, 'seated arms sink ' + hands + ', ' + sleeves);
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
    ],
  }[family]) test([family, build, checks === rests ? 'rests on' : 'sits down smoothly in', wardrobe.join(', ')].join(' '), () => checks(figure(build, wardrobe)));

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
      return y;
    };
    const higher = height(bottom) - height('a_line_skirt');
    assert.ok(higher < .026, bottom + ' sits ' + higher + ' higher');
  });
}
