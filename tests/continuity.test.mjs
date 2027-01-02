// Every movement the library can sample, under the same check: any second in
// any order, no jumps, no impossible speeds. What moves a figure is measured on
// its joints, not on the thing it handles. The last test fails for an export
// that no file named continuity uses and that has no reason to be left out.
// continuity-tasks.test.mjs gives the planners tasks drawn at random.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { followTrack, glance, towards } from 'parametric-human/crowd';
import { assembleBaby, evaluateBabyHold, evaluateBabyInPram, evaluateBabySling, fitBabyInPram, planBabyHold, planBabySling, wearCarrier } from 'parametric-human/babies';
import { loadBaby, loadHuman } from 'parametric-human/node';
import { travelPack, trolleyCase } from 'parametric-human/props/luggage';
import { createPacketProp } from 'parametric-human/props/packets';
import { planPacketOpening } from 'parametric-human/solvers/packets';
import { createPhone } from 'parametric-human/props/phones';
import { createIceCream } from 'parametric-human/props/treats';
import { createUmbrella } from 'parametric-human/props/umbrella';
import { createLandmarkContact } from 'parametric-human/solvers/landmark-contact';
import { evaluateBikeRide, planBikeRide } from 'parametric-human/solvers/bike-ride';
import { createFootBiomechanics, raiseHeels, sampleToes } from 'parametric-human/solvers/foot-biomechanics';
import { evaluateBalanceRecovery, planBalanceRecovery, sampleBalanceRecovery } from 'parametric-human/solvers/recovery';
import { evaluateFall, planFall, sampleFall } from 'parametric-human/solvers/fall';
import { evaluateGetUp, planGetUp, sampleGetUp } from 'parametric-human/solvers/get-up';
import bsl from 'parametric-human/signs/bsl';
import {
  appendInspection, appendReading, claimSigning, createChannelMixer, createEmotionTimeline, createGroupActor, createIdleLife, createMeetingActor,
  createPhoneInteraction, createPocketHands, createPortraitAttention, createRiderActor, createSigner, createTongueMotion, createTouch, createUmbrellaHold, createWeather, describeRider, describeWalker,
  evaluateAided, evaluateDrive, evaluateHandrail, evaluateLocomotionPose, evaluatePassenger, evaluatePropel, evaluatePush, evaluateRide,
  evaluateSitToStandPose, FACIAL_EMOTIONS, fitDriver, fitRider, groundCobbles, groundStairs, measureOutline, planAided, planArmMotion, planConversation,
  planDrive, planFacialExpression, planFootsteps, planGazeShifts, planGroup, planHandrail, planInspection, planKerb, planPassenger, planPassing, planPropel,
  planPush, planQueue, planReading, planSitToStand, planSpeech, planStanding, planSweating, rideAlong, sampleBreathing, sampleConversation, sampleDrive, sampleEmphasis,
  sampleEyeLife, sampleFacialExpression, sampleGroup, sampleHandTremor, sampleMotorNoise, sampleOcularGaze, samplePhoneGesture, samplePosturalSway,
  samplePropelled, samplePupil, samplePushedThing, sampleShivering, sampleStance, sampleUpperFace, sampleViseme, shiver, thingAt, trackAt, vehicleMotion,
} from 'parametric-human/solvers';
import { FLOOR_POSTURES, FLOOR_SUPPORTS, floorToStand, standToFloor } from 'parametric-human/solvers/floor-postures';
import { breatheSpeech, sampleSpeechBreath } from 'parametric-human/solvers/speech-breath';
import { createTransitionSolver } from 'parametric-human/solvers/transition';
import { clampedMinJerkWave, createCyclicalDriver } from 'parametric-human/solvers/cyclical';
import { poses } from './support/catalog.mjs';
import { daily, joints, places, posing, smooth, touching, walking } from './support/continuity.mjs';
import { random, twister, utter } from './support/speech.mjs';
import { lowChair, syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human, posed = posing(human), body = () => places(human);
// Hands on a rail, a handle or a pole feel their way like hands that touch.
const holding = { ...walking, jump: 2e-3 };
const stairs = (rise, count = 3) => groundStairs({ rise, run: .29, count, start: 1 });

for (const [name, options] of Object.entries({
  'a walk': { targetPos: { x: 1, z: 3 }, targetYaw: 1.4 }, 'a side step': { targetPos: { x: .2, z: .08 } },
  'a turn on the spot': { targetPos: { x: 0, z: 0 }, targetYaw: Math.PI }, 'a brisk walk': { targetPos: { x: 0, z: 4 }, speed: 1.65 },
})) test(name + ' is continuous', () => {
  const plan = planFootsteps({ skeleton, ...options });
  smooth(name, posed(t => evaluateLocomotionPose(skeleton, plan, t)), { to: plan.duration, ...walking });
});

test('a free float changes height and heading continuously', () => {
  const plan = planFootsteps({ skeleton, gravity: 'zero', targetPos: { x: .6, y: .25, z: 1.1 }, targetYaw: .8 });
  smooth('free float', posed(t => evaluateLocomotionPose(skeleton, plan, t)), { to: plan.duration, ...walking });
});

for (const grip of ['slide', 'hold']) test('a walk up stairs is continuous with a hand on the rail: ' + grip, () => {
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 3.5 }, ground: stairs(.17, 5) });
  const plan = planHandrail({ skeleton, route, points: [[-.36, .9, .65], [-.36, 1.07, 1], [-.36, 1.75, 2.16], [-.36, 1.75, 2.56]], grip });
  assert.equal(plan.holds.length > 1, grip === 'hold');
  smooth('rail', posed(t => (evaluateLocomotionPose(skeleton, route, t), evaluateHandrail(skeleton, plan, t))), { to: route.duration, step: 1 / 30, ...walking });
});

for (const [name, ground] of Object.entries({ 'down stairs': stairs(-.17), 'over cobbles': groundCobbles({ seed: 3 }),
  'onto ice': { height: () => 0, friction: (x, z) => z > 1.5 ? .1 : .8 }, 'up a kerb': groundStairs({ rise: .14, run: 5, count: 1, start: 1 }) })) test('a walk ' + name + ' is continuous', () => {
  const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 }, ground });
  smooth(name, posed(t => evaluateLocomotionPose(skeleton, plan, t)), { to: plan.duration, step: 1 / 30, ...walking });
});

test('a trip, a slip, a shove and a wait go without jumps', () => {
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 }, seed: 3 });
  for (const event of [{ type: 'trip', way: 'over' }, { type: 'trip', at: 2.46 }, { type: 'slip' }, { type: 'push', force: { x: 120 } }, { type: 'push', force: { z: -120 } }, { type: 'wait', seconds: 1 }]) {
    const plan = planBalanceRecovery({ skeleton, route, events: [{ at: 2.2, ...event }] }), name = JSON.stringify(event), from = 2, to = Math.min(5, plan.duration);
    // A foot that catches the balance and an arm thrown out are quicker than in a walk.
    smooth(name, posed(t => evaluateBalanceRecovery(skeleton, plan, t)), { from, to, step: 1 / 30, fastest: 8 });
    smooth(name, t => { const { clock, alarm, away, turn } = sampleBalanceRecovery(plan, t); return { clock, alarm, away: [away.x, away.z], turn: [turn.x, turn.z] }; }, { from, to, fastest: { away: 2, clock: 2.5 } });
  }
});

// From one foot on the road or already in the saddle, out of it, through a bend, braked to
// a stop on either foot, off again and to the last stop. The figure is seen from the bicycle.
test('a bicycle ride starts, corners, brakes and stops without jumps', () => {
  for (const [name, options] of Object.entries({
    'from one foot': { duration: 24, standing: [{ time: 6, seconds: 1.5 }], turns: [{ time: 10, seconds: 2, radius: 7 }], stops: [{ time: 0, seconds: 2 }, { time: 17, seconds: 2.4, side: 'right' }] },
    'in the saddle': { duration: 15, yaw: .6, turns: [{ time: 4, seconds: 2, radius: -7, signal: true }], stops: [{ time: 13 }] },
  })) {
    const plan = planBikeRide({ skeleton, ...options });
    let frame;
    const read = posed(t => { frame = evaluateBikeRide(skeleton, plan, t); });
    smooth('ride ' + name, t => {
      const seen = Object.entries(read(t)).map(([key, p]) => [key, key.endsWith('turn') ? p : p.sub(frame.origin)]), { origin, orientation, speed, angle, wheelAngle, steer, brake } = frame;
      return { ...Object.fromEntries(seen), origin: origin.clone(), orientation: orientation.toArray(), speed, angle, wheelAngle, steer, brake };
    }, { to: plan.duration, step: 1 / 30, fastest: { ...Object.fromEntries(joints.map(name => [name, 3])), origin: 4.5, orientation: 1, speed: 3, angle: 9, wheelAngle: 14, steer: 1.5, brake: 8 } });
  }
});

test('a fall and the way up from the floor go without jumps', () => {
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 }, seed: 3 });
  for (const force of [{ x: 0, z: 700 }, { x: 60, z: -900 }]) {
    let told; try { planBalanceRecovery({ skeleton, route, events: [{ type: 'push', at: 2.4, force }] }); } catch (error) { told = error.fall; }
    const fall = planFall({ skeleton, fall: told }), up = planGetUp({ skeleton, from: fall }), name = JSON.stringify(force);
    // Limbs that hit the floor stop hard.
    smooth('a fall ' + name, posed(t => evaluateFall(skeleton, fall, t)), { from: fall.from - .3, to: fall.duration, step: 1 / 30, fastest: 12 });
    smooth('up ' + name, posed(t => evaluateGetUp(skeleton, up, t)), { from: fall.duration - .3, to: up.duration, step: 1 / 30, fastest: 5 });
    assert.equal(sampleFall(fall, 0).time, 0); assert.equal(sampleGetUp(up, up.duration).phase, 'stands');
  }
});

for (const direction of ['rise', 'sit']) test('to ' + direction + ' is continuous with every support', () => {
  for (const assistance of ['unassisted', 'thigh_push', 'armrest_push']) {
    const plan = planSitToStand({ skeleton, direction, assistance });
    smooth(direction + ' ' + assistance, posed(t => evaluateSitToStandPose(skeleton, plan, t)), { to: plan.duration, ...touching });
  }
});

test('the way up from the floor and down to it is continuous with every support', () => {
  for (const posture of FLOOR_POSTURES) for (const support of posture === 'deep_squat' ? ['none'] : FLOOR_SUPPORTS.slice(1)) {
    const up = floorToStand(human, { from: posture, support });
    smooth(`${posture} ${support}`, posed(t => up.sample(t)), { to: up.duration, step: 1 / 30, ...touching });
  }
  const down = standToFloor(human, { to: 'cross_legged', support: 'floor' });
  smooth('down', posed(t => down.sample(t)), { to: down.duration, step: 1 / 30, ...touching });
});

// A joystick, and a tiller that goes to its stops, with a look over the shoulder.
const drives = { power_chair: { route: [[0, 0], [0, .6], [-.6, .6]] }, scooter: { start: { x: 0, z: 0, yaw: 0 }, goal: { x: 0, z: -.6, yaw: .3 } } };

test('drives are continuous', () => {
  for (const [vehicle, options] of Object.entries(drives)) {
    const plan = planDrive({ vehicle, ...options });
    smooth(vehicle, t => { const { axle, speed, turning, control } = sampleDrive(plan, t); return { axle: [axle.x, axle.z], speed, turning, control: Object.values(control) }; },
      { to: plan.duration, fastest: { axle: 2, speed: 3 } });
  }
});

// The grip needs the skin of real fingertips.
test('drivers are continuous', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')));
  for (const [vehicle, options] of Object.entries(drives)) {
    const plan = planDrive({ vehicle, ...options }), driver = fitDriver(figure, plan);
    smooth(vehicle, posing(figure)(t => evaluateDrive(figure, driver, plan, t)), { to: plan.duration, step: .35, ...touching });
  }
  figure.dispose();
});

test('arms that fold are continuous', () => {
  human.setPose({});
  const { x, y, z } = body().hand_l, weight = (t, late) => Math.sin(Math.PI * Math.min(1, Math.max(0, (t - late) / 1.4))) ** 2;
  const fold = (side, high, far) => ({ position: new Vector3(side * .1, y + .3 + high, z + far), palmNormal: new Vector3(0, 0, -1), fingerDir: new Vector3(side, .2, -.2) });
  const plan = planArmMotion(skeleton, t => ({ left: { ...fold(-Math.sign(x), .03, .3), weight: weight(t, 0) }, right: { ...fold(Math.sign(x), 0, .23), weight: weight(t, .1) } }), { to: 1.6, pose: () => human.setPose({}) });
  smooth('folding', posed(t => (human.setPose({}), plan.solve(t))), { to: 1.6, ...daily });
});

const moved = ({ position, quaternion }) => ({ thing: position, turn: quaternion.toArray() });

for (const aid of ['stick', 'crutches', 'walker']) test('a walk with ' + aid + ' is continuous', () => {
  const plan = planAided({ human, aid, route: [[0, 0], [.1, 1.6]] });
  smooth(aid, posed(t => evaluateAided(human, plan, t)), { to: plan.duration, ...holding });
});

test('a push round a corner and the ride in front of it are continuous', () => {
  const plan = planPush({ skeleton, thing: 'wheelchair', load: 60, route: [[0, 0], [0, 1.5], [1, 2.4]] });
  smooth('push', posed(t => { human.setPose({}); evaluatePush(skeleton, plan, t); }), { to: plan.duration, ...holding });
  smooth('thing', t => moved(samplePushedThing(plan, t)), { to: plan.duration, fastest: 3 });
  const fit = fitRider(human, plan.thing), ride = rideAlong(plan);
  smooth('ride', posed(t => evaluateRide(human, fit, ride, t, { thing: samplePushedThing(plan, t) })), { to: plan.duration, ...touching });
});

test('people in a queue move without jumps', () => {
  const person = describeWalker(human, measureOutline(human), { waits: ['clasp'] }), line = [{ x: 0, z: 0 }, { x: 0, z: -3 }];
  const plan = planQueue({ people: [{ ...person, seed: 1 }, { ...person, seed: 2 }], path: line, exit: [{ x: 4, z: 0 }], service: 3, duration: 15 });
  const draw = createMeetingActor(human, plan.people[1], { people: plan.people });
  smooth('queue', posed(draw), { to: 15, step: 1 / 30, ...holding });
  const drive = createRiderActor(human, planQueue({ people: [describeRider(human, lowChair, { seed: 3 })], path: line, exit: [{ x: 2, z: 0 }], service: 1, duration: 6 }).people[0]);
  smooth('driver', posed(drive), { to: 6, step: 1 / 30, ...holding });
});

test('someone who sets a bag down, pushes it on and takes it up moves without jumps', () => {
  human.setPose({});
  const person = describeWalker(human, measureOutline(human), { waits: ['watch', 'clasp'] }), people = [{ ...person, seed: 1 }, { ...person, ...describeWalker(human, person.outline, { carries: travelPack, hand: 'left' }), seed: 3, arrive: 0 }];
  const { people: [, track] } = planQueue({ people, path: [{ x: 0, z: 0 }, { x: 0, z: -2 }], entrance: [{ x: 2, z: -5 }, { x: 0, z: -4 }], exit: [{ x: 3, z: 0 }], service: 9, duration: 30 }), draw = createMeetingActor(human, track), [arrives, , leaves] = track.moves;
  const move = posed(t => draw(t)), bag = t => ({ ...move(t), bag: thingAt(track, t).position });
  assert.ok(track.moves.length === 3 && leaves.leaves);
  smooth('set down', bag, { from: arrives.end - .1, to: arrives.end + 2.4, step: 1 / 12, ...holding });
  smooth('push', bag, { from: track.moves[1].start - .2, to: track.moves[1].end, step: 1 / 15, ...holding });
  smooth('lift', bag, { from: leaves.start - 2.4, to: leaves.start + .2, step: 1 / 15, ...holding });
});

test('people who pass in a doorway move without jumps', () => {
  human.setPose({});
  const people = [['start', 0], ['end', .4]].map(([from, enter], i) => describeWalker(human, measureOutline(human), { seed: 3 + i, from, enter }));
  const plan = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 6 }], width: s => Math.abs(s - 3) < .15 ? .9 : 1.6, duration: 12 }), [one] = plan.people, [{ time }] = one.meets;
  smooth('doorway', posed(createMeetingActor(human, one, { people: plan.people })), { from: time - .5, to: time + 2.5, step: 1 / 30, ...holding });
});

test('people on the way, their cases and prams, and their doubles in a crowd move without jumps', () => {
  human.setPose({});
  const person = describeWalker(human, measureOutline(human), { seed: 3 });
  const { people } = planPassing({ people: [person, { ...person, seed: 4, from: 'end', enter: .4 }], path: [{ x: 0, z: 0 }, { x: 0, z: 6 }], width: 1, duration: 9 });
  const whole = ({ from, until }) => ({ from: Math.max(0, from), to: until - 1e-3, step: 1 / 30 });
  smooth('track', t => { const { x, z, yaw, chest, feet } = trackAt(people[0], t); return { place: [x, z], turn: [yaw, chest], left: [feet.left.x, feet.left.z], right: [feet.right.x, feet.right.z] }; }, { ...whole(people[0]), ...walking });
  // The hips and one arm of a double, with clips that swing them.
  const swing = (duration, most) => ({ duration, speed: 1.2, frames: 24, data: Float32Array.from({ length: 24 * 24 }, (_, i) => (i % 12 % 5 ? 0 : 1) + most * Math.sin(2 * Math.PI * Math.floor(i / 24) / 24) * (i % 12 === 11)) });
  const double = { height: 1.7, joints: ['pelvis', 'upperarm_l'], clips: { walk: swing(1.1, .2), stand: swing(4, .02) }, levels: [{ position: [0, 1, 0, .2, 1.4, 0], joints: [0, 0, 0, 0, 1, 0, 0, 0], weights: [1, 0, 0, 0, 1, 0, 0, 0] }] };
  const member = { person: double, position: new Vector3() }, draw = followTrack(member, people[0]);
  smooth('double', t => (draw(t), { place: member.position, turn: [member.heading], pose: [...member.pose] }), { ...whole(people[0]), fastest: 8, memory: 1e-6 });
  for (const things of [{ pulls: trolleyCase, hand: 'left' }, { pushes: 'pram' }]) {
    const { people: [track] } = planPassing({ people: [describeWalker(human, measureOutline(human), things)], path: [{ x: 0, z: 0 }, { x: 0, z: 3 }, { x: 2, z: 5 }], width: 3, duration: 9 });
    smooth(Object.keys(things)[0], t => ({ ...moved(thingAt(track, t)), behind: (trackAt(track, t).trails ?? []).flatMap(({ x, z }) => [x, z]) }), { ...whole(track), fastest: 4 });
  }
});

test('a pram goes up a kerb without jumps', () => {
  const plan = planKerb({ skeleton, thing: 'pram', kerb: { height: .1, distance: 1.6 }, beyond: 1.2 });
  smooth('kerb', posed(t => { human.setPose({}); evaluatePush(skeleton, plan, t); }), { to: plan.duration, step: 1 / 30, ...holding });
  smooth('pram', t => moved(samplePushedThing(plan, t)), { to: plan.duration, fastest: 3 });
});

test('people who drive their own wheelchair move without jumps', () => {
  const plan = planPropel({ rider: human, chair: lowChair, route: [[0, 0], [0, 1], [1, 1]] });
  smooth('propel', posed(t => evaluatePropel(human, plan, t)), { to: plan.duration, ...holding });
  smooth('chair', t => moved(samplePropelled(plan, t)), { to: plan.duration, fastest: 3 });
});

test('passengers of a bus move without jumps', () => {
  const motion = vehicleMotion('bus', { legs: [{ speed: 4, seconds: 3 }, { speed: 4, seconds: 2, radius: 25 }, { speed: 0, seconds: 3 }] });
  for (const options of [{ hold: null }, { hold: 'strap' }, { thing: 'rollator', hold: 'pole' }, { seat: 'wheelchair', hold: 'rail' }]) {
    const plan = planPassenger({ human, motion, ...options });
    smooth(JSON.stringify(options), posed(t => evaluatePassenger(human, plan, t)), { to: plan.duration, ...holding });
  }
});

test('people in a group talk, make room and take leave without jumps', () => {
  human.setPose({ surfaceY: 0 });
  const person = describeWalker(human, measureOutline(human)), two = { seed: 2, duration: 16, turns: [{ speaker: 0, at: 1, until: 5 }, { speaker: 1, at: 5.2, until: 15 }], laughs: [{ by: 1, at: 8, until: 10 }] };
  const plan = planGroup({ people: [{ ...person, seed: 1 }, { ...person, seed: 2 }, { ...person, seed: 3, arrive: 2, from: { x: 3, z: 1 } }], ...two });
  smooth('group', posed(createGroupActor(human, plan, 0, { standing: planStanding(human, { seed: 1, uses: 0 }) })), { to: 16, step: 1 / 30, ...holding });
  smooth('looks', t => { const { eyes, head, trunk, lean, tilt, bow } = sampleGroup(plan, 1, t), { x, z } = trackAt(plan.people[1], t); return { place: [x, z], eyes, head, trunk, lean, tilt, bow }; }, { to: 16, fastest: { place: 2, eyes: 900, head: 300, trunk: 120, lean: 30, tilt: 30, bow: 30 } });
});

const gestures = [{ mode: 'scroll' }, { mode: 'read' }, { mode: 'tap' }, { mode: 'open' },
  ...['one_hand_thumb', 'two_hand_thumb', 'one_finger_index'].map(method => ({ mode: 'type', method }))];

test('strokes on a phone are continuous', () => {
  // Shares of the screen and metres above it.
  for (const options of gestures) smooth(JSON.stringify(options), t => {
    const { taps, openAngle } = samplePhoneGesture(t, options);
    return { openAngle, ...Object.fromEntries(Object.entries(taps).flatMap(([side, tap]) => ['u', 'v', 'lift'].map(key => [side + ' ' + key, tap[key] ?? 0]))) };
  }, { to: 3 });
});

test('a failed tug, change of grip and tear at the teeth have no jump on a backwards seek', { skip: !process.env.HUMAN_BASES }, async t => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { level: 'crowd' });
  const plan = planPacketOpening(figure, { difficulty: .9, tryHandsFirst: true }), prop = createPacketProp(plan.packet);
  t.after(() => { prop.dispose(); figure.dispose(); });
  const strip = prop.root.getObjectByName('front_strip');
  const moved = posing(figure)(t => prop.apply(plan.sample(t)));
  smooth('opening a packet', t => {
    const body = moved(t);
    const corner = new Vector3().fromBufferAttribute(strip.geometry.attributes.position, 0);
    return { ...body, foil: strip.localToWorld(corner) };
  }, { to: plan.duration, step: 1 / 30, ...daily });
});

// The grip needs the skin of real fingertips.
test('hands on a phone are continuous', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'))), phone = createPhone('smartphone_pro'), flip = createPhone('flip_smartphone');
  const hands = joints.filter(name => /hand|index|thumb|lowerarm|head/.test(name));
  for (const options of gestures) {
    const motion = createPhoneInteraction(figure, options.mode === 'open' ? flip : phone, options);
    smooth(JSON.stringify(options), t => (motion.sample(t), figure.root.updateMatrixWorld(true),
      Object.fromEntries(hands.map(name => [name, figure.bones[name].getWorldPosition(new Vector3())]))), { to: 2, step: 1 / 30, ...touching });
  }
  figure.dispose();
});

// The opening of the mouth and the blade come from the skin of a real face.
test('the tongue is continuous from one rest to the next', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'))), tongue = createTongueMotion(figure), cone = createIceCream();
  const ways = { 'ice cream': tongue.lick(cone), 'a fingertip': tongue.lick('finger', { hand: 'left' }) };
  for (const name of ['upper', 'lower', 'playful', 'concentration']) ways[name] = phase => tongue.gesture(name, phase);
  const spots = [...joints.filter(name => /hand|index|thumb|lowerarm|head/.test(name)), 'jaw', ...[1, 2, 3, 4].map(k => 'tongue_0' + k)];
  for (const [name, show] of Object.entries(ways)) smooth(name, t => (show(t / 2), figure.root.updateMatrixWorld(true),
    Object.fromEntries(spots.map(name => [name, figure.bones[name].getWorldPosition(new Vector3())]))), { to: 2, step: 1 / 30, fastest: 1 });
  cone.dispose();
  figure.dispose();
});

// One hand holds the collar, the other lies on its arm.
test('hands on the body are continuous', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { build: 'lean', wardrobe: ['oxford_shirt', 'peacoat', 'chinos'] });
  const plan = createTouch(figure).plan([
    // A coat settles again under a raised arm, and the hanging arm on it.
    { place: 'collar', using: 'pinch', hold: .8 },
    { hand: 'left', place: 'forearm', using: 'palm', start: .3, hold: .5 },
  ]);
  const hands = joints.filter(name => /hand|index|thumb|lowerarm|head/.test(name));
  const shown = plan => t => (figure.setPose(plan.pose(t)), figure.root.updateMatrixWorld(true),
    Object.fromEntries(hands.map(name => [name, figure.bones[name].getWorldPosition(new Vector3())])));
  smooth('touches', shown(plan), { to: plan.duration, step: 1 / 30, ...touching });
  // The other hand is held out, and the fingers stroke its palm.
  const stroke = createLandmarkContact(figure).plan([{ landmark: 'opposite_palm', action: 'brush', cycles: 1 }]);
  smooth('landmarks', shown(stroke), { to: stroke.duration, step: 1 / 30, ...touching });
  figure.dispose();
});

test('spelling is continuous', { skip: !process.env.HUMAN_BASES }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'))), plan = createSigner(figure, bsl).spell('AC');
  // The joints tell it all, so the skin may rest.
  for (const { userData } of figure.lod[0]) userData.stillness = Infinity;
  const mixer = createChannelMixer({ layers: { signs: {} } }), signs = claimSigning(mixer, plan);
  smooth('two letters', t => (figure.setPose(mixer.mix(t, {}, { signs: signs.frame })), figure.root.updateMatrixWorld(true),
    Object.fromEntries(joints.filter(name => /hand|index|thumb|lowerarm/.test(name)).map(name => [name, figure.bones[name].getWorldPosition(new Vector3())]))), { to: plan.duration, step: 1 / 30, ...daily });
  figure.dispose();
});

// One hand goes in during the walk, the other is in from the start.
test('hands and the cloth over them are continuous on the way into a pocket', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['jeans'], level: 'crowd' });
  figure.setLOD(1);
  const hands = createPocketHands(figure, { left: 'front', right: 'front' }), plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 4 } });
  const arm = joints.filter(name => /hand|index|thumb|lowerarm/.test(name));
  smooth('into a pocket', t => {
    hands.set({ left: { depth: Math.min(1, t / 1.2) } });
    evaluateLocomotionPose(figure.skeleton, plan, t);
    hands.apply();
    const at = Object.fromEntries(arm.map(name => [name, figure.bones[name].getWorldPosition(new Vector3())]));
    for (const cloth of figure.lod[1]) if (cloth.name.startsWith('Pocket_')) for (let i = 0; i < cloth.geometry.attributes.position.count; i += 53) at[cloth.name + i] = cloth.getVertexPosition(i, new Vector3());
    return at;
  }, { to: 1.5, step: 1 / 30, ...touching });
  figure.dispose();
});

test('idle life and attention are continuous on the figure', () => {
  const life = createIdleLife({ seed: 4, seekable: true });
  life.setViewer(0, { yaw: -47, pitch: 27, distance: 1.8 });
  life.setViewer(6, null);
  smooth('idle life', posed(t => human.setPose(life.sample(t).pose)), { to: 14, ...daily });
  const attention = createPortraitAttention({ seekable: true });
  attention.setViewer(0, { yaw: 30, pitch: 5, distance: 1.5 });
  // Degrees a second. The head turns at up to 300, the eyes at up to 900.
  smooth('attention', t => { const { head, eyes, weight, smile } = attention.sample(t); return { head: Object.values(head), eyes: Object.values(eyes), weight, smile }; },
    { to: 8, fastest: { head: 300, eyes: 900 } });
});

const babyFile = [process.env.HUMAN_BASES && join(process.env.HUMAN_BASES, 'baby.glb'), process.env.BABY_BASE].find(file => file && existsSync(file));
test('a baby in a pram, in arms and in a carrier moves continuously', { skip: !(babyFile && process.env.HUMAN_BASES) && 'set HUMAN_BASES, and BABY_BASE unless baby.glb lies in that folder' }, async () => {
  const adult = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { wardrobe: ['oxford_shirt', 'chinos'], level: 'crowd' });
  const baby = assembleBaby(await loadBaby(babyFile), { ageMonths: 4, level: 'crowd' });
  const names = ['pelvis', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r'];
  const read = () => Object.fromEntries(names.map(name => [name, baby.bones[name].getWorldPosition(new Vector3())]));
  const push = planPush({ skeleton: adult.skeleton, thing: 'pram', route: [[0, 0], [0, 4]], seed: 2 }), lying = fitBabyInPram(baby, 'pram');
  smooth('in a pram', t => (evaluateBabyInPram(baby, lying, evaluatePush(adult.skeleton, push, t).thing, t), read()), { to: 3, step: 1 / 30, fastest: 3 });
  const walk = planFootsteps({ skeleton: adult.skeleton, targetPos: { x: 0, z: 3 } });
  for (const style of ['cradle', 'shoulder']) {
    adult.setPose({});
    const plan = planBabyHold(adult, baby, { style });
    smooth(style, t => (evaluateLocomotionPose(adult.skeleton, walk, t), evaluateBabyHold(adult, baby, plan, t), read()), { to: 2, step: 1 / 30, fastest: 4, jump: 2e-3 });
  }
  adult.setPose({});
  const plan = planBabySling(adult, baby, { hands: 'support' }), carrier = wearCarrier(adult, baby, plan);
  smooth('in a sling', t => (evaluateLocomotionPose(adult.skeleton, walk, t), evaluateBabySling(adult, baby, plan, t), read()), { to: 2, step: 1 / 30, fastest: 4, jump: 2e-3 });
  carrier.userData.dispose();
  baby.dispose();
  adult.dispose();
});

test('faces and gaze are continuous', () => {
  // A lid closes in 70 ms, so no shape crosses its range in less than 25.
  const shapes = { fastest: 40 };
  const moods = createEmotionTimeline({ seed: 3, entries: [{ at: 1, state: 'belly_laugh' }, { at: 1.3, state: 'curious_quirk' }] });
  smooth('moods', t => moods.sample(t).expressions, { to: 5, ...shapes });
  for (const emotion of FACIAL_EMOTIONS) {
    const plan = planFacialExpression(emotion);
    // Several breaths of a laugh, as each one hands over to the next.
    smooth(emotion, t => sampleFacialExpression(plan, t).expressions, { to: emotion === 'belly_laugh' || emotion === 'nervous_laughter' ? 12 : 3, ...shapes });
  }
  const shifts = planGazeShifts({ seed: 2, luminance: 200, shifts: [{ t: .1, target: [1, 1.5, 1.4] }, { t: .6, target: [-.6, 1.2, 1] }] });
  // Someone reads a page and looks around, then goes on with the other.
  const page = { origin: [-.09, 1.35, .4], right: [1, 0, 0], down: [0, -1, .2], width: .18, height: .25 }, room = [[1, 1.5, 1.4], { centre: [-.6, 1.2, 1], radius: .1 }, [.2, .8, 1.1]];
  const reader = planReading(page, { seed: 5, text: { lines: 3, charsPerLine: 30 } }), visitor = planInspection(room, { seed: 5, fixations: 6 });
  appendInspection(reader, room, { fixations: 4 });
  appendReading(visitor, page, { lines: 2, charsPerLine: 30 });
  for (const [name, plan, to] of [['gaze', shifts, 2], ['reading', reader, 9], ['looking around', visitor, 7]]) {
    smooth(name, t => { const { gaze, head, eyes } = sampleOcularGaze(plan, t); return { gaze: [gaze.yaw, gaze.pitch], head: [head.yaw, head.pitch], eyes: [eyes.yaw, eyes.pitch] }; },
      { to, fastest: { gaze: 900, eyes: 900, head: 300 } });
  }
  smooth('pupil', t => ({ diameter: samplePupil(shifts, t, 1).diameter }), { to: 2, fastest: 10 });
  smooth('blinks', t => { const { blink, eyes } = sampleEyeLife(t, { seed: 2 }); return { blink, eyes: [eyes.yaw, eyes.pitch] }; }, { to: 12, fastest: { blink: 40, eyes: 900 } });
});

test('speech is continuous at three times the tempo', () => {
  const plan = planSpeech(utter(twister, { tempo: 3, next: random(3) }));
  const none = { alveolar: 0, sibilant: 0, velar: 0, retroflex: 0, palatal: 0, low: 0, back: 0 };
  smooth('mouth', t => { const { morphs, tongue } = sampleViseme(plan, t); return { ...morphs, ...none, ...tongue }; }, { from: -.4, to: plan.end + .4, fastest: 60 });
  smooth('brows and lids', t => sampleUpperFace(plan, t).morphs, { from: -.4, to: plan.end + .6, fastest: 30 });
  smooth('emphasis', t => ({ stress: sampleEmphasis(plan, t).stress }), { from: -.4, to: plan.end + .4, fastest: 40 });
});

test('a speaker breathes in and talks without a jump in the mouth or the chest', () => {
  let sounds = utter('mˈɑmɑ bˈɔt ə pˈɛn');
  for (const pause of [.4, 1.5, .55]) sounds = [...sounds, ...utter(twister, { start: sounds.at(-1).end + pause })];
  const plan = breatheSpeech(planSpeech(sounds)), to = plan.end + 6;
  assert.equal(plan.breaths.length, 4);
  smooth('chest', t => { const { chest, lift, abdomen } = sampleSpeechBreath(plan, t); return { chest, lift, abdomen }; }, { from: -6, to, fastest: .05 });
  smooth('mouth', t => { const { jaw_open, expr_lip_seal } = sampleViseme(plan, t).morphs; return { jaw_open, expr_lip_seal }; }, { from: -1, to: plan.end + .4, fastest: 60 });
});

test('sweat, wet clothes and flush come and go without a jump', () => {
  const plan = planSweating({ clothing: {}, timeline: [{ at: 0, exertion: .8, temperature: 30, humidity: .7, airflow: 2 }, { at: 1500, exertion: 0, airflow: .3 }] });
  smooth('sweat', t => {
    const { sweat: { level, runs, zones, cloth }, blood } = plan.at(t);
    return { level, runs, skin: Object.values(zones), cloth: Object.values(cloth.zones), blood: [blood.heat, ...Object.values(blood.regions)] };
  }, { to: 4000, step: 2, fastest: .03 });
});

// Weight that comes and goes, a heel that rises and sets down, and toes that fidget.
test('bare feet give way without jumps', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { level: 'crowd', feet: { arch: .5 } }), feet = createFootBiomechanics(figure), skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { position } = skin.geometry.attributes;
  const low = Array.from({ length: position.count }, (_, i) => i).filter(i => position.getY(i) < .06).filter((_, i) => i % 12 === 0), at = new Vector3();
  const read = (state, pose) => t => {
    figure.setPose({ surfaceY: 0 });
    pose?.(t);
    feet.update(state?.(t));
    return Object.fromEntries(low.map(i => ['point ' + i, skin.getVertexPosition(i, at).applyMatrix4(skin.matrixWorld).toArray()]));
  };
  const wave = t => .5 - .5 * Math.cos(Math.PI * t), step = 1 / 20;
  smooth('weight', read(t => ({ l: { load: 1.5 * wave(t) }, r: { load: 1.5 - 1.5 * wave(t) } })), { to: 1, step, fastest: .1 });
  smooth('grip', read(t => ({ l: { grip: wave(t) }, r: { spread: wave(t), lift: 30 * wave(t) } })), { to: 1, step, fastest: .3 });
  smooth('heels', read(null, t => raiseHeels(figure, { l: 50 * wave(t), r: 25 * wave(t) })), { to: 1, step, fastest: 1, jump: 3e-4 });
  smooth('off the ground', read(null, t => { figure.root.position.y += .03 * wave(t); figure.root.updateMatrixWorld(true); }), { to: 1, step, fastest: .3 });
  smooth('idle', read(t => sampleToes(t, { seed: 2, restlessness: 3 })), { to: 8, step: 1 / 10, fastest: .4 });
  feet.dispose();
  figure.dispose();
});

test('breath, sway and tremor are continuous', () => {
  smooth('breath', t => { const { chest, lift, abdomen } = sampleBreathing(t); return { chest, lift, abdomen }; }, { to: 12, fastest: .05 });
  smooth('sway', t => { const { x, z, pressure } = samplePosturalSway(t, { seed: 3 }); return { centre: [x, z], pressure: [pressure.x, pressure.z] }; }, { to: 30, fastest: { centre: .1 } });
  smooth('stance', t => sampleStance(t, { seed: 2, restlessness: 8 }), { to: 30, fastest: 5 });
  smooth('tremor', t => sampleHandTremor(t, { load: 2 }), { to: 5, fastest: .5 });
  smooth('noise', t => { const { value, velocity } = sampleMotorNoise(t, { seed: 1 }); return { value, velocity }; }, { to: 10 });
});

test('conversation passes the floor without a jump in the head, torso or balance', () => {
  const plan = planConversation({
    seed: 33, participants: [{ id: 'a', mark: { x: -.6, z: 0 } }, { id: 'b', mark: { x: .6, z: 0 } }],
    turns: [{ speaker: 'a', at: .75, reactions: { b: 'disagree' }, words: [
      { word: 'That', start: 0, end: .33, stress: .8 },
      { word: 'one.', start: .35, end: .67, stress: 1 },
      { word: 'There.', start: .99, end: 1.32, stress: 1 },
    ] }, { speaker: 'b', at: 3.17, words: [{ word: 'Okay.', start: 0, end: .44, stress: 1 }] }],
  });
  for (const id of ['a', 'b']) smooth('conversation ' + id, t => {
    const { head, trunk, balance, brows, face, breath, rest, blink, shrug, hands: { l, r } } = sampleConversation(plan, id, t);
    const hand = (it, from, to) => it ? it.pose.slice(from, to).map(x => x * it.share) : Array(to - from).fill(0);
    return {
      head: Object.values(head), torso: Object.values(trunk), shift: [balance.x, balance.z],
      brows: Object.values(brows), face: [face.expr_smile_duchenne ?? 0, face.expr_lip_press ?? 0], breath, rest, blink, shrug,
      place: [...hand(l, 0, 3), ...hand(r, 0, 3)], turn: [...hand(l, 3, 6), ...hand(r, 3, 6)], fingers: [...hand(l, 6, 13), ...hand(r, 6, 13)],
    };
  }, { to: plan.to + .2, fastest: { head: 300, torso: 75, shift: .3, brows: 40, face: 40, rest: 3, breath: 12, blink: 60, place: 5, turn: 900, fingers: 15 } });
});

test('gusts, and an umbrella that is lowered on a walk through them, are continuous', () => {
  const weather = createWeather({ velocity: [1, 0, -4], turbulence: .3, rain: 4, seed: 3 }), umbrella = createUmbrella();
  smooth('gust', t => (weather.seek(t), { wind: weather.at(.2, 1.4, .1) }), { to: 20 });
  human.setPose({});
  const hold = createUmbrellaHold(human, umbrella, { weather }), plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 2 }, armSwing: { right: false } });
  const carried = posed(t => { human.setPose({}); evaluateLocomotionPose(skeleton, plan, t); weather.seek(t); hold.update({ raise: 1 - t / plan.duration, velocity: [0, 0, 1.2] }); });
  smooth('umbrella', t => ({ ...carried(t), ...moved(umbrella) }), { to: plan.duration, step: 1 / 30, ...holding });
  hold.dispose();
  umbrella.userData.dispose();
});

test('heads in a crowd turn continuously, also after somebody who goes by', () => {
  for (const seed of [0, 1, 2]) smooth('glance ' + seed, t => ({ look: glance(seed, t) }), { to: 60, fastest: 4 });
  // Past the shoulder and round the back, once on each side, at a walk.
  const member = { position: new Vector3(0, 0, 0), heading: .4, person: { height: 1.7 } };
  for (const radius of [1, -1]) smooth('towards', t => ({ look: towards(member, new Vector3(radius * Math.sin(1.4 * t), 1.6, Math.cos(1.4 * t))) }), { to: 5, fastest: 4 });
});

test('a dressed figure shows the same pose after any other, ready to draw', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['hoodie', 'trousers'], hair: 'long', accessories: ['glasses', 'watch'] });
  // Arms without an angle of their own hang, and rest on the clothes.
  const shown = { ...poses, hanging: {}, leaning: { joints: { spine: { lean: 12, twist: 10 } } } };
  const names = Object.keys(shown), bones = figure.skeleton.bones, all = [];
  figure.root.traverse(node => all.push(node));
  const show = name => {
    figure.setPose(shown[name]);
    // Whoever reads a place right after the pose must not get the one before.
    const read = all.map(node => node.matrixWorld.elements.slice());
    figure.root.updateMatrixWorld(true);
    const late = all.find((node, i) => node.matrixWorld.elements.some((x, k) => !(Math.abs(x - read[i][k]) < 1e-6)));
    assert.ok(!late, name + ' leaves ' + late?.name + ' behind');
    return bones.map(bone => bone.matrixWorld.elements.slice());
  };
  const first = names.map(show);
  // Free arms rest on the clothes, they are not held away from them.
  const hand = ({ bones }) => 1000 * Math.abs(bones.hand_l.getWorldPosition(new Vector3()).x);
  figure.setPose({});
  human.setPose({});
  assert.ok(hand(figure) - hand(human) < 30, 'over a hoodie the hand hangs ' + (hand(figure) - hand(human)).toFixed(0) + ' mm further out');
  // Whatever a solver left on the bones is gone. The jaw and tongue belong to the face.
  for (const [i, name] of [...names.entries()].reverse()) {
    for (const bone of bones) if (!/jaw|tongue/.test(bone.name)) bone.rotateX(.3);
    show(name).forEach((matrix, b) => {
      const off = Math.max(...matrix.map((x, k) => Math.abs(x - first[i][b][k])));
      assert.ok(off < 1e-6, name + ': ' + bones[b].name + ' is ' + off.toPrecision(2) + ' off after another pose');
    });
  }
  figure.dispose();
});

// Bursts come every six seconds at this level, so half a minute sees several.
test('shivering is continuous', () => {
  smooth('jaw', t => sampleShivering(t, { seed: 5, level: 1 }).morphs, { to: 30, step: 1 / 30, fastest: 4 });
  smooth('shivering', posed(t => human.setPose(shiver({ surfaceY: 0, joints: { elbow_l: { flex: 70 } } }, t, { seed: 5, level: 1 }))), { to: 12, step: 1 / 30, ...daily });
});

test('constrained keyframe transitions and cyclical waves are continuous', () => {
  const from = { surfaceY: 0, joints: { spine: { lean: 12 }, hip_l: { raise: 75 }, hip_r: { raise: 75 }, knee_l: { flex: 80 }, knee_r: { flex: 80 } } };
  const to = { surfaceY: 0, joints: { spine: { lean: 0 }, shoulder_l: { raise: 40 }, elbow_l: { flex: 50 } } };
  human.setPose(from);
  const footL = human.bones.foot_l.getWorldPosition(new Vector3());
  const footR = human.bones.foot_r.getWorldPosition(new Vector3());
  const transition = createTransitionSolver(human, {
    from, to, duration: 2,
    pins: [{ site: 'foot_l', target: footL }, { site: 'foot_r', target: footR }],
  });
  smooth('transition', posed(t => transition.sample(t)), { to: transition.duration, step: 1 / 30, ...touching });
  smooth('cyclical wave', t => { const w = clampedMinJerkWave(t * 0.5, { duty: 0.45, dwellTop: 0.05 }); return { value: w.value, velocity: w.velocity }; }, { to: 4, step: 1 / 60, fastest: { value: 12, velocity: 80 } });
  const driver = createCyclicalDriver({ preset: 'squat', followers: { head: { type: 'scalar', frequency: 3, dampingRatio: 0.85, gain: 0.25 } } });
  let prevT = 0;
  const frames = new Map();
  const sampleDriver = t => {
    const key = Math.round(t * 10000);
    if (!frames.has(key)) {
      driver.reset();
      const steps = Math.max(1, Math.round(t * 60));
      let f = driver.step(0);
      for (let i = 0; i < steps; i++) f = driver.step(t / steps);
      frames.set(key, { value: f.value, head: f.followers.head.value, chest: f.breath.chest });
    }
    prevT = t;
    return frames.get(key);
  };
  smooth('cyclical driver', sampleDriver, { to: 2, step: 1 / 30, fastest: { value: 12, head: 10, chest: 0.2 } });
  assert.ok(prevT >= 0);
});

// For every entry of the package that can move something.
test('every export is checked for continuity or has a reason not to be', async () => {
  const entries = Object.keys(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).exports).filter(entry => /^\.\/(solvers|children|teenagers|babies|props|crowd|export)\b/.test(entry));
  const exported = Object.assign({}, ...await Promise.all(entries.map(entry => import('parametric-human' + entry.slice(1)))));
  const used = readdirSync(new URL('.', import.meta.url)).filter(file => /^continuity.*\.test\.mjs$/.test(file)).map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('');
  const reasons = {
    'goes on from the frame before, with tests of its own': 'coupleBreathPhase createArmMotion createChainSolver createClothSim createCrowd createFacialExpressionEngine createGarmentMotion createHairPhysics createHangingMotion createHangingSolver createOcularGaze createTissueMotion createTriplePoleFilter solveChestMotion stepBloodFlow stepBreathing stepExactSpring stepExactSpringQuat stepExactSpringVec3 stepTriplePole',
    'models breath recovery, with continuity checked in breathing.test.mjs': 'planRecovery sampleRecovery',
    'moves a built figure, bed-transfer.test.mjs, habits.test.mjs and sitting-varieties.test.mjs check it': 'planBedTransfer planDeskWork planHabit planLounging',
    'needs hands with skin, pull-and-push.test.mjs checks it': 'createCasePull createLeashWalk createShoppingTrolley evaluateDoorForce planDoorForce sampleDoorForce',
    'moves a built figure at a machine, gate.test.mjs and terminal.test.mjs check it': 'createGateProps createGateTap createScreenTouch createTerminalProps',
    'answers for one moment, planArmMotion and the others make a movement of it': 'claspHands createDockingSolver createFloorPosture gripTarget planHandshape pressButton prepareFloorPosture solveArmClearance solveDocking solveFingerGrasp solveGrip solveHandChain solveHandshape solveTwoHandTargets solveWholeBodyReach handPoint poseDriver propelPose pushCycle rideHands ridePose settleHanging slingArm standHold yieldTo',
    'joins checked movements, and chain.test.mjs checks the seams': 'ChainError planChain',
    'works out folds ahead of time and moves nothing, wardrobe-lap.test.mjs compares them': 'prepareClothes',
    'lays the clothes of a built figure over a seat, cloth-over.test.mjs checks the way there': 'createClothOver prepareClothOver',
    'tells where the bicycle of a checked movement is, bike-cloth.test.mjs compares it with the drawn one': 'riddenAt mountedAt pushedAt',
    'plays checked movements with a bicycle one after the other, bike-mount.test.mjs checks where they meet': 'bikeMotion',
    'puts a thing where a checked function says': 'doorAt carryRider moveAid moveHold strapIn wearAid',
    'makes the plan of a checked function another way': 'fitBabyInPushchair personClips phoneUse planBleeding planRide prepareArmMotion prepareClosePose prepareFloorToStand prepareHabit prepareStandToFloor rideMotion',
    'lists what flies and lies at one moment, and its events. biofluids.test.mjs checks that they come once and in any order': 'playFluidEvents sampleFilm sampleFluid',
    'mixes or cuts movements, channel-mixer.test.mjs, conversation.test.mjs and speech.test.mjs check the seams': 'channelMask channelRegion claimConversation claimSpeech composeChannels',
    'a relation between two quantities, or a measurement': `buildInteractionMesh deformInteractionMesh armPlane articulate babyLength babyWeight weightAt assessCorner assessKerb assessLoad assessPush assessRoute bodyCapsules breathingRate checkDriver chestTarget childGait teenGait clampSwingTwist clavicleDelta composeSiteFrame compressSoftTissue directionAt findWay fitAid floorGravity footprintsAt gazeAnatomyOf gripStrength handSpans measureChild measureConversationRig measureLegLength measureLegs minJerk minJerkDerivative minJerkSecondDerivative motionPath movingGeometry partVertices
      plateauSpeed pointAt pressureForIndentation pupilDiameter pupilSizeFor readSiteFrame relativeSiteError saccadeDuration saccadeMainSequence sampleBloodFlow sampleGait samplePath sampleSoftTissue scapulaDelta shoulderGirdle shoulderRhythm shoulderYield solveSoftTissue steadyCycle swingTwistDecompose typicalWalker walkDuration closestPair outlineGap resolveGravity riderOutline withThings bloodOf bruisePigments describeImpact describeJet meshSurface readFluid viscosityAt`,
    'reads or writes data, builds a figure, a thing or the ground, or draws a picture': `chairSolids deskSolids createDoor readDoor babyRecipe bakeClip bakeCloth bakePerson checkMonths createCarrier drawBaby prepareBaby childBase childRecipe assembleTeenager prepareTeenager drawTeenager teenBase teenRecipe childRegion childStature createAid createDesk createHairSurface createHold createPhoneScreen describeFigure drawChild extractClothColliders extractHairColliders
      extractWornColliders readObstacles groundHeightfield groundSlope hearSpeech packPeople poseSound prepareChild pressFootprints readAid readSpeaking readSpeech readTerrain readVehicle rigFigure unpackPeople writeBVH writeGLB writeUSDZ writeVRM writeVRMA createTravelPack createTrolleyCase createLollipop createWhiteCane createRainfall createWetLook`,
  };
  const known = Object.values(reasons).flatMap(names => names.split(/\s+/)), names = Object.keys(exported).filter(name => typeof exported[name] === 'function');
  const checked = names.filter(name => new RegExp('\\b' + name + '\\(').test(used));
  assert.deepEqual(names.filter(name => !checked.includes(name) && !known.includes(name)), [], 'check these, or say here why they need no check');
  assert.deepEqual(known.filter(name => checked.includes(name) || !names.includes(name)), [], 'these are checked or gone, so take them off the list');
});
