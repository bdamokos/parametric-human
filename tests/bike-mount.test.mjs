// Getting on a bicycle and off it, and pushing it on foot, looked at from outside the
// solvers: joints, skin and clothes against the bicycle, the road and the ride.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, createHelperDriver, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateBikeMount, planBikeMount } from 'parametric-human/solvers/bike-mount';
import { evaluateBikeRide, planBikeRide } from 'parametric-human/solvers/bike-ride';
import { evaluateBikeWalk, planBikeWalk } from 'parametric-human/solvers/bike-walk';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { MASS } from '../src/solvers/segment-mass.mjs';
import { bicycleRoom } from './support/bicycle-room.mjs';
import { sinking } from './support/sinking.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

registerWorkwear(library);
enableWardrobeStyling();
const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' }, sides = ['left', 'right'], degree = Math.PI / 180, X = new Vector3(1, 0, 0);
const v = (x, y, z) => new Vector3(x, y, z), at = (human, name) => human.bones[name].getWorldPosition(v()), other = side => side === 'left' ? 'right' : 'left';
const stand = assembleHuman(syntheticHuman()), { skeleton } = stand;
// A ride from a stop on one foot to a stop on one foot, somewhere on a street.
const rideOf = (human, options = {}, side = 'left') => planBikeRide({ skeleton: human.skeleton, position: { x: 2, y: .3, z: -1 }, yaw: .7, duration: 13, stops: [{ time: 0, seconds: 2, side }, { time: 10, side }], ...options });
// From a point to where the bicycle stands at `to`, along two bends.
const bent = ({ position, yaw }, points, turn = 1) => points.map(([x, z]) => { const p = v(turn * x, 0, z).applyAxisAngle(v(0, 1, 0), -yaw).add(position); return [p.x, p.z]; });
const before = [[3, -12], [3, -8], [0, -4]], place = { position: v(2, .3, -1), yaw: .7 };
const wayTo = (ride, turn = 1) => planBikeWalk({ ride, route: bent(place, before, turn), turnRadius: 2 });
const placesOf = human => { human.root.updateMatrixWorld(true); return human.skeleton.bones.map(bone => bone.getWorldPosition(v())); };
const apart = (a, b) => Math.max(...a.map((p, i) => p.distanceTo(b[i])));

// Fails when somebody jumps, or the bicycle does, as one part gives way to the next.
test('walk, getting on, ride, getting off and walk meet in the same poses, on either side', () => {
  for (const side of sides) for (const stepThrough of [false, true]) {
    const ride = rideOf(stand, { stepThrough }, side), to = wayTo(ride), on = planBikeMount({ ride }), off = planBikeMount({ ride, off: true }), end = evaluateBikeRide(skeleton, ride, ride.duration);
    const forward = v(0, 0, 1).applyAxisAngle(v(0, 1, 0), -ride.read.turn(ride.duration)), from = planBikeWalk({ ride, after: true, route: [[end.origin.x + 5 * forward.x, end.origin.z + 5 * forward.z]] });
    const parts = [[evaluateBikeWalk, to], [evaluateBikeMount, on], [evaluateBikeRide, ride], [evaluateBikeMount, off], [evaluateBikeWalk, from]];
    for (let i = 1; i < parts.length; i++) {
      const [[a, one], [b, two]] = [parts[i - 1], parts[i]], last = a(skeleton, one, one.duration), was = placesOf(stand), next = b(skeleton, two, 0), now = placesOf(stand), say = `${side}, part ${i}: `;
      assert.ok(apart(was, now) < .002, `${say}the body jumps ${(1000 * apart(was, now)).toFixed(1)} mm`);
      assert.ok(last.origin.distanceTo(next.origin) < .002 && last.orientation.angleTo(next.orientation) < .2 * degree && Math.abs(last.steer - next.steer) < .002, say + 'the bicycle jumps');
      const turn = (last.wheelAngle - next.wheelAngle) / (2 * Math.PI);
      assert.ok(Math.abs(turn - Math.round(turn)) < .001 && Math.abs(last.brake - next.brake) < .01 && sides.every(s => last.pedals[s].distanceTo(next.pedals[s]) < .001), say + 'wheels, pedals or levers jump');
    }
  }
});

// The weight of the whole body on the ground, from the place of its joints.
function weightOf(human) {
  const out = v(), add = (a, b, [mass, share]) => out.addScaledVector(a, mass * (1 - share)).addScaledVector(b, mass * share), middle = name => at(human, name + '_l').lerp(at(human, name + '_r'), .5);
  add(middle('thigh'), middle('upperarm'), MASS.trunk); out.addScaledVector(at(human, 'head').add(v(0, .05, 0)), MASS.head[0]);
  for (const s of 'lr') for (const [a, b, part] of [['upperarm_', 'lowerarm_', 'upper'], ['lowerarm_', 'hand_', 'fore'], ['hand_', 'middle_01_', 'hand'], ['thigh_', 'calf_', 'thigh'], ['calf_', 'foot_', 'shank'], ['foot_', 'ball_', 'foot']]) add(at(human, a + s), at(human, b + s), MASS[part]);
  return out;
}

// Fails when somebody would fall over while one leg is in the air, or the foot they
// stand on turns, slides, or leaves the road.
test('while a leg swings the weight is over the other foot, which stays where it is', () => {
  for (const side of sides) for (const stepThrough of [false, true]) {
    const plan = planBikeMount({ ride: rideOf(stand, { stepThrough }, side) }), { position, quaternion } = plan, into = quaternion.clone().invert(), k = side === 'left' ? 1 : -1, s = side[0], scale = plan.duration / plan.length; let planted;
    for (let t = plan.keys.lift; t < plan.keys.land; t += .05) {
      evaluateBikeMount(skeleton, plan, t * scale); stand.root.updateMatrixWorld(true);
      const own = p => p.sub(position).applyQuaternion(into), weight = own(weightOf(stand)), [heel, ball] = ['foot_', 'ball_'].map(name => own(at(stand, name + s)));
      planted ??= ball.clone(); assert.ok(ball.distanceTo(planted) < .002, `the ${side} foot walks at ${t.toFixed(2)} s`);
      // Towards the bicycle the hands on its grips help. Away from it nothing does.
      assert.ok(k * weight.x < k * ball.x + .06 && k * weight.x > (t < 2.1 ? k * ball.x - .10 : .10), `${(100 * k * (weight.x - ball.x)).toFixed(0)} cm beside the ${side} foot at ${t.toFixed(2)} s`);
      assert.ok(weight.z > heel.z - .04 && weight.z < ball.z + .09, `weight ${(100 * (weight.z - heel.z)).toFixed(0)} cm ahead of the heel at ${t.toFixed(2)} s`);
    }
  }
});

// Fails when the leg takes another way, or the bicycle stands upright beside somebody
// who has to lift it.
test('the leg goes over the rear wheel behind the saddle, or ahead of it through a low frame', () => {
  for (const stepThrough of [false, true]) {
    const plan = planBikeMount({ ride: rideOf(stand, { stepThrough }) }), { bike, axle } = plan.ride; let crossed = 0, low = 0, folded = 0, was = 1;
    for (let t = 0; t <= plan.duration; t += .01) {
      const { origin, orientation, lean } = evaluateBikeMount(skeleton, plan, t); stand.root.updateMatrixWorld(true);
      const own = name => at(stand, name).sub(origin).applyQuaternion(orientation.clone().invert()), foot = own('foot_r'), trunk = at(stand, 'neck_01').sub(at(stand, 'pelvis')); low = Math.min(low, lean); folded = Math.max(folded, trunk.angleTo(v(0, 1, 0)) / degree);
      if (was > 0 && foot.x <= 0) {
        crossed++;
        if (stepThrough) assert.ok(foot.z > bike.saddle.z + .15 && foot.z < .3 && foot.y + axle < .75 * plan.L, `through at ${foot.y.toFixed(2)}, ${foot.z.toFixed(2)}`);
        else assert.ok(foot.z < bike.saddle.z - .2 && foot.y > bike.rear.y + bike.wheelRadius + .08, `over at ${foot.y.toFixed(2)}, ${foot.z.toFixed(2)}`);
      }
      was = foot.x;
    }
    assert.equal(crossed, 1);
    assert.ok(-low / degree > (stepThrough ? 9 : 15), `the bicycle leans ${(-low / degree).toFixed(0)}°`);
    assert.ok(stepThrough ? folded < 26 : folded > 32, `the trunk leans ${folded.toFixed(0)}°`);
  }
});

// Fails when a wheel slides sideways over the road, spins or drags.
test('both wheels roll where they point while somebody pushes, and stand still at both ends', () => {
  for (const [side, turn] of [['left', 1], ['left', -1], ['right', 1]]) {
    const ride = rideOf(stand, {}, side), plan = wayTo(ride, turn), h = .02, { bike } = ride;
    const look = t => { const s = evaluateBikeWalk(skeleton, plan, t), yaw = plan.place(plan.way(t)).yaw, hub = p => p.clone().applyQuaternion(s.orientation).add(s.origin); return { s, yaw, rear: hub(bike.rear), front: hub(bike.front) }; };
    let most = 0;
    for (let t = 0; t < plan.duration - h; t += .1) {
      const a = look(t), b = look(t + h), along = v(-Math.sin(a.yaw), 0, Math.cos(a.yaw)), across = v(Math.cos(a.yaw), 0, Math.sin(a.yaw)), rear = b.rear.sub(a.rear).divideScalar(h), front = b.front.sub(a.front).divideScalar(h);
      most = Math.max(most, Math.abs(a.s.steer));
      assert.ok(Math.abs(rear.dot(across)) < .03, `the rear wheel slides at ${rear.dot(across).toFixed(3)} m/s at ${t.toFixed(1)} s`);
      assert.ok(Math.abs(rear.dot(along) - (b.s.wheelAngle - a.s.wheelAngle) * bike.wheelRadius / h) < .05, 'the wheels spin or drag at ' + t.toFixed(1) + ' s');
      const points = Math.atan(Math.tan(a.s.steer * ride.joints.axis.y)), goes = Math.atan2(-front.dot(across), front.dot(along));
      if (front.length() > .3) assert.ok(Math.abs(points - goes) < 5 * degree, `the front wheel points ${(points / degree).toFixed(0)}° and goes ${(goes / degree).toFixed(0)}° at ${t.toFixed(1)} s`);
    }
    assert.ok(most > 15 * degree);
    assert.ok(look(0).s.speed < .01 && look(plan.duration).s.speed < .01);
  }
});

// Fails when somebody who leans over the bar has a forearm in the belly. A trunk without
// clothes is an ellipse here, `room` is what a forearm in a sleeve needs beside it.
test('both forearms stay out of the trunk while somebody gets on, gets off and pushes', () => {
  const room = .04, low = rideOf(stand, { stepThrough: true }), ride = rideOf(stand);
  for (const [name, evaluate, plan, step] of [['over', evaluateBikeMount, planBikeMount({ ride }), .05], ['through', evaluateBikeMount, planBikeMount({ ride: low }), .05], ['off', evaluateBikeMount, planBikeMount({ ride, off: true }), .05], ['pushing', evaluateBikeWalk, wayTo(ride), .1], ['pushing the other way round', evaluateBikeWalk, wayTo(ride, -1), .1]]) for (let s = 0; s <= plan.duration; s += step) {
    evaluate(skeleton, plan, s); stand.root.updateMatrixWorld(true);
    const low = at(stand, 'pelvis'), up = at(stand, 'spine_03').sub(low), tall = up.length(); up.divideScalar(tall);
    const aside = at(stand, 'upperarm_l').sub(at(stand, 'upperarm_r')).projectOnPlane(up).normalize(), front = aside.clone().cross(up);
    for (const x of ['l', 'r']) for (let i = 0; i <= 8; i++) {
      const p = at(stand, 'lowerarm_' + x).lerp(at(stand, 'hand_' + x), i / 8).sub(low), h = p.dot(up);
      if (h > 0 && h < tall) assert.ok(Math.hypot(p.dot(aside) / (.17 + room), p.dot(front) / (.12 + room)) > 1, `the ${x === 'l' ? 'left' : 'right'} forearm is in the trunk, ${name} at ${s.toFixed(2)} s`);
    }
  }
});

test('what cannot be done is refused in words', () => {
  const ride = rideOf(stand), plain = planBikeRide({ skeleton }), no = (f, say) => assert.throws(f, say);
  no(() => planBikeMount({ ride: plain }), /begins with a stop/); no(() => planBikeMount({ ride: plain, off: true }), /last stop/); no(() => planBikeMount({}), /begins with a stop/);
  no(() => planBikeMount({ ride, leg: 'through' }), /stepThrough/); no(() => planBikeMount({ ride, leg: 'under' }), /over or through/); no(() => planBikeMount({ ride, speed: 2 }), /speed/); no(() => planBikeMount({ ride, pace: 9 }), /pace/);
  no(() => planBikeWalk({ ride: plain, route: [[0, 0]] }), /begins with a stop/); no(() => planBikeWalk({ ride, route: [] }), /route/); no(() => planBikeWalk({ ride, route: [[2, -9]] }), /the way the bicycle points/); no(() => planBikeWalk({ ride, route: bent(place, [[0, -4]]), turnRadius: 1 }), /turnRadius/);
  no(() => planBikeRide({ skeleton, stepThrough: 'yes' }), TypeError); no(() => evaluateBikeMount(skeleton, planBikeMount({ ride }), NaN), TypeError); no(() => evaluateBikeWalk(skeleton, wayTo(ride), NaN), TypeError);
});

// Dressed adults. Cloth may touch a tube that it hangs against. A coat or the hem of a
// cardigan does not know the saddle and hangs through it, so the trousers are what counts there.
const people = [['female', 'a broad woman in a puffer jacket', { build: 'broad', accessories: ['backpack', 'bike_helmet'], wardrobe: ['puffer_jacket', 'wide_leg_trousers', 'runner'] }], ['male', 'a man in a field jacket', { build: 'athletic', wardrobe: ['field_jacket', 'cargo_pants', 'hiking_boot'] }],
  ['male', 'a tall lean man', { build: 'lean', stature: 'tall', wardrobe: ['hoodie', 'jeans', 'runner'] }], ['female', 'a short old woman', { age: 72, stature: 'short', wardrobe: ['cardigan', 'chinos', 'penny_loafer'] }]];
for (const [family, who, recipe] of people) test(who + ' gets on and pushes with both hands on the grips and nothing through the bicycle', needs, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), recipe), drive = createHelperDriver(human); t.after(() => human.dispose());
  const [ride, low] = [false, true].map(stepThrough => rideOf(human, { stepThrough }));
  for (const [name, evaluate, plan, step] of [['over', evaluateBikeMount, planBikeMount({ ride }), .15], ['through', evaluateBikeMount, planBikeMount({ ride: low }), .2], ['pushing', evaluateBikeWalk, wayTo(ride), .55]]) for (let s = 0; s <= plan.duration; s += step) {
    const state = evaluate(human.skeleton, plan, s), when = `${name} at ${s.toFixed(2)} s`; drive(); human.root.updateMatrixWorld(true);
    const bar = state.orientation.clone().multiply(new Quaternion().setFromAxisAngle(plan.ride.joints.axis, -state.steer));
    for (const side of sides) {
      const { positionError, orientation, elbowFlex } = state.hands[side], askew = X.clone().applyQuaternion(orientation).angleTo(X.clone().applyQuaternion(bar)) / degree;
      assert.ok(positionError < .003, `the ${side} hand misses its grip by ${(1000 * positionError).toFixed(0)} mm, ${when}`);
      assert.ok(askew < 20, `the ${side} fist lies ${askew.toFixed(0)}° askew on its grip, ${when}`);
      assert.ok(elbowFlex < 142 * degree, `the ${side} elbow folds ${(elbowFlex / degree).toFixed(0)}°, ${when}`);
    }
    for (const [part, { deep, on }] of Object.entries(bicycleRoom(human, plan.ride, state, { every: 2, except: (part, on) => part === 'saddle' && /outerwear|top at pelvis/i.test(on) }))) assert.ok(deep < .012, `${on} is ${(1000 * deep).toFixed(0)} mm in the ${part}, ${when}`);
  }
});

// Fails when a sleeve goes through a belly or a coat: broad trunks leave the least room for it.
// Only in the last half second two thick layers may press on each other: there the pose is
// that of a ride at a stop, 28 mm deep on the man in a peacoat.
const bellies = [['male', 'a heavy man in a closed peacoat', ['basic_top', 'peacoat', 'jeans', 'derby']], ['male', 'a heavy man in an open field jacket', ['basic_top', { id: 'field_jacket', open: true }, 'chinos', 'runner']], ['female', 'a heavy woman in an open puffer jacket', ['breton', { id: 'puffer_jacket', open: true }, 'jeans', 'runner']]];
for (const [family, who, wardrobe] of bellies) test(who + ' keeps both sleeves out of the belly while getting on and pushing', needs, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build: 'soft', wardrobe }), drive = createHelperDriver(human); t.after(() => human.dispose());
  const [ride, low] = [false, true].map(stepThrough => rideOf(human, { stepThrough }));
  for (const [name, evaluate, plan, step] of [['over', evaluateBikeMount, planBikeMount({ ride }), .35], ['through', evaluateBikeMount, planBikeMount({ ride: low }), .6], ['pushing', evaluateBikeWalk, wayTo(ride), 1.5]]) for (let s = 0; s <= plan.duration; s += step) {
    evaluate(human.skeleton, plan, s); drive();
    const { sleeves, hands } = sinking(human), most = name !== 'pushing' && s > plan.duration - .5 ? .035 : .015;
    assert.ok(sleeves < most && hands < .01, `a sleeve is ${(1000 * sleeves).toFixed(0)} mm in the trunk and a hand ${(1000 * hands).toFixed(0)} mm, ${name} at ${s.toFixed(2)} s`);
  }
});
